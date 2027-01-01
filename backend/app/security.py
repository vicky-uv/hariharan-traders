"""Authentication, role-based authorisation and route permission mapping.

The API is a single-shop POS (one business per private deployment). Every
business route is scoped by the ``business_id`` path parameter, which must
match the business embedded in the caller's token. Roles are coarse
(owner / manager / cashier); the permission matrix below is the single
source of truth used by the HTTP middleware.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import os
import re
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import jwt
from fastapi import HTTPException

from .database import SessionLocal
from .models import StaffUser

ROLE_OWNER = "owner"
ROLE_MANAGER = "manager"
ROLE_CASHIER = "cashier"
ROLES = (ROLE_OWNER, ROLE_MANAGER, ROLE_CASHIER)

# --- Permission keys ------------------------------------------------------- #
P_BUSINESS_READ = "business.read"
P_BUSINESS_UPDATE = "business.update"
P_CATALOG_READ = "catalog.read"
P_SKUS_READ = "skus.read"
P_SKUS_WRITE = "skus.write"
P_CUSTOMERS_READ = "customers.read"
P_CUSTOMERS_CREATE = "customers.create"
P_CUSTOMERS_UPDATE = "customers.update"
P_CUSTOMERS_MERGE = "customers.merge"
P_SUPPLIERS_READ = "suppliers.read"
P_SUPPLIERS_WRITE = "suppliers.write"
P_INVENTORY_READ = "inventory.read"
P_INVENTORY_WRITE = "inventory.write"
P_SALES_READ = "sales.read"
P_SALES_CREATE = "sales.create"
P_SALES_RETURN = "sales.return"
P_SALES_CANCEL = "sales.cancel"
P_PAYMENTS_READ = "payments.read"
P_PAYMENTS_CREATE = "payments.create"
P_REPORTS_READ = "reports.read"
P_STAFF_READ = "staff.read"
P_STAFF_WRITE = "staff.write"
P_AUDIT_READ = "audit.read"

# Cashier = counter POS: bill, take payment, process returns, look up
# customers/stock. No price/stock administration, refunds via cancel, reports
# with profit, customer merges, settings or staff.
_CASHIER_PERMISSIONS = {
    P_BUSINESS_READ,
    P_CATALOG_READ,
    P_SKUS_READ,
    P_CUSTOMERS_READ,
    P_CUSTOMERS_CREATE,
    P_SUPPLIERS_READ,
    P_INVENTORY_READ,
    P_SALES_READ,
    P_SALES_CREATE,
    P_SALES_RETURN,
    P_PAYMENTS_READ,
    P_PAYMENTS_CREATE,
}

# Manager = trusted day-to-day operator: everything operational except
# business settings, staff management and the audit log.
_MANAGER_PERMISSIONS = _CASHIER_PERMISSIONS | {
    P_SKUS_WRITE,
    P_CUSTOMERS_UPDATE,
    P_CUSTOMERS_MERGE,
    P_SUPPLIERS_WRITE,
    P_INVENTORY_WRITE,
    P_SALES_CANCEL,
    P_REPORTS_READ,
}

ROLE_PERMISSIONS: dict[str, set[str] | str] = {
    ROLE_OWNER: "*",  # wildcard: owner can do everything
    ROLE_MANAGER: _MANAGER_PERMISSIONS,
    ROLE_CASHIER: _CASHIER_PERMISSIONS,
}


def has_permission(role: str, permission: str) -> bool:
    granted = ROLE_PERMISSIONS.get(role)
    if granted == "*":
        return True
    return isinstance(granted, set) and permission in granted


# --- Password / PIN hashing (stdlib PBKDF2, no native dependency) ---------- #
_PBKDF2_ITERATIONS = 200_000


def hash_secret(secret: str) -> str:
    salt = os.urandom(16)
    digest = hashlib.pbkdf2_hmac("sha256", secret.encode("utf-8"), salt, _PBKDF2_ITERATIONS)
    return "pbkdf2_sha256${iters}${salt}${digest}".format(
        iters=_PBKDF2_ITERATIONS,
        salt=base64.b64encode(salt).decode("ascii"),
        digest=base64.b64encode(digest).decode("ascii"),
    )


def verify_secret(secret: str, stored: str | None) -> bool:
    if not secret or not stored:
        return False
    try:
        algorithm, iterations, salt_b64, digest_b64 = stored.split("$", 3)
        if algorithm != "pbkdf2_sha256":
            return False
        expected = base64.b64decode(digest_b64)
        actual = hashlib.pbkdf2_hmac(
            "sha256",
            secret.encode("utf-8"),
            base64.b64decode(salt_b64),
            int(iterations),
        )
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError):
        return False


def normalize_username(username: str) -> str:
    return username.strip().lower()


# --- JWT ------------------------------------------------------------------- #
AUTH_SECRET = os.getenv("AUTH_SECRET", "dev-only-insecure-secret-change-me")
TOKEN_TTL_HOURS = int(os.getenv("AUTH_TOKEN_TTL_HOURS", "168"))
TOKEN_ALGORITHM = "HS256"


def create_access_token(staff: StaffUser) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(staff.id),
        "bid": staff.business_id,
        "role": staff.role,
        "name": staff.full_name,
        "username": staff.username,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=TOKEN_TTL_HOURS)).timestamp()),
    }
    return jwt.encode(payload, AUTH_SECRET, algorithm=TOKEN_ALGORITHM)


class AuthError(Exception):
    def __init__(self, status_code: int, detail: str):
        self.status_code = status_code
        self.detail = detail
        super().__init__(detail)


def authenticate_token(authorization: str | None) -> StaffUser:
    """Validate a Bearer token and return the live (active) staff row."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise AuthError(401, "Authentication required. Please log in.")
    token = authorization.split(" ", 1)[1].strip()
    try:
        claims = jwt.decode(token, AUTH_SECRET, algorithms=[TOKEN_ALGORITHM])
    except jwt.ExpiredSignatureError as exc:
        raise AuthError(401, "Session expired. Please log in again.") from exc
    except jwt.PyJWTError as exc:
        raise AuthError(401, "Invalid session. Please log in again.") from exc

    staff_id = int(claims.get("sub") or 0)
    db = SessionLocal()
    try:
        staff = db.get(StaffUser, staff_id)
        if staff is None or not staff.is_active:
            raise AuthError(401, "This account is disabled or no longer exists.")
        # Column attributes are loaded; expunge so the detached instance stays
        # readable after the request-scoped session closes.
        db.expunge(staff)
        return staff
    finally:
        db.close()


# --- Route -> permission / audit-action mapping ---------------------------- #
@dataclass(frozen=True)
class RouteDecision:
    permission: str
    action: str
    entity_type: str | None = None
    entity_id: str | None = None


_BUSINESS_PREFIX = re.compile(r"^/businesses/(?P<bid>\d+)(?P<rest>/.*)?$")
_NUMERIC = re.compile(r"^\d+$")


def _first_numeric(segments: list[str]) -> str | None:
    for seg in segments:
        if _NUMERIC.match(seg):
            return seg
    return None


def resolve_business_route(method: str, path: str) -> RouteDecision | None:
    """Map a /businesses/{id}/... request to its permission and audit action.

    Returns None for paths outside the business-scoped API. Fails closed for
    any unmapped mutating route (requires business.update / owner).
    """
    match = _BUSINESS_PREFIX.match(path)
    if not match:
        return None

    rest = (match.group("rest") or "/").strip("/")
    segments = [s for s in rest.split("/") if s]
    m = method.upper()

    # Business profile root.
    if not segments:
        if m == "GET":
            return RouteDecision(P_BUSINESS_READ, "business.read", "business", match.group("bid"))
        return RouteDecision(P_BUSINESS_UPDATE, "business.update", "business", match.group("bid"))

    resource = segments[0]
    entity_id = _first_numeric(segments[1:])

    if resource == "products":
        if m == "GET":
            return RouteDecision(P_CATALOG_READ, "product.list", "product")
        return RouteDecision(P_SKUS_WRITE, "product.create", "product")

    if resource == "skus":
        # /skus/{id}/open-bag
        if len(segments) >= 3 and segments[2] == "open-bag":
            return RouteDecision(P_INVENTORY_WRITE, "bag.open", "sku", segments[1])
        if m == "GET":
            return RouteDecision(P_SKUS_READ, "sku.list", "sku")
        if m == "POST":
            return RouteDecision(P_SKUS_WRITE, "sku.create", "sku")
        return RouteDecision(P_SKUS_WRITE, "sku.update", "sku", segments[1] if len(segments) > 1 else None)

    if resource == "customers":
        # /customers/merge is a fixed sub-path (not an id).
        if len(segments) >= 2 and segments[1] == "merge":
            return RouteDecision(P_CUSTOMERS_MERGE, "customer.merge", "customer")
        if len(segments) >= 3 and segments[2] == "opening-balance":
            return RouteDecision(P_CUSTOMERS_UPDATE, "customer.opening_balance", "customer", segments[1])
        if len(segments) >= 3 and segments[2] == "statement":
            return RouteDecision(P_CUSTOMERS_READ, "customer.statement", "customer", segments[1])
        if m == "GET":
            return RouteDecision(P_CUSTOMERS_READ, "customer.list", "customer")
        if m == "POST":
            return RouteDecision(P_CUSTOMERS_CREATE, "customer.create", "customer")
        return RouteDecision(P_CUSTOMERS_UPDATE, "customer.update", "customer", segments[1] if len(segments) > 1 else None)

    if resource == "suppliers":
        if m == "GET":
            return RouteDecision(P_SUPPLIERS_READ, "supplier.list", "supplier")
        return RouteDecision(P_SUPPLIERS_WRITE, "supplier.create", "supplier")

    if resource == "inventory":
        if len(segments) >= 2 and segments[1] == "stocktake":
            return RouteDecision(P_INVENTORY_WRITE, "stocktake.create", "stocktake")
        if m == "GET":
            return RouteDecision(P_INVENTORY_READ, "inventory.list", "inventory")
        return RouteDecision(P_INVENTORY_WRITE, "inventory.adjust", "inventory")

    if resource == "sales":
        if len(segments) >= 3 and segments[2] == "return":
            return RouteDecision(P_SALES_RETURN, "sale.return", "sale", segments[1])
        if len(segments) >= 3 and segments[2] == "cancel":
            return RouteDecision(P_SALES_CANCEL, "sale.cancel", "sale", segments[1])
        if m == "GET" and len(segments) >= 2:
            return RouteDecision(P_SALES_READ, "sale.read", "sale", segments[1])
        if m == "GET":
            return RouteDecision(P_SALES_READ, "sale.list", "sale")
        return RouteDecision(P_SALES_CREATE, "sale.create", "sale")

    if resource == "payments":
        if m == "GET":
            return RouteDecision(P_PAYMENTS_READ, "payment.list", "payment")
        return RouteDecision(P_PAYMENTS_CREATE, "payment.create", "payment")

    if resource == "reports":
        return RouteDecision(P_REPORTS_READ, "report.view", "report")

    if resource == "staff":
        if m == "GET":
            return RouteDecision(P_STAFF_READ, "staff.list", "staff")
        if m == "POST":
            return RouteDecision(P_STAFF_WRITE, "staff.create", "staff")
        return RouteDecision(P_STAFF_WRITE, "staff.update", "staff", segments[1] if len(segments) > 1 else None)

    if resource == "audit-logs":
        return RouteDecision(P_AUDIT_READ, "audit.view", "audit_log")

    # Unknown route: reads are allowed for any authenticated staff; writes
    # fail closed to owner-only.
    if m == "GET":
        return RouteDecision(P_BUSINESS_READ, "read", resource)
    return RouteDecision(P_BUSINESS_UPDATE, "mutation", resource)
