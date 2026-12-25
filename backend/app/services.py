import math
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import Match, Member, Tournament, TournamentMatch, TournamentTeam, Transaction
from .schemas import FundReportOut, FundSummary, MemberOut, PeriodStat


def _parse_ymd(value: str) -> date | None:
    try:
        return date.fromisoformat(value[:10])
    except (ValueError, TypeError):
        return None


def _js_day_of_week(value: date) -> int:
    # JS getUTCDay: Sunday = 0 ... Saturday = 6
    return (value.weekday() + 1) % 7


def period_keys(date_str: str) -> dict[str, str]:
    parsed = _parse_ymd(date_str)
    if parsed is None:
        return {"weekly": "Không rõ", "monthly": "Không rõ", "quarterly": "Không rõ", "yearly": "Không rõ"}

    one_jan = date(parsed.year, 1, 1)
    days_since_jan = (parsed - one_jan).days
    week_number = math.ceil((_js_day_of_week(one_jan) + 1 + days_since_jan) / 7)
    return {
        "weekly": f"Tuần {week_number}/{parsed.year}",
        "monthly": f"T{parsed.month}/{parsed.year}",
        "quarterly": f"Quý {(parsed.month - 1) // 3 + 1}/{parsed.year}",
        "yearly": f"Năm {parsed.year}",
    }


def compute_fund_report(db: Session, club_id: int) -> FundReportOut:
    recompute_member_stats(db, club_id)
    transactions = db.scalars(
        select(Transaction)
        .where(Transaction.club_id == club_id)
        .order_by(Transaction.date.desc(), Transaction.id.desc())
    ).all()

    totals = {
        "total_income": 0,
        "total_expense": 0,
        "match_loss_fund_income": 0,
        "membership_income": 0,
        "sponsor_income": 0,
        "court_expense": 0,
        "shuttle_expense": 0,
        "drink_expense": 0,
        "other_expense": 0,
    }
    weekly: dict[str, PeriodStat] = {}
    monthly: dict[str, PeriodStat] = {}
    quarterly: dict[str, PeriodStat] = {}
    yearly: dict[str, PeriodStat] = {}

    for tx in transactions:
        keys = period_keys(tx.date)
        for bucket, key in (
            (weekly, keys["weekly"]),
            (monthly, keys["monthly"]),
            (quarterly, keys["quarterly"]),
            (yearly, keys["yearly"]),
        ):
            bucket.setdefault(key, PeriodStat())

        if tx.category == "income":
            totals["total_income"] += tx.amount
            for bucket, key in (
                (weekly, keys["weekly"]),
                (monthly, keys["monthly"]),
                (quarterly, keys["quarterly"]),
                (yearly, keys["yearly"]),
            ):
                bucket[key].income += tx.amount

            if tx.type == "income_match_loss":
                totals["match_loss_fund_income"] += tx.amount
            elif tx.type == "income_membership":
                totals["membership_income"] += tx.amount
            else:
                totals["sponsor_income"] += tx.amount
        else:
            totals["total_expense"] += tx.amount
            for bucket, key in (
                (weekly, keys["weekly"]),
                (monthly, keys["monthly"]),
                (quarterly, keys["quarterly"]),
                (yearly, keys["yearly"]),
            ):
                bucket[key].expense += tx.amount

            if tx.type == "expense_court":
                totals["court_expense"] += tx.amount
            elif tx.type == "expense_shuttlecock":
                totals["shuttle_expense"] += tx.amount
            elif tx.type == "expense_drinks":
                totals["drink_expense"] += tx.amount
            else:
                totals["other_expense"] += tx.amount

    top_champions = db.scalars(
        select(Member)
        .where(Member.club_id == club_id, Member.is_active.is_(True))
        .order_by(Member.total_wins.desc(), Member.total_matches.asc(), Member.id.asc())
        .limit(5)
    ).all()
    top_contributors = db.scalars(
        select(Member)
        .where(Member.club_id == club_id, Member.is_active.is_(True))
        .order_by(Member.total_fund_contributed.desc(), Member.id.asc())
        .limit(5)
    ).all()

    return FundReportOut(
        summary=FundSummary(
            current_balance=totals["total_income"] - totals["total_expense"],
            total_income=totals["total_income"],
            total_expense=totals["total_expense"],
            match_loss_fund_income=totals["match_loss_fund_income"],
            membership_income=totals["membership_income"],
            sponsor_income=totals["sponsor_income"],
            court_expense=totals["court_expense"],
            shuttle_expense=totals["shuttle_expense"],
            drink_expense=totals["drink_expense"],
            other_expense=totals["other_expense"],
        ),
        weekly_stats=weekly,
        monthly_stats=monthly,
        quarterly_stats=quarterly,
        yearly_stats=yearly,
        top_champions=[MemberOut.model_validate(member) for member in top_champions],
        top_fund_contributors=[MemberOut.model_validate(member) for member in top_contributors],
        transactions=transactions,
    )


def score_point_difference(score: str | None) -> int | None:
    if not score:
        return None
    total = 0
    found = False
    for set_score in score.split(","):
        parts = set_score.strip().split("-")
        if len(parts) != 2:
            continue
        try:
            total += int(parts[0]) - int(parts[1])
            found = True
        except ValueError:
            continue
    return total if found else None


def recompute_member_stats(db: Session, club_id: int) -> None:
    """Rebuild every member's match counters from club matches and completed tournament matches."""
    members = db.scalars(select(Member).where(Member.club_id == club_id)).all()
    by_id = {member.id: member for member in members}
    for member in members:
        member.total_matches = 0
        member.total_wins = 0
        member.total_losses = 0
        member.total_fund_contributed = 0

    def apply(player_ids: list[int | None], won: bool, fund_fee: int) -> None:
        for player_id in player_ids:
            if not player_id:
                continue
            member = by_id.get(int(player_id))
            if member is None:
                continue
            member.total_matches += 1
            if won:
                member.total_wins += 1
            else:
                member.total_losses += 1
                member.total_fund_contributed += fund_fee

    for match in db.scalars(select(Match).where(Match.club_id == club_id)).all():
        team1 = [match.team1_player1_id, match.team1_player2_id]
        team2 = [match.team2_player1_id, match.team2_player2_id]
        if match.winner_team == 1:
            winners, losers = team1, team2
        elif match.winner_team == 2:
            winners, losers = team2, team1
        else:
            continue
        fee = int(match.loss_fee_per_player or 0)
        apply(winners, True, 0)
        apply(losers, False, fee)

    tournament_teams = db.scalars(
        select(TournamentTeam)
        .join(Tournament, Tournament.id == TournamentTeam.tournament_id)
        .where(Tournament.club_id == club_id)
    ).all()
    if tournament_teams:
        team_map = {team.id: team for team in tournament_teams}
        tournament_ids = {team.tournament_id for team in tournament_teams}
        completed = db.scalars(
            select(TournamentMatch).where(
                TournamentMatch.tournament_id.in_(tournament_ids),
                TournamentMatch.status == "completed",
            )
        ).all()
        for match in completed:
            team1 = team_map.get(match.team1_id) if match.team1_id else None
            team2 = team_map.get(match.team2_id) if match.team2_id else None
            if match.winner_team_id == match.team1_id:
                winners, losers = team1, team2
            elif match.winner_team_id == match.team2_id:
                winners, losers = team2, team1
            else:
                continue
            if winners is None or losers is None:
                continue
            apply([winners.player1_id, winners.player2_id], True, 0)
            apply([losers.player1_id, losers.player2_id], False, 0)

    db.flush()


def _order_tied_teams(
    tied: list[TournamentTeam], matches: list[TournamentMatch]
) -> list[TournamentTeam]:
    tied_ids = {team.id for team in tied}
    h2h_points = {team.id: 0 for team in tied}
    h2h_diff = {team.id: 0 for team in tied}
    for match in matches:
        if match.status != "completed" or match.stage != "group":
            continue
        if match.team1_id not in tied_ids or match.team2_id not in tied_ids:
            continue
        if match.winner_team_id not in tied_ids:
            continue
        h2h_points[match.winner_team_id] += 3
        diff = score_point_difference(match.score)
        if diff is not None:
            h2h_diff[match.team1_id] += diff
            h2h_diff[match.team2_id] -= diff
    return sorted(
        tied,
        key=lambda team: (-h2h_points[team.id], -h2h_diff[team.id], team.id),
    )


def sort_group_standings(
    teams: list[TournamentTeam], matches: list[TournamentMatch]
) -> list[TournamentTeam]:
    """Rank by match points, then point difference, then head-to-head among tied teams."""
    ordered = sorted(
        teams,
        key=lambda team: (-team.points, -(team.point_difference or 0)),
    )
    result: list[TournamentTeam] = []
    index = 0
    while index < len(ordered):
        end = index + 1
        while (
            end < len(ordered)
            and ordered[end].points == ordered[index].points
            and (ordered[end].point_difference or 0) == (ordered[index].point_difference or 0)
        ):
            end += 1
        cluster = ordered[index:end]
        result.extend(_order_tied_teams(cluster, matches) if len(cluster) > 1 else cluster)
        index = end
    return result


def recompute_tournament_team_stats(db: Session, tournament_id: int) -> None:
    db.flush()
    teams = db.scalars(
        select(TournamentTeam).where(TournamentTeam.tournament_id == tournament_id)
    ).all()
    by_id = {team.id: team for team in teams}

    for team in teams:
        team.points = 0
        team.matches_played = 0
        team.matches_won = 0
        team.matches_lost = 0
        team.sets_won = 0
        team.sets_lost = 0
        team.point_difference = 0
        team.rank = 0

    matches = db.scalars(
        select(TournamentMatch).where(
            TournamentMatch.tournament_id == tournament_id,
            TournamentMatch.stage == "group",
            TournamentMatch.status == "completed",
        )
    ).all()

    for match in matches:
        if not match.team1_id or not match.team2_id or not match.winner_team_id:
            continue
        team1 = by_id.get(match.team1_id)
        team2 = by_id.get(match.team2_id)
        if not team1 or not team2:
            continue

        team1.matches_played += 1
        team2.matches_played += 1

        if match.winner_team_id == team1.id:
            winner, loser = team1, team2
        elif match.winner_team_id == team2.id:
            winner, loser = team2, team1
        else:
            continue

        winner.matches_won += 1
        loser.matches_lost += 1
        winner.points += 3

        diff = score_point_difference(match.score)
        if diff is not None:
            # diff = điểm đội 1 - điểm đội 2 (cộng qua các ván)
            team1.point_difference += diff
            team2.point_difference -= diff

    buckets: dict[tuple[int | None, int | None], list[TournamentTeam]] = {}
    for team in teams:
        buckets.setdefault((team.category_id, team.group_id), []).append(team)
    for bucket in buckets.values():
        for index, team in enumerate(sort_group_standings(bucket, matches), start=1):
            team.rank = index

    db.flush()
