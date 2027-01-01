"""Authentication, first-run owner setup, staff management and audit viewer.

Authorisation for these routes is enforced centrally by the HTTP middleware in
``main.py`` using the permission matrix in ``security.py``. This module only
implements the request/response logic.
"""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .audit import record_audit
from .database import get_db
from .models import AuditLog, Business, StaffUser
from .schemas import (
    AuditLogOut,
    AuthMeOut,
    AuthSessionOut,
    AuthStatusOut,
    BusinessProfileOut,
    LoginRequest,
    SetupRequest,
    StaffCreate,
    StaffOut,
    StaffUpdate,
)
from .security import (
    ROLE_OWNER,
    create_access_token,
    hash_secret,
    normalize_username,
    verify_secret,
)

router = APIRouter()


def _session_payload(staff: StaffUser, business: Business) -> AuthSessionOut:
    return AuthSessionOut(
        token=create_access_token(staff),
        staff=StaffOut.model_validate(staff),
        business_id=business.id,
        business=BusinessProfileOut.model_validate(business),
    )


@router.get("/auth/status", response_model=AuthStatusOut)
def auth_status(db: Session = Depends(get_db)):
    has_staff = db.scalar(select(StaffUser.id).limit(1))
    business = db.scalar(select(Business).order_by(Business.id.asc()))
    return AuthStatusOut(
        setup_required=has_staff is None,
        business_name=business.name if business else None,
    )


@router.post("/auth/setup", response_model=AuthSessionOut)
def setup_first_owner(
    payload: SetupRequest, request: Request, db: Session = Depends(get_db)
):
    """Create the very first owner account. Only available when no staff exist."""
    existing = db.scalar(select(StaffUser.id).limit(1))
    if existing is not None:
        raise HTTPException(status_code=409, detail="An owner account already exists. Please log in.")

    business = db.scalar(select(Business).order_by(Business.id.asc()))
    if business is None:
        business = Business(name=(payload.business_name or "My Rice Shop").strip())
        db.add(business)
        db.flush()

    owner = StaffUser(
        business_id=business.id,
        full_name=payload.full_name.strip(),
        username=normalize_username(payload.username),
        role=ROLE_OWNER,
        password_hash=hash_secret(payload.password),
    )
    db.add(owner)
    db.commit()
    db.refresh(owner)
    db.refresh(business)

    record_audit(
        business_id=business.id,
        staff_id=owner.id,
        actor_name=owner.full_name,
        action="auth.setup",
        summary="First owner account created",
        ip_address=request.client.host if request.client else None,
    )
    return _session_payload(owner, business)


@router.post("/auth/login", response_model=AuthSessionOut)
def login(payload: LoginRequest, request: Request, db: Session = Depends(get_db)):
    username = normalize_username(payload.username)
    staff = db.scalar(select(StaffUser).where(StaffUser.username == username))
    ip = request.client.host if request.client else None

    if staff is None or not staff.is_active:
        record_audit(
            business_id=staff.business_id if staff else None,
            staff_id=staff.id if staff else None,
            actor_name=username,
            action="auth.login_failed",
            summary="Login failed: unknown or disabled account",
            ip_address=ip,
        )
        raise HTTPException(status_code=401, detail="Invalid username or password")

    password_ok = verify_secret(payload.password, staff.password_hash)
    pin_ok = verify_secret(payload.password, staff.pin_hash)
    if not (password_ok or pin_ok):
        record_audit(
            business_id=staff.business_id,
            staff_id=staff.id,
            actor_name=staff.full_name,
            action="auth.login_failed",
            summary="Login failed: wrong password/PIN",
            ip_address=ip,
        )
        raise HTTPException(status_code=401, detail="Invalid username or password")

    staff.last_login_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(staff)
    business = db.get(Business, staff.business_id)

    record_audit(
        business_id=staff.business_id,
        staff_id=staff.id,
        actor_name=staff.full_name,
        action="auth.login",
        summary=f"{staff.full_name} logged in",
        ip_address=ip,
    )
    return _session_payload(staff, business)


@router.get("/auth/me", response_model=AuthMeOut)
def me(request: Request, db: Session = Depends(get_db)):
    staff: StaffUser = request.state.staff
    business = db.get(Business, staff.business_id)
    return AuthMeOut(
        staff=StaffOut.model_validate(staff),
        business_id=staff.business_id,
        business=BusinessProfileOut.model_validate(business),
    )


@router.get("/businesses/{business_id}/staff", response_model=list[StaffOut])
def list_staff(business_id: int, db: Session = Depends(get_db)):
    return list(
        db.scalars(
            select(StaffUser)
            .where(StaffUser.business_id == business_id)
            .order_by(StaffUser.role.asc(), StaffUser.full_name.asc())
        ).all()
    )


@router.post("/businesses/{business_id}/staff", response_model=StaffOut)
def create_staff(business_id: int, payload: StaffCreate, db: Session = Depends(get_db)):
    username = normalize_username(payload.username)
    if db.scalar(select(StaffUser.id).where(StaffUser.username == username)):
        raise HTTPException(status_code=409, detail="That username is already taken")

    staff = StaffUser(
        business_id=business_id,
        full_name=payload.full_name.strip(),
        username=username,
        role=payload.role,
        password_hash=hash_secret(payload.password) if payload.password else None,
        pin_hash=hash_secret(payload.pin) if payload.pin else None,
    )
    db.add(staff)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="That username is already taken")
    db.refresh(staff)
    return staff


@router.patch("/businesses/{business_id}/staff/{staff_id}", response_model=StaffOut)
def update_staff(
    business_id: int,
    staff_id: int,
    payload: StaffUpdate,
    db: Session = Depends(get_db),
):
    staff = db.scalar(
        select(StaffUser).where(
            StaffUser.id == staff_id, StaffUser.business_id == business_id
        )
    )
    if staff is None:
        raise HTTPException(status_code=404, detail="Staff member not found")

    data = payload.model_dump(exclude_unset=True)
    if "full_name" in data and data["full_name"]:
        staff.full_name = data["full_name"].strip()
    if "role" in data and data["role"]:
        staff.role = data["role"]
    if "is_active" in data and data["is_active"] is not None:
        staff.is_active = data["is_active"]
    if "password" in data:
        password = data.pop("password")
        staff.password_hash = hash_secret(password) if password else None
    if "pin" in data:
        pin = data.pop("pin")
        staff.pin_hash = hash_secret(pin) if pin else None

    # Guard against locking the shop out: the business must always retain at
    # least one active owner.
    db.flush()
    active_owners = db.scalar(
        select(func.count())
        .select_from(StaffUser)
        .where(
            StaffUser.business_id == business_id,
            StaffUser.role == ROLE_OWNER,
            StaffUser.is_active.is_(True),
        )
    )
    if not active_owners or active_owners < 1:
        db.rollback()
        raise HTTPException(
            status_code=400,
            detail="At least one active owner account is required.",
        )

    db.commit()
    db.refresh(staff)
    return staff


@router.get("/businesses/{business_id}/audit-logs", response_model=list[AuditLogOut])
def list_audit_logs(
    business_id: int,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
):
    return list(
        db.scalars(
            select(AuditLog)
            .where(AuditLog.business_id == business_id)
            .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
            .limit(limit)
            .offset(offset)
        ).all()
    )
