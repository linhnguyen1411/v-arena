from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request
from sqlalchemy import delete as sa_delete, func, select
from sqlalchemy.orm import Session

from .. import hlcp, satellite
from ..audit import record_audit
from ..database import get_db
from ..models import Club, Match, Member, Transaction, utcnow
from ..schemas import MatchCreate, MatchListOut, MatchOut
from ..security import (
    format_thousands,
    require_club_access,
    require_club_admin,
    vietnam_today,
)

router = APIRouter(prefix="/clubs/{club_id}/matches", tags=["matches"])


def _get_club(db: Session, club_id: int) -> Club:
    club = db.get(Club, club_id)
    if club is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy câu lạc bộ")
    return club


def _member_in_club(db: Session, club_id: int, member_id: int | None) -> Member | None:
    if not member_id:
        return None
    member = db.get(Member, int(member_id))
    return member if member and member.club_id == club_id else None


def _update_member_stats(db: Session, club_id: int, player_ids: list[int | None], won: bool, fee: int) -> None:
    for player_id in player_ids:
        member = _member_in_club(db, club_id, player_id)
        if member is None:
            continue
        member.total_matches += 1
        if won:
            member.total_wins += 1
        else:
            member.total_losses += 1
            member.total_fund_contributed += fee


def _revert_member_stats(db: Session, club_id: int, player_ids: list[int | None], won: bool, fee: int) -> None:
    for player_id in player_ids:
        member = _member_in_club(db, club_id, player_id)
        if member is None:
            continue
        member.total_matches = max(0, member.total_matches - 1)
        if won:
            member.total_wins = max(0, member.total_wins - 1)
        else:
            member.total_losses = max(0, member.total_losses - 1)
            member.total_fund_contributed = max(0, member.total_fund_contributed - fee)


@router.get("", response_model=MatchListOut)
def list_matches(
    club_id: int,
    request: Request,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
):
    _get_club(db, club_id)
    require_club_access(request, club_id, db)
    total = int(
        db.scalar(select(func.count(Match.id)).where(Match.club_id == club_id)) or 0
    )
    all_matches = db.scalars(
        select(Match)
        .where(Match.club_id == club_id)
        .order_by(Match.played_at.desc(), Match.id.desc())
    ).all()
    incomplete_count = sum(1 for match in all_matches if match.missing_fund > 0)
    start = (page - 1) * page_size
    page_items = all_matches[start : start + page_size]
    return MatchListOut(
        items=[MatchOut.model_validate(item) for item in page_items],
        total=total,
        incomplete_count=incomplete_count,
        page=page,
        page_size=page_size,
    )


def create_club_match_record(
    db: Session,
    club: Club,
    payload: MatchCreate,
    *,
    recorded_by: str = "",
) -> Match:
    """Validate and persist a completed club match (stats + loss-fee transaction), without committing."""
    club_id = club.id
    match_type = payload.match_type
    if match_type not in ("singles", "doubles"):
        raise HTTPException(status_code=400, detail="Thể thức trận đấu không hợp lệ")
    if payload.winner_team not in (1, 2):
        raise HTTPException(status_code=400, detail="Vui lòng chọn đội thắng")
    if not payload.detail_score or not payload.detail_score.strip():
        raise HTTPException(status_code=400, detail="Vui lòng nhập tỉ số trận đấu")

    fee_per_player = (
        int(payload.loss_fee_per_player)
        if payload.loss_fee_per_player is not None and int(payload.loss_fee_per_player) >= 0
        else (club.default_loss_fee_per_player or 20000)
    )
    loser_count = 1 if match_type == "singles" else 2
    total_fund = loser_count * fee_per_player
    team1_name = payload.team1_name or "Đội 1"
    team2_name = payload.team2_name or "Đội 2"

    match = Match(
        club_id=club_id,
        match_type=match_type,
        status="completed",
        team1_player1_id=payload.team1_player1_id,
        team1_player2_id=payload.team1_player2_id if match_type == "doubles" else None,
        team1_name=team1_name,
        team2_player1_id=payload.team2_player1_id,
        team2_player2_id=payload.team2_player2_id if match_type == "doubles" else None,
        team2_name=team2_name,
        sets_team1=1 if payload.winner_team == 1 else 0,
        sets_team2=1 if payload.winner_team == 2 else 0,
        detail_score=payload.detail_score.strip(),
        winner_team=payload.winner_team,
        loss_fee_per_player=fee_per_player,
        total_fund_collected=total_fund,
        is_fund_paid=True,
        court_name=payload.court_name or "",
        note=payload.note or "",
        recorded_by=recorded_by,
        played_at=utcnow(),
    )
    db.add(match)
    db.flush()

    team1_ids = [payload.team1_player1_id, payload.team1_player2_id]
    team2_ids = [payload.team2_player1_id, payload.team2_player2_id]
    winning_ids, losing_ids = (team1_ids, team2_ids) if payload.winner_team == 1 else (team2_ids, team1_ids)

    _update_member_stats(db, club_id, winning_ids, won=True, fee=fee_per_player)
    _update_member_stats(db, club_id, losing_ids, won=False, fee=fee_per_player)

    if total_fund > 0:
        losing_team_name = team2_name if payload.winner_team == 1 else team1_name
        first_loser = next((player_id for player_id in losing_ids if player_id), None)
        db.add(
            Transaction(
                club_id=club_id,
                type="income_match_loss",
                category="income",
                amount=total_fund,
                description=(
                    f"Tiền phạt thua trận: {losing_team_name} "
                    f"({format_thousands(fee_per_player)}đ x {loser_count}) - Tỉ số: {payload.detail_score.strip()}"
                ),
                related_match_id=match.id,
                payer_member_id=first_loser,
                date=vietnam_today().isoformat(),
                recorded_by="Tự động",
            )
        )
    return match


def schedule_match_recorded_event(background_tasks: BackgroundTasks, club: Club, match: Match) -> None:
    if satellite.classify_club(club) != "real":
        return
    background_tasks.add_task(
        hlcp.send_event,
        "match_record",
        {
            "club_id": str(club.id),
            "sport": (club.sport or "Cầu lông").strip() or "Cầu lông",
            "result_side": "home_win" if match.winner_team == 1 else "away_win",
            "format": match.match_type,
        },
        object_type="match",
        object_id=str(match.id),
        occurred_at=match.played_at,
    )


@router.post("", response_model=MatchOut, status_code=201)
def create_match(
    club_id: int,
    payload: MatchCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_club_admin),
):
    club = _get_club(db, club_id)
    match = create_club_match_record(
        db, club, payload, recorded_by=_admin.get("username", "")
    )
    db.commit()
    db.refresh(match)
    schedule_match_recorded_event(background_tasks, club, match)
    return match


@router.delete("/{match_id}")
def delete_match(
    club_id: int,
    match_id: int,
    db: Session = Depends(get_db),
    admin: dict = Depends(require_club_admin),
):
    match = db.scalar(select(Match).where(Match.id == match_id, Match.club_id == club_id))
    if match is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy trận đấu")

    team1_ids = [match.team1_player1_id, match.team1_player2_id]
    team2_ids = [match.team2_player1_id, match.team2_player2_id]
    winning_ids, losing_ids = (
        (team1_ids, team2_ids) if match.winner_team == 1 else (team2_ids, team1_ids)
    )

    _revert_member_stats(db, club_id, winning_ids, won=True, fee=match.loss_fee_per_player)
    _revert_member_stats(db, club_id, losing_ids, won=False, fee=match.loss_fee_per_player)

    details = f"match_id={match.id}, {match.team1_name} vs {match.team2_name}, score={match.detail_score}"
    db.execute(sa_delete(Transaction).where(Transaction.related_match_id == match_id))
    db.delete(match)
    record_audit(
        db,
        actor=str(admin.get("username") or "admin"),
        role="club_admin",
        action="club_delete_match",
        club_id=club_id,
        details=details,
    )
    db.commit()
    return {"success": True, "message": "Đã xóa trận đấu"}
