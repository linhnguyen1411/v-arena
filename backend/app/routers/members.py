from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Club, Member
from ..schemas import MemberCreate, MemberOut, MemberUpdate
from ..security import require_club_admin
from ..services import recompute_member_stats

router = APIRouter(prefix="/clubs/{club_id}/members", tags=["members"])


def _ensure_club(db: Session, club_id: int) -> None:
    if db.get(Club, club_id) is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy câu lạc bộ")


@router.get("", response_model=list[MemberOut])
def list_members(club_id: int, db: Session = Depends(get_db)):
    _ensure_club(db, club_id)
    recompute_member_stats(db, club_id)
    return db.scalars(
        select(Member)
        .where(Member.club_id == club_id)
        .order_by(Member.total_wins.desc(), Member.total_matches.desc(), Member.id.asc())
    ).all()


@router.post("", response_model=MemberOut, status_code=201)
def create_member(
    club_id: int,
    payload: MemberCreate,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_club_admin),
):
    _ensure_club(db, club_id)
    if not payload.name or not payload.name.strip():
        raise HTTPException(status_code=400, detail="Họ và tên thành viên là bắt buộc")

    member = Member(
        club_id=club_id,
        name=payload.name.strip(),
        nickname=payload.nickname or "",
        phone=payload.phone or "",
        date_of_birth=payload.date_of_birth or None,
        avatar_url=payload.avatar_url,
        skill_level=payload.skill_level or "intermediate",
        dominant_hand=payload.dominant_hand or "right",
        is_active=True,
    )
    db.add(member)
    db.commit()
    db.refresh(member)
    return member


@router.put("/{member_id}", response_model=MemberOut)
def update_member(
    club_id: int,
    member_id: int,
    payload: MemberUpdate,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_club_admin),
):
    member = db.scalar(
        select(Member).where(Member.id == member_id, Member.club_id == club_id)
    )
    if member is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy thành viên")

    data = payload.model_dump(exclude_unset=True)
    if "name" in data and data["name"] is not None:
        if not str(data["name"]).strip():
            raise HTTPException(status_code=400, detail="Họ và tên thành viên là bắt buộc")
        member.name = str(data["name"]).strip()
    for field in ("nickname", "phone", "avatar_url", "skill_level", "dominant_hand"):
        if field in data and data[field] is not None:
            setattr(member, field, data[field])
    if "date_of_birth" in data:
        member.date_of_birth = data["date_of_birth"] or None
    if data.get("is_active") is not None:
        member.is_active = bool(data["is_active"])

    db.commit()
    db.refresh(member)
    return member
