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


def _find_match(
    matches: list[TournamentMatch],
    stage: str,
    team1_id: int,
    team2_id: int,
) -> TournamentMatch | None:
    pair = tuple(sorted((team1_id, team2_id)))
    for match in matches:
        if match.stage != stage or not match.team1_id or not match.team2_id:
            continue
        if tuple(sorted((match.team1_id, match.team2_id))) == pair:
            return match
    return None


def _winner_id(matches: list[TournamentMatch], stage: str, team1_id: int, team2_id: int) -> int | None:
    match = _find_match(matches, stage, team1_id, team2_id)
    if match is None or match.status != "completed":
        return None
    return match.winner_team_id


def _schedule_bracket_rounds(
    db: Session,
    tournament_id: int,
    creator: _MatchCreator,
    participants: list[TournamentTeam | None],
    bracket_size: int,
) -> None:
    current: list[TournamentTeam | None] = list(participants)
    round_size = bracket_size
    while round_size >= 2:
        stage = _ROUND_STAGE[round_size]
        label = _ROUND_LABEL[round_size]
        base_order = _ROUND_ORDER[round_size]
        outcomes: list[TournamentTeam | None] = []
        for index in range(0, len(current), 2):
            team1 = current[index]
            team2 = current[index + 1]
            if team1 is not None and team2 is not None:
                round_name = label if round_size == 2 else f"{label} {index // 2 + 1}"
                creator.add(
                    db,
                    tournament_id,
                    stage,
                    round_name,
                    base_order + index // 2,
                    None,
                    team1.id,
                    team2.id,
                )
                db.flush()
                matches = _load_matches(db, tournament_id)
                winner_id = _winner_id(matches, stage, team1.id, team2.id)
                outcomes.append(None if winner_id is None else next(
                    (team for team in (team1, team2) if team.id == winner_id), None
                ))
            elif team1 is not None or team2 is not None:
                outcomes.append(team1 or team2)
            else:
                outcomes.append(None)
        current = outcomes
        round_size //= 2


def _schedule_group_stage_knockout(
    db: Session,
    tournament: Tournament,
    groups: list[TournamentGroup],
    teams: list[TournamentTeam],
    matches: list[TournamentMatch],
    creator: _MatchCreator,
) -> str | None:
    if not groups:
        return None
    if len(groups) not in (1, 2, 4):
        return "không hỗ trợ"

    standings = {group.id: _sorted_group_teams(teams, group.id) for group in groups}
    if any(len(rows) < 2 for rows in standings.values()):
        return "vòng bảng"

    # With a single group of exactly two teams both finalists are already known,
    # so the final can be created right away instead of waiting for the group game.
    if len(groups) == 1 and len(standings[groups[0].id]) == 2:
        table = standings[groups[0].id]
        _schedule_bracket_rounds(db, tournament.id, creator, [table[0], table[1]], 2)
        return "knockout"

    if any(not _group_is_complete(matches, group.id) for group in groups):
        return "vòng bảng"

    if len(groups) == 1:
        table = standings[groups[0].id]
        _schedule_bracket_rounds(db, tournament.id, creator, [table[0], table[1]], 2)
        return "knockout"

    if len(groups) == 2:
        group_a, group_b = groups
        table_a = standings[group_a.id]
        table_b = standings[group_b.id]
        participants = [table_a[0], table_b[1], table_b[0], table_a[1]]
        _schedule_bracket_rounds(db, tournament.id, creator, participants, 4)
        return "knockout"

    if len(groups) == 4:
        participants: list[TournamentTeam | None] = []
        for first_group, second_group in ((groups[0], groups[1]), (groups[2], groups[3])):
            first_table = standings[first_group.id]
            second_table = standings[second_group.id]
            participants.append(first_table[0])
            participants.append(second_table[1])
            participants.append(second_table[0])
            participants.append(first_table[1])
        _schedule_bracket_rounds(db, tournament.id, creator, participants, 8)
        return "knockout"

    return "không hỗ trợ"


def _schedule_knockout(
    db: Session,
    tournament: Tournament,
    teams: list[TournamentTeam],
    creator: _MatchCreator,
) -> str | None:
    ordered = sorted(teams, key=lambda team: team.id)
    count = len(ordered)
    if count < 2:
        return None
    if count > _MAX_KNOCKOUT_TEAMS:
        return "quá số đội"

    bracket_size = 2 if count <= 2 else 4 if count <= 4 else 8
    slots: list[TournamentTeam | None] = [
        ordered[seed - 1] if seed <= count else None
        for seed in _BRACKET_SEEDS[bracket_size]
    ]
    _schedule_bracket_rounds(db, tournament.id, creator, slots, bracket_size)
    return "knockout"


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
    matches = list(_load_matches(db, tournament_id))
    creator = _MatchCreator(matches)

    note: str | None = None
    if tournament.format == "knockout":
        note = _schedule_knockout(db, tournament, eligible_teams, creator)
    else:
        _schedule_group_stage(db, tournament, groups, eligible_teams, creator)
        if tournament.format == "group_stage_knockout":
            note = _schedule_group_stage_knockout(
                db, tournament, groups, eligible_teams, _load_matches(db, tournament_id), creator
            )

    db.flush()

    if creator.created > 0:
        message = f"Đã xếp {creator.created} trận đấu mới."
    else:
        message = "Không có trận mới để xếp."

    if pending_count:
        message += (
            f" Đã bỏ qua {pending_count} đội chờ bổ sung (chưa thể xếp lịch)."
        )

    if note == "vòng bảng":
        next_round = "tứ kết" if len(groups) == 4 else "bán kết"
        message += f" Nhập kết quả vòng bảng để hệ thống xếp {next_round}."
    elif note == "quá số đội":
        message += f" Sơ đồ hiện hỗ trợ tối đa {_MAX_KNOCKOUT_TEAMS} đội."
    elif note == "không hỗ trợ":
        message += (
            " Thể thức vòng loại trực tiếp hiện hỗ trợ 1, 2 hoặc 4 bảng; "
            "vui lòng điều chỉnh số bảng nếu muốn tự động xếp vòng loại trực tiếp."
        )
    elif creator.created == 0 and tournament.format == "knockout":
        message += " Hãy nhập kết quả vòng hiện tại để xếp vòng kế tiếp."

    return ScheduleResult(created=creator.created, message=message)
