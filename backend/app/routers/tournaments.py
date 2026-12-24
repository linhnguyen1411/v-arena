import json
import re
from datetime import date

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import config, hlcp, live_hub, satellite, live_rules
from ..database import get_db
from ..models import (
    Club,
    LiveMatch,
    Member,
    RefereeAccount,
    Tournament,
    TournamentCourt,
    TournamentGroup,
    TournamentMatch,
    TournamentMatchReferee,
    TournamentTeam,
    utcnow,
)
from ..schemas import (
    ImportFileRequest,
    ImportSaveRequest,
    TournamentCourtOut,
    TournamentCreate,
    TournamentGroupOut,
    TournamentMatchCreate,
    TournamentMatchOut,
    TournamentMatchUpdate,
    TournamentOut,
    TournamentPodiumUpdate,
    TournamentTeamCreate,
    TournamentTeamOut,
    TournamentUpdate,
)
from ..security import require_club_access, require_club_admin, vietnam_today
from ..services import recompute_member_stats, recompute_tournament_team_stats
from ..tournament_import import (
    LEVEL_SCORE,
    ImportValidationError,
    build_import_preview,
    normalize_gender,
    normalize_level,
    parse_players,
)
from ..tournament_scheduler import auto_generate_tournament_matches, sync_tournament_progress

router = APIRouter(tags=["tournaments"])

_MANUAL_LEVELS = set(LEVEL_SCORE.keys())
_MANUAL_GENDERS = {"", "male", "female", "other", "mixed"}
_TOURNAMENT_FORMATS = {"group_stage_knockout", "round_robin", "knockout"}
_TOURNAMENT_MATCH_TYPES = {"doubles", "singles"}
_MATCH_STAGES = {"group", "quarter_final", "semi_final", "final", "third_place"}
MAX_TOURNAMENT_COURTS = 20
MATCH_CONFLICT_WINDOW_MINUTES = 30
_TIME_ONLY_PATTERN = re.compile(r"^(\d{1,2}):(\d{2})$")
_LEADING_TIME_PATTERN = re.compile(r"^(\d{1,2}):(\d{2})(?=$|\s|[^\d])")


def publish_tournament_changed(club_id: int, tournament_id: int | None, action: str) -> None:
    """Broadcast a committed tournament mutation to every viewer of the club/tournament."""
    topics = [f"club:{club_id}"]
    if tournament_id is not None:
        topics.insert(0, f"tournament:{tournament_id}")
    live_hub.publish(
        topics,
        {
            "event": "tournament_changed",
            "data": {
                "clubId": club_id,
                "tournamentId": tournament_id,
                "action": action,
            },
        },
    )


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


def _parse_iso_date(value: str | None) -> date | None:
    if not value or not str(value).strip():
        return None
    try:
        return date.fromisoformat(str(value).strip())
    except ValueError:
        return None


def _effective_status(tournament: Tournament) -> str:
    status = tournament.status or "ongoing"
    start = _parse_iso_date(tournament.start_date)
    if status == "ongoing" and start is not None and start > vietnam_today():
        return "scheduled"
    return status


def _require_tournament_started(tournament: Tournament) -> None:
    if _effective_status(tournament) in ("scheduled", "draft"):
        raise HTTPException(
            status_code=400,
            detail="Giải đấu chưa bắt đầu. Vui lòng bấm 'Bắt Đầu Giải' trước khi nhập kết quả.",
        )


def _require_tournament_not_completed(tournament: Tournament, detail: str) -> None:
    if _effective_status(tournament) == "completed":
        raise HTTPException(status_code=400, detail=detail)


def _parse_score_sets(score: str) -> list[tuple[int, int]] | None:
    sets: list[tuple[int, int]] = []
    for raw_set in score.split(","):
        part = raw_set.strip()
        if not part:
            continue
        pieces = [piece.strip() for piece in part.split("-")]
        if len(pieces) != 2:
            return None
        try:
            left, right = int(pieces[0]), int(pieces[1])
        except ValueError:
            return None
        if left < 0 or right < 0:
            return None
        sets.append((left, right))
    return sets or None


def _winner_checks(score: str, team1_id: int, team2_id: int, winner_id: int | None) -> int:
    sets = _parse_score_sets(score)
    if sets is None:
        raise HTTPException(
            status_code=400,
            detail="Tỉ số không hợp lệ. Vui lòng nhập dạng 21-15 (nhiều ván cách nhau bởi dấu phẩy).",
        )
    if any(left == right for left, right in sets):
        raise HTTPException(
            status_code=400,
            detail="Tỉ số hòa không hợp lệ, hai bên phải có điểm khác nhau.",
        )
    team1_sets = sum(1 for left, right in sets if left > right)
    team2_sets = sum(1 for left, right in sets if right > left)
    if team1_sets == team2_sets:
        raise HTTPException(
            status_code=400,
            detail="Tỉ số hòa không hợp lệ, hai bên phải có điểm khác nhau.",
        )
    derived_winner = team1_id if team1_sets > team2_sets else team2_id
    if winner_id is None:
        raise HTTPException(status_code=400, detail="Vui lòng chọn đội thắng.")
    if winner_id not in (team1_id, team2_id):
        raise HTTPException(
            status_code=400, detail="Đội thắng phải là một trong hai đội của trận"
        )
    if winner_id != derived_winner:
        raise HTTPException(
            status_code=400,
            detail="Đội thắng không khớp với tỉ số. Vui lòng chọn lại đội thắng hoặc sửa tỉ số.",
        )
    return derived_winner


def normalize_tournament_live_rules(raw: dict | None, sport: str | None) -> dict:
    try:
        return live_rules.normalize_rules(raw, sport)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def _stored_live_rules(tournament: Tournament) -> dict:
    if tournament.live_rules_json:
        try:
            stored = json.loads(tournament.live_rules_json)
        except (TypeError, ValueError):
            stored = None
        if stored is not None:
            try:
                return live_rules.normalize_rules(stored, tournament.sport)
            except ValueError:
                pass
    return live_rules.default_rules_for_sport(tournament.sport)


def _tournament_courts(db: Session, tournament_id: int) -> list[TournamentCourt]:
    return list(
        db.scalars(
            select(TournamentCourt)
            .where(TournamentCourt.tournament_id == tournament_id)
            .order_by(TournamentCourt.order_index, TournamentCourt.id)
        ).all()
    )


def _courts_by_tournament(
    db: Session, tournament_ids: list[int]
) -> dict[int, list[TournamentCourt]]:
    grouped: dict[int, list[TournamentCourt]] = {tid: [] for tid in tournament_ids}
    if not tournament_ids:
        return grouped
    rows = db.scalars(
        select(TournamentCourt)
        .where(TournamentCourt.tournament_id.in_(tournament_ids))
        .order_by(TournamentCourt.order_index, TournamentCourt.id)
    ).all()
    for row in rows:
        grouped.setdefault(row.tournament_id, []).append(row)
    return grouped


def _tournament_out(
    tournament: Tournament, courts: list[TournamentCourt] | None = None
) -> TournamentOut:
    data = TournamentOut.model_validate(tournament)
    data.courts = [TournamentCourtOut.model_validate(court) for court in (courts or [])]
    data.status = _effective_status(tournament)
    data.live_rules = _stored_live_rules(tournament)
    return data


def _normalize_court_name(value: str | None) -> str:
    name = " ".join(str(value or "").split())
    if not name:
        raise HTTPException(status_code=400, detail="Tên sân không được để trống")
    if len(name) > 80:
        raise HTTPException(status_code=400, detail="Tên sân tối đa 80 ký tự")
    return name


def _parse_court_inputs(raw_list) -> list[tuple[int | None, str]]:
    parsed: list[tuple[int | None, str]] = []
    for item in raw_list or []:
        if isinstance(item, str):
            court_id, raw_name = None, item
        elif isinstance(item, dict):
            court_id, raw_name = item.get("id"), item.get("name")
        else:
            court_id, raw_name = item.id, item.name
        parsed.append((court_id, _normalize_court_name(raw_name)))
    if len(parsed) > MAX_TOURNAMENT_COURTS:
        raise HTTPException(
            status_code=400,
            detail=f"Mỗi giải đấu tối đa {MAX_TOURNAMENT_COURTS} sân.",
        )
    seen: set[str] = set()
    for _, name in parsed:
        key = name.casefold()
        if key in seen:
            raise HTTPException(
                status_code=400,
                detail=f"Tên sân '{name}' bị trùng. Mỗi sân cần một tên riêng.",
            )
        seen.add(key)
    return parsed


def _normalize_match_time(value: str | None) -> str:
    raw = str(value or "").strip()
    if not raw:
        return ""
    exact = _TIME_ONLY_PATTERN.match(raw)
    if exact:
        hour, minute = int(exact.group(1)), int(exact.group(2))
        if hour > 23 or minute > 59:
            raise HTTPException(
                status_code=400,
                detail=(
                    "Giờ thi đấu không hợp lệ. Vui lòng nhập theo định dạng HH:MM "
                    "(giờ 00-23, phút 00-59)."
                ),
            )
        return f"{hour:02d}:{minute:02d}"
    leading = _LEADING_TIME_PATTERN.match(raw)
    if leading:
        hour, minute = int(leading.group(1)), int(leading.group(2))
        if hour > 23 or minute > 59:
            raise HTTPException(
                status_code=400,
                detail=(
                    "Giờ thi đấu không hợp lệ. Vui lòng nhập theo định dạng HH:MM "
                    "(giờ 00-23, phút 00-59)."
                ),
            )
    # Legacy free-text schedules (e.g. "19:30 Thứ Bảy", "18:00 · 21/12") stay untouched.
    return raw


def _time_to_minutes(value: str | None) -> int | None:
    exact = _TIME_ONLY_PATTERN.match(str(value or "").strip())
    if not exact:
        return None
    hour, minute = int(exact.group(1)), int(exact.group(2))
    if hour > 23 or minute > 59:
        return None
    return hour * 60 + minute


def _match_display_label(match: TournamentMatch) -> str:
    round_name = (match.round_name or "cùng giải").strip()
    return f"'{round_name}' (mã trận {match.id})"


def _validate_match_court(
    db: Session, tournament_id: int, court_id: int | None
) -> TournamentCourt | None:
    if court_id is None:
        return None
    court = db.get(TournamentCourt, int(court_id))
    if court is None or court.tournament_id != tournament_id:
        raise HTTPException(
            status_code=400,
            detail="Sân thi đấu không hợp lệ hoặc không thuộc giải này.",
        )
    return court


def _validate_match_slot_conflicts(
    db: Session,
    tournament_id: int,
    *,
    match_id: int | None,
    team1_id: int | None,
    team2_id: int | None,
    court_id: int | None,
    scheduled_at: str | None,
) -> None:
    start = _time_to_minutes(scheduled_at)
    if start is None:
        return
    stmt = select(TournamentMatch).where(
        TournamentMatch.tournament_id == tournament_id,
        TournamentMatch.status != "completed",
    )
    if match_id is not None:
        stmt = stmt.where(TournamentMatch.id != match_id)
    others = db.scalars(stmt.order_by(TournamentMatch.id)).all()
    team_ids = {tid for tid in (team1_id, team2_id) if tid is not None}
    team_names: dict[int, str] = {}
    if team_ids:
        for team in db.scalars(
            select(TournamentTeam).where(TournamentTeam.id.in_(team_ids))
        ).all():
            team_names[team.id] = team.name
    court = db.get(TournamentCourt, court_id) if court_id is not None else None
    for other in others:
        other_start = _time_to_minutes(other.scheduled_at)
        if other_start is None:
            continue
        if abs(other_start - start) >= MATCH_CONFLICT_WINDOW_MINUTES:
            continue
        other_teams = {tid for tid in (other.team1_id, other.team2_id) if tid is not None}
        shared = team_ids & other_teams
        if shared:
            shared_id = next(iter(shared))
            team_name = team_names.get(shared_id, f"#{shared_id}")
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Trùng đội: '{team_name}' đã được xếp ở trận "
                    f"{_match_display_label(other)} lúc {other.scheduled_at}. "
                    "Một đội không thể thi đấu đồng thời 2 sân."
                ),
            )
        if court_id is not None and other.court_id == court_id:
            court_name = court.name if court is not None else f"#{court_id}"
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Trùng sân: sân '{court_name}' đã có trận "
                    f"{_match_display_label(other)} lúc {other.scheduled_at}. "
                    "Vui lòng chọn giờ khác hoặc sân khác."
                ),
            )


def _match_out(db: Session, match: TournamentMatch) -> TournamentMatchOut:
    payload = TournamentMatchOut.model_validate(match)
    if match.court_id is not None:
        court = db.get(TournamentCourt, match.court_id)
        payload.court_name = court.name if court is not None else None
    return payload


def _sync_tournament_live_courts(
    db: Session, tournament_id: int, match_ids: list[int] | None = None
) -> None:
    stmt = select(LiveMatch).where(
        LiveMatch.tournament_id == tournament_id,
        LiveMatch.tournament_match_id.is_not(None),
        LiveMatch.status == "live",
    )
    if match_ids is not None:
        if not match_ids:
            return
        stmt = stmt.where(LiveMatch.tournament_match_id.in_(match_ids))
    lives = list(db.scalars(stmt).all())
    if not lives:
        return
    linked_ids = {live.tournament_match_id for live in lives}
    matches = {
        match.id: match
        for match in db.scalars(
            select(TournamentMatch).where(TournamentMatch.id.in_(linked_ids))
        ).all()
    }
    court_ids = {match.court_id for match in matches.values() if match.court_id is not None}
    courts = (
        {
            court.id: court
            for court in db.scalars(
                select(TournamentCourt).where(TournamentCourt.id.in_(court_ids))
            ).all()
        }
        if court_ids
        else {}
    )
    changed: list[LiveMatch] = []
    for live in lives:
        match = matches.get(live.tournament_match_id)
        if match is None:
            continue
        court = courts.get(match.court_id) if match.court_id is not None else None
        new_name = court.name if court is not None else None
        if (live.court_name or None) != new_name:
            live.court_name = new_name
            live.updated_at = utcnow()
            changed.append(live)
    if not changed:
        return
    db.commit()
    from . import live as live_router

    for live in changed:
        full = live_router._snapshot(db, live, include_history=True)
        live_router._publish_full(live, full)


def _group_label(index: int) -> str:
    return f"Bảng {chr(ord('A') + index)}"


def _validate_group_count(value: int | None) -> int:
    try:
        group_count = int(value if value is not None else 1)
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail="Số bảng không hợp lệ") from exc
    if group_count < 1:
        raise HTTPException(status_code=400, detail="Số bảng phải ít nhất là 1")
    if group_count > config.MAX_TOURNAMENT_GROUPS:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Số bảng tối đa hiện tại là {config.MAX_TOURNAMENT_GROUPS} bảng. "
                "Có thể cấu hình qua biến môi trường VARENA_MAX_TOURNAMENT_GROUPS."
            ),
        )
    return group_count


@router.get("/clubs/{club_id}/tournaments", response_model=list[TournamentOut])
def list_tournaments(
    club_id: int,
    request: Request,
    db: Session = Depends(get_db),
):
    require_club_access(request, club_id, db)
    rows = db.scalars(
        select(Tournament)
        .where(Tournament.club_id == club_id)
        .order_by(Tournament.id.desc())
    ).all()
    courts_map = _courts_by_tournament(db, [row.id for row in rows])
    return [_tournament_out(row, courts_map.get(row.id)) for row in rows]


@router.post("/clubs/{club_id}/tournaments", response_model=TournamentOut, status_code=201)
def create_tournament(
    club_id: int,
    payload: TournamentCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_club_admin),
):
    club = db.get(Club, club_id)
    if club is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy câu lạc bộ")
    if not payload.name or not payload.name.strip():
        raise HTTPException(status_code=400, detail="Tên giải đấu là bắt buộc")
    group_count = _validate_group_count(payload.group_count)
    court_inputs = _parse_court_inputs(payload.courts)

    today = vietnam_today()
    start_date = (payload.start_date or "").strip() or today.isoformat()
    if _parse_iso_date(start_date) is None:
        raise HTTPException(
            status_code=400, detail="Ngày bắt đầu không hợp lệ (định dạng YYYY-MM-DD)"
        )
    end_date = (payload.end_date or "").strip()
    if end_date and _parse_iso_date(end_date) is None:
        raise HTTPException(
            status_code=400, detail="Ngày kết thúc không hợp lệ (định dạng YYYY-MM-DD)"
        )

    tournament = Tournament(
        club_id=club_id,
        name=payload.name.strip(),
        description=payload.description or "",
        sport=(payload.sport or "Cầu lông").strip(),
        format=payload.format or "group_stage_knockout",
        match_type=payload.match_type or "doubles",
        status="scheduled",
        prize_pool=(payload.prize_pool or "").strip(),
        start_date=start_date,
        end_date=end_date,
        rules_note=(payload.rules_note or "").strip(),
        live_rules_json=json.dumps(
            normalize_tournament_live_rules(
                payload.live_rules, (payload.sport or "Cầu lông").strip()
            ),
            ensure_ascii=False,
        ),
        champion_team="Chờ xác định",
        runner_up_team="Chờ xác định",
        third_place_team="Chờ xác định",
        auto_advance_knockout=bool(payload.auto_advance_knockout),
    )
    db.add(tournament)
    db.flush()

    for index in range(group_count):
        db.add(
            TournamentGroup(
                tournament_id=tournament.id,
                name=_group_label(index),
            )
        )

    created_courts: list[TournamentCourt] = []
    for index, (_court_id, name) in enumerate(court_inputs):
        court = TournamentCourt(
            tournament_id=tournament.id,
            name=name,
            order_index=index,
        )
        db.add(court)
        created_courts.append(court)

    db.commit()
    db.refresh(tournament)
    publish_tournament_changed(club_id, tournament.id, "created")
    if satellite.classify_club(club) == "real":
        background_tasks.add_task(
            hlcp.send_event,
            "tournament_create",
            {
                "sport": (tournament.sport or "Cầu lông").strip() or "Cầu lông",
                "format": tournament.format,
            },
            object_type="tournament",
            object_id=str(tournament.id),
        )
    return _tournament_out(tournament, created_courts)


@router.put("/tournaments/{tournament_id}", response_model=TournamentOut)
def update_tournament(
    tournament_id: int,
    payload: TournamentUpdate,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_tournament_admin),
):
    tournament = _get_tournament(db, tournament_id)
    _require_tournament_not_completed(
        tournament, "Giải đấu đã kết thúc, không thể chỉnh sửa thông tin giải đấu."
    )
    data = payload.model_dump(exclude_unset=True)
    match_count = int(
        db.scalar(
            select(func.count(TournamentMatch.id)).where(
                TournamentMatch.tournament_id == tournament_id
            )
        )
        or 0
    )
    completed_match_count = int(
        db.scalar(
            select(func.count(TournamentMatch.id)).where(
                TournamentMatch.tournament_id == tournament_id,
                TournamentMatch.status == "completed",
            )
        )
        or 0
    )

    if "name" in data:
        name = (data["name"] or "").strip()
        if not name:
            raise HTTPException(status_code=400, detail="Tên giải đấu là bắt buộc")
        if len(name) > 255:
            raise HTTPException(status_code=400, detail="Tên giải đấu tối đa 255 ký tự")
        tournament.name = name

    if "sport" in data:
        tournament.sport = (data["sport"] or "").strip() or "Cầu lông"

    if "live_rules" in data and data["live_rules"] is not None:
        tournament.live_rules_json = json.dumps(
            normalize_tournament_live_rules(data["live_rules"], tournament.sport),
            ensure_ascii=False,
        )

    auto_advance_changed = False
    if "auto_advance_knockout" in data and data["auto_advance_knockout"] is not None:
        new_auto_advance = bool(data["auto_advance_knockout"])
        auto_advance_changed = tournament.auto_advance_knockout != new_auto_advance
        tournament.auto_advance_knockout = new_auto_advance

    if "format" in data:
        fmt = (data["format"] or "").strip()
        if fmt not in _TOURNAMENT_FORMATS:
            raise HTTPException(status_code=400, detail="Thể thức thi đấu không hợp lệ")
        if fmt != tournament.format and match_count > 0:
            raise HTTPException(
                status_code=400,
                detail="Không thể đổi thể thức khi giải đã có lịch thi đấu.",
            )
        tournament.format = fmt

    if "match_type" in data:
        match_type = (data["match_type"] or "").strip()
        if match_type not in _TOURNAMENT_MATCH_TYPES:
            raise HTTPException(status_code=400, detail="Hình thức thi đấu không hợp lệ")
        tournament.match_type = match_type

    for field in ("description", "prize_pool", "rules_note"):
        if field in data:
            setattr(tournament, field, (data[field] or "").strip())

    if "start_date" in data:
        start_raw = (data["start_date"] or "").strip()
        if start_raw:
            start = _parse_iso_date(start_raw)
            if start is None:
                raise HTTPException(
                    status_code=400,
                    detail="Ngày bắt đầu không hợp lệ (định dạng YYYY-MM-DD)",
                )
            tournament.start_date = start.isoformat()
        else:
            tournament.start_date = ""

    if "end_date" in data:
        end_raw = (data["end_date"] or "").strip()
        if end_raw:
            end = _parse_iso_date(end_raw)
            if end is None:
                raise HTTPException(
                    status_code=400,
                    detail="Ngày kết thúc không hợp lệ (định dạng YYYY-MM-DD)",
                )
            tournament.end_date = end.isoformat()
        else:
            tournament.end_date = ""

    start = _parse_iso_date(tournament.start_date)
    end = _parse_iso_date(tournament.end_date)
    if start and end and end < start:
        raise HTTPException(
            status_code=400,
            detail="Ngày kết thúc phải sau hoặc bằng ngày bắt đầu",
        )

    if "group_count" in data and data["group_count"] is not None:
        new_count = _validate_group_count(data["group_count"])
        current_groups = list(
            db.scalars(
                select(TournamentGroup)
                .where(TournamentGroup.tournament_id == tournament_id)
                .order_by(TournamentGroup.id)
            ).all()
        )
        if new_count != len(current_groups):
            if completed_match_count > 0:
                raise HTTPException(
                    status_code=400,
                    detail="Giải đấu đã có kết quả thi đấu, không thể đổi số bảng.",
                )
            if new_count > len(current_groups):
                for index in range(len(current_groups), new_count):
                    db.add(
                        TournamentGroup(
                            tournament_id=tournament_id,
                            name=_group_label(index),
                        )
                    )
            else:
                removed = current_groups[new_count:]
                for group in removed:
                    team_count = int(
                        db.scalar(
                            select(func.count(TournamentTeam.id)).where(
                                TournamentTeam.group_id == group.id
                            )
                        )
                        or 0
                    )
                    group_match_count = int(
                        db.scalar(
                            select(func.count(TournamentMatch.id)).where(
                                TournamentMatch.group_id == group.id
                            )
                        )
                        or 0
                    )
                    if team_count or group_match_count:
                        raise HTTPException(
                            status_code=400,
                            detail=f"Không thể giảm số bảng vì {group.name} vẫn còn đội hoặc trận đấu.",
                        )
                for group in removed:
                    db.delete(group)

    courts_changed = False
    if "courts" in data and data["courts"] is not None:
        court_inputs = _parse_court_inputs(data["courts"])
        existing_courts = _tournament_courts(db, tournament_id)
        existing_by_id = {court.id: court for court in existing_courts}
        kept_ids: set[int] = set()
        for court_id, _name in court_inputs:
            if court_id is None:
                continue
            if court_id not in existing_by_id:
                raise HTTPException(
                    status_code=400,
                    detail="Sân cập nhật không thuộc giải đấu này.",
                )
            if court_id in kept_ids:
                raise HTTPException(
                    status_code=400,
                    detail="Danh sách sân bị trùng mã sân.",
                )
            kept_ids.add(court_id)
        removed_courts = [court for court in existing_courts if court.id not in kept_ids]
        for court in removed_courts:
            assigned = db.scalar(
                select(TournamentMatch.id)
                .where(TournamentMatch.court_id == court.id)
                .limit(1)
            )
            if assigned is not None:
                raise HTTPException(
                    status_code=400,
                    detail=(
                        f"Không thể xóa sân '{court.name}' vì đang có trận đấu được xếp vào sân. "
                        "Hãy chuyển các trận sang sân khác trước."
                    ),
                )
        for court in removed_courts:
            db.delete(court)
        for index, (court_id, name) in enumerate(court_inputs):
            if court_id is not None:
                court = existing_by_id[court_id]
                court.name = name
                court.order_index = index
            else:
                db.add(
                    TournamentCourt(
                        tournament_id=tournament_id,
                        name=name,
                        order_index=index,
                    )
                )
        db.flush()
        courts_changed = True

    if (
        auto_advance_changed
        and tournament.auto_advance_knockout
        and tournament.format == "group_stage_knockout"
    ):
        sync_tournament_progress(db, tournament_id)

    db.commit()
    db.refresh(tournament)
    if courts_changed:
        _sync_tournament_live_courts(db, tournament_id)
    publish_tournament_changed(tournament.club_id, tournament.id, "updated")
    return _tournament_out(tournament, _tournament_courts(db, tournament_id))


@router.delete("/tournaments/{tournament_id}", status_code=204)
def delete_tournament(
    tournament_id: int,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_tournament_admin),
):
    tournament = _get_tournament(db, tournament_id)
    club_id = tournament.club_id
    for assignment in db.scalars(
        select(TournamentMatchReferee).where(
            TournamentMatchReferee.tournament_id == tournament_id
        )
    ).all():
        db.delete(assignment)
    for match in db.scalars(
        select(TournamentMatch).where(TournamentMatch.tournament_id == tournament_id)
    ).all():
        db.delete(match)
    db.flush()
    for team in db.scalars(
        select(TournamentTeam).where(TournamentTeam.tournament_id == tournament_id)
    ).all():
        db.delete(team)
    db.flush()
    for group in db.scalars(
        select(TournamentGroup).where(TournamentGroup.tournament_id == tournament_id)
    ).all():
        db.delete(group)
    db.flush()
    for court in db.scalars(
        select(TournamentCourt).where(TournamentCourt.tournament_id == tournament_id)
    ).all():
        db.delete(court)
    db.flush()
    db.delete(tournament)
    db.flush()
    recompute_member_stats(db, club_id)
    db.commit()
    publish_tournament_changed(club_id, tournament_id, "deleted")
    return Response(status_code=204)


@router.get("/tournaments/{tournament_id}")
def get_tournament_detail(
    tournament_id: int,
    request: Request,
    db: Session = Depends(get_db),
):
    tournament = _get_tournament(db, tournament_id)
    require_club_access(request, tournament.club_id, db)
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
    assignment_rows = db.execute(
        select(
            TournamentMatchReferee.tournament_match_id,
            TournamentMatchReferee.referee_id,
            RefereeAccount.full_name,
        )
        .outerjoin(RefereeAccount, RefereeAccount.id == TournamentMatchReferee.referee_id)
        .where(TournamentMatchReferee.tournament_id == tournament_id)
    ).all()
    assignments = {
        match_id: (referee_id, full_name)
        for match_id, referee_id, full_name in assignment_rows
    }
    courts = _tournament_courts(db, tournament_id)
    court_names = {court.id: court.name for court in courts}
    match_payloads = []
    for match in matches:
        payload = TournamentMatchOut.model_validate(match)
        referee_id, referee_name = assignments.get(match.id, (None, None))
        payload.assigned_referee_id = referee_id
        payload.assigned_referee_name = referee_name
        payload.court_name = (
            court_names.get(match.court_id) if match.court_id is not None else None
        )
        match_payloads.append(payload)

    return {
        "tournament": _tournament_out(tournament, courts),
        "groups": [TournamentGroupOut.model_validate(group) for group in groups],
        "teams": [TournamentTeamOut.model_validate(team) for team in teams],
        "matches": match_payloads,
    }


@router.post("/tournaments/{tournament_id}/start", response_model=TournamentOut)
def start_tournament(
    tournament_id: int,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_tournament_admin),
):
    tournament = _get_tournament(db, tournament_id)
    _require_tournament_not_completed(tournament, "Giải đấu đã kết thúc.")
    start = _parse_iso_date(tournament.start_date)
    today = vietnam_today()
    if start is not None and start > today:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Giải đấu chưa đến ngày bắt đầu ({start.strftime('%d/%m/%Y')}). "
                "Không thể chuyển sang trạng thái Đang diễn ra. "
                "Admin vẫn có thể xếp trận vào sân, phân công trọng tài và đặt giờ dự kiến trước khi giải bắt đầu."
            ),
        )
    tournament.status = "ongoing"
    db.commit()
    db.refresh(tournament)
    publish_tournament_changed(tournament.club_id, tournament.id, "started")
    return _tournament_out(tournament, _tournament_courts(db, tournament_id))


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


def _normalize_team_level(value: str | None) -> str:
    raw = str(value or "").strip()
    if not raw:
        return ""
    parts = [part.strip().upper() for part in raw.replace("/", "-").split("-") if part.strip()]
    if not parts or any(part not in _MANUAL_LEVELS for part in parts):
        raise HTTPException(
            status_code=400,
            detail="Trình độ đội chỉ nhận A, B, C, D (hoặc tổ hợp như A-B)",
        )
    return "-".join(parts)


def _normalize_team_gender(value: str | None) -> str:
    raw = str(value or "").strip().lower()
    if raw not in _MANUAL_GENDERS:
        raise HTTPException(
            status_code=400,
            detail="Giới tính đội chỉ nhận male, female, other hoặc mixed",
        )
    return raw


@router.post("/tournaments/{tournament_id}/teams", response_model=TournamentTeamOut, status_code=201)
def add_tournament_team(
    tournament_id: int,
    payload: TournamentTeamCreate,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_tournament_admin),
):
    tournament = _get_tournament(db, tournament_id)
    _require_tournament_not_completed(
        tournament, "Giải đấu đã kết thúc, không thể thêm đội/cặp đấu."
    )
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

    has_p1 = player1_id is not None or bool(player1_name)
    has_p2 = player2_id is not None or bool(player2_name)
    if not has_p1 and not has_p2 and not payload.is_pending:
        raise HTTPException(
            status_code=400,
            detail=(
                "Không thể tạo đội chỉ có tên mà chưa có VĐV. "
                "Hãy thêm VĐV hoặc đánh dấu đội 'Chờ bổ sung' (đội chờ bổ sung sẽ không được xếp lịch)."
            ),
        )
    if tournament.match_type == "doubles" and not (has_p1 and has_p2) and not payload.is_pending:
        raise HTTPException(
            status_code=400,
            detail=(
                "Cặp đôi cần đủ 2 VĐV để xếp lịch. Nếu chưa đủ người, hãy đánh dấu đội 'Chờ bổ sung'."
            ),
        )

    level = _normalize_team_level(payload.level)
    if not level:
        member_levels = []
        for member_id in (player1_id, player2_id):
            member = db.get(Member, member_id) if member_id else None
            if member is not None and member.level:
                member_levels.append(member.level)
        if member_levels:
            ordered = sorted(member_levels, key=lambda item: LEVEL_SCORE.get(item, 0), reverse=True)
            level = "-".join(dict.fromkeys(ordered))

    gender = _normalize_team_gender(payload.gender)
    if not gender:
        member_genders = []
        for member_id in (player1_id, player2_id):
            member = db.get(Member, member_id) if member_id else None
            if member is not None and member.gender:
                member_genders.append(member.gender)
        if member_genders:
            gender = member_genders[0] if len(set(member_genders)) == 1 else "mixed"

    team = TournamentTeam(
        tournament_id=tournament_id,
        group_id=payload.group_id,
        name=payload.name.strip(),
        player1_id=player1_id,
        player2_id=player2_id,
        player1_name=player1_name,
        player2_name=player2_name,
        level=level,
        gender=gender,
        is_pending=bool(payload.is_pending),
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
    publish_tournament_changed(tournament.club_id, tournament_id, "team_added")
    return team


def _validate_match_group(db: Session, tournament_id: int, group_id: int | None) -> None:
    if group_id is None:
        return
    group = db.get(TournamentGroup, group_id)
    if group is None or group.tournament_id != tournament_id:
        raise HTTPException(status_code=400, detail="Bảng đấu không hợp lệ")


def _validate_match_teams(
    db: Session, tournament_id: int, team1_id: int | None, team2_id: int | None
) -> None:
    for team_id in (team1_id, team2_id):
        if team_id is None:
            continue
        team = db.get(TournamentTeam, team_id)
        if team is None or team.tournament_id != tournament_id:
            raise HTTPException(status_code=400, detail="Đội thi đấu không thuộc giải")
        if team.is_pending:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Đội '{team.name}' đang chờ bổ sung VĐV nên không thể xếp lịch thi đấu. "
                    "Vui lòng bổ sung đủ người trước."
                ),
            )
    if team1_id is not None and team2_id is not None and team1_id == team2_id:
        raise HTTPException(status_code=400, detail="Hai đội trong một trận phải khác nhau")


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
    tournament = _get_tournament(db, tournament_id)
    _require_tournament_not_completed(
        tournament, "Giải đấu đã kết thúc, không thể thêm trận đấu mới."
    )
    _validate_match_group(db, tournament_id, payload.group_id)
    _validate_match_teams(db, tournament_id, payload.team1_id, payload.team2_id)
    court = _validate_match_court(db, tournament_id, payload.court_id)
    scheduled_at = _normalize_match_time(payload.scheduled_at)
    _validate_match_slot_conflicts(
        db,
        tournament_id,
        match_id=None,
        team1_id=payload.team1_id,
        team2_id=payload.team2_id,
        court_id=payload.court_id,
        scheduled_at=scheduled_at,
    )

    match = TournamentMatch(
        tournament_id=tournament_id,
        group_id=payload.group_id,
        stage=payload.stage or "group",
        round_name=payload.round_name or "Vòng bảng",
        team1_id=payload.team1_id,
        team2_id=payload.team2_id,
        court_id=payload.court_id,
        score="Chưa đấu",
        status="pending",
        scheduled_at=scheduled_at,
        order_index=int(payload.order_index or 0),
    )
    db.add(match)
    db.commit()
    db.refresh(match)
    publish_tournament_changed(tournament.club_id, tournament_id, "match_added")
    payload_out = _match_out(db, match)
    if court is not None:
        payload_out.court_name = court.name
    return payload_out


@router.post("/tournaments/{tournament_id}/auto-schedule")
def auto_schedule_tournament(
    tournament_id: int,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_tournament_admin),
):
    tournament = _get_tournament(db, tournament_id)
    _require_tournament_not_completed(
        tournament, "Giải đấu đã kết thúc, không thể xếp lịch thi đấu."
    )
    result = auto_generate_tournament_matches(db, tournament_id)
    db.commit()
    publish_tournament_changed(tournament.club_id, tournament_id, "scheduled")
    return {"created": result.created, "message": result.message}


@router.post("/tournaments/{tournament_id}/import/preview")
def preview_tournament_import(
    tournament_id: int,
    payload: ImportFileRequest,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_tournament_admin),
):
    _get_tournament(db, tournament_id)
    mode = (payload.mode or "balanced").strip().lower()
    if mode != "balanced":
        raise HTTPException(
            status_code=400,
            detail="Chế độ ghép cặp hiện hỗ trợ 'balanced' (cân bằng theo trình độ và giới tính)",
        )
    try:
        players = parse_players(
            filename=payload.filename,
            text=payload.text,
            base64_content=payload.base64_content,
        )
        return build_import_preview(
            players,
            group_count=payload.group_count,
            max_groups=config.MAX_TOURNAMENT_GROUPS,
        )
    except ImportValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/tournaments/{tournament_id}/import/save", status_code=201)
def save_tournament_import(
    tournament_id: int,
    payload: ImportSaveRequest,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_tournament_admin),
):
    tournament = _get_tournament(db, tournament_id)
    _require_tournament_not_completed(
        tournament, "Giải đấu đã kết thúc, không thể nhập thêm đội/cặp đấu."
    )
    groups_in = payload.groups or []
    if not groups_in:
        raise HTTPException(status_code=400, detail="Chưa có dữ liệu bảng đấu để lưu")
    if len(groups_in) > config.MAX_TOURNAMENT_GROUPS:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Số bảng tối đa hiện tại là {config.MAX_TOURNAMENT_GROUPS} bảng. "
                "Có thể cấu hình qua biến môi trường VARENA_MAX_TOURNAMENT_GROUPS."
            ),
        )

    existing_teams = int(
        db.scalar(
            select(func.count(TournamentTeam.id)).where(
                TournamentTeam.tournament_id == tournament_id
            )
        )
        or 0
    )
    existing_matches = int(
        db.scalar(
            select(func.count(TournamentMatch.id)).where(
                TournamentMatch.tournament_id == tournament_id
            )
        )
        or 0
    )
    if existing_teams or existing_matches:
        raise HTTPException(
            status_code=400,
            detail=(
                "Giải đấu đã có đội hoặc lịch thi đấu. "
                "Không thể nhập hàng loạt đè lên dữ liệu hiện có."
            ),
        )

    prepared_groups: list[tuple[str, list[dict]]] = []
    total_teams = 0
    pending_total = 0
    for group_index, group_in in enumerate(groups_in):
        group_name = (group_in.name or "").strip() or _group_label(group_index)
        if len(group_name) > 50:
            raise HTTPException(status_code=400, detail="Tên bảng tối đa 50 ký tự")
        prepared_teams: list[dict] = []
        for team_in in group_in.teams or []:
            players_in = [player for player in (team_in.player1, team_in.player2) if player is not None]
            resolved: list[tuple[int | None, str | None, str, str]] = []
            for player in players_in:
                name = (player.name or "").strip()
                member_id = player.member_id
                if not name and member_id is None:
                    raise HTTPException(
                        status_code=400,
                        detail="Mỗi VĐV trong đội cần có tên hoặc mã thành viên",
                    )
                level = normalize_level(player.level)
                if player.level and level is None:
                    raise HTTPException(
                        status_code=400,
                        detail=f"Trình độ VĐV '{name or member_id}' không hợp lệ (chỉ nhận A, B, C hoặc D)",
                    )
                gender = normalize_gender(player.gender)
                if player.gender and gender is None:
                    raise HTTPException(
                        status_code=400,
                        detail=f"Giới tính VĐV '{name or member_id}' không hợp lệ (Nam/Nữ/Khác)",
                    )
                if member_id is not None:
                    member = db.get(Member, member_id)
                    if member is None or member.club_id != tournament.club_id:
                        raise HTTPException(
                            status_code=400,
                            detail="Thành viên được chọn không thuộc câu lạc bộ của giải",
                        )
                    name = name or member.name
                resolved.append((member_id, name or None, level or "", gender or ""))

            if len(resolved) > 2:
                raise HTTPException(status_code=400, detail="Mỗi đội tối đa 2 VĐV")
            has_player = any(name or member_id for member_id, name, _, _ in resolved)
            if not has_player and not team_in.is_pending:
                raise HTTPException(
                    status_code=400,
                    detail=(
                        "Không thể lưu đội chỉ có tên mà chưa có VĐV. "
                        "Hãy đánh dấu đội 'Chờ bổ sung' nếu muốn giữ tên đội."
                    ),
                )
            needs_partner = tournament.match_type == "doubles" and len(resolved) < 2
            is_pending = bool(team_in.is_pending) or needs_partner
            if is_pending:
                pending_total += 1

            player_names = [name for _, name, _, _ in resolved if name]
            default_name = " / ".join(player_names) if player_names else "Đội chờ bổ sung"
            team_name = (team_in.name or "").strip() or default_name
            if len(team_name) > 255:
                raise HTTPException(status_code=400, detail="Tên đội tối đa 255 ký tự")

            level = _normalize_team_level(team_in.level)
            if not level:
                levels = [level_item for _, _, level_item, _ in resolved if level_item]
                if levels:
                    ordered = sorted(levels, key=lambda item: LEVEL_SCORE.get(item, 0), reverse=True)
                    level = "-".join(dict.fromkeys(ordered))
            gender = _normalize_team_gender(team_in.gender)
            if not gender:
                genders = [gender_item for _, _, _, gender_item in resolved if gender_item]
                if genders:
                    gender = genders[0] if len(set(genders)) == 1 else "mixed"

            p1 = resolved[0] if len(resolved) > 0 else (None, None, "", "")
            p2 = resolved[1] if len(resolved) > 1 else (None, None, "", "")
            prepared_teams.append(
                {
                    "name": team_name,
                    "player1_id": p1[0],
                    "player1_name": p1[1],
                    "player2_id": p2[0],
                    "player2_name": p2[1],
                    "level": level,
                    "gender": gender,
                    "is_pending": is_pending,
                }
            )
            total_teams += 1
        prepared_groups.append((group_name, prepared_teams))

    if total_teams == 0:
        raise HTTPException(status_code=400, detail="Chưa có đội nào để lưu")

    old_groups = db.scalars(
        select(TournamentGroup).where(TournamentGroup.tournament_id == tournament_id)
    ).all()
    for old_group in old_groups:
        db.delete(old_group)
    db.flush()

    created_groups = 0
    for group_name, teams_data in prepared_groups:
        group = TournamentGroup(tournament_id=tournament_id, name=group_name)
        db.add(group)
        db.flush()
        created_groups += 1
        for team_data in teams_data:
            db.add(
                TournamentTeam(
                    tournament_id=tournament_id,
                    group_id=group.id,
                    **team_data,
                    points=0,
                    matches_played=0,
                    matches_won=0,
                    matches_lost=0,
                    sets_won=0,
                    sets_lost=0,
                    point_difference=0,
                    rank=0,
                )
            )
    db.commit()
    publish_tournament_changed(tournament.club_id, tournament_id, "imported")
    message = f"Đã tạo {total_teams} đội trong {created_groups} bảng."
    if pending_total:
        message += f" Có {pending_total} đội chờ bổ sung (không được xếp lịch)."
    return {
        "success": True,
        "createdGroups": created_groups,
        "createdTeams": total_teams,
        "pendingTeamCount": pending_total,
        "message": message,
    }


def apply_tournament_match_score(
    db: Session,
    tournament: Tournament,
    match: TournamentMatch,
    score: str,
    winner_id: int | None = None,
    *,
    full_sync: bool = True,
) -> TournamentMatch:
    """Apply official score to a tournament match, reusing validation + stats pipeline."""
    if not score:
        raise HTTPException(
            status_code=400, detail="Vui lòng nhập tỉ số cho cả hai bên."
        )
    if not match.team1_id or not match.team2_id:
        raise HTTPException(
            status_code=400,
            detail="Trận đấu chưa đủ hai đội để nhập kết quả.",
        )
    validated_winner = _winner_checks(score, match.team1_id, match.team2_id, winner_id)
    match.score = score
    match.winner_team_id = validated_winner
    match.status = "completed"
    db.flush()
    if full_sync:
        recompute_tournament_team_stats(db, tournament.id)
        sync_tournament_progress(db, tournament.id)
        recompute_member_stats(db, tournament.club_id)
        db.flush()
    return match


@router.put("/tournaments/{tournament_id}/matches/{match_id}", response_model=TournamentMatchOut)
def update_tournament_match(
    tournament_id: int,
    match_id: int,
    payload: TournamentMatchUpdate,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_tournament_admin),
):
    tournament = _get_tournament(db, tournament_id)
    match = db.scalar(
        select(TournamentMatch).where(
            TournamentMatch.id == match_id,
            TournamentMatch.tournament_id == tournament_id,
        )
    )
    if match is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy trận đấu")

    data = payload.model_dump(exclude_unset=True)
    original_team1_id = match.team1_id
    original_team2_id = match.team2_id
    original_court_id = match.court_id
    schedule_fields = {
        "group_id",
        "stage",
        "round_name",
        "team1_id",
        "team2_id",
        "court_id",
        "scheduled_at",
        "order_index",
    }

    status = _effective_status(tournament)
    if status == "completed" and any(field in data for field in schedule_fields):
        raise HTTPException(
            status_code=400,
            detail="Giải đấu đã kết thúc, chỉ có thể sửa tỉ số trận đấu.",
        )
    if "score" in data:
        _require_tournament_started(tournament)
    teams_changed = False

    if any(field in data for field in schedule_fields):
        if "stage" in data:
            stage = (data["stage"] or "").strip()
            if stage not in _MATCH_STAGES:
                raise HTTPException(status_code=400, detail="Vòng đấu không hợp lệ")
            match.stage = stage

        if "round_name" in data:
            round_name = (data["round_name"] or "").strip()
            if round_name:
                match.round_name = round_name

        if "group_id" in data:
            group_id = data["group_id"]
            if group_id is not None:
                _validate_match_group(db, tournament_id, group_id)
                match.group_id = group_id if match.stage == "group" else None
            else:
                match.group_id = None
        elif "stage" in data and match.stage != "group":
            match.group_id = None

        if "team1_id" in data:
            match.team1_id = data["team1_id"]
        if "team2_id" in data:
            match.team2_id = data["team2_id"]
        _validate_match_teams(db, tournament_id, match.team1_id, match.team2_id)

        if "court_id" in data:
            _validate_match_court(db, tournament_id, data["court_id"])
            match.court_id = data["court_id"]

        if "scheduled_at" in data:
            match.scheduled_at = _normalize_match_time(data["scheduled_at"])
        if "order_index" in data:
            match.order_index = int(data["order_index"] or 0)

        teams_changed = (
            match.team1_id != original_team1_id or match.team2_id != original_team2_id
        )
        if teams_changed and match.status == "completed":
            match.score = "Chưa đấu"
            match.winner_team_id = None
            match.status = "pending"

        slot_touched = any(
            field in data
            for field in ("team1_id", "team2_id", "court_id", "scheduled_at")
        )
        if slot_touched and match.status != "completed":
            _validate_match_slot_conflicts(
                db,
                tournament_id,
                match_id=match.id,
                team1_id=match.team1_id,
                team2_id=match.team2_id,
                court_id=match.court_id,
                scheduled_at=match.scheduled_at,
            )

    score_changed = False
    if "score" in data:
        score = (data["score"] or "").strip()
        if not score:
            raise HTTPException(
                status_code=400, detail="Vui lòng nhập tỉ số cho cả hai bên."
            )
        apply_tournament_match_score(
            db,
            tournament,
            match,
            score,
            data.get("winner_team_id", match.winner_team_id),
            full_sync=False,
        )
        score_changed = True

    db.flush()
    recompute_tournament_team_stats(db, tournament_id)
    if "score" in data or teams_changed:
        sync_tournament_progress(db, tournament_id)
    recompute_member_stats(db, tournament.club_id)
    db.commit()
    db.refresh(match)
    if score_changed:
        # Keep a finalized live session in sync when its official score is edited later.
        from . import live as live_router

        live_router.sync_finalized_live_from_match(db, match)
    if match.court_id != original_court_id:
        _sync_tournament_live_courts(db, tournament_id, [match.id])
    publish_tournament_changed(
        tournament.club_id,
        tournament_id,
        "result_updated" if score_changed else "match_updated",
    )
    return _match_out(db, match)


@router.delete("/tournaments/{tournament_id}/matches/{match_id}", status_code=204)
def delete_tournament_match(
    tournament_id: int,
    match_id: int,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_tournament_admin),
):
    tournament = _get_tournament(db, tournament_id)
    _require_tournament_not_completed(
        tournament, "Giải đấu đã kết thúc, không thể xóa trận đấu."
    )
    match = db.scalar(
        select(TournamentMatch).where(
            TournamentMatch.id == match_id,
            TournamentMatch.tournament_id == tournament_id,
        )
    )
    if match is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy trận đấu")
    was_group_match = match.stage == "group"
    for assignment in db.scalars(
        select(TournamentMatchReferee).where(
            TournamentMatchReferee.tournament_match_id == match.id
        )
    ).all():
        db.delete(assignment)
    db.delete(match)
    db.flush()
    recompute_tournament_team_stats(db, tournament_id)
    if was_group_match:
        sync_tournament_progress(db, tournament_id)
    recompute_member_stats(db, tournament.club_id)
    db.commit()
    publish_tournament_changed(tournament.club_id, tournament_id, "match_deleted")
    return Response(status_code=204)


@router.delete(
    "/tournaments/{tournament_id}/matches/{match_id}/result",
    response_model=TournamentMatchOut,
)
def reset_tournament_match_result(
    tournament_id: int,
    match_id: int,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_tournament_admin),
):
    tournament = _get_tournament(db, tournament_id)
    _require_tournament_started(tournament)
    _require_tournament_not_completed(
        tournament, "Giải đấu đã kết thúc, chỉ có thể sửa tỉ số trận đấu."
    )
    match = db.scalar(
        select(TournamentMatch).where(
            TournamentMatch.id == match_id,
            TournamentMatch.tournament_id == tournament_id,
        )
    )
    if match is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy trận đấu")
    match.score = "Chưa đấu"
    match.winner_team_id = None
    match.status = "pending"
    db.flush()
    recompute_tournament_team_stats(db, tournament_id)
    sync_tournament_progress(db, tournament_id)
    recompute_member_stats(db, tournament.club_id)
    db.commit()
    db.refresh(match)
    publish_tournament_changed(tournament.club_id, tournament_id, "result_reset")
    return _match_out(db, match)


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
    publish_tournament_changed(tournament.club_id, tournament.id, "podium_updated")
    return _tournament_out(tournament, _tournament_courts(db, tournament_id))
