"""Append-only audit logging.

Audit rows are written in a separate DB session after the business transaction
has already committed, so audit failure can never roll back a bill, payment or
stock movement. Audit writes are best-effort: errors are swallowed after
rollback because the primary action must still succeed.
"""

from __future__ import annotations

from typing import Any

from .database import SessionLocal
from .models import AuditLog, StaffUser
from .security import RouteDecision


def record_audit(
    *,
    business_id: int | None,
    staff_id: int | None = None,
    actor_name: str | None = None,
    action: str,
    entity_type: str | None = None,
    entity_id: str | int | None = None,
    summary: str | None = None,
    details: dict[str, Any] | None = None,
    ip_address: str | None = None,
) -> None:
    db = SessionLocal()
    try:
        db.add(
            AuditLog(
                business_id=business_id,
                staff_id=staff_id,
                actor_name=(actor_name or None),
                action=action,
                entity_type=entity_type,
                entity_id=str(entity_id) if entity_id is not None else None,
                summary=summary,
                details=details,
                ip_address=ip_address,
            )
        )
        db.commit()
    except Exception:  # pragma: no cover - defensive; audit must not break POS
        db.rollback()
    finally:
        db.close()


def audit_business_request(
    *,
    staff: StaffUser,
    method: str,
    path: str,
    decision: RouteDecision,
    status_code: int,
    ip_address: str | None = None,
) -> None:
    """Write the standard audit entry for a successful /businesses mutation."""
    summary = f"{method} {path}"
    record_audit(
        business_id=staff.business_id,
        staff_id=staff.id,
        actor_name=staff.full_name,
        action=decision.action,
        entity_type=decision.entity_type,
        entity_id=decision.entity_id,
        summary=summary,
        details={"method": method, "path": path, "status": status_code},
        ip_address=ip_address,
    )
