from sqlalchemy.orm import Session

from .models import AuditLog


def record_audit(
    db: Session,
    *,
    actor: str,
    role: str,
    action: str,
    club_id: int | None = None,
    details: str | None = None,
) -> None:
    db.add(
        AuditLog(
            actor=actor or "unknown",
            role=role,
            action=action,
            club_id=club_id,
            details=details,
        )
    )
