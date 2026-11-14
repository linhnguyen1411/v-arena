from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import User
from ..schemas import AuthSync

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/sync")
def sync_user(payload: AuthSync, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.uid == payload.uid))
    if user is None:
        user = User(uid=payload.uid, email=payload.email, display_name=payload.display_name or None)
        db.add(user)
    else:
        user.email = payload.email
        if payload.display_name:
            user.display_name = payload.display_name
    db.commit()
    return {
        "id": user.id,
        "uid": user.uid,
        "email": user.email,
        "displayName": user.display_name,
        "role": user.role,
    }
