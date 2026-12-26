from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from ..audit import record_audit
from ..database import get_db
from ..models import Club, LiveMatch, Match, Member, TournamentTeam, Transaction
from ..schemas import MemberCreate, MemberOut, MemberUpdate
from ..security import require_club_access, require_club_admin
from ..services import recompute_member_stats

router = APIRouter(prefix="/clubs/{club_id}/members", tags=["members"])

VALID_LEVELS = {"", "A", "B", "C", "D"}
VALID_GENDERS = {"", "male", "female", "other"}


def _ensure_club(db: Session, club_id: int) -> None:
    if db.get(Club, club_id) is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy câu lạc bộ")


def _normalize_level(value: str | None) -> str:
    level = str(value or "").strip().upper()
    if level not in VALID_LEVELS:
        raise HTTPException(status_code=400, detail="Trình độ chỉ nhận A, B, C hoặc D")
    return level


def _normalize_gender(value: str | None) -> str:
    gender = str(value or "").strip().lower()
    if gender not in VALID_GENDERS:
        raise HTTPException(status_code=400, detail="Giới tính chỉ nhận male, female hoặc other")
    return gender


@router.get("", response_model=list[MemberOut])
def list_members(club_id: int, request: Request, db: Session = Depends(get_db)):
    _ensure_club(db, club_id)
    require_club_access(request, club_id, db)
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
        level=_normalize_level(payload.level),
        gender=_normalize_gender(payload.gender),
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
    if "level" in data and data["level"] is not None:
        member.level = _normalize_level(data["level"])
    if "gender" in data and data["gender"] is not None:
        member.gender = _normalize_gender(data["gender"])
    if "date_of_birth" in data:
        member.date_of_birth = data["date_of_birth"] or None
    if data.get("is_active") is not None:
        member.is_active = bool(data["is_active"])

    db.commit()
    db.refresh(member)
    return member


@router.delete("/{member_id}", status_code=204)
def delete_member(
    club_id: int,
    member_id: int,
    db: Session = Depends(get_db),
    admin: dict = Depends(require_club_admin),
):
    member = db.scalar(
        select(Member).where(Member.id == member_id, Member.club_id == club_id)
    )
    if member is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy thành viên")

    has_match_history = (
        db.scalar(
            select(Match.id)
            .where(
                or_(
                    Match.team1_player1_id == member_id,
                    Match.team1_player2_id == member_id,
                    Match.team2_player1_id == member_id,
                    Match.team2_player2_id == member_id,
                )
            )
            .limit(1)
        )
        is not None
    )
    has_tournament_history = (
        db.scalar(
            select(TournamentTeam.id)
            .where(
                or_(
                    TournamentTeam.player1_id == member_id,
                    TournamentTeam.player2_id == member_id,
                )
            )
            .limit(1)
        )
        is not None
    )
    has_live_history = (
        db.scalar(
            select(LiveMatch.id)
            .where(
                or_(
                    LiveMatch.team1_player1_id == member_id,
                    LiveMatch.team1_player2_id == member_id,
                    LiveMatch.team2_player1_id == member_id,
                    LiveMatch.team2_player2_id == member_id,
                )
            )
            .limit(1)
        )
        is not None
    )
    has_finance_history = (
        db.scalar(
            select(Transaction.id).where(Transaction.payer_member_id == member_id).limit(1)
        )
        is not None
    )
    if has_match_history or has_tournament_history or has_live_history or has_finance_history:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Thành viên '{member.name}' đã có lịch sử trận đấu, giải đấu hoặc giao dịch quỹ nên "
                "không thể xóa để bảo toàn dữ liệu. Hãy chuyển thành viên sang trạng thái 'Tạm nghỉ' "
                "để ẩn khỏi danh sách hoạt động nếu cần."
            ),
        )

    member_id_value = member.id
    member_name = member.name
    db.delete(member)
    record_audit(
        db,
        actor=str(admin.get("username") or "admin"),
        role="club_admin",
        action="club_delete_member",
        club_id=club_id,
        details=f"member_id={member_id_value}, name={member_name}",
    )
    db.commit()
    return Response(status_code=204)
