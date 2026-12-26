import base64
import binascii
import json
import re
from datetime import date

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import config, hlcp, live_hub, satellite, live_rules
from ..audit import record_audit
from ..database import get_db
from ..models import (
    Club,
    LiveMatch,
    Member,
    RefereeAccount,
    Tournament,
    TournamentCategory,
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
    TournamentCategoryInput,
    TournamentCategoryOut,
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
    TournamentTeamUpdate,
    TournamentUpdate,
)
from ..security import require_club_access, require_club_admin, vietnam_today
from ..services import recompute_member_stats, recompute_tournament_team_stats
from ..tournament_import import (
    LEVEL_SCORE,
    ImportValidationError,
    build_import_preview,
    build_import_template_xlsx,
    normalize_gender,
    normalize_level,
    parse_players,
)
from ..tournament_scheduler import auto_generate_tournament_matches, sync_tournament_progress

router = APIRouter(tags=["tournaments"])

_MANUAL_LEVELS = set(LEVEL_SCORE.keys())
_MANUAL_GENDERS = {"", "male", "female", "other", "mixed"}
_CATEGORY_PAIR_GENDERS = {"", "male", "female", "mixed", "other"}
_TOURNAMENT_FORMATS = {"group_stage_knockout", "round_robin", "knockout"}
_TOURNAMENT_MATCH_TYPES = {"doubles", "singles"}
_MATCH_STAGES = {"group", "quarter_final", "semi_final", "final", "third_place"}
MAX_TOURNAMENT_COURTS = 20
MAX_BACKGROUND_DATA_URL_CHARS = 2_000_000
_BACKGROUND_DATA_URL_PATTERN = re.compile(
    r"^data:image/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$"
)
MATCH_CONFLICT_WINDOW_MINUTES = 10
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


def _normalize_tournament_background(value: str | None) -> str | None:
    raw = str(value or "").strip()
    if not raw:
        return None
    if len(raw) > MAX_BACKGROUND_DATA_URL_CHARS:
        raise HTTPException(
            status_code=400,
            detail=(
                "Ảnh nền giải đấu quá lớn. Vui lòng chọn ảnh nhỏ hơn "
                "(tối đa khoảng 1,5 MB sau khi nén)."
            ),
        )
    match = _BACKGROUND_DATA_URL_PATTERN.match(raw)
    if not match:
        raise HTTPException(
            status_code=400,
            detail="Ảnh nền giải đấu không hợp lệ. Chỉ hỗ trợ ảnh JPEG, PNG hoặc WebP.",
        )
    compact = re.sub(r"\s+", "", match.group(2))
    try:
        decoded = base64.b64decode(compact, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(
            status_code=400,
            detail="Dữ liệu ảnh nền giải đấu bị lỗi. Vui lòng chọn ảnh khác.",
        )
    if not decoded:
        raise HTTPException(
            status_code=400,
            detail="Dữ liệu ảnh nền giải đấu bị lỗi. Vui lòng chọn ảnh khác.",
        )
    return f"data:image/{match.group(1)};base64,{compact}"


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


def _stored_category_rules(
    category: TournamentCategory | None, tournament: Tournament
) -> dict:
    if category is not None and category.live_rules_json:
        try:
            stored = json.loads(category.live_rules_json)
        except (TypeError, ValueError):
            stored = None
        if stored is not None:
            try:
                return live_rules.normalize_rules(stored, tournament.sport)
            except ValueError:
                pass
    return _stored_live_rules(tournament)


def _category_out(
    category: TournamentCategory, tournament: Tournament
) -> TournamentCategoryOut:
    data = TournamentCategoryOut.model_validate(category)
    data.live_rules = _stored_category_rules(category, tournament)
    return data


def _categories_for_tournament(
    db: Session, tournament_id: int
) -> list[TournamentCategory]:
    return list(
        db.scalars(
            select(TournamentCategory)
            .where(TournamentCategory.tournament_id == tournament_id)
            .order_by(TournamentCategory.order_index, TournamentCategory.id)
        ).all()
    )


def _categories_by_tournament(
    db: Session, tournament_ids: list[int]
) -> dict[int, list[TournamentCategory]]:
    grouped: dict[int, list[TournamentCategory]] = {tid: [] for tid in tournament_ids}
    if not tournament_ids:
        return grouped
    rows = db.scalars(
        select(TournamentCategory)
        .where(TournamentCategory.tournament_id.in_(tournament_ids))
        .order_by(
            TournamentCategory.order_index,
            TournamentCategory.id,
        )
    ).all()
    for row in rows:
        grouped.setdefault(row.tournament_id, []).append(row)
    return grouped


def _resolve_category(
    db: Session, tournament: Tournament, category_id: int | None
) -> TournamentCategory | None:
    categories = _categories_for_tournament(db, tournament.id)
    if category_id is not None:
        category = next((item for item in categories if item.id == int(category_id)), None)
        if category is None:
            raise HTTPException(
                status_code=400,
                detail="Hạng mục thi đấu không hợp lệ hoặc không thuộc giải này.",
            )
        return category
    return categories[0] if categories else None


def _normalize_pair_gender(value: str | None) -> str:
    raw = str(value or "").strip().lower()
    if raw not in _CATEGORY_PAIR_GENDERS:
        raise HTTPException(
            status_code=400,
            detail="Loại hạng mục chỉ nhận Đôi nam, Đôi nữ, Đôi nam nữ hoặc Khác",
        )
    return raw


def _normalize_category_level(value: str | None) -> str:
    raw = " ".join(str(value or "").split())
    if not raw:
        return ""
    raw = re.sub(r"^(?:hạng|hang)\s+", "", raw, flags=re.IGNORECASE).strip()
    if not raw:
        raise HTTPException(status_code=400, detail="Hạng/trình độ không hợp lệ.")
    parts = [
        part.strip().upper()
        for part in raw.replace("/", "-").split("-")
        if part.strip()
    ]
    if parts and all(part in _MANUAL_LEVELS for part in parts):
        return "-".join(parts)
    if len(raw) > 20:
        raise HTTPException(
            status_code=400, detail="Hạng/trình độ tối đa 20 ký tự."
        )
    return raw


def _default_category_name(match_type: str, pair_gender: str, level: str) -> str:
    if match_type == "singles":
        base = "Đơn nam" if pair_gender == "male" else (
            "Đơn nữ" if pair_gender == "female" else "Đơn"
        )
    else:
        base = {
            "male": "Đôi nam",
            "female": "Đôi nữ",
            "mixed": "Đôi nam nữ",
        }.get(pair_gender, "Đôi")
    if level:
        base += f" hạng {level}"
    return base


def _normalize_category_spec(
    spec: TournamentCategoryInput,
    *,
    index: int,
    payload: TournamentCreate | TournamentUpdate,
    sport: str,
    default_rules: dict | None,
) -> dict:
    match_type_raw = getattr(spec, "match_type", None) or getattr(payload, "match_type", None) or "doubles"
    match_type = str(match_type_raw).strip()
    if match_type not in _TOURNAMENT_MATCH_TYPES:
        raise HTTPException(status_code=400, detail="Hình thức thi đấu của hạng mục không hợp lệ")
    fmt_raw = getattr(spec, "format", None) or getattr(payload, "format", None) or "group_stage_knockout"
    fmt = str(fmt_raw).strip()
    if fmt not in _TOURNAMENT_FORMATS:
        raise HTTPException(status_code=400, detail="Thể thức thi đấu của hạng mục không hợp lệ")
    pair_gender = _normalize_pair_gender(getattr(spec, "pair_gender", None))
    if match_type == "singles" and pair_gender == "mixed":
        raise HTTPException(
            status_code=400,
            detail="Thể thức 1-1 không thể là Đôi nam nữ. Hãy chọn Đơn nam hoặc Đơn nữ.",
        )
    level = _normalize_category_level(getattr(spec, "level", None))
    group_count = _validate_group_count(
        spec.group_count if spec.group_count is not None else getattr(payload, "group_count", 1)
    )
    rules_raw = spec.live_rules if spec.live_rules is not None else default_rules
    rules = normalize_tournament_live_rules(rules_raw, sport)
    auto_advance = (
        bool(spec.auto_advance_knockout)
        if spec.auto_advance_knockout is not None
        else bool(getattr(payload, "auto_advance_knockout", True))
    )
    has_third = (
        bool(spec.has_third_place_match)
        if spec.has_third_place_match is not None
        else bool(getattr(payload, "has_third_place_match", False))
    )
    name = (spec.name or "").strip() or _default_category_name(match_type, pair_gender, level)
    if len(name) > 160:
        raise HTTPException(status_code=400, detail="Tên hạng mục tối đa 160 ký tự")
    return {
        "name": name,
        "format": fmt,
        "match_type": match_type,
        "pair_gender": pair_gender,
        "level": level,
        "group_count": group_count,
        "live_rules_json": json.dumps(rules, ensure_ascii=False),
        "auto_advance_knockout": auto_advance,
        "has_third_place_match": has_third,
    }


def _validate_score_against_rules(score: str, sets: list[tuple[int, int]], rules: dict) -> None:
    mode = rules.get("scoringMode") or "points"
    if mode == "goals":
        if not rules.get("allowDraw") and any(left == right for left, right in sets):
            raise HTTPException(
                status_code=400,
                detail=f"Tỉ số '{score}' không hợp lệ: luật giải không cho phép hòa.",
            )
        return
    target = int(rules.get("pointsToWin") or 21)
    win_by = int(rules.get("winBy") or 2)
    cap = rules.get("cap")
    sets_to_win = int(rules.get("setsToWin") or 1)
    unit = rules.get("scoreUnit") or "điểm"
    max_sets = sets_to_win * 2 - 1
    if len(sets) > max_sets:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Tỉ số '{score}' không hợp lệ: luật giải đấu này tối đa {max_sets} ván "
                f"(thắng {sets_to_win} ván)."
            ),
        )
    running = [0, 0]
    for index, (left, right) in enumerate(sets, start=1):
        if left == right:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Tỉ số hòa không hợp lệ ở ván {index} ({left}-{right}) trong tỉ số '{score}': "
                    f"theo luật giải cần đạt {target} {unit} và cách biệt {win_by}"
                    + (f" (hoặc chạm trần {cap} {unit} khi đang dẫn)." if cap else ".")
                ),
            )
        winner = live_rules.period_winner(left, right, rules)
        if winner is None:
            reason = f"cần đạt {target} {unit} và cách biệt {win_by}"
            if cap:
                reason += f" (hoặc chạm trần {cap} {unit} khi đang dẫn)"
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Ván {index} ({left}-{right}) trong tỉ số '{score}' không hợp lệ: "
                    f"theo luật giải {reason}."
                ),
            )
        running[winner - 1] += 1
        if running[0] >= sets_to_win or running[1] >= sets_to_win:
            if index != len(sets):
                raise HTTPException(
                    status_code=400,
                    detail=(
                        f"Tỉ số '{score}' không hợp lệ: trận đã kết thúc sau ván {index} "
                        f"(tỉ số ván {running[0]}-{running[1]}), không thể thi đấu thêm ván."
                    ),
                )
            break
    if max(running) != sets_to_win:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Tỉ số '{score}' chưa hợp lệ để kết thúc trận: cần thắng {sets_to_win} ván "
                f"(hiện {running[0]}-{running[1]})."
            ),
        )


def _club_public_read_allowed(db: Session, club_id: int) -> bool:
    club = db.get(Club, club_id)
    return bool(club is not None and getattr(club, "is_public", False))


def _require_club_read_access(request: Request, club_id: int, db: Session) -> None:
    try:
        require_club_access(request, club_id, db)
    except HTTPException as exc:
        if exc.status_code in (401, 403) and _club_public_read_allowed(db, club_id):
            return
        raise


def _category_rules_for_match(
    db: Session, tournament: Tournament, match: TournamentMatch
) -> dict:
    category = db.get(TournamentCategory, match.category_id) if match.category_id else None
    return _stored_category_rules(category, tournament)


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
    tournament: Tournament,
    courts: list[TournamentCourt] | None = None,
    categories: list[TournamentCategory] | None = None,
) -> TournamentOut:
    data = TournamentOut.model_validate(tournament)
    data.courts = [TournamentCourtOut.model_validate(court) for court in (courts or [])]
    data.status = _effective_status(tournament)
    data.live_rules = _stored_live_rules(tournament)
    data.categories = [
        _category_out(category, tournament) for category in (categories or [])
    ]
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


def _team_participants(
    db: Session, team_ids: set[int] | list[int] | tuple[int, ...]
) -> tuple[dict[int, TournamentTeam], set[int], dict[str, str]]:
    ids = {int(tid) for tid in team_ids if tid is not None}
    teams: dict[int, TournamentTeam] = {}
    if ids:
        teams = {
            team.id: team
            for team in db.scalars(
                select(TournamentTeam).where(TournamentTeam.id.in_(ids))
            ).all()
        }
    member_ids: set[int] = set()
    guest_names: dict[str, str] = {}
    for team in teams.values():
        if team.player1_id is not None:
            member_ids.add(team.player1_id)
        if team.player2_id is not None:
            member_ids.add(team.player2_id)
        for member_id, raw_name in (
            (team.player1_id, team.player1_name),
            (team.player2_id, team.player2_name),
        ):
            if member_id is not None:
                continue
            name = (raw_name or "").strip()
            if name:
                guest_names.setdefault(name.casefold(), name)
    return teams, member_ids, guest_names


def _validate_referee_slot_conflict(
    db: Session,
    tournament_id: int,
    *,
    match_id: int | None,
    referee_id: int | None,
    scheduled_at: str | None,
) -> None:
    if referee_id is None:
        return
    start = _time_to_minutes(scheduled_at)
    if start is None:
        return
    stmt = (
        select(TournamentMatch)
        .join(
            TournamentMatchReferee,
            TournamentMatchReferee.tournament_match_id == TournamentMatch.id,
        )
        .where(
            TournamentMatch.tournament_id == tournament_id,
            TournamentMatch.status != "completed",
            TournamentMatchReferee.referee_id == referee_id,
        )
    )
    if match_id is not None:
        stmt = stmt.where(TournamentMatch.id != match_id)
    conflicts = db.scalars(stmt.order_by(TournamentMatch.id)).all()
    if not conflicts:
        return
    account = db.get(RefereeAccount, referee_id)
    referee_name = account.full_name if account is not None else f"#{referee_id}"
    for other in conflicts:
        other_start = _time_to_minutes(other.scheduled_at)
        if other_start is None:
            continue
        if abs(other_start - start) >= MATCH_CONFLICT_WINDOW_MINUTES:
            continue
        raise HTTPException(
            status_code=400,
            detail=(
                f"Trùng trọng tài: '{referee_name}' đã được phân công trận "
                f"{_match_display_label(other)} lúc {other.scheduled_at}. "
                "Một trọng tài không thể điều hành đồng thời 2 trận."
            ),
        )


def _validate_match_slot_conflicts(
    db: Session,
    tournament_id: int,
    *,
    match_id: int | None,
    team1_id: int | None,
    team2_id: int | None,
    court_id: int | None,
    scheduled_at: str | None,
    referee_id: int | None = None,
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
    current_teams, current_member_ids, current_guests = _team_participants(
        db, team_ids
    )
    court = db.get(TournamentCourt, court_id) if court_id is not None else None
    for other in others:
        other_start = _time_to_minutes(other.scheduled_at)
        if other_start is None:
            continue
        if abs(other_start - start) >= MATCH_CONFLICT_WINDOW_MINUTES:
            continue
        other_teams_in_match = {
            tid for tid in (other.team1_id, other.team2_id) if tid is not None
        }
        shared = team_ids & other_teams_in_match
        if shared:
            shared_id = next(iter(shared))
            team = current_teams.get(shared_id)
            team_name = team.name if team is not None else f"#{shared_id}"
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Trùng đội: '{team_name}' đã được xếp ở trận "
                    f"{_match_display_label(other)} lúc {other.scheduled_at}. "
                    "Một đội không thể thi đấu đồng thời 2 sân."
                ),
            )
        _, other_match_members, other_match_guests = _team_participants(
            db, other_teams_in_match
        )
        shared_members = current_member_ids & other_match_members
        if shared_members:
            shared_member_id = next(iter(shared_members))
            member = db.get(Member, shared_member_id)
            member_name = member.name if member is not None else f"#{shared_member_id}"
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Trùng vận động viên: '{member_name}' đã được xếp ở trận "
                    f"{_match_display_label(other)} lúc {other.scheduled_at}. "
                    "Một vận động viên không thể thi đấu đồng thời 2 trận."
                ),
            )
        shared_guests = set(current_guests) & set(other_match_guests)
        if shared_guests:
            guest_key = next(iter(shared_guests))
            guest_name = current_guests.get(guest_key) or guest_key
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Trùng vận động viên khách: '{guest_name}' đã được xếp ở trận "
                    f"{_match_display_label(other)} lúc {other.scheduled_at}. "
                    "Một vận động viên không thể thi đấu đồng thời 2 trận."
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
    _validate_referee_slot_conflict(
        db,
        tournament_id,
        match_id=match_id,
        referee_id=referee_id,
        scheduled_at=scheduled_at,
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
    _require_club_read_access(request, club_id, db)
    rows = db.scalars(
        select(Tournament)
        .where(Tournament.club_id == club_id)
        .order_by(Tournament.id.desc())
    ).all()
    ids = [row.id for row in rows]
    courts_map = _courts_by_tournament(db, ids)
    categories_map = _categories_by_tournament(db, ids)
    return [
        _tournament_out(row, courts_map.get(row.id), categories_map.get(row.id))
        for row in rows
    ]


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
    background_url = _normalize_tournament_background(payload.background_url)
    sport = (payload.sport or "Cầu lông").strip() or "Cầu lông"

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

    specs = list(payload.categories or [])
    if not specs:
        specs = [
            TournamentCategoryInput(
                name="Nội dung chính",
                format=payload.format,
                match_type=payload.match_type,
                group_count=group_count,
                live_rules=payload.live_rules,
                auto_advance_knockout=payload.auto_advance_knockout,
                has_third_place_match=payload.has_third_place_match,
            )
        ]
    prepared_categories: list[dict] = []
    seen_names: set[str] = set()
    for index, spec in enumerate(specs):
        normalized = _normalize_category_spec(
            spec,
            index=index,
            payload=payload,
            sport=sport,
            default_rules=payload.live_rules,
        )
        key = normalized["name"].casefold()
        if key in seen_names:
            raise HTTPException(
                status_code=400,
                detail=f"Tên hạng mục '{normalized['name']}' bị trùng. Mỗi hạng mục cần tên riêng.",
            )
        seen_names.add(key)
        prepared_categories.append(normalized)

    first_category = prepared_categories[0]
    tournament = Tournament(
        club_id=club_id,
        name=payload.name.strip(),
        description=payload.description or "",
        sport=sport,
        format=first_category["format"],
        match_type=first_category["match_type"],
        status="scheduled",
        prize_pool=(payload.prize_pool or "").strip(),
        start_date=start_date,
        end_date=end_date,
        rules_note=(payload.rules_note or "").strip(),
        live_rules_json=first_category["live_rules_json"],
        background_url=background_url,
        champion_team="Chờ xác định",
        runner_up_team="Chờ xác định",
        third_place_team="Chờ xác định",
        auto_advance_knockout=first_category["auto_advance_knockout"],
        has_third_place_match=first_category["has_third_place_match"],
    )
    db.add(tournament)
    db.flush()

    created_categories: list[TournamentCategory] = []
    for index, category_data in enumerate(prepared_categories):
        category = TournamentCategory(
            tournament_id=tournament.id,
            name=category_data["name"],
            format=category_data["format"],
            match_type=category_data["match_type"],
            pair_gender=category_data["pair_gender"],
            level=category_data["level"],
            status="scheduled",
            champion_team="Chờ xác định",
            runner_up_team="Chờ xác định",
            third_place_team="Chờ xác định",
            live_rules_json=category_data["live_rules_json"],
            auto_advance_knockout=category_data["auto_advance_knockout"],
            has_third_place_match=category_data["has_third_place_match"],
            order_index=index,
        )
        db.add(category)
        db.flush()
        created_categories.append(category)
        for group_index in range(category_data["group_count"]):
            db.add(
                TournamentGroup(
                    tournament_id=tournament.id,
                    category_id=category.id,
                    name=_group_label(group_index),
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
    return _tournament_out(tournament, created_courts, created_categories)


@router.put("/tournaments/{tournament_id}", response_model=TournamentOut)
def update_tournament(
    tournament_id: int,
    payload: TournamentUpdate,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_tournament_admin),
):
    tournament = _get_tournament(db, tournament_id)
    data = payload.model_dump(exclude_unset=True)
    is_completed = _effective_status(tournament) == "completed"
    default_category = _resolve_category(db, tournament, None)
    default_category_id = default_category.id if default_category is not None else None

    if is_completed:
        allowed_fields = {"name", "description", "rules_note", "prize_pool", "background_url"}
        locked_changes: list[str] = []
        for key in list(data.keys()):
            if key in allowed_fields:
                continue
            value = data[key]
            if value is None:
                data.pop(key, None)
                continue
            unchanged = False
            if key in ("format", "match_type"):
                unchanged = str(value).strip() == str(
                    getattr(default_category, key)
                    if default_category is not None
                    else getattr(tournament, key)
                )
            elif key == "sport":
                unchanged = ((value or "").strip() or "Cầu lông") == (
                    tournament.sport or "Cầu lông"
                )
            elif key in ("start_date", "end_date"):
                current = (getattr(tournament, key) or "").strip()
                unchanged = (str(value).strip() == current)
            elif key == "live_rules":
                try:
                    normalized = normalize_tournament_live_rules(value, tournament.sport)
                    unchanged = normalized == _stored_live_rules(tournament)
                except HTTPException:
                    unchanged = False
            elif key == "auto_advance_knockout":
                current = (
                    default_category.auto_advance_knockout
                    if default_category is not None
                    else tournament.auto_advance_knockout
                )
                unchanged = bool(value) == bool(current)
            elif key == "has_third_place_match":
                current = (
                    default_category.has_third_place_match
                    if default_category is not None
                    else tournament.has_third_place_match
                )
                unchanged = bool(value) == bool(current)
            elif key == "group_count":
                current_count = int(
                    db.scalar(
                        select(func.count(TournamentGroup.id)).where(
                            TournamentGroup.tournament_id == tournament_id,
                            *(
                                [TournamentGroup.category_id == default_category_id]
                                if default_category_id is not None
                                else []
                            ),
                        )
                    )
                    or 0
                )
                unchanged = int(value or 0) == current_count
            elif key == "courts":
                existing_names = [court.name for court in _tournament_courts(db, tournament_id)]
                try:
                    incoming = [name for _, name in _parse_court_inputs(value)]
                except HTTPException:
                    incoming = None
                unchanged = incoming == existing_names
            elif key == "background_url":
                try:
                    unchanged = _normalize_tournament_background(value) == (
                        tournament.background_url or None
                    )
                except HTTPException:
                    unchanged = False
            if unchanged:
                data.pop(key, None)
            else:
                locked_changes.append(key)
        if locked_changes:
            raise HTTPException(
                status_code=400,
                detail=(
                    "Giải đấu đã kết thúc, chỉ có thể sửa tên, mô tả, ghi chú và giải thưởng. "
                    "Kết quả, lịch thi đấu, thể thức, sân đấu và cấu hình hạng mục đã bị khóa."
                ),
            )

    match_stmt = select(func.count(TournamentMatch.id)).where(
        TournamentMatch.tournament_id == tournament_id
    )
    completed_stmt = select(func.count(TournamentMatch.id)).where(
        TournamentMatch.tournament_id == tournament_id,
        TournamentMatch.status == "completed",
    )
    if default_category_id is not None:
        match_stmt = match_stmt.where(TournamentMatch.category_id == default_category_id)
        completed_stmt = completed_stmt.where(
            TournamentMatch.category_id == default_category_id
        )
    match_count = int(db.scalar(match_stmt) or 0)
    completed_match_count = int(db.scalar(completed_stmt) or 0)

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
        rules_json = json.dumps(
            normalize_tournament_live_rules(data["live_rules"], tournament.sport),
            ensure_ascii=False,
        )
        tournament.live_rules_json = rules_json
        if default_category is not None:
            default_category.live_rules_json = rules_json

    auto_advance_changed = False
    if "auto_advance_knockout" in data and data["auto_advance_knockout"] is not None:
        new_auto_advance = bool(data["auto_advance_knockout"])
        auto_advance_changed = tournament.auto_advance_knockout != new_auto_advance
        tournament.auto_advance_knockout = new_auto_advance
        if default_category is not None and default_category.auto_advance_knockout != new_auto_advance:
            auto_advance_changed = True
            default_category.auto_advance_knockout = new_auto_advance

    third_place_changed = False
    if "has_third_place_match" in data and data["has_third_place_match"] is not None:
        new_third = bool(data["has_third_place_match"])
        if tournament.has_third_place_match != new_third:
            third_place_changed = True
        tournament.has_third_place_match = new_third
        if default_category is not None and default_category.has_third_place_match != new_third:
            third_place_changed = True
            default_category.has_third_place_match = new_third
        if not new_third:
            third_stmt = select(TournamentMatch).where(
                TournamentMatch.tournament_id == tournament_id,
                TournamentMatch.stage == "third_place",
                TournamentMatch.status == "pending",
                TournamentMatch.team1_id.is_(None),
                TournamentMatch.team2_id.is_(None),
            )
            if default_category_id is not None:
                third_stmt = third_stmt.where(
                    TournamentMatch.category_id == default_category_id
                )
            for placeholder in db.scalars(third_stmt).all():
                db.delete(placeholder)

    if "format" in data:
        fmt = (data["format"] or "").strip()
        if fmt not in _TOURNAMENT_FORMATS:
            raise HTTPException(status_code=400, detail="Thể thức thi đấu không hợp lệ")
        if fmt != (default_category.format if default_category is not None else tournament.format) and match_count > 0:
            raise HTTPException(
                status_code=400,
                detail="Không thể đổi thể thức khi giải đã có lịch thi đấu.",
            )
        tournament.format = fmt
        if default_category is not None:
            default_category.format = fmt

    if "match_type" in data:
        match_type = (data["match_type"] or "").strip()
        if match_type not in _TOURNAMENT_MATCH_TYPES:
            raise HTTPException(status_code=400, detail="Hình thức thi đấu không hợp lệ")
        tournament.match_type = match_type
        if default_category is not None:
            default_category.match_type = match_type

    for field in ("description", "prize_pool", "rules_note"):
        if field in data:
            setattr(tournament, field, (data[field] or "").strip())

    if "background_url" in data:
        tournament.background_url = _normalize_tournament_background(data["background_url"])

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
        group_stmt = select(TournamentGroup).where(
            TournamentGroup.tournament_id == tournament_id
        )
        if default_category_id is not None:
            group_stmt = group_stmt.where(
                TournamentGroup.category_id == default_category_id
            )
        current_groups = list(db.scalars(group_stmt.order_by(TournamentGroup.id)).all())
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
                            category_id=default_category_id,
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

    effective_format = (
        default_category.format if default_category is not None else tournament.format
    )
    if (auto_advance_changed or third_place_changed) and (
        effective_format in ("group_stage_knockout", "knockout")
    ):
        sync_tournament_progress(db, tournament_id, default_category_id)

    db.commit()
    db.refresh(tournament)
    if courts_changed:
        _sync_tournament_live_courts(db, tournament_id)
    publish_tournament_changed(tournament.club_id, tournament.id, "updated")
    return _tournament_out(
        tournament,
        _tournament_courts(db, tournament_id),
        _categories_for_tournament(db, tournament_id),
    )


@router.delete("/tournaments/{tournament_id}", status_code=204)
def delete_tournament(
    tournament_id: int,
    db: Session = Depends(get_db),
    admin: dict = Depends(require_tournament_admin),
):
    tournament = _get_tournament(db, tournament_id)
    club_id = tournament.club_id
    tournament_name = tournament.name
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
    for category in db.scalars(
        select(TournamentCategory).where(
            TournamentCategory.tournament_id == tournament_id
        )
    ).all():
        db.delete(category)
    db.flush()
    db.delete(tournament)
    db.flush()
    record_audit(
        db,
        actor=str(admin.get("username") or "admin"),
        role="club_admin",
        action="club_delete_tournament",
        club_id=club_id,
        details=f"tournament_id={tournament_id}, name={tournament_name}",
    )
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
    _require_club_read_access(request, tournament.club_id, db)
    categories = _categories_for_tournament(db, tournament_id)
    groups = db.scalars(
        select(TournamentGroup)
        .where(TournamentGroup.tournament_id == tournament_id)
        .order_by(TournamentGroup.category_id, TournamentGroup.id)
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
        "tournament": _tournament_out(tournament, courts, categories),
        "categories": [_category_out(category, tournament) for category in categories],
        "groups": [TournamentGroupOut.model_validate(group) for group in groups],
        "teams": [TournamentTeamOut.model_validate(team) for team in teams],
        "matches": match_payloads,
    }


@router.post(
    "/tournaments/{tournament_id}/categories",
    response_model=TournamentCategoryOut,
    status_code=201,
)
def create_tournament_category(
    tournament_id: int,
    payload: TournamentCategoryInput,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_tournament_admin),
):
    tournament = _get_tournament(db, tournament_id)
    _require_tournament_not_completed(
        tournament, "Giải đấu đã kết thúc, không thể thêm hạng mục."
    )
    existing = _categories_for_tournament(db, tournament_id)
    pseudo_payload = TournamentCreate(
        name=tournament.name,
        sport=tournament.sport,
        format=tournament.format,
        match_type=tournament.match_type,
        group_count=max(1, len([g for g in db.scalars(select(TournamentGroup).where(TournamentGroup.tournament_id == tournament_id, TournamentGroup.category_id == (existing[0].id if existing else -1))).all()]) or 2),
        live_rules=_stored_live_rules(tournament),
        auto_advance_knockout=tournament.auto_advance_knockout,
        has_third_place_match=tournament.has_third_place_match,
    )
    normalized = _normalize_category_spec(
        payload,
        index=len(existing),
        payload=pseudo_payload,
        sport=tournament.sport or "Cầu lông",
        default_rules=_stored_live_rules(tournament),
    )
    if any(category.name.casefold() == normalized["name"].casefold() for category in existing):
        raise HTTPException(
            status_code=400,
            detail=f"Tên hạng mục '{normalized['name']}' đã tồn tại trong giải.",
        )
    category = TournamentCategory(
        tournament_id=tournament_id,
        name=normalized["name"],
        format=normalized["format"],
        match_type=normalized["match_type"],
        pair_gender=normalized["pair_gender"],
        level=normalized["level"],
        status="scheduled",
        champion_team="Chờ xác định",
        runner_up_team="Chờ xác định",
        third_place_team="Chờ xác định",
        live_rules_json=normalized["live_rules_json"],
        auto_advance_knockout=normalized["auto_advance_knockout"],
        has_third_place_match=normalized["has_third_place_match"],
        order_index=len(existing),
    )
    db.add(category)
    db.flush()
    for group_index in range(normalized["group_count"]):
        db.add(
            TournamentGroup(
                tournament_id=tournament_id,
                category_id=category.id,
                name=_group_label(group_index),
            )
        )
    db.commit()
    db.refresh(category)
    publish_tournament_changed(tournament.club_id, tournament_id, "category_added")
    return _category_out(category, tournament)


@router.put(
    "/tournaments/{tournament_id}/categories/{category_id}",
    response_model=TournamentCategoryOut,
)
def update_tournament_category(
    tournament_id: int,
    category_id: int,
    payload: TournamentCategoryInput,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_tournament_admin),
):
    tournament = _get_tournament(db, tournament_id)
    _require_tournament_not_completed(
        tournament, "Giải đấu đã kết thúc, không thể chỉnh sửa hạng mục."
    )
    category = db.scalar(
        select(TournamentCategory).where(
            TournamentCategory.id == category_id,
            TournamentCategory.tournament_id == tournament_id,
        )
    )
    if category is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy hạng mục thi đấu")
    other_categories = [
        item
        for item in _categories_for_tournament(db, tournament_id)
        if item.id != category.id
    ]
    category_match_count = int(
        db.scalar(
            select(func.count(TournamentMatch.id)).where(
                TournamentMatch.tournament_id == tournament_id,
                TournamentMatch.category_id == category.id,
            )
        )
        or 0
    )
    category_completed_count = int(
        db.scalar(
            select(func.count(TournamentMatch.id)).where(
                TournamentMatch.tournament_id == tournament_id,
                TournamentMatch.category_id == category.id,
                TournamentMatch.status == "completed",
            )
        )
        or 0
    )
    data = payload.model_dump(exclude_unset=True)
    pseudo_payload = TournamentCreate(
        name=tournament.name,
        sport=tournament.sport,
        format=category.format,
        match_type=category.match_type,
        group_count=1,
        live_rules=_stored_category_rules(category, tournament),
        auto_advance_knockout=category.auto_advance_knockout,
        has_third_place_match=category.has_third_place_match,
    )
    merged = TournamentCategoryInput(
        name=data.get("name", category.name),
        format=data.get("format", category.format),
        match_type=data.get("match_type", category.match_type),
        pair_gender=data.get("pair_gender", category.pair_gender),
        level=data.get("level", category.level),
        group_count=data.get("group_count"),
        live_rules=data.get("live_rules"),
        auto_advance_knockout=data.get("auto_advance_knockout", category.auto_advance_knockout),
        has_third_place_match=data.get("has_third_place_match", category.has_third_place_match),
    )
    normalized = _normalize_category_spec(
        merged,
        index=category.order_index,
        payload=pseudo_payload,
        sport=tournament.sport or "Cầu lông",
        default_rules=_stored_category_rules(category, tournament),
    )
    if any(item.name.casefold() == normalized["name"].casefold() for item in other_categories):
        raise HTTPException(
            status_code=400,
            detail=f"Tên hạng mục '{normalized['name']}' đã tồn tại trong giải.",
        )
    if normalized["format"] != category.format and category_match_count > 0:
        raise HTTPException(
            status_code=400,
            detail="Không thể đổi thể thức hạng mục khi hạng mục đã có lịch thi đấu.",
        )
    if normalized["match_type"] != category.match_type and category_match_count > 0:
        raise HTTPException(
            status_code=400,
            detail="Không thể đổi hình thức 1-1/2-2 khi hạng mục đã có lịch thi đấu.",
        )
    category.name = normalized["name"]
    category.format = normalized["format"]
    category.match_type = normalized["match_type"]
    category.pair_gender = normalized["pair_gender"]
    category.level = normalized["level"]
    if "live_rules" in data and data["live_rules"] is not None:
        category.live_rules_json = normalized["live_rules_json"]
    auto_changed = category.auto_advance_knockout != normalized["auto_advance_knockout"]
    third_changed = category.has_third_place_match != normalized["has_third_place_match"]
    category.auto_advance_knockout = normalized["auto_advance_knockout"]
    category.has_third_place_match = normalized["has_third_place_match"]
    if not category.has_third_place_match:
        for placeholder in db.scalars(
            select(TournamentMatch).where(
                TournamentMatch.tournament_id == tournament_id,
                TournamentMatch.category_id == category.id,
                TournamentMatch.stage == "third_place",
                TournamentMatch.status == "pending",
                TournamentMatch.team1_id.is_(None),
                TournamentMatch.team2_id.is_(None),
            )
        ).all():
            db.delete(placeholder)

    if "group_count" in data and data["group_count"] is not None:
        new_count = _validate_group_count(data["group_count"])
        current_groups = list(
            db.scalars(
                select(TournamentGroup)
                .where(
                    TournamentGroup.tournament_id == tournament_id,
                    TournamentGroup.category_id == category.id,
                )
                .order_by(TournamentGroup.id)
            ).all()
        )
        if new_count != len(current_groups):
            if category_completed_count > 0:
                raise HTTPException(
                    status_code=400,
                    detail="Hạng mục đã có kết quả thi đấu, không thể đổi số bảng.",
                )
            if new_count > len(current_groups):
                for index in range(len(current_groups), new_count):
                    db.add(
                        TournamentGroup(
                            tournament_id=tournament_id,
                            category_id=category.id,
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

    if auto_changed or third_changed:
        sync_tournament_progress(db, tournament_id, category.id)
    db.commit()
    db.refresh(category)
    publish_tournament_changed(tournament.club_id, tournament_id, "category_updated")
    return _category_out(category, tournament)


@router.delete(
    "/tournaments/{tournament_id}/categories/{category_id}", status_code=204
)
def delete_tournament_category(
    tournament_id: int,
    category_id: int,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_tournament_admin),
):
    tournament = _get_tournament(db, tournament_id)
    _require_tournament_not_completed(
        tournament, "Giải đấu đã kết thúc, không thể xóa hạng mục."
    )
    category = db.scalar(
        select(TournamentCategory).where(
            TournamentCategory.id == category_id,
            TournamentCategory.tournament_id == tournament_id,
        )
    )
    if category is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy hạng mục thi đấu")
    all_categories = _categories_for_tournament(db, tournament_id)
    if len(all_categories) <= 1:
        raise HTTPException(
            status_code=400,
            detail="Giải đấu cần ít nhất một hạng mục. Không thể xóa hạng mục cuối cùng.",
        )
    team_count = int(
        db.scalar(
            select(func.count(TournamentTeam.id)).where(
                TournamentTeam.tournament_id == tournament_id,
                TournamentTeam.category_id == category.id,
            )
        )
        or 0
    )
    match_count = int(
        db.scalar(
            select(func.count(TournamentMatch.id)).where(
                TournamentMatch.tournament_id == tournament_id,
                TournamentMatch.category_id == category.id,
            )
        )
        or 0
    )
    if team_count or match_count:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Hạng mục '{category.name}' đã có đội hoặc trận đấu nên không thể xóa. "
                "Hãy xóa đội/trận của hạng mục trước."
            ),
        )
    for group in db.scalars(
        select(TournamentGroup).where(
            TournamentGroup.tournament_id == tournament_id,
            TournamentGroup.category_id == category.id,
        )
    ).all():
        db.delete(group)
    db.delete(category)
    db.commit()
    publish_tournament_changed(tournament.club_id, tournament_id, "category_deleted")
    return Response(status_code=204)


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
    return _tournament_out(
        tournament,
        _tournament_courts(db, tournament_id),
        _categories_for_tournament(db, tournament_id),
    )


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


def _team_category(
    db: Session,
    tournament: Tournament,
    *,
    category_id: int | None,
    group_id: int | None = None,
) -> TournamentCategory | None:
    if category_id is not None:
        category = _resolve_category(db, tournament, category_id)
        group = None
        if group_id is not None:
            group = db.get(TournamentGroup, group_id)
        if (
            category is not None
            and group is not None
            and group.category_id is not None
            and group.category_id != category.id
        ):
            raise HTTPException(
                status_code=400,
                detail="Bảng đấu không thuộc hạng mục đã chọn.",
            )
        return category
    if group_id is not None:
        group = db.get(TournamentGroup, group_id)
        if group is not None and group.tournament_id == tournament.id and group.category_id is not None:
            category = db.get(TournamentCategory, group.category_id)
            if category is not None:
                return category
    return _resolve_category(db, tournament, None)


def _validate_team_group_for_category(
    db: Session,
    tournament_id: int,
    group_id: int | None,
    category: TournamentCategory | None,
) -> TournamentGroup | None:
    if group_id is None:
        return None
    group = db.get(TournamentGroup, group_id)
    if group is None or group.tournament_id != tournament_id:
        raise HTTPException(status_code=400, detail="Bảng đấu không hợp lệ")
    if (
        category is not None
        and group.category_id is not None
        and group.category_id != category.id
    ):
        raise HTTPException(
            status_code=400,
            detail="Bảng đấu không thuộc hạng mục đã chọn.",
        )
    return group


def _validate_team_category_gender(
    db: Session,
    category: TournamentCategory | None,
    *,
    player1_id: int | None,
    player2_id: int | None,
    team_gender: str,
) -> None:
    if category is None:
        return
    expected = (category.pair_gender or "").strip().lower()
    if expected not in ("male", "female", "mixed"):
        return
    known: list[str] = []
    for member_id in (player1_id, player2_id):
        if member_id is None:
            continue
        member = db.get(Member, member_id)
        if member is not None and member.gender in ("male", "female"):
            known.append(member.gender)
    category_label = category.name or "hạng mục này"
    if expected in ("male", "female"):
        expected_vn = "nam" if expected == "male" else "nữ"
        opposite = "female" if expected == "male" else "male"
        if opposite in known or team_gender in (opposite, "mixed"):
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Hạng mục '{category_label}' chỉ nhận VĐV {expected_vn}. "
                    f"Vui lòng chọn VĐV {expected_vn} hoặc đổi hạng mục phù hợp."
                ),
            )
    elif expected == "mixed":
        if len(known) == 2 and sorted(known) != ["female", "male"]:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Hạng mục '{category_label}' là Đôi nam nữ, cần ghép 1 VĐV nam và 1 VĐV nữ. "
                    "Vui lòng kiểm tra lại giới tính VĐV."
                ),
            )
        if team_gender in ("male", "female"):
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Hạng mục '{category_label}' là Đôi nam nữ, cần ghép 1 VĐV nam và 1 VĐV nữ "
                    "(không nhận đội cùng giới)."
                ),
            )


def _derive_team_level(db: Session, player1_id: int | None, player2_id: int | None) -> str:
    member_levels = []
    for member_id in (player1_id, player2_id):
        member = db.get(Member, member_id) if member_id else None
        if member is not None and member.level:
            member_levels.append(member.level)
    if not member_levels:
        return ""
    ordered = sorted(member_levels, key=lambda item: LEVEL_SCORE.get(item, 0), reverse=True)
    return "-".join(dict.fromkeys(ordered))


def _derive_team_gender(db: Session, player1_id: int | None, player2_id: int | None) -> str:
    member_genders = []
    for member_id in (player1_id, player2_id):
        member = db.get(Member, member_id) if member_id else None
        if member is not None and member.gender:
            member_genders.append(member.gender)
    if not member_genders:
        return ""
    return member_genders[0] if len(set(member_genders)) == 1 else "mixed"


def _validate_team_players(
    db: Session,
    tournament: Tournament,
    *,
    match_type: str,
    player1_id: int | None,
    player1_name: str | None,
    player2_id: int | None,
    player2_name: str | None,
    is_pending: bool,
) -> None:
    if player1_id is not None and player1_id == player2_id:
        raise HTTPException(status_code=400, detail="Một VĐV không thể thi đấu ở cả hai vị trí")
    has_p1 = player1_id is not None or bool(player1_name)
    has_p2 = player2_id is not None or bool(player2_name)
    if not has_p1 and not has_p2 and not is_pending:
        raise HTTPException(
            status_code=400,
            detail=(
                "Không thể tạo đội chỉ có tên mà chưa có VĐV. "
                "Hãy thêm VĐV hoặc đánh dấu đội 'Chờ bổ sung' (đội chờ bổ sung sẽ không được xếp lịch)."
            ),
        )
    if match_type == "doubles" and not (has_p1 and has_p2) and not is_pending:
        raise HTTPException(
            status_code=400,
            detail=(
                "Cặp đôi cần đủ 2 VĐV để xếp lịch. Nếu chưa đủ người, hãy đánh dấu đội 'Chờ bổ sung'."
            ),
        )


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
    category = _team_category(
        db, tournament, category_id=payload.category_id, group_id=payload.group_id
    )
    if payload.group_id is not None:
        _validate_team_group_for_category(db, tournament_id, payload.group_id, category)

    player1_id, player1_name = _resolve_team_player(
        db, tournament.club_id, payload.player1_id, payload.player1_name
    )
    player2_id, player2_name = _resolve_team_player(
        db, tournament.club_id, payload.player2_id, payload.player2_name
    )
    match_type = category.match_type if category is not None else tournament.match_type
    _validate_team_players(
        db,
        tournament,
        match_type=match_type,
        player1_id=player1_id,
        player1_name=player1_name,
        player2_id=player2_id,
        player2_name=player2_name,
        is_pending=bool(payload.is_pending),
    )

    level = _normalize_team_level(payload.level) or _derive_team_level(
        db, player1_id, player2_id
    )
    gender = _normalize_team_gender(payload.gender) or _derive_team_gender(
        db, player1_id, player2_id
    )
    _validate_team_category_gender(
        db,
        category,
        player1_id=player1_id,
        player2_id=player2_id,
        team_gender=gender,
    )

    team = TournamentTeam(
        tournament_id=tournament_id,
        category_id=category.id if category is not None else None,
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


@router.put(
    "/tournaments/{tournament_id}/teams/{team_id}", response_model=TournamentTeamOut
)
def update_tournament_team(
    tournament_id: int,
    team_id: int,
    payload: TournamentTeamUpdate,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_tournament_admin),
):
    tournament = _get_tournament(db, tournament_id)
    _require_tournament_not_completed(
        tournament, "Giải đấu đã kết thúc, không thể chỉnh sửa đội/cặp đấu."
    )
    team = db.scalar(
        select(TournamentTeam).where(
            TournamentTeam.id == team_id,
            TournamentTeam.tournament_id == tournament_id,
        )
    )
    if team is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy đội/cặp đấu")
    data = payload.model_dump(exclude_unset=True)

    team_match_count = int(
        db.scalar(
            select(func.count(TournamentMatch.id)).where(
                TournamentMatch.tournament_id == tournament_id,
                (TournamentMatch.team1_id == team.id)
                | (TournamentMatch.team2_id == team.id),
            )
        )
        or 0
    )

    new_group_id = data["group_id"] if "group_id" in data else team.group_id
    requested_category_id = data.get("category_id")
    if requested_category_id is None and "category_id" in data and data["category_id"] is None:
        requested_category_id = None
    if "category_id" in data and requested_category_id is None:
        category = _team_category(db, tournament, category_id=None, group_id=new_group_id)
    elif requested_category_id is not None:
        category = _team_category(
            db, tournament, category_id=requested_category_id, group_id=new_group_id
        )
    else:
        category = _team_category(
            db, tournament, category_id=team.category_id, group_id=new_group_id
        )
    if (
        team_match_count > 0
        and category is not None
        and team.category_id != category.id
    ):
        raise HTTPException(
            status_code=400,
            detail="Đội đã có trận đấu nên không thể chuyển sang hạng mục khác.",
        )
    if team_match_count > 0 and new_group_id != team.group_id:
        raise HTTPException(
            status_code=400,
            detail="Đội đã có trận đấu nên không thể chuyển sang bảng khác.",
        )
    if new_group_id is not None:
        _validate_team_group_for_category(db, tournament_id, new_group_id, category)

    name = (data.get("name", team.name) or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Tên đội/cặp đấu là bắt buộc")

    raw_p1_id = data["player1_id"] if "player1_id" in data else team.player1_id
    raw_p1_name = (
        data["player1_name"] if "player1_name" in data else team.player1_name
    )
    raw_p2_id = data["player2_id"] if "player2_id" in data else team.player2_id
    raw_p2_name = (
        data["player2_name"] if "player2_name" in data else team.player2_name
    )
    player1_id, player1_name = _resolve_team_player(
        db, tournament.club_id, raw_p1_id, raw_p1_name
    )
    player2_id, player2_name = _resolve_team_player(
        db, tournament.club_id, raw_p2_id, raw_p2_name
    )
    is_pending = (
        bool(data["is_pending"]) if "is_pending" in data and data["is_pending"] is not None else team.is_pending
    )
    match_type = category.match_type if category is not None else tournament.match_type
    _validate_team_players(
        db,
        tournament,
        match_type=match_type,
        player1_id=player1_id,
        player1_name=player1_name,
        player2_id=player2_id,
        player2_name=player2_name,
        is_pending=is_pending,
    )
    if "level" in data and data["level"] is not None:
        level = _normalize_team_level(data["level"]) or _derive_team_level(
            db, player1_id, player2_id
        )
    else:
        level = team.level or _derive_team_level(db, player1_id, player2_id)
    if "gender" in data and data["gender"] is not None:
        gender = _normalize_team_gender(data["gender"]) or _derive_team_gender(
            db, player1_id, player2_id
        )
    else:
        gender = _derive_team_gender(db, player1_id, player2_id) or team.gender
    _validate_team_category_gender(
        db,
        category,
        player1_id=player1_id,
        player2_id=player2_id,
        team_gender=gender,
    )

    members_changed = (
        team.player1_id != player1_id
        or team.player2_id != player2_id
        or (team.player1_id is None and team.player1_name != player1_name)
        or (team.player2_id is None and team.player2_name != player2_name)
    )
    team.name = name
    team.category_id = category.id if category is not None else team.category_id
    team.group_id = new_group_id
    team.player1_id = player1_id
    team.player2_id = player2_id
    team.player1_name = player1_name
    team.player2_name = player2_name
    team.level = level
    team.gender = gender
    team.is_pending = is_pending
    db.flush()
    if members_changed:
        scheduled_matches = db.scalars(
            select(TournamentMatch).where(
                TournamentMatch.tournament_id == tournament_id,
                TournamentMatch.status != "completed",
                (TournamentMatch.team1_id == team.id)
                | (TournamentMatch.team2_id == team.id),
            )
        ).all()
        for scheduled_match in scheduled_matches:
            assigned_referee_id = db.scalar(
                select(TournamentMatchReferee.referee_id).where(
                    TournamentMatchReferee.tournament_match_id == scheduled_match.id
                )
            )
            _validate_match_slot_conflicts(
                db,
                tournament_id,
                match_id=scheduled_match.id,
                team1_id=scheduled_match.team1_id,
                team2_id=scheduled_match.team2_id,
                court_id=scheduled_match.court_id,
                scheduled_at=scheduled_match.scheduled_at,
                referee_id=assigned_referee_id,
            )
    if members_changed or team_match_count == 0:
        recompute_tournament_team_stats(db, tournament_id)
        recompute_member_stats(db, tournament.club_id)
    if "is_pending" in data or "group_id" in data or "category_id" in data:
        sync_tournament_progress(db, tournament_id, team.category_id)
    db.commit()
    db.refresh(team)
    publish_tournament_changed(tournament.club_id, tournament_id, "team_updated")
    return team


@router.delete(
    "/tournaments/{tournament_id}/teams/{team_id}", status_code=204
)
def delete_tournament_team(
    tournament_id: int,
    team_id: int,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_tournament_admin),
):
    tournament = _get_tournament(db, tournament_id)
    _require_tournament_not_completed(
        tournament, "Giải đấu đã kết thúc, không thể xóa đội/cặp đấu."
    )
    team = db.scalar(
        select(TournamentTeam).where(
            TournamentTeam.id == team_id,
            TournamentTeam.tournament_id == tournament_id,
        )
    )
    if team is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy đội/cặp đấu")
    linked_matches = list(
        db.scalars(
            select(TournamentMatch).where(
                TournamentMatch.tournament_id == tournament_id,
                (TournamentMatch.team1_id == team.id)
                | (TournamentMatch.team2_id == team.id),
            )
        ).all()
    )
    if any(match.status == "completed" for match in linked_matches):
        raise HTTPException(
            status_code=400,
            detail=(
                f"Đội '{team.name}' đã có kết quả thi đấu nên không thể xóa để bảo toàn lịch sử và bảng xếp hạng. "
                "Hãy chỉnh sửa thông tin đội nếu cần."
            ),
        )
    for match in linked_matches:
        for assignment in db.scalars(
            select(TournamentMatchReferee).where(
                TournamentMatchReferee.tournament_match_id == match.id
            )
        ).all():
            db.delete(assignment)
        db.delete(match)
    db.flush()
    category_id = team.category_id
    db.delete(team)
    db.flush()
    recompute_tournament_team_stats(db, tournament_id)
    sync_tournament_progress(db, tournament_id, category_id)
    recompute_member_stats(db, tournament.club_id)
    db.commit()
    publish_tournament_changed(tournament.club_id, tournament_id, "team_deleted")
    return Response(status_code=204)


def _validate_match_group(db: Session, tournament_id: int, group_id: int | None) -> None:
    if group_id is None:
        return
    group = db.get(TournamentGroup, group_id)
    if group is None or group.tournament_id != tournament_id:
        raise HTTPException(status_code=400, detail="Bảng đấu không hợp lệ")


def _validate_match_teams(
    db: Session,
    tournament_id: int,
    team1_id: int | None,
    team2_id: int | None,
    *,
    category_id: int | None = None,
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
        if (
            category_id is not None
            and team.category_id is not None
            and team.category_id != category_id
        ):
            raise HTTPException(
                status_code=400,
                detail=f"Đội '{team.name}' thuộc hạng mục khác nên không thể xếp vào trận này.",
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
    category = _team_category(
        db, tournament, category_id=payload.category_id, group_id=payload.group_id
    )
    _validate_match_teams(
        db, tournament_id, payload.team1_id, payload.team2_id, category_id=category.id if category else None
    )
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
        category_id=category.id if category else None,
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
    category_id: int | None = Query(default=None),
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_tournament_admin),
):
    tournament = _get_tournament(db, tournament_id)
    _require_tournament_not_completed(
        tournament, "Giải đấu đã kết thúc, không thể xếp lịch thi đấu."
    )
    if category_id is not None:
        _resolve_category(db, tournament, category_id)
    result = auto_generate_tournament_matches(db, tournament_id, category_id)
    db.commit()
    publish_tournament_changed(tournament.club_id, tournament_id, "scheduled")
    return {"created": result.created, "message": result.message}


@router.get("/tournaments/{tournament_id}/import/template")
def download_tournament_import_template(
    tournament_id: int,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_tournament_admin),
):
    _get_tournament(db, tournament_id)
    data = build_import_template_xlsx()
    return Response(
        content=data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": 'attachment; filename="varena-mau-nhap-vdv.xlsx"'
        },
    )


@router.post("/tournaments/{tournament_id}/import/preview")
def preview_tournament_import(
    tournament_id: int,
    payload: ImportFileRequest,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_tournament_admin),
):
    _get_tournament(db, tournament_id)
    raw_mode = (payload.mode or "auto").strip().lower()
    if raw_mode in ("auto", "balanced"):
        mode = "auto"
    elif raw_mode in ("existing", "preset"):
        mode = "existing"
    else:
        raise HTTPException(
            status_code=400,
            detail="Chế độ nhập chỉ hỗ trợ 'auto' (tự động chia bảng) hoặc 'existing' (đã có sẵn bảng đấu)",
        )
    try:
        players = parse_players(
            filename=payload.filename,
            text=payload.text,
            base64_content=payload.base64_content,
            require_group=mode == "existing",
        )
        return build_import_preview(
            players,
            group_count=payload.group_count,
            max_groups=config.MAX_TOURNAMENT_GROUPS,
            mode=mode,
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
    default_category = _resolve_category(db, tournament, None)
    default_category_id = default_category.id if default_category else None
    for group_name, teams_data in prepared_groups:
        group = TournamentGroup(
            tournament_id=tournament_id,
            category_id=default_category_id,
            name=group_name,
        )
        db.add(group)
        db.flush()
        created_groups += 1
        for team_data in teams_data:
            db.add(
                TournamentTeam(
                    tournament_id=tournament_id,
                    category_id=default_category_id,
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
    enforce_rules: bool = True,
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
    if enforce_rules:
        parsed = _parse_score_sets(score)
        if parsed is not None:
            _validate_score_against_rules(
                score, parsed, _category_rules_for_match(db, tournament, match)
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
        "category_id",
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

        if "category_id" in data:
            if data["category_id"] is not None:
                category = _resolve_category(db, tournament, data["category_id"])
                match.category_id = category.id if category else None
            else:
                default_category = _resolve_category(db, tournament, None)
                match.category_id = default_category.id if default_category else None

        if "group_id" in data:
            group_id = data["group_id"]
            if group_id is not None:
                _validate_match_group(db, tournament_id, group_id)
                match.group_id = group_id if match.stage == "group" else None
                if match.group_id is not None:
                    group = db.get(TournamentGroup, group_id)
                    if group is not None and group.category_id is not None:
                        if "category_id" in data and match.category_id not in (None, group.category_id):
                            raise HTTPException(
                                status_code=400,
                                detail="Bảng đấu không thuộc hạng mục đã chọn.",
                            )
                        match.category_id = group.category_id
            else:
                match.group_id = None
        elif "stage" in data and match.stage != "group":
            match.group_id = None

        if "team1_id" in data:
            match.team1_id = data["team1_id"]
        if "team2_id" in data:
            match.team2_id = data["team2_id"]
        _validate_match_teams(
            db, tournament_id, match.team1_id, match.team2_id, category_id=match.category_id
        )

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
            assigned_referee_id = db.scalar(
                select(TournamentMatchReferee.referee_id).where(
                    TournamentMatchReferee.tournament_match_id == match.id
                )
            )
            _validate_match_slot_conflicts(
                db,
                tournament_id,
                match_id=match.id,
                team1_id=match.team1_id,
                team2_id=match.team2_id,
                court_id=match.court_id,
                scheduled_at=match.scheduled_at,
                referee_id=assigned_referee_id,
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
    return _tournament_out(
        tournament,
        _tournament_courts(db, tournament_id),
        _categories_for_tournament(db, tournament_id),
    )
