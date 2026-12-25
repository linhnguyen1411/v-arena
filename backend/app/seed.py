from __future__ import annotations

import argparse
import calendar
import os
import random
from datetime import date, datetime, timedelta, timezone
from itertools import combinations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .database import Base, SessionLocal, engine
from .models import (
    Club,
    Match,
    Member,
    Tournament,
    TournamentGroup,
    TournamentMatch,
    TournamentTeam,
    Transaction,
)
from .security import format_thousands, hash_password, vietnam_date_str, vietnam_today
from .services import recompute_tournament_team_stats, sort_group_standings

SKILL_RATING = {"beginner": 1, "intermediate": 2, "advanced": 3, "pro": 4}
MEMBER_SEED = 20261113


def _seed_passwords() -> tuple[str, str]:
    admin_password = os.getenv("VARENA_DEMO_ADMIN_PASSWORD", "")
    view_password = os.getenv("VARENA_DEMO_VIEW_PASSWORD", "")
    if not admin_password or not view_password:
        raise RuntimeError(
            "Seed dữ liệu demo cần đặt biến môi trường VARENA_DEMO_ADMIN_PASSWORD và "
            "VARENA_DEMO_VIEW_PASSWORD. Không có mật khẩu mặc định nào được mang trong mã nguồn."
        )
    if admin_password == view_password:
        raise RuntimeError("VARENA_DEMO_ADMIN_PASSWORD và VARENA_DEMO_VIEW_PASSWORD phải khác nhau.")
    return admin_password, view_password


def _team_label(members: list[Member]) -> str:
    return " / ".join((member.nickname or member.name.split()[-1]) for member in members)


def _pick_winner(rng: random.Random, team1: list[Member], team2: list[Member]) -> int:
    avg1 = sum(SKILL_RATING.get(member.skill_level, 2) for member in team1) / len(team1)
    avg2 = sum(SKILL_RATING.get(member.skill_level, 2) for member in team2) / len(team2)
    probability = min(0.85, max(0.15, 0.5 + (avg1 - avg2) * 0.12))
    return 1 if rng.random() < probability else 2


def _score_for(rng: random.Random, winner_side: int) -> str:
    roll = rng.random()
    if roll < 0.08:
        winner_score, loser_score = 22, 20
    elif roll < 0.15:
        winner_score, loser_score = 23, 21
    else:
        winner_score, loser_score = 21, rng.choice([13, 14, 15, 16, 17, 18, 19, 19, 18])
    if winner_side == 1:
        return f"{winner_score}-{loser_score}"
    return f"{loser_score}-{winner_score}"


def _club(
    db: Session,
    *,
    name: str,
    slug: str,
    description: str,
    location: str,
    phone: str,
    admin_username: str,
    admin_password: str,
    view_password: str,
    fee: int,
    created_days_ago: int,
) -> Club:
    club = Club(
        name=name,
        slug=slug,
        description=description,
        location=location,
        phone=phone,
        logo_url=None,
        default_loss_fee_per_player=fee,
        currency="VND",
        admin_username=admin_username,
        admin_password_hash=hash_password(admin_password),
        view_password_hash=hash_password(view_password),
        data_class="demo",
        created_at=datetime.now(timezone.utc) - timedelta(days=created_days_ago),
    )
    db.add(club)
    db.flush()
    return club


def _members(db: Session, club: Club, rows: list[tuple[str, str, str, str, str]]) -> list[Member]:
    created = []
    for name, nickname, phone, skill, hand in rows:
        member = Member(
            club_id=club.id,
            name=name,
            nickname=nickname,
            phone=phone,
            skill_level=skill,
            dominant_hand=hand,
            is_active=True,
            created_at=club.created_at + timedelta(days=2),
        )
        db.add(member)
        created.append(member)
    db.flush()
    return created


def _add_transaction(
    db: Session,
    club: Club,
    *,
    tx_type: str,
    category: str,
    amount: int,
    description: str,
    date_str: str,
    related_match_id: int | None = None,
    payer_member_id: int | None = None,
    recorded_by: str = "Admin CLB",
) -> Transaction:
    tx = Transaction(
        club_id=club.id,
        type=tx_type,
        category=category,
        amount=amount,
        description=description,
        related_match_id=related_match_id,
        payer_member_id=payer_member_id,
        date=date_str,
        recorded_by=recorded_by,
    )
    db.add(tx)
    return tx


def _quick_match(
    db: Session,
    club: Club,
    members: list[Member],
    rng: random.Random,
    played_at: datetime,
    match_type: str | None = None,
) -> Match:
    match_type = match_type or ("doubles" if rng.random() < 0.65 else "singles")
    team_size = 2 if match_type == "doubles" else 1
    picked = rng.sample(members, team_size * 2)
    team1 = picked[:team_size]
    team2 = picked[team_size:]

    winner_team = _pick_winner(rng, team1, team2)
    detail_score = _score_for(rng, winner_team)
    fee = club.default_loss_fee_per_player
    loser_count = team_size
    total_fund = loser_count * fee
    team1_name = _team_label(team1)
    team2_name = _team_label(team2)

    match = Match(
        club_id=club.id,
        match_type=match_type,
        status="completed",
        team1_player1_id=team1[0].id,
        team1_player2_id=team1[1].id if team_size == 2 else None,
        team1_name=team1_name,
        team2_player1_id=team2[0].id,
        team2_player2_id=team2[1].id if team_size == 2 else None,
        team2_name=team2_name,
        sets_team1=1 if winner_team == 1 else 0,
        sets_team2=1 if winner_team == 2 else 0,
        detail_score=detail_score,
        winner_team=winner_team,
        loss_fee_per_player=fee,
        total_fund_collected=total_fund,
        is_fund_paid=True,
        court_name=f"Sân {rng.randint(1, 4)}",
        note=rng.choice(["", "", "", "Giao lưu tối", "Trận căng thẳng"]),
        recorded_by="Admin CLB",
        played_at=played_at,
        created_at=played_at,
    )
    db.add(match)
    db.flush()

    winning = team1 if winner_team == 1 else team2
    losing = team2 if winner_team == 1 else team1
    for member in winning:
        member.total_matches += 1
        member.total_wins += 1
    for member in losing:
        member.total_matches += 1
        member.total_losses += 1
        member.total_fund_contributed += fee

    losing_team_name = team2_name if winner_team == 1 else team1_name
    _add_transaction(
        db,
        club,
        tx_type="income_match_loss",
        category="income",
        amount=total_fund,
        description=(
            f"Tiền phạt thua trận: {losing_team_name} "
            f"({format_thousands(fee)}đ x {loser_count}) - Tỉ số: {detail_score}"
        ),
        date_str=vietnam_date_str(played_at),
        related_match_id=match.id,
        payer_member_id=losing[0].id,
        recorded_by="Tự động",
    )
    return match


def _clamped_date(today: date, year: int, month: int, day: int) -> date:
    last_day = calendar.monthrange(year, month)[1]
    candidate = date(year, month, min(day, last_day))
    return min(candidate, today)


def _seed_finance(
    db: Session,
    club: Club,
    *,
    member_count: int,
    months: int,
    court: int,
    shuttle: int,
    drinks: int,
    opening: int,
    sponsors: list[int],
    sponsor_amount: int,
) -> None:
    today = vietnam_today()
    for offset in range(months - 1, -1, -1):
        year = today.year
        month = today.month - offset
        while month <= 0:
            month += 12
            year -= 1

        member_fee = member_count * 200_000
        _add_transaction(
            db,
            club,
            tx_type="income_membership",
            category="income",
            amount=member_fee,
            description=f"Thu hội phí tháng {month:02d}/{year} ({member_count} thành viên)",
            date_str=_clamped_date(today, year, month, 3).isoformat(),
        )
        _add_transaction(
            db,
            club,
            tx_type="expense_court",
            category="expense",
            amount=court,
            description=f"Thanh toán tiền sân tháng {month:02d}/{year}",
            date_str=_clamped_date(today, year, month, 5).isoformat(),
        )
        _add_transaction(
            db,
            club,
            tx_type="expense_shuttlecock",
            category="expense",
            amount=shuttle,
            description=f"Mua cầu tập luyện tháng {month:02d}/{year}",
            date_str=_clamped_date(today, year, month, 8).isoformat(),
        )
        _add_transaction(
            db,
            club,
            tx_type="expense_drinks",
            category="expense",
            amount=drinks,
            description=f"Tiền nước uống tháng {month:02d}/{year}",
            date_str=_clamped_date(today, year, month, 12).isoformat(),
        )

        if offset in sponsors:
            _add_transaction(
                db,
                club,
                tx_type="income_sponsor",
                category="income",
                amount=sponsor_amount,
                description=f"Nhà tài trợ đồng hành tháng {month:02d}/{year}",
                date_str=_clamped_date(today, year, month, 10).isoformat(),
            )

        if offset == months - 1 and opening:
            _add_transaction(
                db,
                club,
                tx_type="income_sponsor",
                category="income",
                amount=opening,
                description="Quỹ khởi tạo câu lạc bộ",
                date_str=_clamped_date(today, year, month, 1).isoformat(),
            )


def _new_tournament(
    db: Session,
    club: Club,
    *,
    name: str,
    description: str,
    fmt: str,
    match_type: str,
    status: str,
    prize_pool: str,
    rules_note: str,
    start_date: date,
    end_date: date | None,
    group_names: list[str],
) -> tuple[Tournament, list[TournamentGroup]]:
    tournament = Tournament(
        club_id=club.id,
        name=name,
        description=description,
        format=fmt,
        match_type=match_type,
        status=status,
        prize_pool=prize_pool,
        champion_team="Chờ xác định",
        runner_up_team="Chờ xác định",
        third_place_team="Chờ xác định",
        start_date=start_date.isoformat(),
        end_date=end_date.isoformat() if end_date else "",
        rules_note=rules_note,
        created_at=datetime.combine(start_date, datetime.min.time(), tzinfo=timezone.utc),
    )
    db.add(tournament)
    db.flush()

    groups = []
    for group_name in group_names:
        group = TournamentGroup(tournament_id=tournament.id, name=group_name)
        db.add(group)
        groups.append(group)
    db.flush()
    return tournament, groups


def _new_team(
    db: Session,
    tournament: Tournament,
    name: str,
    group_id: int | None,
    players: list[Member],
) -> TournamentTeam:
    team = TournamentTeam(
        tournament_id=tournament.id,
        group_id=group_id,
        name=name,
        player1_id=players[0].id,
        player2_id=players[1].id if len(players) > 1 else None,
    )
    db.add(team)
    db.flush()
    return team


def _new_tournament_match(
    db: Session,
    tournament: Tournament,
    *,
    stage: str,
    round_name: str,
    order_index: int,
    team1: TournamentTeam | None = None,
    team2: TournamentTeam | None = None,
    group_id: int | None = None,
    score: str | None = None,
    winner: TournamentTeam | None = None,
    scheduled_at: str = "",
) -> TournamentMatch:
    match = TournamentMatch(
        tournament_id=tournament.id,
        group_id=group_id,
        stage=stage,
        round_name=round_name,
        team1_id=team1.id if team1 else None,
        team2_id=team2.id if team2 else None,
        score=score or "Chưa đấu",
        winner_team_id=winner.id if winner else None,
        status="completed" if score else "pending",
        order_index=order_index,
        scheduled_at=scheduled_at,
    )
    db.add(match)
    db.flush()
    return match


def _team_power(team: TournamentTeam, members_by_id: dict[int, Member]) -> float:
    players = [members_by_id[pid] for pid in (team.player1_id, team.player2_id) if pid in members_by_id]
    return sum(SKILL_RATING.get(member.skill_level, 2) for member in players) / max(1, len(players))


def _simulate_tournament_match(
    rng: random.Random,
    team1: TournamentTeam,
    team2: TournamentTeam,
    members_by_id: dict[int, Member],
) -> tuple[str, TournamentTeam]:
    power1 = _team_power(team1, members_by_id)
    power2 = _team_power(team2, members_by_id)
    probability = min(0.85, max(0.15, 0.5 + (power1 - power2) * 0.12))
    winner_is_team1 = rng.random() < probability
    winner = team1 if winner_is_team1 else team2
    return _score_for(rng, 1 if winner_is_team1 else 2), winner


def _rank_group(
    teams: list[TournamentTeam], matches: list[TournamentMatch]
) -> list[TournamentTeam]:
    return sort_group_standings(teams, matches)


def _seed_main_club(db: Session, rng: random.Random, admin_password: str, view_password: str) -> Club:
    club = _club(
        db,
        name="V-ARENA Cầu Lông Quận 7",
        slug="v-arena-quan-7",
        description="Câu lạc bộ cầu lông phong trào tại Phú Mỹ Hưng, sinh hoạt thứ 3 - thứ 5 - thứ 7 hàng tuần.",
        location="Sân Cầu Lông Phú Mỹ Hưng, Quận 7, TP. Hồ Chí Minh",
        phone="0909 123 456",
        admin_username="arena",
        admin_password=admin_password,
        view_password=view_password,
        fee=20_000,
        created_days_ago=210,
    )
    members = _members(
        db,
        club,
        [
            ("Nguyễn Minh Tuấn", "Tuấn Béo", "0901 234 561", "advanced", "right"),
            ("Trần Hoàng Nam", "Nam Còi", "0902 345 672", "advanced", "right"),
            ("Lê Quốc Bảo", "Bảo Sét", "0903 456 783", "pro", "left"),
            ("Phạm Anh Duy", "Duy Rùa", "0904 567 894", "intermediate", "right"),
            ("Võ Thành Long", "Long Lùn", "0905 678 905", "advanced", "right"),
            ("Đặng Hữu Phước", "Phước Mập", "0906 789 016", "intermediate", "left"),
            ("Bùi Xuân Hòa", "Hòa Sún", "0907 890 127", "intermediate", "right"),
            ("Ngô Chí Cường", "Cường Đen", "0908 901 238", "advanced", "right"),
            ("Đỗ Thanh Sơn", "Sơn Ca", "0909 012 349", "beginner", "right"),
            ("Hồ Nhật Minh", "Minh Gầy", "0910 123 450", "intermediate", "left"),
            ("Trịnh Gia Hân", "Hân Nấm", "0911 234 561", "intermediate", "right"),
            ("Lý Thu Trang", "Trang Mít", "0912 345 672", "beginner", "right"),
            ("Mai Phương Thảo", "Thảo Lùn", "0913 456 783", "advanced", "left"),
            ("Vũ Hoàng Yến", "Yến Ốc", "0914 567 894", "intermediate", "right"),
            ("Trần Đức Anh", "Đức Anh", "0915 678 905", "intermediate", "right"),
            ("Nguyễn Thu Hà", "Hà Mắm", "0916 789 016", "beginner", "left"),
        ],
    )

    now = datetime.now(timezone.utc)
    for index in range(52):
        played_at = now - timedelta(
            days=rng.randint(1, 85),
            hours=rng.randint(0, 4),
            minutes=rng.randint(0, 59),
        )
        _quick_match(db, club, members, rng, played_at)

    _seed_finance(
        db,
        club,
        member_count=len(members),
        months=6,
        court=1_600_000,
        shuttle=700_000,
        drinks=300_000,
        opening=2_000_000,
        sponsors=[5, 2],
        sponsor_amount=1_500_000,
    )

    members_by_id = {member.id: member for member in members}
    today = vietnam_today()

    # Ngày sinh demo: mỗi CLB có 2-3 thành viên sinh nhật đúng hôm nay
    members[0].date_of_birth = f"1995-{today.month:02d}-{today.day:02d}"
    members[6].date_of_birth = f"1998-{today.month:02d}-{today.day:02d}"
    members[11].date_of_birth = f"1990-{today.month:02d}-{today.day:02d}"
    members[4].date_of_birth = "1992-03-08"
    members[10].date_of_birth = "1998-07-21"

    # 1) Group stage + knockout, currently ongoing.
    tournament, groups = _new_tournament(
        db,
        club,
        name="V-ARENA Autumn Cup 2026",
        description="Giải đôi nam nữ tranh cúp mùa thu, 8 đội chia 2 bảng, chọn 2 đội mỗi bảng vào bán kết.",
        fmt="group_stage_knockout",
        match_type="doubles",
        status="ongoing",
        prize_pool="5.000.000đ + Cúp Vô Địch",
        rules_note="Vòng bảng đấu vòng tròn 1 lượt. Bán kết, chung kết thi đấu 1 ván 21 điểm.",
        start_date=today - timedelta(days=24),
        end_date=today + timedelta(days=5),
        group_names=["Bảng A", "Bảng B"],
    )
    pairs = [
        (0, 1), (2, 3), (4, 5), (6, 7),
        (8, 9), (10, 11), (12, 13), (14, 15),
    ]
    teams = [
        _new_team(
            db,
            tournament,
            _team_label([members[a], members[b]]),
            groups[0 if index < 4 else 1].id,
            [members[a], members[b]],
        )
        for index, (a, b) in enumerate(pairs)
    ]

    order_index = 1
    group_matches: dict[int, list[TournamentMatch]] = {group.id: [] for group in groups}
    for group, group_teams in ((groups[0], teams[:4]), (groups[1], teams[4:])):
        for round_index, (team1, team2) in enumerate(combinations(group_teams, 2), start=1):
            score, winner = _simulate_tournament_match(rng, team1, team2, members_by_id)
            created_match = _new_tournament_match(
                db,
                tournament,
                stage="group",
                round_name=f"Vòng Bảng - Lượt {round_index}",
                order_index=order_index,
                team1=team1,
                team2=team2,
                group_id=group.id,
                score=score,
                winner=winner,
                scheduled_at=f"18:00 · {(today - timedelta(days=14 - round_index)).strftime('%d/%m')}",
            )
            group_matches[group.id].append(created_match)
            order_index += 1

    recompute_tournament_team_stats(db, tournament.id)
    group_a = _rank_group(teams[:4], group_matches[groups[0].id])
    group_b = _rank_group(teams[4:], group_matches[groups[1].id])
    semi_pairs = [(group_a[0], group_b[1]), (group_b[0], group_a[1])]
    for index, (team1, team2) in enumerate(semi_pairs, start=1):
        _new_tournament_match(
            db,
            tournament,
            stage="semi_final",
            round_name=f"Bán Kết {index}",
            order_index=19 + index,
            team1=team1,
            team2=team2,
            scheduled_at=f"19:30 · {(today + timedelta(days=2)).strftime('%d/%m')}",
        )
    _new_tournament_match(
        db,
        tournament,
        stage="final",
        round_name="Chung Kết Vô Địch",
        order_index=30,
        scheduled_at=f"20:30 · {(today + timedelta(days=5)).strftime('%d/%m')}",
    )
    _new_tournament_match(
        db,
        tournament,
        stage="third_place",
        round_name="Tranh Hạng Ba",
        order_index=31,
        scheduled_at=f"19:30 · {(today + timedelta(days=5)).strftime('%d/%m')}",
    )

    # 2) Completed knockout tournament with full bracket.
    knockout, _ = _new_tournament(
        db,
        club,
        name="V-ARENA Summer Knockout 2026",
        description="Giải đấu loại trực tiếp 8 đội, khởi động mùa hè với những trận cầu tốc độ.",
        fmt="knockout",
        match_type="doubles",
        status="completed",
        prize_pool="3.000.000đ + Cúp Vô Địch",
        rules_note="Loại trực tiếp từ tứ kết. Mỗi trận 1 ván quyết định 21 điểm.",
        start_date=today - timedelta(days=96),
        end_date=today - timedelta(days=82),
        group_names=[],
    )
    ko_pairs = [(0, 2), (1, 3), (4, 6), (5, 7), (8, 10), (9, 11), (12, 14), (13, 15)]
    ko_teams = [
        _new_team(db, knockout, _team_label([members[a], members[b]]), None, [members[a], members[b]])
        for a, b in ko_pairs
    ]
    qf_pairs = [(0, 7), (3, 4), (2, 5), (1, 6)]
    qf_winners: list[TournamentTeam] = []
    sf_losers: list[TournamentTeam] = []
    for index, (a, b) in enumerate(qf_pairs, start=1):
        team1, team2 = ko_teams[a], ko_teams[b]
        score, winner = _simulate_tournament_match(rng, team1, team2, members_by_id)
        qf_winners.append(winner)
        _new_tournament_match(
            db,
            knockout,
            stage="quarter_final",
            round_name=f"Tứ Kết {index}",
            order_index=9 + index,
            team1=team1,
            team2=team2,
            score=score,
            winner=winner,
            scheduled_at=f"18:30 · {(today - timedelta(days=90)).strftime('%d/%m')}",
        )

    sf_winners: list[TournamentTeam] = []
    for index in range(2):
        team1, team2 = qf_winners[index * 2], qf_winners[index * 2 + 1]
        score, winner = _simulate_tournament_match(rng, team1, team2, members_by_id)
        sf_winners.append(winner)
        sf_losers.append(team2 if winner is team1 else team1)
        _new_tournament_match(
            db,
            knockout,
            stage="semi_final",
            round_name=f"Bán Kết {index + 1}",
            order_index=19 + index + 1,
            team1=team1,
            team2=team2,
            score=score,
            winner=winner,
            scheduled_at=f"19:00 · {(today - timedelta(days=86)).strftime('%d/%m')}",
        )

    final_score, champion = _simulate_tournament_match(rng, sf_winners[0], sf_winners[1], members_by_id)
    runner_up = sf_winners[1] if champion is sf_winners[0] else sf_winners[0]
    _new_tournament_match(
        db,
        knockout,
        stage="final",
        round_name="Chung Kết Vô Địch",
        order_index=30,
        team1=sf_winners[0],
        team2=sf_winners[1],
        score=final_score,
        winner=champion,
        scheduled_at=f"20:00 · {(today - timedelta(days=82)).strftime('%d/%m')}",
    )
    third_score, third_place = _simulate_tournament_match(rng, sf_losers[0], sf_losers[1], members_by_id)
    _new_tournament_match(
        db,
        knockout,
        stage="third_place",
        round_name="Tranh Hạng Ba",
        order_index=31,
        team1=sf_losers[0],
        team2=sf_losers[1],
        score=third_score,
        winner=third_place,
        scheduled_at=f"18:30 · {(today - timedelta(days=82)).strftime('%d/%m')}",
    )
    knockout.champion_team = champion.name
    knockout.runner_up_team = runner_up.name
    knockout.third_place_team = third_place.name
    recompute_tournament_team_stats(db, knockout.id)
    _add_transaction(
        db,
        club,
        tx_type="expense_prize",
        category="expense",
        amount=3_000_000,
        description="Trao thưởng V-ARENA Summer Knockout 2026",
        date_str=knockout.end_date or today.isoformat(),
    )

    # 3) Round robin tournament, completed with a final.
    round_robin, rr_groups = _new_tournament(
        db,
        club,
        name="Giải Đôi Nam Nữ V-ARENA 2026",
        description="Sân chơi đôi nam nữ tính điểm vòng tròn, tìm ra cặp đấu ổn định nhất mùa giải.",
        fmt="round_robin",
        match_type="doubles",
        status="completed",
        prize_pool="2.000.000đ + Cúp Vô Địch",
        rules_note="Vòng tròn 1 lượt tính điểm 3-0 (thắng 3, thua 0). Hai đội dẫn đầu vào chung kết.",
        start_date=today - timedelta(days=172),
        end_date=today - timedelta(days=151),
        group_names=["Bảng A"],
    )
    rr_pairs = [(0, 10), (1, 11), (2, 12), (3, 13), (4, 14), (5, 15)]
    rr_teams = [
        _new_team(db, round_robin, _team_label([members[a], members[b]]), rr_groups[0].id, [members[a], members[b]])
        for a, b in rr_pairs
    ]
    rr_order = 1
    rr_matches: list[TournamentMatch] = []
    for round_index, (team1, team2) in enumerate(combinations(rr_teams, 2), start=1):
        score, winner = _simulate_tournament_match(rng, team1, team2, members_by_id)
        rr_match = _new_tournament_match(
            db,
            round_robin,
            stage="group",
            round_name=f"Vòng Tròn - Lượt {round_index}",
            order_index=rr_order,
            team1=team1,
            team2=team2,
            group_id=rr_groups[0].id,
            score=score,
            winner=winner,
            scheduled_at=f"19:00 · {(today - timedelta(days=166 - round_index)).strftime('%d/%m')}",
        )
        rr_matches.append(rr_match)
        rr_order += 1
    recompute_tournament_team_stats(db, round_robin.id)
    rr_ranked = _rank_group(rr_teams, rr_matches)
    final_score, rr_champion = _simulate_tournament_match(rng, rr_ranked[0], rr_ranked[1], members_by_id)
    rr_runner_up = rr_ranked[1] if rr_champion is rr_ranked[0] else rr_ranked[0]
    _new_tournament_match(
        db,
        round_robin,
        stage="final",
        round_name="Chung Kết Vô Địch",
        order_index=30,
        team1=rr_ranked[0],
        team2=rr_ranked[1],
        score=final_score,
        winner=rr_champion,
        scheduled_at=f"19:30 · {(today - timedelta(days=151)).strftime('%d/%m')}",
    )
    round_robin.champion_team = rr_champion.name
    round_robin.runner_up_team = rr_runner_up.name
    round_robin.third_place_team = rr_ranked[2].name
    recompute_tournament_team_stats(db, round_robin.id)
    _add_transaction(
        db,
        club,
        tx_type="expense_prize",
        category="expense",
        amount=2_000_000,
        description="Trao thưởng Giải Đôi Nam Nữ V-ARENA 2026",
        date_str=round_robin.end_date or today.isoformat(),
    )

    return club


def _seed_secondary_clubs(db: Session, rng: random.Random, admin_password: str, view_password: str) -> None:
    today = vietnam_today()
    now = datetime.now(timezone.utc)

    club = _club(
        db,
        name="Cầu Lông Bình Thạnh",
        slug="cau-long-binh-thanh",
        description="Nhóm cầu lông phong trào Bình Thạnh, đánh tối thứ 2 - thứ 4 tại sân Kỳ Hòa.",
        location="Nhà thi đấu Kỳ Hòa, Quận 10, TP. Hồ Chí Minh",
        phone="0938 222 111",
        admin_username="binhthanh",
        admin_password=admin_password,
        view_password=view_password,
        fee=15_000,
        created_days_ago=160,
    )
    members = _members(
        db,
        club,
        [
            ("Đinh Quang Huy", "Huy Lực", "0931 111 222", "advanced", "right"),
            ("Tạ Minh Khoa", "Khoa Gầy", "0932 222 333", "intermediate", "right"),
            ("Lâm Chí Thành", "Thành Cận", "0933 333 444", "advanced", "left"),
            ("Phan Văn Tín", "Tín Nhỏ", "0934 444 555", "intermediate", "right"),
            ("Dương Mỹ Linh", "Linh Mèo", "0935 555 666", "intermediate", "right"),
            ("Cao Thị Ngọc", "Ngọc Tép", "0936 666 777", "beginner", "left"),
            ("Trương Hoài An", "An Béo", "0937 777 888", "advanced", "right"),
            ("Huỳnh Tấn Phát", "Phát Sún", "0938 888 999", "beginner", "right"),
        ],
    )
    members[0].date_of_birth = f"1994-{today.month:02d}-{today.day:02d}"
    members[7].date_of_birth = f"1997-{today.month:02d}-{today.day:02d}"
    members[4].date_of_birth = "1996-05-19"
    for _ in range(14):
        _quick_match(
            db,
            club,
            members,
            rng,
            now - timedelta(days=rng.randint(1, 50), hours=rng.randint(0, 4)),
        )
    _seed_finance(
        db,
        club,
        member_count=len(members),
        months=3,
        court=700_000,
        shuttle=400_000,
        drinks=150_000,
        opening=1_000_000,
        sponsors=[2],
        sponsor_amount=800_000,
    )

    members_by_id = {member.id: member for member in members}
    tournament, _ = _new_tournament(
        db,
        club,
        name="Bình Thạnh Open 2026",
        description="Giải loại trực tiếp 4 đội dành cho các tay vợt phong trào.",
        fmt="knockout",
        match_type="doubles",
        status="completed",
        prize_pool="1.000.000đ + Cúp",
        rules_note="Loại trực tiếp, mỗi trận 1 ván 21 điểm.",
        start_date=today - timedelta(days=45),
        end_date=today - timedelta(days=38),
        group_names=[],
    )
    teams = [
        _new_team(db, tournament, _team_label([members[a], members[b]]), None, [members[a], members[b]])
        for a, b in [(0, 1), (2, 3), (4, 5), (6, 7)]
    ]
    semifinal_winners = []
    semifinal_losers = []
    for index, (team1, team2) in enumerate(((teams[0], teams[3]), (teams[1], teams[2])), start=1):
        score, winner = _simulate_tournament_match(rng, team1, team2, members_by_id)
        semifinal_winners.append(winner)
        semifinal_losers.append(team2 if winner is team1 else team1)
        _new_tournament_match(
            db,
            tournament,
            stage="semi_final",
            round_name=f"Bán Kết {index}",
            order_index=19 + index,
            team1=team1,
            team2=team2,
            score=score,
            winner=winner,
            scheduled_at=f"19:00 · {(today - timedelta(days=42)).strftime('%d/%m')}",
        )
    final_score, champion = _simulate_tournament_match(
        rng, semifinal_winners[0], semifinal_winners[1], members_by_id
    )
    runner_up = semifinal_winners[1] if champion is semifinal_winners[0] else semifinal_winners[0]
    _new_tournament_match(
        db,
        tournament,
        stage="final",
        round_name="Chung Kết Vô Địch",
        order_index=30,
        team1=semifinal_winners[0],
        team2=semifinal_winners[1],
        score=final_score,
        winner=champion,
        scheduled_at=f"20:00 · {(today - timedelta(days=38)).strftime('%d/%m')}",
    )
    third_score, third = _simulate_tournament_match(rng, semifinal_losers[0], semifinal_losers[1], members_by_id)
    _new_tournament_match(
        db,
        tournament,
        stage="third_place",
        round_name="Tranh Hạng Ba",
        order_index=31,
        team1=semifinal_losers[0],
        team2=semifinal_losers[1],
        score=third_score,
        winner=third,
        scheduled_at=f"18:30 · {(today - timedelta(days=38)).strftime('%d/%m')}",
    )
    tournament.champion_team = champion.name
    tournament.runner_up_team = runner_up.name
    tournament.third_place_team = third.name
    recompute_tournament_team_stats(db, tournament.id)

    club2 = _club(
        db,
        name="Cầu Lông Thủ Đức",
        slug="cau-long-thu-duc",
        description="CLB cầu lông sinh viên Thủ Đức, sân trong khu công nghệ cao, sinh hoạt cuối tuần.",
        location="Khu Công Nghệ Cao, Thủ Đức, TP. Hồ Chí Minh",
        phone="0977 333 222",
        admin_username="thuduc",
        admin_password=admin_password,
        view_password=view_password,
        fee=10_000,
        created_days_ago=90,
    )
    members2 = _members(
        db,
        club2,
        [
            ("Bùi Anh Kiệt", "Kiệt Gầy", "0971 111 333", "intermediate", "right"),
            ("Nguyễn Tấn Lộc", "Lộc Ve", "0972 222 444", "advanced", "right"),
            ("Trần Thị Mỹ", "Mỹ Tý", "0973 333 555", "intermediate", "left"),
            ("Lê Hoàng Oanh", "Oanh Nhỏ", "0974 444 666", "beginner", "right"),
            ("Phạm Quốc Thái", "Thái Cò", "0975 555 777", "intermediate", "right"),
            ("Võ Ngọc Diệp", "Diệp Mập", "0976 666 888", "advanced", "left"),
        ],
    )
    members2[0].date_of_birth = f"1997-{today.month:02d}-{today.day:02d}"
    members2[5].date_of_birth = f"1993-{today.month:02d}-{today.day:02d}"
    members2[2].date_of_birth = "1999-09-02"
    for _ in range(9):
        _quick_match(
            db,
            club2,
            members2,
            rng,
            now - timedelta(days=rng.randint(1, 35), hours=rng.randint(0, 4)),
        )
    _seed_finance(
        db,
        club2,
        member_count=len(members2),
        months=2,
        court=600_000,
        shuttle=300_000,
        drinks=120_000,
        opening=500_000,
        sponsors=[],
        sponsor_amount=0,
    )

    tournament2, groups2 = _new_tournament(
        db,
        club2,
        name="Thủ Đức Rookie Cup 2026",
        description="Giải đấu làm quen cho các thành viên mới, 4 đội chia 2 bảng.",
        fmt="group_stage_knockout",
        match_type="doubles",
        status="ongoing",
        prize_pool="800.000đ + Cúp",
        rules_note="Mỗi bảng đấu vòng tròn 1 lượt, nhất nhì vào bán kết.",
        start_date=today - timedelta(days=5),
        end_date=today + timedelta(days=12),
        group_names=["Bảng A", "Bảng B"],
    )
    members2_by_id = {member.id: member for member in members2}
    teams2 = [
        _new_team(db, tournament2, _team_label([members2[a], members2[b]]), groups2[index // 2].id, [members2[a], members2[b]])
        for index, (a, b) in enumerate([(0, 1), (2, 3), (4, 5)])
    ]
    # Only 3 pairs available -> add a solo pair to make 4 teams.
    teams2.append(
        _new_team(db, tournament2, "Đội Khách Mời", groups2[1].id, [members2[1], members2[4]])
    )
    for index, (team1, team2) in enumerate(((teams2[0], teams2[1]), (teams2[2], teams2[3])), start=1):
        score, winner = _simulate_tournament_match(rng, team1, team2, members2_by_id)
        _new_tournament_match(
            db,
            tournament2,
            stage="group",
            round_name="Vòng Bảng - Lượt 1",
            order_index=index,
            team1=team1,
            team2=team2,
            group_id=groups2[index - 1].id,
            score=score,
            winner=winner,
            scheduled_at=f"17:30 · {(today - timedelta(days=3)).strftime('%d/%m')}",
        )
    recompute_tournament_team_stats(db, tournament2.id)
    for index, (team1, team2) in enumerate([(teams2[0], teams2[2]), (teams2[1], teams2[3])], start=1):
        _new_tournament_match(
            db,
            tournament2,
            stage="semi_final",
            round_name=f"Bán Kết {index}",
            order_index=19 + index,
            team1=team1,
            team2=team2,
            scheduled_at=f"19:00 · {(today + timedelta(days=6)).strftime('%d/%m')}",
        )
    _new_tournament_match(
        db,
        tournament2,
        stage="final",
        round_name="Chung Kết Vô Địch",
        order_index=30,
        scheduled_at=f"20:00 · {(today + timedelta(days=12)).strftime('%d/%m')}",
    )


def seed_database(db: Session, *, reset: bool = False) -> bool:
    if reset:
        Base.metadata.drop_all(bind=engine)
        Base.metadata.create_all(bind=engine)

    if db.scalar(select(func.count(Club.id))) > 0:
        return False

    admin_password, view_password = _seed_passwords()
    rng = random.Random(MEMBER_SEED)
    _seed_main_club(db, rng, admin_password, view_password)
    _seed_secondary_clubs(db, rng, admin_password, view_password)
    db.commit()
    return True


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed V-ARENA demo data")
    parser.add_argument("--reset", action="store_true", help="Drop all tables before seeding")
    args = parser.parse_args()

    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        seeded = seed_database(db, reset=args.reset)
    if seeded:
        print("Seeded V-ARENA demo data.")
    else:
        print("Database already contains clubs; use --reset to reseed.")


if __name__ == "__main__":
    main()
