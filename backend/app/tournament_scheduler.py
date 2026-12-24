from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import Tournament, TournamentGroup, TournamentMatch, TournamentTeam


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


def _load_matches(db: Session, tournament_id: int) -> list[TournamentMatch]:
    return db.scalars(
        select(TournamentMatch)
        .where(TournamentMatch.tournament_id == tournament_id)
        .order_by(TournamentMatch.order_index, TournamentMatch.id)
    ).all()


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
    ) -> bool:
        key = _pair_key(stage, group_id, team1_id, team2_id)
        if key is None or key in self.pairs:
            return False
        db.add(
            TournamentMatch(
                tournament_id=tournament_id,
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
                )
                order_index += 1


def _group_is_complete(matches: list[TournamentMatch], group_id: int) -> bool:
    relevant = [match for match in matches if match.group_id == group_id]
    if not relevant:
        return False
    return all(match.status == "completed" for match in relevant)


def _sorted_group_teams(teams: list[TournamentTeam], group_id: int) -> list[TournamentTeam]:
    return sorted(
        (
            team
            for team in teams
            if team.group_id == group_id and not getattr(team, "is_pending", False)
        ),
        key=lambda team: (-team.points, -team.point_difference, -team.matches_won, team.id),
    )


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
) -> tuple[TournamentMatch, bool]:
    existing = _slot_match(matches, stage, order_index)
    if existing is None:
        created = TournamentMatch(
            tournament_id=tournament_id,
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
    return created_count


def _group_stage_bracket_size(group_count: int) -> int | None:
    return {1: 2, 2: 4, 4: 8}.get(group_count)


def _group_stage_ready(groups, teams, matches) -> bool:
    for group in groups:
        if len(_sorted_group_teams(teams, group.id)) < 2:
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
) -> tuple[int, str | None]:
    if not groups:
        return 0, None
    bracket_size = _group_stage_bracket_size(len(groups))
    if bracket_size is None:
        return 0, "không hỗ trợ"

    standings = {group.id: _sorted_group_teams(teams, group.id) for group in groups}
    if not _group_stage_ready(groups, teams, matches):
        return 0, "vòng bảng"
    if not getattr(tournament, "auto_advance_knockout", True):
        return 0, "thủ công"

    participants = _group_stage_participants(groups, standings)
    created = _sync_bracket(
        db,
        tournament.id,
        matches,
        participants,
        bracket_size,
        create_placeholders=create_placeholders,
    )
    return created, "knockout"


def _sync_knockout(
    db: Session,
    tournament: Tournament,
    teams: list[TournamentTeam],
    matches: list[TournamentMatch],
    *,
    create_placeholders: bool = False,
) -> tuple[int, str | None]:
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
    )
    return created, "knockout"


def _finalize_tournament_status(
    tournament: Tournament,
    teams: list[TournamentTeam],
    matches: list[TournamentMatch],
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
    ):
        winner = team_map.get(final.winner_team_id)
        loser_id = final.team2_id if final.winner_team_id == final.team1_id else final.team1_id
        loser = team_map.get(loser_id)
        tournament.status = "completed"
        if winner is not None:
            tournament.champion_team = winner.name
        if loser is not None:
            tournament.runner_up_team = loser.name
        third_matches = sorted(
            (match for match in matches if match.stage == "third_place"),
            key=lambda match: (match.order_index, match.id),
        )
        for third_match in third_matches:
            if third_match.status == "completed" and third_match.winner_team_id:
                third = team_map.get(third_match.winner_team_id)
                if third is not None:
                    tournament.third_place_team = third.name
                break
    elif tournament.status == "completed":
        tournament.status = "ongoing"
        team_names = {team.name for team in teams}
        if tournament.champion_team in team_names:
            tournament.champion_team = "Chờ xác định"
        if tournament.runner_up_team in team_names:
            tournament.runner_up_team = "Chờ xác định"


def sync_tournament_progress(db: Session, tournament_id: int) -> Tournament | None:
    """Auto-advance knockout matches from results and update tournament status."""
    tournament = db.get(Tournament, tournament_id)
    if tournament is None:
        return None
    groups = list(
        db.scalars(
            select(TournamentGroup)
            .where(TournamentGroup.tournament_id == tournament_id)
            .order_by(TournamentGroup.id)
        ).all()
    )
    teams = list(
        db.scalars(
            select(TournamentTeam).where(TournamentTeam.tournament_id == tournament_id)
        ).all()
    )
    eligible_teams = [team for team in teams if not getattr(team, "is_pending", False)]
    matches = _load_matches(db, tournament_id)

    if tournament.format == "knockout":
        _sync_knockout(db, tournament, eligible_teams, matches)
    elif tournament.format == "group_stage_knockout":
        if getattr(tournament, "auto_advance_knockout", True):
            _sync_group_stage_knockout(db, tournament, groups, eligible_teams, matches)

    db.flush()
    matches = _load_matches(db, tournament_id)
    _finalize_tournament_status(tournament, teams, matches)
    db.flush()
    return tournament


def auto_generate_tournament_matches(db: Session, tournament_id: int) -> ScheduleResult:
    tournament = db.get(Tournament, tournament_id)
    if tournament is None:
        return ScheduleResult(created=0, message="Không tìm thấy giải đấu")

    groups = list(
        db.scalars(
            select(TournamentGroup)
            .where(TournamentGroup.tournament_id == tournament_id)
            .order_by(TournamentGroup.id)
        ).all()
    )
    teams = list(
        db.scalars(
            select(TournamentTeam).where(TournamentTeam.tournament_id == tournament_id)
        ).all()
    )
    eligible_teams = [team for team in teams if not getattr(team, "is_pending", False)]
    pending_count = len(teams) - len(eligible_teams)
    matches = _load_matches(db, tournament_id)
    creator = _MatchCreator(matches)

    note: str | None = None
    created_total = 0
    if tournament.format == "knockout":
        created_total, note = _sync_knockout(
            db, tournament, eligible_teams, matches, create_placeholders=True
        )
    else:
        _schedule_group_stage(db, tournament, groups, eligible_teams, creator)
        db.flush()
        created_total = creator.created
        if tournament.format == "group_stage_knockout":
            matches = _load_matches(db, tournament_id)
            bracket_size = _group_stage_bracket_size(len(groups)) if groups else None
            if groups and bracket_size is None:
                note = "không hỗ trợ"
            elif bracket_size is not None:
                auto_enabled = getattr(tournament, "auto_advance_knockout", True)
                if auto_enabled and _group_stage_ready(groups, eligible_teams, matches):
                    knockout_created, note = _sync_group_stage_knockout(
                        db,
                        tournament,
                        groups,
                        eligible_teams,
                        matches,
                        create_placeholders=True,
                    )
                    created_total += knockout_created
                else:
                    created_total += _ensure_bracket_skeleton(
                        db, tournament_id, matches, bracket_size
                    )
                    note = "vòng bảng" if auto_enabled else "thủ công"

    db.flush()

    if created_total > 0:
        message = f"Đã xếp {created_total} trận đấu mới."
    else:
        message = "Không có trận mới để xếp."

    if pending_count:
        message += (
            f" Đã bỏ qua {pending_count} đội chờ bổ sung (chưa thể xếp lịch)."
        )

    if note == "vòng bảng":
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
    elif created_total == 0 and tournament.format == "knockout" and note == "knockout":
        message += " Sơ đồ vòng loại trực tiếp đã có sẵn; hãy nhập kết quả để điền vòng kế tiếp."
    elif created_total == 0 and tournament.format == "knockout":
        message += " Hãy nhập kết quả vòng hiện tại để xếp vòng kế tiếp."

    return ScheduleResult(created=created_total, message=message)
