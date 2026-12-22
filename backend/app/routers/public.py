from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import config
from ..database import get_db
from ..models import Club, Match, Member, Tournament
from ..schemas import PublicStatsOut
from ..tournament_scheduler import _MAX_KNOCKOUT_TEAMS

router = APIRouter(prefix="/public", tags=["public"])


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


@router.get("/config")
def public_config():
    return {
        "maxTournamentGroups": config.MAX_TOURNAMENT_GROUPS,
        "maxKnockoutTeams": _MAX_KNOCKOUT_TEAMS,
        "googleClientId": config.GOOGLE_CLIENT_ID,
        "googleEnabled": bool(config.GOOGLE_CLIENT_ID),
    }
