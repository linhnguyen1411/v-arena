from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import config
from ..database import get_db
from ..models import (
    Club,
    Match,
    Member,
    Tournament,
    TournamentCategory,
    TournamentMatch,
    TournamentTeam,
)
from ..schemas import PublicStatsOut, PublicUpcomingTournamentOut
from ..security import vietnam_today
from ..tournament_scheduler import _MAX_KNOCKOUT_TEAMS

router = APIRouter(prefix="/public", tags=["public"])


def _parse_date(value: str | None) -> date | None:
    if not value or not str(value).strip():
        return None
    try:
        return date.fromisoformat(str(value).strip())
    except ValueError:
        return None


@router.get("/stats", response_model=PublicStatsOut)
def public_stats(db: Session = Depends(get_db)):
    """Aggregate numbers sourced from the database for the landing page."""
    club_count = int(db.scalar(select(func.count(Club.id))) or 0)
    member_count = int(db.scalar(select(func.count(Member.id))) or 0)
    match_count = int(db.scalar(select(func.count(Match.id))) or 0)
    tournament_count = int(db.scalar(select(func.count(Tournament.id))) or 0)
    total_fund = int(db.scalar(select(func.coalesce(func.sum(Match.total_fund_collected), 0))) or 0)
    demo_club_count = int(
        db.scalar(select(func.count(Club.id)).where(Club.data_class == "demo")) or 0
    )
    return PublicStatsOut(
        club_count=club_count,
        member_count=member_count,
        match_count=match_count,
        tournament_count=tournament_count,
        total_fund_collected=total_fund,
        demo_club_count=demo_club_count,
    )


@router.get("/upcoming-tournaments", response_model=list[PublicUpcomingTournamentOut])
def public_upcoming_tournaments(
    db: Session = Depends(get_db),
    limit: int = Query(default=6, ge=1, le=12),
):
    """Public upcoming/ongoing tournaments from public real clubs for the landing page."""
    today = vietnam_today()
    rows = db.execute(
        select(Tournament, Club)
        .join(Club, Club.id == Tournament.club_id)
        .where(
            Club.is_public.is_(True),
            Club.data_class == "real",
            Tournament.status.in_(("scheduled", "ongoing")),
        )
    ).all()

    candidates: list[tuple[str, date | None, Tournament, Club]] = []
    for tournament, club in rows:
        effective = tournament.status or "ongoing"
        start = _parse_date(tournament.start_date)
        end = _parse_date(tournament.end_date)
        if effective == "ongoing" and start is not None and start > today:
            effective = "scheduled"
        if effective not in ("scheduled", "ongoing"):
            continue
        if effective == "scheduled":
            if end is not None and end < today:
                continue
            if end is None and start is not None and start < today:
                continue
        candidates.append((effective, start, tournament, club))

    candidates.sort(
        key=lambda item: (
            0 if item[0] == "ongoing" else 1,
            item[1].toordinal() if item[1] is not None else 10**9,
            item[2].id,
        )
    )
    selected = candidates[:limit]
    ids = [tournament.id for _, _, tournament, _ in selected]

    category_map: dict[int, list[str]] = {tid: [] for tid in ids}
    team_counts: dict[int, int] = {}
    match_counts: dict[int, int] = {}
    completed_counts: dict[int, int] = {}
    if ids:
        for category in db.scalars(
            select(TournamentCategory)
            .where(TournamentCategory.tournament_id.in_(ids))
            .order_by(TournamentCategory.order_index, TournamentCategory.id)
        ).all():
            category_map.setdefault(category.tournament_id, []).append(category.name)
        team_counts = {
            tid: int(count)
            for tid, count in db.execute(
                select(TournamentTeam.tournament_id, func.count(TournamentTeam.id))
                .where(TournamentTeam.tournament_id.in_(ids))
                .group_by(TournamentTeam.tournament_id)
            ).all()
        }
        match_counts = {
            tid: int(count)
            for tid, count in db.execute(
                select(TournamentMatch.tournament_id, func.count(TournamentMatch.id))
                .where(TournamentMatch.tournament_id.in_(ids))
                .group_by(TournamentMatch.tournament_id)
            ).all()
        }
        completed_counts = {
            tid: int(count)
            for tid, count in db.execute(
                select(TournamentMatch.tournament_id, func.count(TournamentMatch.id))
                .where(
                    TournamentMatch.tournament_id.in_(ids),
                    TournamentMatch.status == "completed",
                )
                .group_by(TournamentMatch.tournament_id)
            ).all()
        }

    return [
        PublicUpcomingTournamentOut(
            id=tournament.id,
            name=tournament.name,
            description=(tournament.description or "").strip() or None,
            sport=tournament.sport or "Cầu lông",
            status=effective,
            start_date=tournament.start_date or None,
            end_date=tournament.end_date or None,
            background_url=tournament.background_url or None,
            club_id=club.id,
            club_name=club.name,
            club_slug=club.slug,
            club_location=club.location,
            club_region=club.region or "",
            club_logo_url=club.logo_url,
            categories=category_map.get(tournament.id, []),
            team_count=team_counts.get(tournament.id, 0),
            match_count=match_counts.get(tournament.id, 0),
            completed_match_count=completed_counts.get(tournament.id, 0),
        )
        for effective, _, tournament, club in selected
    ]


@router.get("/config")
def public_config():
    return {
        "maxTournamentGroups": config.MAX_TOURNAMENT_GROUPS,
        "maxKnockoutTeams": _MAX_KNOCKOUT_TEAMS,
        "googleClientId": config.GOOGLE_CLIENT_ID,
        "googleEnabled": bool(config.GOOGLE_CLIENT_ID),
    }
