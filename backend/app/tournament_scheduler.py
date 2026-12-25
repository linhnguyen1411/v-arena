from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import LiveMatch, Tournament, TournamentGroup, TournamentMatch, TournamentTeam
from .services import sort_group_standings


@dataclass
class ScheduleResult:
    created: int
    message: str


_BRACKET_SEEDS = {
    2: [1, 2],
    4: [1, 4, 2, 3],
    8: [1, 8, 4, 5, 2, 7, 3, 6],
}
_ROUND_STAGE = {8: "quarter_final", 4: "semi_final", 2: "final"}
_ROUND_LABEL = {8: "Tứ Kết", 4: "Bán Kết", 2: "Chung Kết Vô Địch"}
_ROUND_ORDER = {8: 10, 4: 20, 2: 30}
_MAX_KNOCKOUT_TEAMS = 8


_THIRD_PLACE_ORDER = 25


def _load_matches(
    db: Session, tournament_id: int, category_id: int | None = None
) -> list[TournamentMatch]:
    stmt = select(TournamentMatch).where(TournamentMatch.tournament_id == tournament_id)
    if category_id is not None:
        stmt = stmt.where(TournamentMatch.category_id == category_id)
    return db.scalars(stmt.order_by(TournamentMatch.order_index, TournamentMatch.id)).all()


def _load_groups(
    db: Session, tournament_id: int, category_id: int | None = None
) -> list[TournamentGroup]:
    stmt = select(TournamentGroup).where(TournamentGroup.tournament_id == tournament_id)
    if category_id is not None:
        stmt = stmt.where(TournamentGroup.category_id == category_id)
    return list(db.scalars(stmt.order_by(TournamentGroup.id)).all())


def _load_teams(
    db: Session, tournament_id: int, category_id: int | None = None
) -> list[TournamentTeam]:
    stmt = select(TournamentTeam).where(TournamentTeam.tournament_id == tournament_id)
    if category_id is not None:
        stmt = stmt.where(TournamentTeam.category_id == category_id)
    return list(db.scalars(stmt).all())


def _pair_key(stage: str, group_id: int | None, team1: int | None, team2: int | None):
    if team1 is None or team2 is None:
        return None
    return (stage, group_id, tuple(sorted((team1, team2))))


class _MatchCreator:
    def __init__(self, matches: list[TournamentMatch]):
        self.pairs = set()
        for match in matches:
            key = _pair_key(match.stage, match.group_id, match.team1_id, match.team2_id)
            if key is not None:
                self.pairs.add(key)
        self.created = 0

    def add(
        self,
        db: Session,
        tournament_id: int,
        stage: str,
        round_name: str,
        order_index: int,
        group_id: int | None,
        team1_id: int,
        team2_id: int,
        category_id: int | None = None,
    ) -> bool:
        key = _pair_key(stage, group_id, team1_id, team2_id)
        if key is None or key in self.pairs:
            return False
        db.add(
            TournamentMatch(
                tournament_id=tournament_id,
                category_id=category_id,
                group_id=group_id,
                stage=stage,
                round_name=round_name,
                team1_id=team1_id,
                team2_id=team2_id,
                score="Chưa đấu",
                status="pending",
                scheduled_at="",
                order_index=order_index,
            )
        )
        self.pairs.add(key)
        self.created += 1
        return True


def _round_robin_rounds(team_ids: list[int]) -> list[list[tuple[int, int]]]:
    ids: list[int | None] = list(team_ids)
    if len(ids) < 2:
        return []
    if len(ids) % 2 == 1:
        ids.append(None)
    total = len(ids)
    rounds: list[list[tuple[int, int]]] = []
    for _ in range(total - 1):
        pairs: list[tuple[int, int]] = []
        for index in range(total // 2):
            first, second = ids[index], ids[total - 1 - index]
            if first is not None and second is not None:
                pairs.append((first, second))
        rounds.append(pairs)
        ids = [ids[0], ids[-1], *ids[1:-1]]
    return rounds


def _schedule_group_stage(
    db: Session,
    tournament: Tournament,
    groups: list[TournamentGroup],
    teams: list[TournamentTeam],
    creator: _MatchCreator,
    category_id: int | None = None,
) -> None:
    if groups:
        targets: list[tuple[int | None, str]] = [(group.id, group.name) for group in groups]
    else:
        targets = [(None, "Vòng tròn")]

    order_index = 1
    for group_id, label in targets:
        group_teams = sorted(
            (
                team
                for team in teams
                if team.group_id == group_id and not getattr(team, "is_pending", False)
            ),
            key=lambda team: team.id,
        )
        if len(group_teams) < 2:
            continue
        rounds = _round_robin_rounds([team.id for team in group_teams])
        for round_index, pairs in enumerate(rounds, start=1):
            for team1_id, team2_id in pairs:
                creator.add(
                    db,
                    tournament.id,
                    "group",
                    f"{label} - Lượt {round_index}",
                    order_index,
                    group_id,
                    team1_id,
                    team2_id,
                    category_id=category_id,
                )
                order_index += 1


def _group_is_complete(matches: list[TournamentMatch], group_id: int) -> bool:
    relevant = [match for match in matches if match.group_id == group_id]
    if not relevant:
        return False
    return all(match.status == "completed" for match in relevant)


def _sorted_group_teams(
    teams: list[TournamentTeam], group_id: int, matches: list[TournamentMatch]
) -> list[TournamentTeam]:
    eligible = [
        team
        for team in teams
        if team.group_id == group_id and not getattr(team, "is_pending", False)
    ]
    return sort_group_standings(eligible, matches)


def _slot_match(
    matches: list[TournamentMatch], stage: str, order_index: int
) -> TournamentMatch | None:
    for match in matches:
        if match.stage == stage and match.order_index == order_index:
            return match
    return None


def _clear_slot_match(match: TournamentMatch) -> None:
    if (
        match.team1_id is None
        and match.team2_id is None
        and match.status == "pending"
        and match.winner_team_id is None
    ):
        return
    match.team1_id = None
    match.team2_id = None
    match.score = "Chưa đấu"
    match.winner_team_id = None
    match.status = "pending"


def _ensure_slot_match(
    db: Session,
    tournament_id: int,
    matches: list[TournamentMatch],
    stage: str,
    round_name: str,
    order_index: int,
    team1_id: int | None,
    team2_id: int | None,
    category_id: int | None = None,
) -> tuple[TournamentMatch, bool]:
    existing = _slot_match(matches, stage, order_index)
    if existing is None:
        created = TournamentMatch(
            tournament_id=tournament_id,
            category_id=category_id,
            group_id=None,
            stage=stage,
            round_name=round_name,
            team1_id=team1_id,
            team2_id=team2_id,
            score="Chưa đấu",
            status="pending",
            scheduled_at="",
            order_index=order_index,
        )
        db.add(created)
        matches.append(created)
        return created, True

    if not existing.round_name:
        existing.round_name = round_name
    existing.group_id = None
    teams_changed = existing.team1_id != team1_id or existing.team2_id != team2_id
    if teams_changed:
        existing.team1_id = team1_id
        existing.team2_id = team2_id
        if (
            existing.status == "completed"
            or existing.winner_team_id is not None
            or existing.score != "Chưa đấu"
        ):
            existing.score = "Chưa đấu"
            existing.winner_team_id = None
            existing.status = "pending"
    return existing, False


def _ensure_bracket_skeleton(
    db: Session,
    tournament_id: int,
    matches: list[TournamentMatch],
    bracket_size: int,
    category_id: int | None = None,
) -> int:
    created_count = 0
    round_size = bracket_size
    while round_size >= 2:
        stage = _ROUND_STAGE[round_size]
        label = _ROUND_LABEL[round_size]
        base_order = _ROUND_ORDER[round_size]
        for slot in range(round_size // 2):
            order_index = base_order + slot
            if _slot_match(matches, stage, order_index) is not None:
                continue
            created = TournamentMatch(
                tournament_id=tournament_id,
                category_id=category_id,
                group_id=None,
                stage=stage,
                round_name=label if round_size == 2 else f"{label} {slot + 1}",
                team1_id=None,
                team2_id=None,
                score="Chưa đấu",
                status="pending",
                scheduled_at="",
                order_index=order_index,
            )
            db.add(created)
            matches.append(created)
            created_count += 1
        round_size //= 2
    return created_count


def _sync_bracket(
    db: Session,
    tournament_id: int,
    matches: list[TournamentMatch],
    participants: list[TournamentTeam | None],
    bracket_size: int,
    *,
    create_placeholders: bool = False,
    category_id: int | None = None,
    contest=None,
) -> int:
    """Create/update bracket matches slot-by-slot and propagate winners upward."""
    created_count = 0
    current: list[TournamentTeam | None] = list(participants)
    if len(current) < bracket_size:
        current.extend([None] * (bracket_size - len(current)))
    round_size = bracket_size
    is_first_round = True
    while round_size >= 2:
        stage = _ROUND_STAGE[round_size]
        label = _ROUND_LABEL[round_size]
        base_order = _ROUND_ORDER[round_size]
        outcomes: list[TournamentTeam | None] = []
        for slot in range(round_size // 2):
            index = slot * 2
            team1 = current[index] if index < len(current) else None
            team2 = current[index + 1] if index + 1 < len(current) else None
            order_index = base_order + slot
            if is_first_round and ((team1 is None) != (team2 is None)):
                existing = _slot_match(matches, stage, order_index)
                if existing is not None:
                    _clear_slot_match(existing)
                outcomes.append(team1 or team2)
                continue

            existing = _slot_match(matches, stage, order_index)
            team1_id = team1.id if team1 is not None else None
            team2_id = team2.id if team2 is not None else None
            round_name = label if round_size == 2 else f"{label} {slot + 1}"

            if team1 is not None and team2 is not None:
                match, was_created = _ensure_slot_match(
                    db,
                    tournament_id,
                    matches,
                    stage,
                    round_name,
                    order_index,
                    team1_id,
                    team2_id,
                    category_id=category_id,
                )
                if was_created:
                    created_count += 1
                db.flush()
                if (
                    match.status == "completed"
                    and match.winner_team_id in (team1_id, team2_id)
                ):
                    outcomes.append(team1 if match.winner_team_id == team1_id else team2)
                else:
                    outcomes.append(None)
            elif create_placeholders:
                match, was_created = _ensure_slot_match(
                    db,
                    tournament_id,
                    matches,
                    stage,
                    round_name,
                    order_index,
                    team1_id,
                    team2_id,
                    category_id=category_id,
                )
                if was_created:
                    created_count += 1
                db.flush()
                if (
                    match.status == "completed"
                    and match.winner_team_id is not None
                    and match.winner_team_id in (team1_id, team2_id)
                ):
                    outcomes.append(
                        team1 if match.winner_team_id == team1_id else team2
                    )
                else:
                    outcomes.append(None)
            elif existing is not None:
                if existing.team1_id != team1_id or existing.team2_id != team2_id:
                    _ensure_slot_match(
                        db,
                        tournament_id,
                        matches,
                        stage,
                        round_name,
                        order_index,
                        team1_id,
                        team2_id,
                        category_id=category_id,
                    )
                    db.flush()
                if (
                    existing.status == "completed"
                    and existing.winner_team_id is not None
                    and existing.winner_team_id in (team1_id, team2_id)
                ):
                    outcomes.append(
                        team1 if existing.winner_team_id == team1_id else team2
                    )
                else:
                    outcomes.append(None)
            else:
                outcomes.append(None)
        current = outcomes
        round_size //= 2
        is_first_round = False

    if (
        bracket_size >= 4
        and contest is not None
        and getattr(contest, "has_third_place_match", False)
    ):
        semi_matches = sorted(
            (match for match in matches if match.stage == "semi_final"),
            key=lambda match: (match.order_index, match.id),
        )
        team_by_id = {team.id: team for team in participants if team is not None}
        losers: list[TournamentTeam | None] = []
        for semi in semi_matches[:2]:
            if (
                semi.status == "completed"
                and semi.team1_id
                and semi.team2_id
                and semi.winner_team_id in (semi.team1_id, semi.team2_id)
            ):
                loser_id = (
                    semi.team2_id if semi.winner_team_id == semi.team1_id else semi.team1_id
                )
                losers.append(team_by_id.get(loser_id))
            else:
                losers.append(None)
        while len(losers) < 2:
            losers.append(None)
        if create_placeholders or any(loser is not None for loser in losers):
            match, was_created = _ensure_slot_match(
                db,
                tournament_id,
                matches,
                "third_place",
                "Tranh Hạng Ba",
                _THIRD_PLACE_ORDER,
                losers[0].id if losers[0] is not None else None,
                losers[1].id if losers[1] is not None else None,
                category_id=category_id,
            )
            if was_created:
                created_count += 1
    return created_count


def _group_stage_bracket_size(group_count: int) -> int | None:
    return {1: 2, 2: 4, 4: 8}.get(group_count)


def _group_stage_ready(groups, teams, matches) -> bool:
    for group in groups:
        if len(_sorted_group_teams(teams, group.id, matches)) < 2:
            return False
        if not _group_is_complete(matches, group.id):
            return False
    return True


def _group_stage_participants(
    groups: list[TournamentGroup],
    standings: dict[int, list[TournamentTeam]],
) -> list[TournamentTeam | None]:
    if len(groups) == 1:
        table = standings[groups[0].id]
        return [table[0], table[1]]
    if len(groups) == 2:
        group_a, group_b = groups
        table_a = standings[group_a.id]
        table_b = standings[group_b.id]
        return [table_a[0], table_b[1], table_b[0], table_a[1]]
    participants: list[TournamentTeam | None] = []
    for first_group, second_group in ((groups[0], groups[1]), (groups[2], groups[3])):
        first_table = standings[first_group.id]
        second_table = standings[second_group.id]
        participants.append(first_table[0])
        participants.append(second_table[1])
        participants.append(second_table[0])
        participants.append(first_table[1])
    return participants


def _sync_group_stage_knockout(
    db: Session,
    tournament: Tournament,
    groups: list[TournamentGroup],
    teams: list[TournamentTeam],
    matches: list[TournamentMatch],
    *,
    create_placeholders: bool = False,
    category_id: int | None = None,
    contest=None,
) -> tuple[int, str | None]:
    contest = contest or tournament
    if not groups:
        return 0, None
    bracket_size = _group_stage_bracket_size(len(groups))
    if bracket_size is None:
        return 0, "không hỗ trợ"

    standings = {group.id: _sorted_group_teams(teams, group.id, matches) for group in groups}
    if not _group_stage_ready(groups, teams, matches):
        return 0, "vòng bảng"
    if not getattr(contest, "auto_advance_knockout", True):
        return 0, "thủ công"

    participants = _group_stage_participants(groups, standings)
    created = _sync_bracket(
        db,
        tournament.id,
        matches,
        participants,
        bracket_size,
        create_placeholders=create_placeholders,
        category_id=category_id,
        contest=contest,
    )
    return created, "knockout"


def _sync_knockout(
    db: Session,
    tournament: Tournament,
    teams: list[TournamentTeam],
    matches: list[TournamentMatch],
    *,
    create_placeholders: bool = False,
    category_id: int | None = None,
    contest=None,
) -> tuple[int, str | None]:
    contest = contest or tournament
    ordered = sorted(teams, key=lambda team: team.id)
    count = len(ordered)
    if count < 2:
        return 0, None
    if count > _MAX_KNOCKOUT_TEAMS:
        return 0, "quá số đội"

    bracket_size = 2 if count <= 2 else 4 if count <= 4 else 8
    slots: list[TournamentTeam | None] = [
        ordered[seed - 1] if seed <= count else None
        for seed in _BRACKET_SEEDS[bracket_size]
    ]
    created = _sync_bracket(
        db,
        tournament.id,
        matches,
        slots,
        bracket_size,
        create_placeholders=create_placeholders,
        category_id=category_id,
        contest=contest,
    )
    return created, "knockout"


def _semifinal_losers(matches: list[TournamentMatch], team_map) -> list[TournamentTeam]:
    losers: list[TournamentTeam] = []
    semis = sorted(
        (match for match in matches if match.stage == "semi_final"),
        key=lambda match: (match.order_index, match.id),
    )
    for semi in semis[:2]:
        if (
            semi.status == "completed"
            and semi.winner_team_id in (semi.team1_id, semi.team2_id)
            and semi.team1_id
            and semi.team2_id
        ):
            loser_id = (
                semi.team2_id if semi.winner_team_id == semi.team1_id else semi.team1_id
            )
            loser = team_map.get(loser_id)
            if loser is not None:
                losers.append(loser)
    return losers


def _finalize_contest_status(
    contest,
    teams: list[TournamentTeam],
    matches: list[TournamentMatch],
    has_active_live: bool = False,
) -> None:
    finals = sorted(
        (match for match in matches if match.stage == "final"),
        key=lambda match: (match.order_index, match.id),
    )
    if not finals:
        return
    final = finals[0]
    team_map = {team.id: team for team in teams}

    if (
        final.status == "completed"
        and final.winner_team_id
        and final.team1_id
        and final.team2_id
        and not has_active_live
        and all(
            match.status == "completed"
            for match in matches
            if match.stage != "final"
        )
    ):
        winner = team_map.get(final.winner_team_id)
        loser_id = final.team2_id if final.winner_team_id == final.team1_id else final.team1_id
        loser = team_map.get(loser_id)
        contest.status = "completed"
        if winner is not None:
            contest.champion_team = winner.name
        if loser is not None:
            contest.runner_up_team = loser.name
        third_name: str | None = None
        if getattr(contest, "has_third_place_match", False):
            third_matches = sorted(
                (match for match in matches if match.stage == "third_place"),
                key=lambda match: (match.order_index, match.id),
            )
            for third_match in third_matches:
                if third_match.status == "completed" and third_match.winner_team_id:
                    third = team_map.get(third_match.winner_team_id)
                    if third is not None:
                        third_name = third.name
                    break
        if third_name is None:
            losers = _semifinal_losers(matches, team_map)
            if losers:
                third_name = "Đồng hạng ba: " + " & ".join(loser.name for loser in losers)
        if third_name is not None:
            contest.third_place_team = third_name
    elif contest.status == "completed":
        contest.status = "ongoing"
        team_names = {team.name for team in teams}
        if contest.champion_team in team_names:
            contest.champion_team = "Chờ xác định"
        if contest.runner_up_team in team_names:
            contest.runner_up_team = "Chờ xác định"
        if contest.third_place_team and (
            contest.third_place_team in team_names
            or contest.third_place_team.startswith("Đồng hạng ba")
        ):
            contest.third_place_team = "Chờ xác định"


def sync_tournament_progress(
    db: Session, tournament_id: int, category_id: int | None = None
) -> Tournament | None:
    """Auto-advance knockout matches from results and update tournament/category status."""
    from .models import TournamentCategory

    tournament = db.get(Tournament, tournament_id)
    if tournament is None:
        return None
    categories = list(
        db.scalars(
            select(TournamentCategory)
            .where(TournamentCategory.tournament_id == tournament_id)
            .order_by(TournamentCategory.order_index, TournamentCategory.id)
        ).all()
    )
    if category_id is not None:
        matched = next((c for c in categories if c.id == category_id), None)
        if matched is not None:
            targets = [(category_id, matched)]
        elif not categories:
            targets = [(None, tournament)]
        else:
            targets = []
    elif categories:
        targets = [(category.id, category) for category in categories]
    else:
        targets = [(None, tournament)]

    active_live_rows = list(
        db.scalars(
            select(LiveMatch).where(
                LiveMatch.tournament_id == tournament_id,
                LiveMatch.status == "live",
            )
        ).all()
    )
    active_live_match_ids = {
        row.tournament_match_id
        for row in active_live_rows
        if row.tournament_match_id is not None
    }
    has_unlinked_active_live = any(
        row.tournament_match_id is None for row in active_live_rows
    )

    for cid, contest in targets:
        groups = _load_groups(db, tournament_id, cid) if cid is not None else _load_groups(db, tournament_id)
        teams = _load_teams(db, tournament_id, cid) if cid is not None else _load_teams(db, tournament_id)
        eligible_teams = [team for team in teams if not getattr(team, "is_pending", False)]
        matches = _load_matches(db, tournament_id, cid) if cid is not None else _load_matches(db, tournament_id)

        if getattr(contest, "format", "group_stage_knockout") == "knockout":
            _sync_knockout(
                db,
                tournament,
                eligible_teams,
                matches,
                category_id=cid,
                contest=contest,
            )
        elif getattr(contest, "format", "group_stage_knockout") == "group_stage_knockout":
            if getattr(contest, "auto_advance_knockout", True):
                _sync_group_stage_knockout(
                    db,
                    tournament,
                    groups,
                    eligible_teams,
                    matches,
                    category_id=cid,
                    contest=contest,
                )

        db.flush()
        matches = _load_matches(db, tournament_id, cid) if cid is not None else _load_matches(db, tournament_id)
        has_active_live = has_unlinked_active_live or bool(
            {match.id for match in matches} & active_live_match_ids
        )
        _finalize_contest_status(contest, teams, matches, has_active_live=has_active_live)
        db.flush()

    if categories:
        primary = categories[0]
        tournament.champion_team = primary.champion_team
        tournament.runner_up_team = primary.runner_up_team
        tournament.third_place_team = primary.third_place_team
        all_completed = all(category.status == "completed" for category in categories)
        if all_completed and not active_live_rows:
            tournament.status = "completed"
        elif tournament.status == "completed":
            tournament.status = "ongoing"
    elif tournament.status == "completed" and active_live_rows:
        tournament.status = "ongoing"
    db.flush()
    return tournament


def _generate_for_contest(
    db: Session,
    tournament: Tournament,
    contest,
    category_id: int | None,
) -> tuple[int, str | None, int]:
    groups = _load_groups(db, tournament.id, category_id) if category_id is not None else _load_groups(db, tournament.id)
    teams = _load_teams(db, tournament.id, category_id) if category_id is not None else _load_teams(db, tournament.id)
    eligible_teams = [team for team in teams if not getattr(team, "is_pending", False)]
    pending_count = len(teams) - len(eligible_teams)
    matches = _load_matches(db, tournament.id, category_id) if category_id is not None else _load_matches(db, tournament.id)
    creator = _MatchCreator(matches)

    note: str | None = None
    created_total = 0
    if getattr(contest, "format", "group_stage_knockout") == "knockout":
        created_total, note = _sync_knockout(
            db,
            tournament,
            eligible_teams,
            matches,
            create_placeholders=True,
            category_id=category_id,
            contest=contest,
        )
    else:
        _schedule_group_stage(db, tournament, groups, eligible_teams, creator, category_id=category_id)
        db.flush()
        created_total = creator.created
        if getattr(contest, "format", "group_stage_knockout") == "group_stage_knockout":
            matches = _load_matches(db, tournament.id, category_id) if category_id is not None else _load_matches(db, tournament.id)
            bracket_size = _group_stage_bracket_size(len(groups)) if groups else None
            if groups and bracket_size is None:
                note = "không hỗ trợ"
            elif bracket_size is not None:
                auto_enabled = getattr(contest, "auto_advance_knockout", True)
                if auto_enabled and _group_stage_ready(groups, eligible_teams, matches):
                    knockout_created, note = _sync_group_stage_knockout(
                        db,
                        tournament,
                        groups,
                        eligible_teams,
                        matches,
                        create_placeholders=True,
                        category_id=category_id,
                        contest=contest,
                    )
                    created_total += knockout_created
                else:
                    created_total += _ensure_bracket_skeleton(
                        db,
                        tournament.id,
                        matches,
                        bracket_size,
                        category_id=category_id,
                    )
                    if bracket_size >= 4 and getattr(contest, "has_third_place_match", False):
                        _third, was_created = _ensure_slot_match(
                            db,
                            tournament.id,
                            matches,
                            "third_place",
                            "Tranh Hạng Ba",
                            _THIRD_PLACE_ORDER,
                            None,
                            None,
                            category_id=category_id,
                        )
                        if was_created:
                            created_total += 1
                    note = "vòng bảng" if auto_enabled else "thủ công"
    return created_total, note, pending_count


def auto_generate_tournament_matches(
    db: Session, tournament_id: int, category_id: int | None = None
) -> ScheduleResult:
    from .models import TournamentCategory

    tournament = db.get(Tournament, tournament_id)
    if tournament is None:
        return ScheduleResult(created=0, message="Không tìm thấy giải đấu")

    categories = list(
        db.scalars(
            select(TournamentCategory)
            .where(TournamentCategory.tournament_id == tournament_id)
            .order_by(TournamentCategory.order_index, TournamentCategory.id)
        ).all()
    )
    if category_id is not None:
        categories = [category for category in categories if category.id == category_id]
    if categories:
        targets = [(category.id, category, category.name) for category in categories]
    else:
        targets = [(None, tournament, "Nội dung chính")]

    created_total = 0
    messages: list[str] = []
    pending_total = 0
    last_format = getattr(tournament, "format", "group_stage_knockout")
    for cid, contest, label in targets:
        created, note, pending_count = _generate_for_contest(db, tournament, contest, cid)
        created_total += created
        pending_total += pending_count
        last_format = getattr(contest, "format", "group_stage_knockout")
        message = f"Đã xếp {created} trận đấu mới." if created > 0 else "Không có trận mới để xếp."
        if pending_count:
            message += f" Đã bỏ qua {pending_count} đội chờ bổ sung (chưa thể xếp lịch)."
        if note == "vòng bảng":
            groups = _load_groups(db, tournament_id, cid) if cid is not None else _load_groups(db, tournament_id)
            next_round = "tứ kết" if len(groups) == 4 else ("bán kết" if len(groups) == 2 else "chung kết")
            message += (
                f" Sơ đồ {next_round} đã được tạo sẵn đến trận chung kết; "
                "nhập kết quả vòng bảng để hệ thống điền đội."
            )
        elif note == "thủ công":
            message += (
                " Sơ đồ vòng loại trực tiếp đã được tạo sẵn đến trận chung kết; "
                "chế độ tự động xếp vòng sau đang tắt nên hãy tự xếp cặp."
            )
        elif note == "quá số đội":
            message += f" Sơ đồ hiện hỗ trợ tối đa {_MAX_KNOCKOUT_TEAMS} đội."
        elif note == "không hỗ trợ":
            message += (
                " Thể thức vòng loại trực tiếp hiện hỗ trợ 1, 2 hoặc 4 bảng; "
                "vui lòng điều chỉnh số bảng nếu muốn tự động xếp vòng loại trực tiếp."
            )
        elif created == 0 and last_format == "knockout" and note == "knockout":
            message += " Sơ đồ vòng loại trực tiếp đã có sẵn; hãy nhập kết quả để điền vòng kế tiếp."
        elif created == 0 and last_format == "knockout":
            message += " Hãy nhập kết quả vòng hiện tại để xếp vòng kế tiếp."
        if len(targets) > 1:
            message = f"[{label}] {message}"
        messages.append(message)

    db.flush()
    return ScheduleResult(created=created_total, message=" ".join(messages))
