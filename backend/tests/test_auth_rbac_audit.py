"""HTTP-level tests for first-run setup, login, RBAC, tenancy and audit logs."""

from decimal import Decimal

from fastapi.testclient import TestClient

from app.main import app
from app.models import AuditLog, Business, StaffUser
from app.security import hash_secret


def _make_staff(db, business, *, username, role, password="pass-1234", pin=None):
    staff = StaffUser(
        business_id=business.id,
        full_name=username.title(),
        username=username,
        role=role,
        password_hash=hash_secret(password) if password else None,
        pin_hash=hash_secret(pin) if pin else None,
    )
    db.add(staff)
    db.commit()
    db.refresh(staff)
    return staff


def _login(client: TestClient, username: str, password: str) -> str:
    response = client.post(
        "/auth/login", json={"username": username, "password": password}
    )
    assert response.status_code == 200, response.text
    return response.json()["token"]


def _client_for(db, business, *, username, role, password="pass-1234"):
    _make_staff(db, business, username=username, role=role, password=password)
    client = TestClient(app)
    token = _login(client, username, password)
    client.headers["Authorization"] = f"Bearer {token}"
    return client


# --------------------------------------------------------------------------- #
# First-run setup
# --------------------------------------------------------------------------- #
def test_first_run_setup_creates_owner_and_blocks_second(db):
    client = TestClient(app)

    status = client.get("/auth/status")
    assert status.status_code == 200
    assert status.json()["setup_required"] is True

    response = client.post(
        "/auth/setup",
        json={
            "business_name": "Sri Murugan Rice Shop",
            "full_name": "Vicky",
            "username": "owner",
            "password": "owner-secret-1",
        },
    )
    assert response.status_code == 200, response.text
    session = response.json()
    assert session["staff"]["role"] == "owner"
    assert session["business"]["name"] == "Sri Murugan Rice Shop"
    assert session["token"]

    # Token works immediately.
    me = client.get("/auth/me", headers={"Authorization": f"Bearer {session['token']}"})
    assert me.status_code == 200
    assert me.json()["staff"]["username"] == "owner"

    # Setup is one-time.
    again = client.post(
        "/auth/setup",
        json={"full_name": "X", "username": "owner2", "password": "whatever1"},
    )
    assert again.status_code == 409

    status2 = client.get("/auth/status")
    assert status2.json()["setup_required"] is False
    assert status2.json()["business_name"] == "Sri Murugan Rice Shop"


def test_setup_attaches_owner_to_existing_business(db, business):
    # The friend's real DB already has a business row; setup must reuse it.
    client = TestClient(app)
    response = client.post(
        "/auth/setup",
        json={"full_name": "Owner", "username": "owner", "password": "owner-secret-1"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["business_id"] == business.id


# --------------------------------------------------------------------------- #
# Login / token enforcement
# --------------------------------------------------------------------------- #
def test_login_validation_and_protected_routes(db, business):
    _make_staff(db, business, username="owner", role="owner")
    client = TestClient(app)

    assert client.get(f"/businesses/{business.id}/customers").status_code == 401

    bad = client.post("/auth/login", json={"username": "owner", "password": "wrong"})
    assert bad.status_code == 401

    token = _login(client, "owner", "pass-1234")
    authed = TestClient(app)
    authed.headers["Authorization"] = f"Bearer {token}"
    assert authed.get(f"/businesses/{business.id}/customers").status_code == 200


def test_pin_login_also_works(db, business):
    _make_staff(db, business, username="cashier1", role="cashier", password=None, pin="4321")
    client = TestClient(app)
    response = client.post(
        "/auth/login", json={"username": "cashier1", "password": "4321"}
    )
    assert response.status_code == 200, response.text
    assert response.json()["staff"]["role"] == "cashier"


def test_token_for_other_business_is_404(db, business):
    other = Business(name="Other Shop")
    db.add(other)
    db.commit()

    client = _client_for(db, business, username="owner", role="owner")
    response = client.get(f"/businesses/{other.id}/skus")
    assert response.status_code == 404


# --------------------------------------------------------------------------- #
# Role-based access
# --------------------------------------------------------------------------- #
def test_cashier_can_bill_but_not_admin(db, business, sku_factory, customer_factory):
    sku = sku_factory(business, opening_packs=5)
    customer = customer_factory(business)
    client = _client_for(db, business, username="cashier1", role="cashier")
    bid = business.id

    # Allowed: read catalog/customers and create a bill.
    assert client.get(f"/businesses/{bid}/skus").status_code == 200
    assert client.get(f"/businesses/{bid}/customers").status_code == 200
    sale = client.post(
        f"/businesses/{bid}/sales",
        json={"customer_id": customer.id, "items": [{"sku_id": sku.id, "quantity_packs": 1}]},
    )
    assert sale.status_code == 200, sale.text

    # Forbidden: stock administration, cancellation, reports profit, settings,
    # staff and audit.
    assert client.post(f"/businesses/{bid}/inventory/stocktake",
                       json={"sku_id": sku.id, "counted_packs": 5}).status_code == 403
    assert client.post(f"/businesses/{bid}/skus/{sku.id}/open-bag",
                       json={"packs": 1}).status_code == 403
    assert client.post(f"/businesses/{bid}/sales/999/cancel", json={}).status_code == 403
    assert client.get(f"/businesses/{bid}/reports/summary").status_code == 403
    assert client.put(f"/businesses/{bid}", json={"name": "Hacked"}).status_code == 403
    assert client.get(f"/businesses/{bid}/staff").status_code == 403
    assert client.get(f"/businesses/{bid}/audit-logs").status_code == 403

    # Cashier cannot set an opening balance while creating a customer.
    blocked = client.post(
        f"/businesses/{bid}/customers",
        json={"name": "New Credit Customer", "opening_balance": "500.00"},
    )
    assert blocked.status_code == 403
    # But can create a normal customer for the POS.
    allowed = client.post(f"/businesses/{bid}/customers", json={"name": "Walk-in Ramesh"})
    assert allowed.status_code == 200, allowed.text


def test_manager_can_run_operations_but_not_staff_or_settings(db, business, sku_factory):
    sku = sku_factory(business, opening_packs=3)
    client = _client_for(db, business, username="manager1", role="manager")
    bid = business.id

    stocktake = client.post(
        f"/businesses/{bid}/inventory/stocktake",
        json={"sku_id": sku.id, "counted_packs": 3},
    )
    assert stocktake.status_code == 200, stocktake.text

    assert client.get(f"/businesses/{bid}/reports/summary").status_code == 200
    assert client.get(f"/businesses/{bid}/audit-logs").status_code == 403
    assert client.get(f"/businesses/{bid}/staff").status_code == 403
    assert client.put(f"/businesses/{bid}", json={"name": "X"}).status_code == 403


def test_owner_staff_crud_and_last_owner_guard(db, business):
    client = _client_for(db, business, username="owner", role="owner")
    bid = business.id

    created = client.post(
        f"/businesses/{bid}/staff",
        json={"full_name": "New Cashier", "username": "cashier2", "role": "cashier", "pin": "1234"},
    )
    assert created.status_code == 200, created.text
    staff_id = created.json()["id"]

    # Duplicate username rejected.
    dup = client.post(
        f"/businesses/{bid}/staff",
        json={"full_name": "Dup", "username": "cashier2", "password": "secret1"},
    )
    assert dup.status_code == 409

    # Owner cannot demote/deactivate the last active owner.
    me = client.get("/auth/me").json()["staff"]
    demote = client.patch(
        f"/businesses/{bid}/staff/{me['id']}", json={"role": "cashier"}
    )
    assert demote.status_code == 400

    # Deactivate the cashier.
    disabled = client.patch(
        f"/businesses/{bid}/staff/{staff_id}", json={"is_active": False}
    )
    assert disabled.status_code == 200
    assert disabled.json()["is_active"] is False


def test_deactivated_staff_token_is_rejected(db, business):
    owner = _client_for(db, business, username="owner", role="owner")
    bid = business.id
    created = owner.post(
        f"/businesses/{bid}/staff",
        json={"full_name": "Temp", "username": "tempcash", "role": "cashier", "password": "temp-pass-1"},
    )
    staff_id = created.json()["id"]

    cashier = TestClient(app)
    token = _login(cashier, "tempcash", "temp-pass-1")
    cashier.headers["Authorization"] = f"Bearer {token}"
    assert cashier.get("/auth/me").status_code == 200

    owner.patch(f"/businesses/{bid}/staff/{staff_id}", json={"is_active": False})
    assert cashier.get("/auth/me").status_code == 401


# --------------------------------------------------------------------------- #
# Audit trail
# --------------------------------------------------------------------------- #
def test_mutations_write_audit_logs_with_actor(db, business, sku_factory, customer_factory):
    sku = sku_factory(business, opening_packs=2)
    customer = customer_factory(business)
    cashier = _client_for(db, business, username="cashier1", role="cashier")
    owner = _client_for(db, business, username="owner2", role="owner")
    bid = business.id

    sale = cashier.post(
        f"/businesses/{bid}/sales",
        json={"customer_id": customer.id, "items": [{"sku_id": sku.id, "quantity_packs": 1}]},
    )
    assert sale.status_code == 200, sale.text

    logs = owner.get(f"/businesses/{bid}/audit-logs")
    assert logs.status_code == 200
    actions = [row["action"] for row in logs.json()]
    assert "sale.create" in actions

    sale_audit = next(row for row in logs.json() if row["action"] == "sale.create")
    assert sale_audit["actor_name"] == "Cashier1"
    assert sale_audit["entity_type"] == "sale"
    assert sale_audit["created_at"]

    # The audit row is queryable directly and tied to the business.
    db.expire_all()
    count = (
        db.query(AuditLog)
        .filter(AuditLog.business_id == bid, AuditLog.action == "sale.create")
        .count()
    )
    assert count >= 1
