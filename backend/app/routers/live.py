"""Realtime live scoring: sessions, referee tokens, event-sourced score updates and SSE streams."""

from __future__ import annotations

import asyncio
import hashlib
import json
import secrets
import threading
import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import live_hub, live_rules
from ..database import SessionLocal, get_db
from ..models import (
    Club,
    LiveMatch,
    LiveReferee,
    LiveScoreEvent,
    Member,
    RefereeAccount,
    Tournament,
    TournamentCourt,
    TournamentMatch,
    TournamentTeam,
    utcnow,
)
from ..schemas import (
    LiveEventCreate,
    LiveFinalizeRequest,
    LiveRefereeCreate,
    LiveSessionCreate,
    LiveUpdateRequest,
    MatchCreate,
)
from ..security import (
    get_admin_payload,
    get_club_access,
    get_referee_account_payload,
    require_club_access,
    require_club_admin,
)

router = APIRouter(tags=["live"])

LEASE_TTL_SECONDS = 90
HEARTBEAT_SECONDS = 10
HISTORY_LIMIT = 100
INCREMENT_ACTIONS = ("increment", "decrement")
EVENT_ACTIONS = ("increment", "decrement", "undo", "next_period")
SSE_HEADERS = {
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
}

_EVENT_LOCK = threading.Lock()


def _iso(value) -> str | None:
    return value.isoformat() if value is not None else None


def _fresh_live(db: Session, live_id: int) -> LiveMatch:
    db.rollback()
    live = db.get(LiveMatch, live_id)
    if live is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy trận đấu trực tiếp")
    return live


def _hash_token(raw: str) -> str:
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _referee_header_token(request: Request) -> str | None:
    raw = (request.headers.get("x-referee-token") or "").strip()
    if raw:
        return raw
    auth = request.headers.get("authorization", "")
    if auth.startswith("Bearer "):
        candidate = auth[7:].strip()
        if candidate.startswith("ref_"):
            return candidate
    return None


def _state(live: LiveMatch) -> dict:
    try:
        return live_rules.normalize_state(json.loads(live.state_json or "{}"))
    except (TypeError, ValueError):
        return live_rules.initial_state()


def _rules(live: LiveMatch) -> dict:
    try:
        raw = json.loads(live.rules_json or "{}")
    except (TypeError, ValueError):
        raw = {}
    try:
        return live_rules.normalize_rules(raw, live.sport)
    except ValueError:
        return live_rules.default_rules_for_sport(live.sport)


def _lease_active(live: LiveMatch) -> bool:
    if live.status != "live":
        return False
    if (
        live.controller_referee_id is None
        and live.controller_referee_account_id is None
        and not live.controller_is_admin
    ):
        return False
    if live.controller_last_active_at is None:
        return False
    return (utcnow() - live.controller_last_active_at).total_seconds() <= LEASE_TTL_SECONDS


def _controller_info(live: LiveMatch) -> dict | None:
    if (
        live.controller_referee_id is None
        and live.controller_referee_account_id is None
        and not live.controller_is_admin
    ):
        return None
    return {
        "label": live.controller_label or ("Admin CLB" if live.controller_is_admin else "Trọng tài"),
        "refereeId": live.controller_referee_id,
        "accountId": live.controller_referee_account_id,
        "isAdmin": bool(live.controller_is_admin),
        "lastActiveAt": _iso(live.controller_last_active_at),
        "active": _lease_active(live),
    }


def _event_payload(row: LiveScoreEvent) -> dict:
    def _load(raw: str | None):
        try:
            return json.loads(raw or "{}")
        except (TypeError, ValueError):
            return {}

    return {
        "id": row.id,
        "seq": row.seq,
        "eventId": row.event_id,
        "action": row.action,
        "side": row.side,
        "actorName": row.actor_name,
        "actorRole": row.actor_type,
        "actorRefereeId": row.actor_referee_id,
        "before": _load(row.before_json),
        "after": _load(row.after_json),
        "undone": bool(row.undone),
        "undoneBy": row.undone_by,
        "targetSeq": row.target_seq,
        "createdAt": _iso(row.created_at),
        "clientTimestamp": row.client_timestamp,
    }


def _snapshot(
    db: Session,
    live: LiveMatch,
    *,
    referee: LiveReferee | None = None,
    account: RefereeAccount | None = None,
    include_history: bool = True,
) -> dict:
    club = db.get(Club, live.club_id)
    tournament = db.get(Tournament, live.tournament_id) if live.tournament_id else None
    rules = _rules(live)
    state = _state(live)
    evaluation = live_rules.evaluate_state(state, rules)
    current_period = state["currentPeriod"]
    current_scores = state["periods"][current_period]

    rules_locked = (
        int(
            db.scalar(
                select(func.count(LiveScoreEvent.id)).where(
                    LiveScoreEvent.live_match_id == live.id,
                    LiveScoreEvent.action.in_(INCREMENT_ACTIONS),
                )
            )
            or 0
        )
        > 0
    )
    undo_available = (
        int(
            db.scalar(
                select(func.count(LiveScoreEvent.id)).where(
                    LiveScoreEvent.live_match_id == live.id,
                    LiveScoreEvent.action.in_(INCREMENT_ACTIONS),
                    LiveScoreEvent.undone.is_(False),
                )
            )
            or 0
        )
        > 0
    )

    history: list[dict] = []
    if include_history:
        rows = db.scalars(
            select(LiveScoreEvent)
            .where(LiveScoreEvent.live_match_id == live.id)
            .order_by(LiveScoreEvent.seq.desc())
            .limit(HISTORY_LIMIT)
        ).all()
        history = [_event_payload(row) for row in rows]

    payload = {
        "id": live.id,
        "clubId": live.club_id,
        "clubName": club.name if club else "",
        "clubSlug": club.slug if club else "",
        "tournamentId": live.tournament_id,
        "tournamentName": tournament.name if tournament else None,
        "tournamentMatchId": live.tournament_match_id,
        "kind": live.kind,
        "sport": live.sport,
        "matchType": live.match_type,
        "courtName": live.court_name or "",
        "title": live.title or "",
        "team1Name": live.team1_name,
        "team2Name": live.team2_name,
        "status": live.status,
        "rules": rules,
        "state": state,
        "score": {
            "team1": current_scores[0],
            "team2": current_scores[1],
            "periods": state["periods"],
            "currentPeriod": current_period,
            "setsWon": evaluation["setsWon"],
        },
        "evaluation": evaluation,
        "finalScore": live.final_score_text,
        "finalWinnerSide": live.final_winner_side,
        "finalMatchId": live.final_match_id,
        "publicView": bool(live.public_view),
        "seq": live.seq,
        "controller": _controller_info(live),
        "undoAvailable": undo_available,
        "rulesLocked": rules_locked,
        "history": history,
        "finalizedAt": _iso(live.finalized_at),
        "finalizedBy": live.finalized_by,
        "createdAt": _iso(live.created_at),
        "updatedAt": _iso(live.updated_at),
        "serverTime": _iso(utcnow()),
    }
    if referee is not None:
        payload["referee"] = {"id": referee.id, "name": referee.name, "liveId": live.id}
    elif account is not None:
        payload["referee"] = {
            "id": account.id,
            "accountId": account.id,
            "name": account.full_name,
            "liveId": live.id,
            "kind": "account",
        }
    return payload


def _summary_from_full(full: dict) -> dict:
    summary = dict(full)
    summary.pop("history", None)
    summary.pop("referee", None)
    return summary


def _publish_full(live: LiveMatch, full: dict) -> None:
    broadcast = {k: v for k, v in full.items() if k != "referee"}
    live_hub.publish([f"match:{live.id}"], {"event": "live_update", "data": broadcast})
    summary = _summary_from_full(full)
    scope_topics = [f"club:{live.club_id}"]
    if live.tournament_id:
        scope_topics.append(f"tournament:{live.tournament_id}")
    live_hub.publish(scope_topics, {"event": "live_update", "data": summary})
    live_hub.publish([f"public_match:{live.id}"], {"event": "live_update", "data": summary})


def _publish_referee_expired(db: Session, live: LiveMatch, message: str) -> None:
    ref_ids = [
        row.id
        for row in db.scalars(
            select(LiveReferee).where(
                LiveReferee.live_match_id == live.id,
                LiveReferee.revoked_at.is_(None),
            )
        ).all()
    ]
    for ref_id in ref_ids:
        live_hub.publish(
            [f"ref:{ref_id}"],
            {"event": "expired", "data": {"liveId": live.id, "message": message}},
        )


def _load_referee(
    db: Session, raw: str, *, allow_finalized: bool = False
) -> tuple[LiveReferee, LiveMatch]:
    row = db.scalar(select(LiveReferee).where(LiveReferee.token_hash == _hash_token(raw)))
    if row is None:
        raise HTTPException(status_code=403, detail="Mã trọng tài không hợp lệ.")
    if row.revoked_at is not None:
        raise HTTPException(status_code=403, detail="Mã trọng tài đã bị thu hồi.")
    live = db.get(LiveMatch, row.live_match_id)
    if live is None:
        raise HTTPException(status_code=403, detail="Không tìm thấy trận đấu của mã trọng tài.")
    if live.status != "live" and not (allow_finalized and live.status == "finalized"):
        raise HTTPException(
            status_code=403,
            detail="Mã trọng tài đã hết hạn vì trận đấu đã kết thúc hoặc bị hủy.",
        )
    return row, live


def _load_referee_account_for_live(db: Session, account_id: int, live: LiveMatch) -> RefereeAccount:
    from .referees import referee_account_for_live

    account = referee_account_for_live(db, account_id, live)
    if account is None:
        raise HTTPException(
            status_code=403,
            detail="Bạn không được phân công làm trọng tài cho trận đấu này.",
        )
    return account


def _referee_account_from_request(
    db: Session, request: Request, live: LiveMatch
) -> RefereeAccount | None:
    payload = get_referee_account_payload(request)
    if payload:
        return _load_referee_account_for_live(db, int(payload["accountId"]), live)
    auth_header = request.headers.get("authorization", "")
    if (request.headers.get("x-referee-session") or "").strip() or auth_header.startswith(
        "Bearer refacct."
    ):
        raise HTTPException(
            status_code=401,
            detail="Phiên đăng nhập trọng tài không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.",
        )
    return None


def _resolve_actor(
    db: Session, request: Request, live: LiveMatch, *, allow_finalized: bool = False
) -> dict:
    """Authorize a score-editing actor: assigned referee token, referee account, or club admin."""
    raw = _referee_header_token(request)
    if raw:
        row, ref_live = _load_referee(db, raw, allow_finalized=allow_finalized)
        if ref_live.id != live.id:
            raise HTTPException(status_code=403, detail="Mã trọng tài không thuộc trận đấu này.")
        return {"type": "referee", "referee": row, "account": None, "name": row.name, "is_admin": False}
    account = _referee_account_from_request(db, request, live)
    if account is not None:
        return {
            "type": "referee",
            "referee": None,
            "account": account,
            "name": account.full_name,
            "is_admin": False,
        }
    payload = get_admin_payload(request)
    if payload and int(payload.get("clubId", -1)) == live.club_id:
        username = str(payload.get("username") or "admin")
        return {
            "type": "admin",
            "referee": None,
            "account": None,
            "name": f"Admin: {username}",
            "username": username,
            "is_admin": True,
        }
    raise HTTPException(
        status_code=403,
        detail="Chỉ trọng tài được phân công hoặc Admin CLB mới được chỉnh sửa tỉ số trận này.",
    )


def _resolve_viewer(
    db: Session, request: Request, live: LiveMatch
) -> tuple[str, LiveReferee | None, RefereeAccount | None]:
    raw = _referee_header_token(request)
    if raw:
        row, ref_live = _load_referee(db, raw)
        if ref_live.id != live.id:
            raise HTTPException(status_code=403, detail="Mã trọng tài không thuộc trận đấu này.")
        return "referee", row, None
    account = _referee_account_from_request(db, request, live)
    if account is not None:
        return "referee_account", None, account
    access = get_club_access(request)
    if access:
        require_club_access(request, live.club_id, db)
        return access[0], None, None
    return "public", None, None


def _current_holder_label(live: LiveMatch) -> str | None:
    if (
        live.controller_referee_id is None
        and live.controller_referee_account_id is None
        and not live.controller_is_admin
    ):
        return None
    return live.controller_label or ("Admin CLB" if live.controller_is_admin else "Trọng tài khác")


def _check_referee_lease(live: LiveMatch, referee: LiveReferee, now) -> bool:
    """Raise 409 when another active holder owns the match; return True if controller changed."""
    holder = _current_holder_label(live)
    changed = False
    if holder and _lease_active(live):
        same_holder = (
            not live.controller_is_admin
            and live.controller_referee_account_id is None
            and live.controller_referee_id == referee.id
        )
        if not same_holder:
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Trận đang do {holder} điều khiển. "
                    "Vui lòng chờ hoặc nhờ Admin CLB nhường quyền điều khiển trận."
                ),
            )
    else:
        changed = True
    if (
        live.controller_referee_id != referee.id
        or live.controller_referee_account_id is not None
        or live.controller_is_admin
        or live.controller_label != referee.name
    ):
        changed = True
    live.controller_referee_id = referee.id
    live.controller_referee_account_id = None
    # controller label always mirrors the referee display name
    live.controller_label = referee.name
    live.controller_is_admin = False
    live.controller_last_active_at = now
    return changed


def _check_account_lease(live: LiveMatch, account: RefereeAccount, now) -> bool:
    holder = _current_holder_label(live)
    changed = False
    if holder and _lease_active(live):
        same_holder = (
            not live.controller_is_admin
            and live.controller_referee_id is None
            and live.controller_referee_account_id == account.id
        )
        if not same_holder:
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Trận đang do {holder} điều khiển. "
                    "Vui lòng chờ hoặc nhờ Admin CLB nhường quyền điều khiển trận."
                ),
            )
    else:
        changed = True
    if (
        live.controller_referee_account_id != account.id
        or live.controller_referee_id is not None
        or live.controller_is_admin
        or live.controller_label != account.full_name
    ):
        changed = True
    live.controller_referee_id = None
    live.controller_referee_account_id = account.id
    live.controller_label = account.full_name
    live.controller_is_admin = False
    live.controller_last_active_at = now
    return changed


def _set_admin_controller(live: LiveMatch, username: str, now) -> bool:
    label = f"Admin: {username}"
    changed = not (
        live.controller_is_admin
        and live.controller_referee_id is None
        and live.controller_referee_account_id is None
        and live.controller_label == label
    )
    live.controller_referee_id = None
    live.controller_referee_account_id = None
    live.controller_is_admin = True
    live.controller_label = label
    live.controller_last_active_at = now
    return changed


def _find_event(db: Session, live_id: int, event_id: str | None) -> LiveScoreEvent | None:
    if not event_id:
        return None
    return db.scalar(
        select(LiveScoreEvent).where(
            LiveScoreEvent.live_match_id == live_id,
            LiveScoreEvent.event_id == event_id,
        )
    )


def _issue_referee(db: Session, live: LiveMatch, name: str, created_by: str | None) -> tuple[LiveReferee, str]:
    clean_name = (name or "").strip()[:120] or "Trọng tài"
    raw = "ref_" + secrets.token_urlsafe(24)
    row = LiveReferee(
        live_match_id=live.id,
        club_id=live.club_id,
        name=clean_name,
        token_hash=_hash_token(raw),
        created_by=created_by,
        created_at=utcnow(),
    )
    db.add(row)
    db.flush()
    return row, raw


def _referee_created_payload(row: LiveReferee, raw: str) -> dict:
    return {
        "id": row.id,
        "name": row.name,
        "token": raw,
        "refereeUrl": f"/referee/{raw}",
        "createdAt": _iso(row.created_at),
        "active": row.revoked_at is None,
    }


def _touch_referee(referee_id: int, live_id: int) -> bool:
    with SessionLocal() as db:
        ref = db.get(LiveReferee, referee_id)
        live = db.get(LiveMatch, live_id)
        if (
            ref is None
            or live is None
            or ref.revoked_at is not None
            or ref.live_match_id != live.id
            or live.status != "live"
        ):
            return False
        now = utcnow()
        ref.last_seen_at = now
        if live.controller_referee_id == ref.id:
            live.controller_last_active_at = now
        db.commit()
        return True


def _touch_referee_account(account_id: int, live_id: int) -> bool:
    with SessionLocal() as db:
        live = db.get(LiveMatch, live_id)
        if live is None:
            return False
        from .referees import referee_account_for_live

        account = referee_account_for_live(db, account_id, live)
        if account is None:
            return False
        if live.controller_referee_account_id == account.id:
            live.controller_last_active_at = utcnow()
            db.commit()
        return True


def _sse(event: str, data) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False, default=str)}\n\n"


def _valid_member_id(db: Session, club_id: int, member_id: int | None) -> int | None:
    if member_id is None:
        return None
    member = db.get(Member, int(member_id))
    if member is None or member.club_id != club_id:
        raise HTTPException(
            status_code=400,
            detail="Thành viên được chọn không thuộc câu lạc bộ",
        )
    return member.id


def _resolve_live_team(
    db: Session,
    club_id: int,
    name: str | None,
    player1_id: int | None,
    player2_id: int | None,
    match_type: str,
    fallback_label: str,
) -> tuple[str, int | None, int | None]:
    p1 = _valid_member_id(db, club_id, player1_id)
    p2 = _valid_member_id(db, club_id, player2_id) if match_type == "doubles" else None
    if p1 is not None and p2 is not None and p1 == p2:
        raise HTTPException(status_code=400, detail="Một VĐV không thể đứng hai vị trí trong cùng đội")
    clean_name = (name or "").strip()
    if not clean_name:
        player_names = []
        for member_id in (p1, p2):
            if member_id:
                member = db.get(Member, member_id)
                if member is not None:
                    player_names.append(member.name)
        clean_name = " & ".join(player_names) if player_names else fallback_label
    return clean_name[:255], p1, p2


def _require_public_live_read_access(
    request: Request, club_id: int, db: Session
) -> None:
    try:
        require_club_access(request, club_id, db)
    except HTTPException as exc:
        if exc.status_code in (401, 403):
            club = db.get(Club, club_id)
            if club is not None and getattr(club, "is_public", False):
                return
        raise


def _club_live_list(db: Session, club_id: int) -> dict:
    rows = db.scalars(
        select(LiveMatch)
        .where(LiveMatch.club_id == club_id, LiveMatch.status == "live")
        .order_by(LiveMatch.id.desc())
    ).all()
    return {
        "liveMatches": [
            _summary_from_full(_snapshot(db, row, include_history=False)) for row in rows
        ],
        "serverTime": _iso(utcnow()),
    }


def _tournament_live_list(db: Session, tournament_id: int) -> dict:
    rows = db.scalars(
        select(LiveMatch)
        .where(LiveMatch.tournament_id == tournament_id, LiveMatch.status == "live")
        .order_by(LiveMatch.id.desc())
    ).all()
    return {
        "liveMatches": [
            _summary_from_full(_snapshot(db, row, include_history=False)) for row in rows
        ],
        "serverTime": _iso(utcnow()),
    }


def _live_admin_dependency(
    live_id: int,
    request: Request,
    db: Session = Depends(get_db),
) -> dict:
    live = db.get(LiveMatch, live_id)
    if live is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy trận đấu trực tiếp")
    return require_club_admin(request, live.club_id)


# ---------------------------------------------------------------------------
# Session creation and listing
# ---------------------------------------------------------------------------


@router.post("/clubs/{club_id}/live", status_code=201)
def create_live_session(
    club_id: int,
    payload: LiveSessionCreate,
    request: Request,
    db: Session = Depends(get_db),
):
    club = db.get(Club, club_id)
    if club is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy câu lạc bộ")
    kind = (payload.kind or "club").strip().lower()
    if kind not in ("club", "tournament"):
        raise HTTPException(status_code=400, detail="Loại trận trực tiếp không hợp lệ")
    if payload.public_view is False:
        raise HTTPException(
            status_code=400,
            detail="Tỉ số trực tiếp luôn được công khai để khán giả theo dõi từ màn hình ngoài.",
        )

    admin = get_admin_payload(request)
    is_club_admin = bool(admin and int(admin.get("clubId", -1)) == club_id)
    starter_account: RefereeAccount | None = None
    if not is_club_admin:
        account_payload = get_referee_account_payload(request)
        if not account_payload:
            auth_header = request.headers.get("authorization", "")
            if (request.headers.get("x-referee-session") or "").strip() or auth_header.startswith(
                "Bearer refacct."
            ):
                raise HTTPException(
                    status_code=401,
                    detail="Phiên đăng nhập trọng tài không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.",
                )
            raise HTTPException(
                status_code=403,
                detail="Chỉ Admin CLB hoặc trọng tài được phân công mới được bắt đầu trận đấu.",
            )
        if kind != "tournament":
            raise HTTPException(
                status_code=403,
                detail="Trọng tài chỉ được bắt đầu trận thuộc giải đấu được phân công.",
            )
        starter_account = db.get(RefereeAccount, int(account_payload["accountId"]))
        if starter_account is None:
            raise HTTPException(
                status_code=401,
                detail="Tài khoản trọng tài không tồn tại. Vui lòng đăng nhập lại.",
            )

    tournament_id = None
    tournament_match_id = None
    title = (payload.title or "").strip()
    match_type = (payload.match_type or "doubles").strip().lower()
    sport = (club.sport or "Cầu lông").strip() or "Cầu lông"
    rules_raw = payload.rules
    team1_name = ""
    team2_name = ""
    t1p1 = t1p2 = t2p1 = t2p2 = None
    fee = int(club.default_loss_fee_per_player or 20000)
    court_name = (payload.court_name or "").strip() or None
    note = (payload.note or "").strip() or None

    if kind == "tournament":
        if payload.tournament_match_id is None:
            raise HTTPException(status_code=400, detail="Thiếu thông tin trận đấu giải")
        tm = db.get(TournamentMatch, payload.tournament_match_id)
        tournament = db.get(Tournament, tm.tournament_id) if tm else None
        if tm is None or tournament is None or tournament.club_id != club_id:
            raise HTTPException(status_code=404, detail="Không tìm thấy trận đấu giải đấu")
        if starter_account is not None:
            from .referees import referee_has_match_assignment

            if not referee_has_match_assignment(db, starter_account.id, tm.id):
                raise HTTPException(
                    status_code=403,
                    detail="Bạn chưa được Admin phân công làm trọng tài cho trận này.",
                )
        from .tournaments import (
            _require_tournament_not_completed,
            _require_tournament_started,
            _stored_live_rules,
            _team_participants,
        )

        _require_tournament_started(tournament)
        _require_tournament_not_completed(
            tournament, "Giải đấu đã kết thúc, không thể bắt đầu nhập tỉ số trực tiếp."
        )
        if not tm.team1_id or not tm.team2_id:
            raise HTTPException(
                status_code=400, detail="Trận đấu chưa đủ hai đội để bắt đầu nhập tỉ số trực tiếp."
            )
        if tm.status == "completed":
            raise HTTPException(
                status_code=400,
                detail=(
                    "Trận đấu đã có kết quả chính thức. "
                    "Hãy xóa kết quả hiện có nếu muốn nhập trực tiếp lại từ đầu."
                ),
            )
        existing = db.scalar(
            select(LiveMatch)
            .where(
                LiveMatch.tournament_match_id == tm.id,
                LiveMatch.status == "live",
            )
            .order_by(LiveMatch.id.desc())
        )
        if existing is not None:
            full = _snapshot(db, existing, include_history=True)
            return {"live": full, "referee": None, "existing": True}
        team1 = db.get(TournamentTeam, tm.team1_id)
        team2 = db.get(TournamentTeam, tm.team2_id)
        if team1 is None or team2 is None:
            raise HTTPException(status_code=400, detail="Không tìm thấy đội thi đấu của trận")
        court = db.get(TournamentCourt, tm.court_id) if tm.court_id is not None else None
        if court is not None:
            court_name = court.name
        active_lives = db.scalars(
            select(LiveMatch).where(
                LiveMatch.tournament_id == tournament.id,
                LiveMatch.status == "live",
                LiveMatch.tournament_match_id.is_not(None),
                LiveMatch.tournament_match_id != tm.id,
            )
        ).all()
        if active_lives:
            active_match_ids = {row.tournament_match_id for row in active_lives}
            active_matches = {
                row.id: row
                for row in db.scalars(
                    select(TournamentMatch).where(TournamentMatch.id.in_(active_match_ids))
                ).all()
            }
            match_team_ids = {tid for tid in (tm.team1_id, tm.team2_id) if tid is not None}
            _, match_member_ids, match_guests = _team_participants(db, match_team_ids)
            for other_live in active_lives:
                other_match = active_matches.get(other_live.tournament_match_id)
                if other_match is None:
                    continue
                other_team_ids = {
                    tid for tid in (other_match.team1_id, other_match.team2_id) if tid is not None
                }
                shared = match_team_ids & other_team_ids
                if shared:
                    shared_id = next(iter(shared))
                    shared_team = db.get(TournamentTeam, shared_id)
                    shared_name = shared_team.name if shared_team else f"#{shared_id}"
                    raise HTTPException(
                        status_code=409,
                        detail=(
                            f"Trùng đội: '{shared_name}' đang thi đấu trực tiếp ở trận "
                            f"'{other_match.round_name or 'cùng giải'}'. "
                            "Một đội không thể thi đấu đồng thời 2 sân."
                        ),
                    )
                _, other_member_ids, other_guests = _team_participants(
                    db, other_team_ids
                )
                shared_members = match_member_ids & other_member_ids
                if shared_members:
                    shared_member_id = next(iter(shared_members))
                    shared_member = db.get(Member, shared_member_id)
                    shared_name = (
                        shared_member.name if shared_member else f"#{shared_member_id}"
                    )
                    raise HTTPException(
                        status_code=409,
                        detail=(
                            f"Trùng vận động viên: '{shared_name}' đang thi đấu trực tiếp ở trận "
                            f"'{other_match.round_name or 'cùng giải'}'. "
                            "Một vận động viên không thể thi đấu đồng thời 2 trận."
                        ),
                    )
                shared_guests = set(match_guests) & set(other_guests)
                if shared_guests:
                    guest_key = next(iter(shared_guests))
                    guest_name = match_guests.get(guest_key) or guest_key
                    raise HTTPException(
                        status_code=409,
                        detail=(
                            f"Trùng vận động viên khách: '{guest_name}' đang thi đấu trực tiếp ở trận "
                            f"'{other_match.round_name or 'cùng giải'}'. "
                            "Một vận động viên không thể thi đấu đồng thời 2 trận."
                        ),
                    )
                other_court = (other_live.court_name or "").strip()
                if court_name and other_court and other_court.casefold() == court_name.casefold():
                    raise HTTPException(
                        status_code=409,
                        detail=(
                            f"Trùng sân: sân '{court_name}' đang có trận "
                            f"'{other_match.round_name or 'cùng giải'}' thi đấu trực tiếp. "
                            "Vui lòng chờ trận này kết thúc trước khi bắt đầu trận khác trên cùng sân."
                        ),
                    )
        team1_name = team1.name
        team2_name = team2.name
        tournament_id = tournament.id
        tournament_match_id = tm.id
        match_type = (tournament.match_type or "doubles").strip().lower()
        sport = (tournament.sport or sport).strip() or sport
        title = title or tm.round_name or "Trận đấu giải"
        # Scoring rules come from the tournament configuration only.
        rules_raw = _stored_live_rules(tournament)
    else:
        if match_type not in ("singles", "doubles"):
            raise HTTPException(status_code=400, detail="Thể thức trận đấu không hợp lệ")
        team1_name, t1p1, t1p2 = _resolve_live_team(
            db,
            club_id,
            payload.team1_name,
            payload.team1_player1_id,
            payload.team1_player2_id,
            match_type,
            "Đội 1",
        )
        team2_name, t2p1, t2p2 = _resolve_live_team(
            db,
            club_id,
            payload.team2_name,
            payload.team2_player1_id,
            payload.team2_player2_id,
            match_type,
            "Đội 2",
        )
        if payload.loss_fee_per_player is not None and int(payload.loss_fee_per_player) >= 0:
            fee = int(payload.loss_fee_per_player)

    try:
        rules = live_rules.normalize_rules(rules_raw, sport)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    created_by = (
        str(admin.get("username") or "admin")
        if is_club_admin and admin
        else (starter_account.full_name if starter_account else "")
    )
    live = LiveMatch(
        club_id=club_id,
        tournament_id=tournament_id,
        tournament_match_id=tournament_match_id,
        kind=kind,
        sport=sport,
        match_type=match_type,
        title=title,
        team1_name=team1_name,
        team2_name=team2_name,
        team1_player1_id=t1p1,
        team1_player2_id=t1p2,
        team2_player1_id=t2p1,
        team2_player2_id=t2p2,
        loss_fee_per_player=fee,
        court_name=court_name,
        note=note,
        rules_json=json.dumps(rules, ensure_ascii=False),
        state_json=json.dumps(live_rules.initial_state(), ensure_ascii=False),
        public_view=True,
        status="live",
        seq=0,
        created_by=created_by[:100],
        created_at=utcnow(),
        updated_at=utcnow(),
    )
    db.add(live)
    db.flush()

    referee_payload = None
    referee_row = None
    if is_club_admin and (payload.referee_name or "").strip():
        referee_row, raw = _issue_referee(
            db, live, payload.referee_name or "Trọng tài", admin.get("username") if admin else None
        )
        referee_payload = _referee_created_payload(referee_row, raw)

    db.commit()
    db.refresh(live)
    full = _snapshot(db, live, referee=referee_row, include_history=True)
    _publish_full(live, full)
    return {"live": full, "referee": referee_payload, "existing": False}


@router.get("/clubs/{club_id}/live")
def list_club_live(
    club_id: int,
    request: Request,
    db: Session = Depends(get_db),
):
    club = db.get(Club, club_id)
    if club is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy câu lạc bộ")
    _require_public_live_read_access(request, club_id, db)
    return _club_live_list(db, club_id)


@router.get("/tournaments/{tournament_id}/live")
def list_tournament_live(
    tournament_id: int,
    request: Request,
    db: Session = Depends(get_db),
):
    tournament = db.get(Tournament, tournament_id)
    if tournament is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy giải đấu")
    _require_public_live_read_access(request, tournament.club_id, db)
    return _tournament_live_list(db, tournament_id)


@router.get("/public/live")
def list_public_live(
    club_id: int | None = None,
    db: Session = Depends(get_db),
):
    stmt = select(LiveMatch).where(LiveMatch.status == "live")
    if club_id is not None:
        stmt = stmt.where(LiveMatch.club_id == club_id)
    rows = db.scalars(stmt.order_by(LiveMatch.id.desc()).limit(50)).all()
    return {
        "liveMatches": [
            _summary_from_full(_snapshot(db, row, include_history=False)) for row in rows
        ],
        "serverTime": _iso(utcnow()),
    }


# ---------------------------------------------------------------------------
# Referee session and access management
# ---------------------------------------------------------------------------


@router.get("/live/referee/me")
def referee_me(request: Request, db: Session = Depends(get_db)):
    raw = _referee_header_token(request)
    if not raw:
        raise HTTPException(status_code=401, detail="Thiếu mã trọng tài.")
    referee, live = _load_referee(db, raw)
    now = utcnow()
    referee.last_seen_at = now
    if live.controller_referee_id == referee.id:
        live.controller_last_active_at = now
    db.commit()
    return _snapshot(db, live, referee=referee, include_history=True)


@router.get("/live/{live_id}")
def get_live(live_id: int, request: Request, db: Session = Depends(get_db)):
    live = db.get(LiveMatch, live_id)
    if live is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy trận đấu trực tiếp")
    role, referee, account = _resolve_viewer(db, request, live)
    if referee is not None:
        now = utcnow()
        referee.last_seen_at = now
        if live.controller_referee_id == referee.id:
            live.controller_last_active_at = now
        db.commit()
    full = _snapshot(db, live, referee=referee, account=account, include_history=True)
    if role == "public":
        return _summary_from_full(full)
    return full


@router.post("/live/{live_id}/referees", status_code=201)
def create_live_referee(
    live_id: int,
    payload: LiveRefereeCreate,
    db: Session = Depends(get_db),
    admin: dict = Depends(_live_admin_dependency),
):
    live = db.get(LiveMatch, live_id)
    if live is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy trận đấu trực tiếp")
    if live.status != "live":
        raise HTTPException(
            status_code=400,
            detail="Trận đấu đã kết thúc hoặc đã bị hủy, không thể tạo mã trọng tài mới.",
        )
    row, raw = _issue_referee(db, live, payload.name or "Trọng tài", admin.get("username"))
    db.commit()
    db.refresh(row)
    full = _snapshot(db, live, include_history=True)
    _publish_full(live, full)
    return _referee_created_payload(row, raw)


@router.get("/live/{live_id}/referees")
def list_live_referees(
    live_id: int,
    db: Session = Depends(get_db),
    _admin: dict = Depends(_live_admin_dependency),
):
    live = db.get(LiveMatch, live_id)
    if live is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy trận đấu trực tiếp")
    rows = db.scalars(
        select(LiveReferee)
        .where(LiveReferee.live_match_id == live.id)
        .order_by(LiveReferee.id.desc())
        .limit(50)
    ).all()
    lease_active = _lease_active(live)
    return [
        {
            "id": row.id,
            "name": row.name,
            "createdAt": _iso(row.created_at),
            "revokedAt": _iso(row.revoked_at),
            "lastSeenAt": _iso(row.last_seen_at),
            "active": row.revoked_at is None and live.status == "live",
            "isController": bool(
                lease_active
                and not live.controller_is_admin
                and live.controller_referee_id == row.id
            ),
            "createdBy": row.created_by,
        }
        for row in rows
    ]


@router.delete("/live/{live_id}/referees/{referee_id}")
def revoke_live_referee(
    live_id: int,
    referee_id: int,
    db: Session = Depends(get_db),
    _admin: dict = Depends(_live_admin_dependency),
):
    live = db.get(LiveMatch, live_id)
    if live is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy trận đấu trực tiếp")
    row = db.scalar(
        select(LiveReferee).where(
            LiveReferee.id == referee_id,
            LiveReferee.live_match_id == live_id,
        )
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy mã trọng tài")
    now = utcnow()
    if row.revoked_at is None:
        row.revoked_at = now
    if live.controller_referee_id == row.id:
        live.controller_referee_id = None
        live.controller_referee_account_id = None
        live.controller_label = None
        live.controller_is_admin = False
        live.controller_last_active_at = None
    live.seq += 1
    live.updated_at = now
    db.commit()
    live_hub.publish(
        [f"ref:{row.id}"],
        {
            "event": "expired",
            "data": {"liveId": live.id, "message": "Mã trọng tài đã bị Admin CLB thu hồi."},
        },
    )
    full = _snapshot(db, live, include_history=True)
    _publish_full(live, full)
    return {"success": True, "message": "Đã thu hồi mã trọng tài"}


@router.patch("/live/{live_id}")
def update_live_session(
    live_id: int,
    payload: LiveUpdateRequest,
    request: Request,
    db: Session = Depends(get_db),
):
    with _EVENT_LOCK:
        live = _fresh_live(db, live_id)
        require_club_admin(request, live.club_id)
        data = payload.model_dump(exclude_unset=True)
        changed = False
        if payload.rules is not None:
            if live.kind == "tournament":
                raise HTTPException(
                    status_code=400,
                    detail=(
                        "Luật tính điểm của trận giải đấu được cấu hình trong thông tin giải. "
                        "Vui lòng sửa luật ở phần cấu hình giải."
                    ),
                )
            if live.status != "live":
                raise HTTPException(
                    status_code=400, detail="Không thể đổi luật khi trận đấu đã kết thúc."
                )
            started = int(
                db.scalar(
                    select(func.count(LiveScoreEvent.id)).where(
                        LiveScoreEvent.live_match_id == live.id,
                        LiveScoreEvent.action.in_(INCREMENT_ACTIONS),
                    )
                )
                or 0
            )
            if started > 0:
                raise HTTPException(
                    status_code=400,
                    detail="Trận đã bắt đầu tính điểm, không thể đổi luật điểm nữa.",
                )
            try:
                rules = live_rules.normalize_rules(payload.rules, live.sport)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            live.rules_json = json.dumps(rules, ensure_ascii=False)
            changed = True
        if "public_view" in data and payload.public_view is not None:
            if not bool(payload.public_view):
                raise HTTPException(
                    status_code=400,
                    detail="Tỉ số trực tiếp luôn được công khai để khán giả theo dõi từ màn hình ngoài.",
                )
        if changed:
            now = utcnow()
            live.seq += 1
            live.updated_at = now
            db.commit()
            full = _snapshot(db, live, include_history=True)
            _publish_full(live, full)
            return full
        return _snapshot(db, live, include_history=True)


@router.post("/live/{live_id}/claim")
def claim_live_control(
    live_id: int,
    request: Request,
    db: Session = Depends(get_db),
):
    with _EVENT_LOCK:
        live = _fresh_live(db, live_id)
        actor = _resolve_actor(db, request, live)
        if live.status != "live":
            raise HTTPException(
                status_code=409, detail="Trận đấu đã kết thúc hoặc đã bị hủy."
            )
        now = utcnow()
        referee = actor["referee"]
        account = actor.get("account")
        if actor["is_admin"]:
            _set_admin_controller(live, actor["username"], now)
        elif account is not None:
            _check_account_lease(live, account, now)
        else:
            _check_referee_lease(live, referee, now)
            referee.last_seen_at = now
        live.seq += 1
        live.updated_at = now
        db.commit()
        full = _snapshot(db, live, referee=referee, account=account, include_history=True)
    _publish_full(live, full)
    return full


@router.post("/live/{live_id}/release")
def release_live_control(
    live_id: int,
    db: Session = Depends(get_db),
    _admin: dict = Depends(_live_admin_dependency),
):
    with _EVENT_LOCK:
        live = _fresh_live(db, live_id)
        if (
            live.controller_referee_id is None
            and live.controller_referee_account_id is None
            and not live.controller_is_admin
        ):
            return _snapshot(db, live, include_history=True)
        now = utcnow()
        live.controller_referee_id = None
        live.controller_referee_account_id = None
        live.controller_label = None
        live.controller_is_admin = False
        live.controller_last_active_at = None
        live.seq += 1
        live.updated_at = now
        db.commit()
        full = _snapshot(db, live, include_history=True)
    _publish_full(live, full)
    return full


# ---------------------------------------------------------------------------
# Score events (single source of truth, ordered + deduplicated by eventId)
# ---------------------------------------------------------------------------


@router.post("/live/{live_id}/events")
def post_live_event(
    live_id: int,
    payload: LiveEventCreate,
    request: Request,
    db: Session = Depends(get_db),
):
    event_id = (payload.event_id or "").strip()
    if not event_id or len(event_id) > 100:
        raise HTTPException(
            status_code=400,
            detail="Thiếu mã sự kiện (eventId) duy nhất cho mỗi lần ghi điểm.",
        )
    action = (payload.action or "").strip().lower()
    if action not in EVENT_ACTIONS:
        raise HTTPException(status_code=400, detail="Thao tác ghi điểm không hợp lệ.")
    if action in INCREMENT_ACTIONS and payload.side not in (1, 2):
        raise HTTPException(status_code=400, detail="Bên ghi điểm không hợp lệ.")

    with _EVENT_LOCK:
        live = _fresh_live(db, live_id)
        actor = _resolve_actor(db, request, live)
        referee = actor["referee"]
        account = actor.get("account")
        existing = _find_event(db, live.id, event_id)
        if existing is not None:
            full = _snapshot(db, live, referee=referee, account=account, include_history=True)
            return {**full, "duplicate": True}
        if live.status != "live":
            raise HTTPException(
                status_code=409,
                detail="Trận đấu đã kết thúc hoặc đã bị hủy, không thể ghi thêm điểm.",
            )
        now = utcnow()
        if actor["is_admin"]:
            _set_admin_controller(live, actor["username"], now)
        elif account is not None:
            _check_account_lease(live, account, now)
        else:
            _check_referee_lease(live, referee, now)
            referee.last_seen_at = now

        before = _state(live)
        target_seq = None
        side = payload.side if action in INCREMENT_ACTIONS else None
        try:
            if action in INCREMENT_ACTIONS:
                current_eval = live_rules.evaluate_state(before, _rules(live))
                if action == "increment":
                    if current_eval["finishSuggested"]:
                        raise HTTPException(
                            status_code=400,
                            detail="Trận đã đủ điều kiện kết thúc, hãy chốt kết quả.",
                        )
                    if current_eval["periodWinnerSide"] is not None:
                        raise HTTPException(
                            status_code=400,
                            detail="Ván hiện tại đã kết thúc theo luật, hãy sang ván mới.",
                        )
                after = live_rules.apply_score_event(before, action, int(payload.side))
            elif action == "undo":
                target = db.scalar(
                    select(LiveScoreEvent)
                    .where(
                        LiveScoreEvent.live_match_id == live.id,
                        LiveScoreEvent.action.in_(INCREMENT_ACTIONS),
                        LiveScoreEvent.undone.is_(False),
                    )
                    .order_by(LiveScoreEvent.seq.desc())
                    .limit(1)
                )
                if target is None:
                    raise HTTPException(
                        status_code=400, detail="Chưa có điểm nào để hoàn tác."
                    )
                try:
                    after = live_rules.normalize_state(json.loads(target.before_json))
                except (TypeError, ValueError) as exc:
                    raise HTTPException(
                        status_code=400, detail="Không thể hoàn tác điểm này."
                    ) from exc
                target.undone = True
                target.undone_by = event_id
                target_seq = target.seq
                later_periods = db.scalars(
                    select(LiveScoreEvent).where(
                        LiveScoreEvent.live_match_id == live.id,
                        LiveScoreEvent.seq > target.seq,
                        LiveScoreEvent.action == "next_period",
                        LiveScoreEvent.undone.is_(False),
                    )
                ).all()
                for row in later_periods:
                    row.undone = True
                    row.undone_by = event_id
            else:  # next_period
                evaluation = live_rules.evaluate_state(before, _rules(live))
                if evaluation["finishSuggested"]:
                    raise HTTPException(
                        status_code=400,
                        detail="Trận đã đủ điều kiện kết thúc, hãy chốt kết quả.",
                    )
                if not evaluation["periodSuggested"]:
                    raise HTTPException(
                        status_code=400,
                        detail="Ván hiện tại chưa kết thúc theo luật, chưa thể sang ván mới.",
                    )
                after = live_rules.next_period(before)
        except ValueError as exc:
            db.rollback()
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        live.seq += 1
        live.state_json = json.dumps(after, ensure_ascii=False)
        live.updated_at = now
        row = LiveScoreEvent(
            live_match_id=live.id,
            seq=live.seq,
            event_id=event_id,
            action=action,
            side=side,
            actor_type=actor["type"],
            actor_name=actor["name"],
            actor_referee_id=referee.id if referee else None,
            actor_referee_account_id=account.id if account else None,
            before_json=json.dumps(before, ensure_ascii=False),
            after_json=json.dumps(after, ensure_ascii=False),
            target_seq=target_seq,
            client_timestamp=(payload.client_timestamp or "").strip()[:40] or None,
            created_at=now,
        )
        db.add(row)
        db.commit()
        full = _snapshot(db, live, referee=referee, account=account, include_history=True)
    _publish_full(live, full)
    return {**full, "duplicate": False}


@router.post("/live/{live_id}/finalize")
def finalize_live_match(
    live_id: int,
    payload: LiveFinalizeRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    with _EVENT_LOCK:
        live = _fresh_live(db, live_id)
        actor = _resolve_actor(db, request, live, allow_finalized=True)
        referee = actor["referee"]
        account = actor.get("account")
        event_id = (payload.event_id or "").strip()[:100] or None
        existing = _find_event(db, live.id, event_id) if event_id else None
        if existing is not None and existing.action == "finalize":
            full = _snapshot(db, live, referee=referee, account=account, include_history=True)
            return {**full, "alreadyFinalized": True, "duplicate": True}
        if live.status == "finalized":
            full = _snapshot(db, live, referee=referee, account=account, include_history=True)
            return {**full, "alreadyFinalized": True}
        if live.status == "cancelled":
            raise HTTPException(status_code=409, detail="Trận đấu đã bị hủy.")
        if not payload.confirm:
            raise HTTPException(
                status_code=400,
                detail="Vui lòng xác nhận chốt kết quả để ghi vào bảng xếp hạng / sổ trận.",
            )

        now = utcnow()
        if actor["is_admin"]:
            _set_admin_controller(live, actor["username"], now)
        elif account is not None:
            _check_account_lease(live, account, now)
        else:
            _check_referee_lease(live, referee, now)
            referee.last_seen_at = now

        state = _state(live)
        rules = _rules(live)
        try:
            result = live_rules.finalize_result(state, rules)
        except ValueError as exc:
            db.rollback()
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        score_text = result["scoreText"]
        winner_side = result["winnerSide"]
        club = db.get(Club, live.club_id)
        if club is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy câu lạc bộ")

        final_match_id = None
        official_match = None
        if live.kind == "tournament":
            tm = (
                db.get(TournamentMatch, live.tournament_match_id)
                if live.tournament_match_id
                else None
            )
            tournament = db.get(Tournament, tm.tournament_id) if tm else None
            if tm is None or tournament is None:
                raise HTTPException(
                    status_code=400, detail="Không tìm thấy trận đấu giải đấu tương ứng."
                )
            from .tournaments import (
                _require_tournament_not_completed,
                _require_tournament_started,
                apply_tournament_match_score,
            )

            _require_tournament_started(tournament)
            _require_tournament_not_completed(
                tournament,
                "Giải đấu đã kết thúc, không thể chốt kết quả trận đấu.",
            )
            if tm.status == "completed":
                db.rollback()
                raise HTTPException(
                    status_code=409,
                    detail="Trận đấu đã có kết quả chính thức. Hãy xóa hoặc sửa kết quả hiện có trước.",
                )
            if not tm.team1_id or not tm.team2_id:
                db.rollback()
                raise HTTPException(
                    status_code=400, detail="Trận đấu chưa đủ hai đội để chốt kết quả."
                )
            winner_team_id = tm.team1_id if winner_side == 1 else tm.team2_id
            apply_tournament_match_score(
                db,
                tournament,
                tm,
                score_text,
                winner_team_id,
                full_sync=True,
                enforce_rules=False,
            )
        else:
            from .matches import create_club_match_record, schedule_match_recorded_event

            match_payload = MatchCreate(
                match_type=live.match_type,
                team1_player1_id=live.team1_player1_id,
                team1_player2_id=live.team1_player2_id,
                team1_name=live.team1_name,
                team2_player1_id=live.team2_player1_id,
                team2_player2_id=live.team2_player2_id,
                team2_name=live.team2_name,
                detail_score=score_text,
                winner_team=winner_side,
                loss_fee_per_player=live.loss_fee_per_player,
                note=live.note or "",
                court_name=live.court_name or "",
            )
            official_match = create_club_match_record(
                db,
                club,
                match_payload,
                recorded_by=f"{actor['name']} (trực tiếp)",
            )
            final_match_id = official_match.id
            schedule_match_recorded_event(background_tasks, club, official_match)

        live.final_match_id = final_match_id
        live.seq += 1
        final_event_id = event_id or f"srv_{uuid.uuid4().hex}"
        if event_id and _find_event(db, live.id, event_id) is not None:
            final_event_id = f"srv_{uuid.uuid4().hex}"
        db.add(
            LiveScoreEvent(
                live_match_id=live.id,
                seq=live.seq,
                event_id=final_event_id,
                action="finalize",
                side=winner_side,
                actor_type=actor["type"],
                actor_name=actor["name"],
                actor_referee_id=referee.id if referee else None,
                actor_referee_account_id=account.id if account else None,
                before_json=json.dumps(state, ensure_ascii=False),
                after_json=json.dumps(state, ensure_ascii=False),
                client_timestamp=(payload.client_timestamp or "").strip()[:40] or None,
                created_at=now,
            )
        )
        live.status = "finalized"
        live.final_score_text = score_text
        live.final_winner_side = winner_side
        live.finalized_by = actor["name"]
        live.finalized_at = now
        live.updated_at = now
        live.controller_referee_id = None
        live.controller_referee_account_id = None
        live.controller_label = None
        live.controller_is_admin = False
        live.controller_last_active_at = None
        if live.tournament_id:
            from ..tournament_scheduler import sync_tournament_progress

            db.flush()
            sync_tournament_progress(db, live.tournament_id)
        db.commit()
        full = _snapshot(db, live, referee=referee, account=account, include_history=True)
        _publish_full(live, full)
        if live.tournament_id:
            from .tournaments import publish_tournament_changed

            publish_tournament_changed(live.club_id, live.tournament_id, "live_finalized")
        _publish_referee_expired(
            db,
            live,
            "Trận đấu đã kết thúc, mã trọng tài của trận này hết hiệu lực.",
        )
    return {**full, "alreadyFinalized": False}


@router.post("/live/{live_id}/cancel")
def cancel_live_match(
    live_id: int,
    request: Request,
    db: Session = Depends(get_db),
):
    with _EVENT_LOCK:
        live = _fresh_live(db, live_id)
        require_club_admin(request, live.club_id)
        if live.status == "finalized":
            raise HTTPException(
                status_code=400,
                detail="Trận đấu đã chốt kết quả, không thể hủy. Hãy sửa kết quả chính thức nếu cần.",
            )
        if live.status != "cancelled":
            now = utcnow()
            live.status = "cancelled"
            live.seq += 1
            live.updated_at = now
            live.controller_referee_id = None
            live.controller_referee_account_id = None
            live.controller_label = None
            live.controller_is_admin = False
            live.controller_last_active_at = None
            if live.tournament_id:
                from ..tournament_scheduler import sync_tournament_progress

                db.flush()
                sync_tournament_progress(db, live.tournament_id)
            db.commit()
            full = _snapshot(db, live, include_history=True)
            _publish_full(live, full)
            if live.tournament_id:
                from .tournaments import publish_tournament_changed

                publish_tournament_changed(live.club_id, live.tournament_id, "live_cancelled")
            _publish_referee_expired(
                db, live, "Trận đấu trực tiếp đã bị Admin CLB hủy, mã trọng tài hết hiệu lực."
            )
            return full
        return _snapshot(db, live, include_history=True)


# ---------------------------------------------------------------------------
# SSE streams
# ---------------------------------------------------------------------------


async def _match_stream(
    request: Request,
    live_id: int,
    topics: list[str],
    referee_id: int | None,
    account_id: int | None,
    public_only: bool,
):
    sub = live_hub.subscribe(topics)

    def _initial():
        with SessionLocal() as db:
            live = db.get(LiveMatch, live_id)
            if live is None:
                return None, "missing"
            referee = db.get(LiveReferee, referee_id) if referee_id else None
            if referee_id and (
                referee is None
                or referee.revoked_at is not None
                or live.status != "live"
            ):
                return None, "expired"
            account = None
            if account_id:
                from .referees import referee_account_for_live

                account = referee_account_for_live(db, account_id, live)
                if account is None:
                    return None, "expired"
            full = _snapshot(db, live, referee=referee, account=account, include_history=True)
            return (_summary_from_full(full) if public_only else full), None

    try:
        data, error = await asyncio.to_thread(_initial)
        if error == "expired":
            yield _sse(
                "expired",
                {"liveId": live_id, "message": "Phiên trọng tài đã hết hiệu lực."},
            )
            return
        if data is None:
            yield _sse(
                "expired",
                {"liveId": live_id, "message": "Không tìm thấy trận đấu trực tiếp."},
            )
            return
        yield _sse("snapshot", data)
        while True:
            if await request.is_disconnected():
                break
            try:
                item = await asyncio.wait_for(sub.queue.get(), timeout=HEARTBEAT_SECONDS)
            except asyncio.TimeoutError:
                if referee_id:
                    alive = await asyncio.to_thread(_touch_referee, referee_id, live_id)
                    if not alive:
                        yield _sse(
                            "expired",
                            {"liveId": live_id, "message": "Mã trọng tài đã hết hiệu lực."},
                        )
                        break
                elif account_id:
                    alive = await asyncio.to_thread(_touch_referee_account, account_id, live_id)
                    if not alive:
                        yield _sse(
                            "expired",
                            {
                                "liveId": live_id,
                                "message": "Tài khoản trọng tài không còn được phân công cho trận này.",
                            },
                        )
                        break
                yield ": ping\n\n"
                continue
            event = item.get("event") or "live_update"
            data = item.get("data")
            if event == "expired":
                if referee_id or account_id:
                    yield _sse("expired", data or {"liveId": live_id})
                    break
                continue
            yield _sse(event, data)
    finally:
        live_hub.unsubscribe(sub)


async def _scope_stream(request: Request, topics: list[str], initial_factory):
    sub = live_hub.subscribe(topics)
    try:
        data = await asyncio.to_thread(initial_factory)
        yield _sse("snapshot", data)
        while True:
            if await request.is_disconnected():
                break
            try:
                item = await asyncio.wait_for(sub.queue.get(), timeout=HEARTBEAT_SECONDS)
            except asyncio.TimeoutError:
                yield ": ping\n\n"
                continue
            yield _sse(item.get("event") or "live_update", item.get("data"))
    finally:
        live_hub.unsubscribe(sub)


@router.get("/live/{live_id}/stream")
async def stream_live(live_id: int, request: Request):
    def _resolve():
        with SessionLocal() as db:
            live = db.get(LiveMatch, live_id)
            if live is None:
                raise HTTPException(status_code=404, detail="Không tìm thấy trận đấu trực tiếp")
            role, referee, account = _resolve_viewer(db, request, live)
            return (
                role,
                referee.id if referee is not None else None,
                account.id if account is not None else None,
            )

    role, referee_id, account_id = await asyncio.to_thread(_resolve)
    if role == "public":
        topics = [f"public_match:{live_id}"]
        generator = _match_stream(request, live_id, topics, None, None, True)
    elif role == "referee" and referee_id is not None:
        topics = [f"match:{live_id}", f"ref:{referee_id}"]
        generator = _match_stream(request, live_id, topics, referee_id, None, False)
    elif role == "referee_account" and account_id is not None:
        topics = [f"match:{live_id}", f"refacct:{account_id}"]
        generator = _match_stream(request, live_id, topics, None, account_id, False)
    else:
        topics = [f"match:{live_id}"]
        generator = _match_stream(request, live_id, topics, None, None, False)
    return StreamingResponse(
        generator, media_type="text/event-stream", headers=SSE_HEADERS
    )


@router.get("/clubs/{club_id}/live/stream")
async def stream_club_live(club_id: int, request: Request):
    def _authorize():
        with SessionLocal() as db:
            club = db.get(Club, club_id)
            if club is None:
                raise HTTPException(status_code=404, detail="Không tìm thấy câu lạc bộ")
            _require_public_live_read_access(request, club_id, db)

    await asyncio.to_thread(_authorize)

    def _initial():
        with SessionLocal() as session:
            return _club_live_list(session, club_id)

    return StreamingResponse(
        _scope_stream(request, [f"club:{club_id}"], _initial),
        media_type="text/event-stream",
        headers=SSE_HEADERS,
    )


@router.get("/tournaments/{tournament_id}/live/stream")
async def stream_tournament_live(tournament_id: int, request: Request):
    def _authorize():
        with SessionLocal() as db:
            tournament = db.get(Tournament, tournament_id)
            if tournament is None:
                raise HTTPException(status_code=404, detail="Không tìm thấy giải đấu")
            _require_public_live_read_access(request, tournament.club_id, db)
            return tournament.club_id

    club_id = await asyncio.to_thread(_authorize)

    def _initial():
        with SessionLocal() as session:
            return _tournament_live_list(session, tournament_id)

    return StreamingResponse(
        _scope_stream(
            request,
            [f"tournament:{tournament_id}", f"club:{club_id}"],
            _initial,
        ),
        media_type="text/event-stream",
        headers=SSE_HEADERS,
    )


def sync_finalized_live_from_match(db: Session, match: TournamentMatch) -> None:
    """When an official tournament result is edited, refresh the linked finalized live snapshot."""
    if match.status != "completed" or not match.score:
        return
    live = db.scalar(
        select(LiveMatch)
        .where(
            LiveMatch.tournament_match_id == match.id,
            LiveMatch.status == "finalized",
        )
        .order_by(LiveMatch.id.desc())
        .limit(1)
    )
    if live is None:
        return
    winner_side = live.final_winner_side
    if match.winner_team_id is not None:
        if match.winner_team_id == match.team1_id:
            winner_side = 1
        elif match.winner_team_id == match.team2_id:
            winner_side = 2
    if live.final_score_text == match.score and live.final_winner_side == winner_side:
        return
    live.final_score_text = match.score
    live.final_winner_side = winner_side
    live.state_json = json.dumps(live_rules.state_from_score_text(match.score))
    live.seq += 1
    live.updated_at = utcnow()
    db.commit()
    full = _snapshot(db, live, include_history=True)
    _publish_full(live, full)
