from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Club, Member, Tournament, TournamentGroup, TournamentMatch, TournamentTeam
from ..schemas import (
    TournamentCreate,
    TournamentGroupOut,
    TournamentMatchCreate,
    TournamentMatchOut,
    TournamentOut,
    TournamentPodiumUpdate,
    TournamentScoreUpdate,
    TournamentTeamCreate,
    TournamentTeamOut,
)
from ..security import require_club_admin, vietnam_today
from ..services import recompute_member_stats, recompute_tournament_team_stats
from ..tournament_scheduler import auto_generate_tournament_matches

router = APIRouter(tags=["tournaments"])


def _get_tournament(db: Session, tournament_id: int) -> Tournament:
    tournament = db.get(Tournament, tournament_id)
    if tournament is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy giải đấu")
    return tournament


def require_tournament_admin(
    tournament_id: int,
    request: Request,
    db: Session = Depends(get_db),
) -> dict:
    tournament = _get_tournament(db, tournament_id)
    return require_club_admin(request, tournament.club_id)


@router.get("/clubs/{club_id}/tournaments", response_model=list[TournamentOut])
def list_tournaments(club_id: int, db: Session = Depends(get_db)):
    return db.scalars(
        select(Tournament)
        .where(Tournament.club_id == club_id)
        .order_by(Tournament.id.desc())
    ).all()


@router.post("/clubs/{club_id}/tournaments", response_model=TournamentOut, status_code=201)
def create_tournament(
    club_id: int,
    payload: TournamentCreate,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_club_admin),
):
    if db.get(Club, club_id) is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy câu lạc bộ")
    if not payload.name or not payload.name.strip():
        raise HTTPException(status_code=400, detail="Tên giải đấu là bắt buộc")

    tournament = Tournament(
        club_id=club_id,
        name=payload.name.strip(),
        description=payload.description or "",
        sport=(payload.sport or "Cầu lông").strip(),
        format=payload.format or "group_stage_knockout",
        match_type=payload.match_type or "doubles",
        status="ongoing",
        prize_pool=payload.prize_pool or "Cúp vô địch + Tiền thưởng",
        start_date=payload.start_date or vietnam_today().isoformat(),
        end_date=payload.end_date or "",
        rules_note=payload.rules_note or "Thi đấu 1 trận quyết định (21 điểm).",
        champion_team="Chờ xác định",
        runner_up_team="Chờ xác định",
        third_place_team="Chờ xác định",
    )
    db.add(tournament)
    db.flush()

    group_count = max(1, min(int(payload.group_count or 2), 6))
    for index in range(group_count):
        db.add(
            TournamentGroup(
                tournament_id=tournament.id,
                name=f"Bảng {chr(ord('A') + index)}",
            )
        )

    db.commit()
    db.refresh(tournament)
    return tournament


@router.get("/tournaments/{tournament_id}")
def get_tournament_detail(tournament_id: int, db: Session = Depends(get_db)):
    tournament = _get_tournament(db, tournament_id)
    groups = db.scalars(
        select(TournamentGroup)
        .where(TournamentGroup.tournament_id == tournament_id)
        .order_by(TournamentGroup.id)
    ).all()
    teams = db.scalars(
        select(TournamentTeam)
        .where(TournamentTeam.tournament_id == tournament_id)
        .order_by(
            TournamentTeam.points.desc(),
            TournamentTeam.point_difference.desc(),
            TournamentTeam.matches_won.desc(),
            TournamentTeam.id,
        )
    ).all()
    matches = db.scalars(
        select(TournamentMatch)
        .where(TournamentMatch.tournament_id == tournament_id)
        .order_by(TournamentMatch.order_index, TournamentMatch.id)
    ).all()

    return {
        "tournament": TournamentOut.model_validate(tournament),
        "groups": [TournamentGroupOut.model_validate(group) for group in groups],
        "teams": [TournamentTeamOut.model_validate(team) for team in teams],
        "matches": [TournamentMatchOut.model_validate(match) for match in matches],
    }


def _resolve_team_player(
    db: Session,
    club_id: int,
    member_id: int | None,
    guest_name: str | None,
) -> tuple[int | None, str | None]:
    if member_id is None:
        name = (guest_name or "").strip()
        return None, name or None
    member = db.get(Member, member_id)
    if member is None or member.club_id != club_id:
        raise HTTPException(
            status_code=400,
            detail="Thành viên được chọn không thuộc câu lạc bộ của giải",
        )
    return member.id, None


@router.post("/tournaments/{tournament_id}/teams", response_model=TournamentTeamOut, status_code=201)
def add_tournament_team(
    tournament_id: int,
    payload: TournamentTeamCreate,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_tournament_admin),
):
    tournament = _get_tournament(db, tournament_id)
    if not payload.name or not payload.name.strip():
        raise HTTPException(status_code=400, detail="Tên đội/cặp đấu là bắt buộc")
    if payload.group_id is not None:
        group = db.get(TournamentGroup, payload.group_id)
        if group is None or group.tournament_id != tournament_id:
            raise HTTPException(status_code=400, detail="Bảng đấu không hợp lệ")

    player1_id, player1_name = _resolve_team_player(
        db, tournament.club_id, payload.player1_id, payload.player1_name
    )
    player2_id, player2_name = _resolve_team_player(
        db, tournament.club_id, payload.player2_id, payload.player2_name
    )
    if player1_id is not None and player1_id == player2_id:
        raise HTTPException(status_code=400, detail="Một VĐV không thể thi đấu ở cả hai vị trí")

    team = TournamentTeam(
        tournament_id=tournament_id,
        group_id=payload.group_id,
        name=payload.name.strip(),
        player1_id=player1_id,
        player2_id=player2_id,
        player1_name=player1_name,
        player2_name=player2_name,
        points=0,
        matches_played=0,
        matches_won=0,
        matches_lost=0,
        sets_won=0,
        sets_lost=0,
        point_difference=0,
        rank=0,
    )
    db.add(team)
    db.commit()
    db.refresh(team)
    return team


@router.post(
    "/tournaments/{tournament_id}/matches",
    response_model=TournamentMatchOut,
    status_code=201,
)
def add_tournament_match(
    tournament_id: int,
    payload: TournamentMatchCreate,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_tournament_admin),
):
    _get_tournament(db, tournament_id)
    if payload.group_id is not None:
        group = db.get(TournamentGroup, payload.group_id)
        if group is None or group.tournament_id != tournament_id:
            raise HTTPException(status_code=400, detail="Bảng đấu không hợp lệ")

    match = TournamentMatch(
        tournament_id=tournament_id,
        group_id=payload.group_id,
        stage=payload.stage or "group",
        round_name=payload.round_name or "Vòng bảng",
        team1_id=payload.team1_id,
        team2_id=payload.team2_id,
        score="Chưa đấu",
        status="pending",
        scheduled_at=payload.scheduled_at or "",
        order_index=int(payload.order_index or 0),
    )
    db.add(match)
    db.commit()
    db.refresh(match)
    return match


@router.post("/tournaments/{tournament_id}/auto-schedule")
def auto_schedule_tournament(
    tournament_id: int,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_tournament_admin),
):
    _get_tournament(db, tournament_id)
    result = auto_generate_tournament_matches(db, tournament_id)
    db.commit()
    return {"created": result.created, "message": result.message}


@router.put("/tournaments/{tournament_id}/matches/{match_id}", response_model=TournamentMatchOut)
def update_tournament_match_score(
    tournament_id: int,
    match_id: int,
    payload: TournamentScoreUpdate,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_tournament_admin),
):
    match = db.scalar(
        select(TournamentMatch).where(
            TournamentMatch.id == match_id,
            TournamentMatch.tournament_id == tournament_id,
        )
    )
    if match is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy trận đấu")

    match.score = payload.score
    match.winner_team_id = payload.winner_team_id
    match.status = "completed"

    tournament = _get_tournament(db, tournament_id)
    recompute_tournament_team_stats(db, tournament_id)
    recompute_member_stats(db, tournament.club_id)
    db.commit()
    db.refresh(match)
    return match


@router.put("/tournaments/{tournament_id}/podium", response_model=TournamentOut)
def update_tournament_podium(
    tournament_id: int,
    payload: TournamentPodiumUpdate,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_tournament_admin),
):
    tournament = _get_tournament(db, tournament_id)
    data = payload.model_dump(exclude_unset=True)

    for field in ("champion_team", "runner_up_team", "third_place_team"):
        if field in data and data[field] is not None:
            setattr(tournament, field, data[field])
    tournament.status = payload.status or "completed"

    db.commit()
    db.refresh(tournament)
    return tournament
