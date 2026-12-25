"""Referee accounts and per-tournament referee invite links."""

from __future__ import annotations

import asyncio
import json
import logging
import time
import urllib.error
import urllib.parse
import urllib.request

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import config, live_hub
from ..database import SessionLocal, get_db
from ..models import (
    Club,
    LiveMatch,
    RefereeAccount,
    Tournament,
    TournamentCategory,
    TournamentCourt,
    TournamentGroup,
    TournamentMatch,
    TournamentMatchReferee,
    TournamentReferee,
    TournamentRefereeInvite,
    TournamentTeam,
    utcnow,
)
from ..schemas import MatchRefereeAssign, RefereeGoogleAuth, RefereeLogin, RefereeRegister
from ..security import (
    create_referee_token,
    create_tournament_invite_token,
    decode_tournament_invite_token,
    hash_password,
    require_club_admin,
    require_referee_account,
    verify_password,
)
from .live import (
    HEARTBEAT_SECONDS,
    SSE_HEADERS,
    _iso,
    _publish_full,
    _snapshot,
    _sse,
    _summary_from_full,
)
from .tournaments import (
    _effective_status,
    _stored_live_rules,
    _validate_referee_slot_conflict,
    publish_tournament_changed,
)

logger = logging.getLogger("varena.referees")

router = APIRouter(tags=["referees"])


def _normalize_phone(raw: str) -> str:
    cleaned = "".join(ch for ch in (raw or "").strip() if ch.isdigit() or ch == "+")
    if cleaned.startswith("+84"):
        cleaned = "0" + cleaned[3:]
    elif cleaned.startswith("84") and len(cleaned) == 11:
        cleaned = "0" + cleaned[2:]
    if not cleaned.isdigit() or not (9 <= len(cleaned) <= 15):
        raise HTTPException(
            status_code=400,
            detail="Số điện thoại không hợp lệ. Vui lòng nhập số điện thoại 9-11 chữ số.",
        )
    return cleaned


def _referee_profile(account: RefereeAccount) -> dict:
    return {
        "id": account.id,
        "fullName": account.full_name,
        "phone": account.phone,
        "email": account.email,
        "hasPassword": bool(account.password_hash),
        "googleLinked": bool(account.google_sub),
    }


def _invite_token_for(invite: TournamentRefereeInvite) -> str:
    return create_tournament_invite_token(invite.tournament_id, invite.version)


def _invite_url(token: str) -> str:
    return f"/referee/invite/{token}"


def _load_active_invite(
    db: Session, raw_token: str
) -> tuple[TournamentRefereeInvite, Tournament]:
    payload = decode_tournament_invite_token(raw_token)
    if payload is None:
        raise HTTPException(
            status_code=404,
            detail="Link mời trọng tài không hợp lệ hoặc đã hết hiệu lực.",
        )
    try:
        tournament_id = int(payload.get("tid", -1))
        version = int(payload.get("ver", -1))
    except (TypeError, ValueError) as exc:
        raise HTTPException(
            status_code=404, detail="Link mời trọng tài không hợp lệ."
        ) from exc
    invite = db.scalar(
        select(TournamentRefereeInvite).where(
            TournamentRefereeInvite.tournament_id == tournament_id
        )
    )
    if (
        invite is None
        or invite.revoked_at is not None
        or int(invite.version) != version
    ):
        raise HTTPException(
            status_code=404,
            detail="Link mời trọng tài đã bị thu hồi hoặc đã được thay thế bằng link mới.",
        )
    tournament = db.get(Tournament, invite.tournament_id)
    if tournament is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy giải đấu của link mời.")
    return invite, tournament


def referee_has_tournament_membership(
    db: Session, account_id: int, tournament_id: int | None
) -> bool:
    if tournament_id is None:
        return False
    membership = db.scalar(
        select(TournamentReferee.id).where(
            TournamentReferee.tournament_id == tournament_id,
            TournamentReferee.referee_id == account_id,
            TournamentReferee.revoked_at.is_(None),
        )
    )
    return membership is not None


def referee_has_match_assignment(
    db: Session, account_id: int, tournament_match_id: int | None
) -> bool:
    if tournament_match_id is None:
        return False
    row = db.scalar(
        select(TournamentMatchReferee).where(
            TournamentMatchReferee.tournament_match_id == tournament_match_id
        )
    )
    if row is None or int(row.referee_id) != int(account_id):
        return False
    return referee_has_tournament_membership(db, account_id, row.tournament_id)


def referee_account_for_live(
    db: Session, account_id: int, live: LiveMatch
) -> RefereeAccount | None:
    if live.tournament_id is None:
        return None
    account = db.get(RefereeAccount, int(account_id))
    if account is None:
        return None
    if not referee_has_tournament_membership(db, account.id, live.tournament_id):
        return None
    if not referee_has_match_assignment(db, account.id, live.tournament_match_id):
        return None
    return account


def _join_tournament(db: Session, tournament: Tournament, account: RefereeAccount) -> TournamentReferee:
    row = db.scalar(
        select(TournamentReferee).where(
            TournamentReferee.tournament_id == tournament.id,
            TournamentReferee.referee_id == account.id,
        )
    )
    if row is None:
        row = TournamentReferee(
            tournament_id=tournament.id,
            club_id=tournament.club_id,
            referee_id=account.id,
            joined_at=utcnow(),
        )
        db.add(row)
        db.flush()
    elif row.revoked_at is not None:
        row.revoked_at = None
        row.joined_at = utcnow()
        db.flush()
    return row


def _build_account_session(
    db: Session, account: RefereeAccount, invite_token: str | None
) -> dict:
    tournament: Tournament | None = None
    if invite_token:
        _invite, tournament = _load_active_invite(db, invite_token)
        if _effective_status(tournament) == "completed":
            raise HTTPException(
                status_code=400,
                detail="Giải đấu đã kết thúc, không thể tham gia làm trọng tài.",
            )
    joined = None
    if tournament is not None:
        link = _join_tournament(db, tournament, account)
        joined = {
            "tournamentId": tournament.id,
            "tournamentName": tournament.name,
            "joinedAt": _iso(link.joined_at),
        }
    return joined or {}


def _publish_referee_joined(db: Session, joined: dict) -> None:
    tournament_id = int(joined.get("tournamentId") or 0)
    if not tournament_id:
        return
    tournament = db.get(Tournament, tournament_id)
    if tournament is not None:
        publish_tournament_changed(tournament.club_id, tournament.id, "referee_joined")


def _referee_rows(db: Session, tournament_id: int) -> list[dict]:
    rows = db.execute(
        select(TournamentReferee, RefereeAccount)
        .join(RefereeAccount, RefereeAccount.id == TournamentReferee.referee_id)
        .where(TournamentReferee.tournament_id == tournament_id)
        .order_by(TournamentReferee.id.desc())
    ).all()
    return [
        {
            "id": link.id,
            "refereeId": account.id,
            "fullName": account.full_name,
            "phone": account.phone,
            "email": account.email,
            "joinedAt": _iso(link.joined_at),
            "revokedAt": _iso(link.revoked_at),
            "active": link.revoked_at is None,
        }
        for link, account in rows
    ]


def _invite_admin_payload(
    db: Session, tournament: Tournament, invite: TournamentRefereeInvite | None
) -> dict:
    active = bool(invite and invite.revoked_at is None)
    token = _invite_token_for(invite) if active and invite else None
    return {
        "tournamentId": tournament.id,
        "tournamentName": tournament.name,
        "clubId": tournament.club_id,
        "active": active,
        "token": token,
        "inviteUrl": _invite_url(token) if token else None,
        "createdAt": _iso(invite.created_at) if invite else None,
        "createdBy": invite.created_by if invite else None,
        "updatedAt": _iso(invite.updated_at) if invite else None,
        "referees": _referee_rows(db, tournament.id),
    }


def _require_tournament_admin(
    tournament_id: int,
    request: Request,
    db: Session = Depends(get_db),
) -> dict:
    tournament = db.get(Tournament, tournament_id)
    if tournament is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy giải đấu")
    return require_club_admin(request, tournament.club_id)


def _require_account_membership(
    db: Session, request: Request, tournament_id: int
) -> tuple[RefereeAccount, Tournament]:
    payload = require_referee_account(request)
    account = db.get(RefereeAccount, int(payload["accountId"]))
    if account is None:
        raise HTTPException(
            status_code=401,
            detail="Tài khoản trọng tài không tồn tại. Vui lòng đăng nhập lại.",
        )
    tournament = db.get(Tournament, tournament_id)
    if tournament is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy giải đấu")
    if not referee_has_tournament_membership(db, account.id, tournament.id):
        raise HTTPException(
            status_code=403,
            detail="Bạn chưa được phân công làm trọng tài giải đấu này.",
        )
    return account, tournament


# ---------------------------------------------------------------------------
# Admin: tournament referee invite link + joined referees
# ---------------------------------------------------------------------------


@router.get("/tournaments/{tournament_id}/referee-invite")
def get_tournament_referee_invite(
    tournament_id: int,
    db: Session = Depends(get_db),
    _admin: dict = Depends(_require_tournament_admin),
):
    tournament = db.get(Tournament, tournament_id)
    if tournament is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy giải đấu")
    invite = db.scalar(
        select(TournamentRefereeInvite).where(
            TournamentRefereeInvite.tournament_id == tournament_id
        )
    )
    return _invite_admin_payload(db, tournament, invite)


@router.post("/tournaments/{tournament_id}/referee-invite")
def create_tournament_referee_invite(
    tournament_id: int,
    db: Session = Depends(get_db),
    admin: dict = Depends(_require_tournament_admin),
):
    tournament = db.get(Tournament, tournament_id)
    if tournament is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy giải đấu")
    now = utcnow()
    invite = db.scalar(
        select(TournamentRefereeInvite).where(
            TournamentRefereeInvite.tournament_id == tournament_id
        )
    )
    if invite is None:
        invite = TournamentRefereeInvite(
            tournament_id=tournament.id,
            club_id=tournament.club_id,
            version=1,
            created_by=str(admin.get("username") or "admin")[:100],
            created_at=now,
            updated_at=now,
        )
        db.add(invite)
    else:
        invite.version = int(invite.version) + 1
        invite.revoked_at = None
        invite.updated_at = now
        invite.created_by = str(admin.get("username") or "admin")[:100]
    db.commit()
    db.refresh(invite)
    return _invite_admin_payload(db, tournament, invite)


@router.delete("/tournaments/{tournament_id}/referee-invite")
def revoke_tournament_referee_invite(
    tournament_id: int,
    db: Session = Depends(get_db),
    _admin: dict = Depends(_require_tournament_admin),
):
    tournament = db.get(Tournament, tournament_id)
    if tournament is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy giải đấu")
    invite = db.scalar(
        select(TournamentRefereeInvite).where(
            TournamentRefereeInvite.tournament_id == tournament_id
        )
    )
    if invite is None:
        raise HTTPException(status_code=404, detail="Giải đấu chưa có link mời trọng tài")
    now = utcnow()
    if invite.revoked_at is None:
        invite.revoked_at = now
        invite.updated_at = now
        db.commit()
    return {**_invite_admin_payload(db, tournament, invite), "success": True}


@router.get("/tournaments/{tournament_id}/referees")
def list_tournament_referees(
    tournament_id: int,
    db: Session = Depends(get_db),
    _admin: dict = Depends(_require_tournament_admin),
):
    tournament = db.get(Tournament, tournament_id)
    if tournament is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy giải đấu")
    return {"referees": _referee_rows(db, tournament_id)}


@router.delete("/tournaments/{tournament_id}/referees/{referee_id}")
def revoke_tournament_referee(
    tournament_id: int,
    referee_id: int,
    db: Session = Depends(get_db),
    _admin: dict = Depends(_require_tournament_admin),
):
    tournament = db.get(Tournament, tournament_id)
    if tournament is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy giải đấu")
    link = db.scalar(
        select(TournamentReferee).where(
            TournamentReferee.tournament_id == tournament_id,
            TournamentReferee.referee_id == referee_id,
        )
    )
    if link is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy trọng tài trong giải")
    now = utcnow()
    if link.revoked_at is None:
        link.revoked_at = now
    stale_assignments = db.scalars(
        select(TournamentMatchReferee).where(
            TournamentMatchReferee.tournament_id == tournament_id,
            TournamentMatchReferee.referee_id == referee_id,
        )
    ).all()
    for row in stale_assignments:
        db.delete(row)
    affected_lives = db.scalars(
        select(LiveMatch).where(
            LiveMatch.tournament_id == tournament_id,
            LiveMatch.controller_referee_account_id == referee_id,
            LiveMatch.status == "live",
        )
    ).all()
    for live in affected_lives:
        live.controller_referee_id = None
        live.controller_referee_account_id = None
        live.controller_label = None
        live.controller_is_admin = False
        live.controller_last_active_at = None
        live.seq += 1
        live.updated_at = now
    db.commit()
    live_hub.publish(
        [f"refacct:{referee_id}"],
        {
            "event": "expired",
            "data": {
                "message": "Bạn đã bị gỡ khỏi danh sách trọng tài của giải đấu.",
            },
        },
    )
    publish_tournament_changed(tournament.club_id, tournament.id, "referee_removed")
    for live in affected_lives:
        full = _snapshot(db, live, include_history=True)
        _publish_full(live, full)
    return {"success": True, "message": "Đã gỡ trọng tài khỏi giải"}


@router.put("/tournaments/{tournament_id}/matches/{match_id}/referee")
def assign_tournament_match_referee(
    tournament_id: int,
    match_id: int,
    payload: MatchRefereeAssign,
    db: Session = Depends(get_db),
    admin: dict = Depends(_require_tournament_admin),
):
    tournament = db.get(Tournament, tournament_id)
    if tournament is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy giải đấu")
    match = db.get(TournamentMatch, match_id)
    if match is None or match.tournament_id != tournament_id:
        raise HTTPException(status_code=404, detail="Không tìm thấy trận đấu trong giải")
    existing = db.scalar(
        select(TournamentMatchReferee).where(
            TournamentMatchReferee.tournament_match_id == match_id
        )
    )
    now = utcnow()
    referee_name: str | None = None
    if payload.referee_id is None:
        if existing is not None:
            db.delete(existing)
        referee_id = None
    else:
        referee_id = int(payload.referee_id)
        link = db.scalar(
            select(TournamentReferee).where(
                TournamentReferee.tournament_id == tournament_id,
                TournamentReferee.referee_id == referee_id,
                TournamentReferee.revoked_at.is_(None),
            )
        )
        account = db.get(RefereeAccount, referee_id)
        if link is None or account is None:
            raise HTTPException(
                status_code=400, detail="Trọng tài chưa tham gia giải đấu này."
            )
        referee_name = account.full_name
        if match.status != "completed":
            _validate_referee_slot_conflict(
                db,
                tournament_id,
                match_id=match.id,
                referee_id=referee_id,
                scheduled_at=match.scheduled_at,
            )
        assigned_by = str(admin.get("username") or "admin")[:100]
        if existing is None:
            existing = TournamentMatchReferee(
                tournament_id=tournament_id,
                club_id=tournament.club_id,
                tournament_match_id=match_id,
                referee_id=referee_id,
                assigned_by=assigned_by,
                assigned_at=now,
            )
            db.add(existing)
        else:
            existing.referee_id = referee_id
            existing.assigned_by = assigned_by
            existing.assigned_at = now
    db.commit()
    publish_tournament_changed(tournament.club_id, tournament.id, "referee_assigned")
    return {
        "success": True,
        "matchId": match_id,
        "refereeId": referee_id,
        "refereeName": referee_name,
    }


# ---------------------------------------------------------------------------
# Public invite info + referee account auth
# ---------------------------------------------------------------------------


@router.get("/referee/invite/{token}")
def get_referee_invite_info(token: str, db: Session = Depends(get_db)):
    _invite, tournament = _load_active_invite(db, token)
    club = db.get(Club, tournament.club_id)
    return {
        "tournamentId": tournament.id,
        "tournamentName": tournament.name,
        "clubId": tournament.club_id,
        "clubName": club.name if club else "",
        "clubSlug": club.slug if club else "",
        "sport": tournament.sport,
        "status": _effective_status(tournament),
        "startDate": tournament.start_date,
        "endDate": tournament.end_date,
        "googleEnabled": bool(config.GOOGLE_CLIENT_ID),
    }


@router.post("/referee/register", status_code=201)
def referee_register(payload: RefereeRegister, db: Session = Depends(get_db)):
    full_name = (payload.full_name or "").strip()
    if len(full_name) < 2:
        raise HTTPException(status_code=400, detail="Vui lòng nhập họ tên trọng tài.")
    if len(full_name) > 160:
        raise HTTPException(status_code=400, detail="Họ tên quá dài (tối đa 160 ký tự).")
    phone = _normalize_phone(payload.phone)
    password = payload.password or ""
    if len(password) < 6:
        raise HTTPException(
            status_code=400, detail="Mật khẩu phải có ít nhất 6 ký tự."
        )
    if len(password) > 200:
        raise HTTPException(status_code=400, detail="Mật khẩu quá dài.")
    existing = db.scalar(select(RefereeAccount).where(RefereeAccount.phone == phone))
    if existing is not None:
        raise HTTPException(
            status_code=409,
            detail="Số điện thoại này đã có tài khoản trọng tài. Vui lòng đăng nhập.",
        )
    invite_token = (payload.invite_token or "").strip() or None
    if invite_token:
        _invite, tournament = _load_active_invite(db, invite_token)
        if _effective_status(tournament) == "completed":
            raise HTTPException(
                status_code=400,
                detail="Giải đấu đã kết thúc, không thể tham gia làm trọng tài.",
            )
    account = RefereeAccount(
        phone=phone,
        full_name=full_name,
        password_hash=hash_password(password),
        created_at=utcnow(),
    )
    db.add(account)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Số điện thoại này đã có tài khoản trọng tài. Vui lòng đăng nhập.",
        ) from exc
    try:
        joined = _build_account_session(db, account, invite_token)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Số điện thoại này đã có tài khoản trọng tài. Vui lòng đăng nhập.",
        ) from exc
    db.refresh(account)
    if joined:
        _publish_referee_joined(db, joined)
    return {
        "token": create_referee_token(account.id),
        "referee": _referee_profile(account),
        "joined": joined or None,
    }


@router.post("/referee/login")
def referee_login(payload: RefereeLogin, db: Session = Depends(get_db)):
    phone = _normalize_phone(payload.phone)
    account = db.scalar(select(RefereeAccount).where(RefereeAccount.phone == phone))
    if account is None or not verify_password(payload.password or "", account.password_hash):
        raise HTTPException(
            status_code=401, detail="Số điện thoại hoặc mật khẩu không đúng."
        )
    invite_token = (payload.invite_token or "").strip() or None
    joined = _build_account_session(db, account, invite_token)
    db.commit()
    db.refresh(account)
    if joined:
        _publish_referee_joined(db, joined)
    return {
        "token": create_referee_token(account.id),
        "referee": _referee_profile(account),
        "joined": joined or None,
    }


def _verify_google_id_token(credential: str) -> dict:
    if not config.GOOGLE_CLIENT_ID:
        raise HTTPException(
            status_code=400,
            detail=(
                "Đăng nhập Google chưa được cấu hình trên hệ thống. "
                "Vui lòng đăng nhập bằng số điện thoại và mật khẩu."
            ),
        )
    credential = (credential or "").strip()
    if not credential:
        raise HTTPException(status_code=400, detail="Thiếu thông tin xác thực Google.")
    url = "https://oauth2.googleapis.com/tokeninfo?id_token=" + urllib.parse.quote(
        credential, safe=""
    )
    request = urllib.request.Request(url, headers={"Accept": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=6) as response:
            data = json.loads(response.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as exc:
        logger.warning("Google token verification failed: %s", exc.__class__.__name__)
        raise HTTPException(
            status_code=401,
            detail="Không xác thực được tài khoản Google. Vui lòng thử lại.",
        ) from exc
    if str(data.get("aud") or "") != config.GOOGLE_CLIENT_ID:
        raise HTTPException(
            status_code=401, detail="Tài khoản Google không thuộc ứng dụng này."
        )
    if data.get("iss") not in ("accounts.google.com", "https://accounts.google.com"):
        raise HTTPException(
            status_code=401, detail="Không xác thực được tài khoản Google."
        )
    if str(data.get("email_verified", "")).lower() not in ("true", "1"):
        raise HTTPException(status_code=401, detail="Email Google chưa được xác minh.")
    try:
        exp = int(data.get("exp") or 0)
    except (TypeError, ValueError):
        exp = 0
    if exp <= int(time.time()):
        raise HTTPException(
            status_code=401, detail="Phiên xác thực Google đã hết hạn. Vui lòng thử lại."
        )
    if not data.get("sub"):
        raise HTTPException(
            status_code=401, detail="Không xác thực được tài khoản Google."
        )
    return data


@router.post("/referee/google")
def referee_google(payload: RefereeGoogleAuth, db: Session = Depends(get_db)):
    info = _verify_google_id_token(payload.credential)
    invite_token = (payload.invite_token or "").strip() or None
    if invite_token:
        _invite, tournament = _load_active_invite(db, invite_token)
        if _effective_status(tournament) == "completed":
            raise HTTPException(
                status_code=400,
                detail="Giải đấu đã kết thúc, không thể tham gia làm trọng tài.",
            )
    sub = str(info.get("sub"))
    email = (info.get("email") or "").strip().lower() or None
    full_name = (info.get("name") or "").strip() or (
        email.split("@")[0] if email else "Trọng tài"
    )
    account = db.scalar(
        select(RefereeAccount).where(RefereeAccount.google_sub == sub)
    )
    if account is None and email:
        account = db.scalar(
            select(RefereeAccount).where(
                func.lower(RefereeAccount.email) == email
            )
        )
    if account is None:
        account = RefereeAccount(
            full_name=full_name[:160],
            email=email,
            google_sub=sub,
            created_at=utcnow(),
        )
        db.add(account)
        db.flush()
    else:
        if account.google_sub is None:
            account.google_sub = sub
        if email and not account.email:
            account.email = email
        if not account.full_name:
            account.full_name = full_name[:160]
    try:
        joined = _build_account_session(db, account, invite_token)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Không thể liên kết tài khoản Google này. Vui lòng thử lại.",
        ) from exc
    db.refresh(account)
    if joined:
        _publish_referee_joined(db, joined)
    return {
        "token": create_referee_token(account.id),
        "referee": _referee_profile(account),
        "joined": joined or None,
    }


@router.get("/referee/me")
def referee_me(request: Request, db: Session = Depends(get_db)):
    payload = require_referee_account(request)
    account = db.get(RefereeAccount, int(payload["accountId"]))
    if account is None:
        raise HTTPException(
            status_code=401,
            detail="Tài khoản trọng tài không tồn tại. Vui lòng đăng nhập lại.",
        )
    rows = db.execute(
        select(TournamentReferee, Tournament)
        .join(Tournament, Tournament.id == TournamentReferee.tournament_id)
        .where(
            TournamentReferee.referee_id == account.id,
            TournamentReferee.revoked_at.is_(None),
        )
        .order_by(TournamentReferee.id.desc())
    ).all()
    tournaments = []
    for link, tournament in rows:
        club = db.get(Club, tournament.club_id)
        tournaments.append(
            {
                "id": tournament.id,
                "name": tournament.name,
                "status": _effective_status(tournament),
                "sport": tournament.sport,
                "startDate": tournament.start_date,
                "endDate": tournament.end_date,
                "clubId": tournament.club_id,
                "clubName": club.name if club else "",
                "clubSlug": club.slug if club else "",
                "joinedAt": _iso(link.joined_at),
            }
        )
    return {"referee": _referee_profile(account), "tournaments": tournaments}


@router.post("/referee/invite/{token}/accept")
def accept_referee_invite(token: str, request: Request, db: Session = Depends(get_db)):
    payload = require_referee_account(request)
    _invite, tournament = _load_active_invite(db, token)
    if _effective_status(tournament) == "completed":
        raise HTTPException(
            status_code=400,
            detail="Giải đấu đã kết thúc, không thể tham gia làm trọng tài.",
        )
    account = db.get(RefereeAccount, int(payload["accountId"]))
    if account is None:
        raise HTTPException(
            status_code=401,
            detail="Tài khoản trọng tài không tồn tại. Vui lòng đăng nhập lại.",
        )
    link = _join_tournament(db, tournament, account)
    db.commit()
    publish_tournament_changed(tournament.club_id, tournament.id, "referee_joined")
    return {
        "success": True,
        "tournamentId": tournament.id,
        "tournamentName": tournament.name,
        "joinedAt": _iso(link.joined_at),
    }


# ---------------------------------------------------------------------------
# Referee tournament workspace
# ---------------------------------------------------------------------------


def _tournament_workspace(db: Session, account: RefereeAccount, tournament: Tournament) -> dict:
    club = db.get(Club, tournament.club_id)
    groups = db.scalars(
        select(TournamentGroup)
        .where(TournamentGroup.tournament_id == tournament.id)
        .order_by(TournamentGroup.id)
    ).all()
    categories = db.scalars(
        select(TournamentCategory)
        .where(TournamentCategory.tournament_id == tournament.id)
        .order_by(TournamentCategory.id)
    ).all()
    teams = db.scalars(
        select(TournamentTeam)
        .where(TournamentTeam.tournament_id == tournament.id)
        .order_by(TournamentTeam.id)
    ).all()
    matches = db.scalars(
        select(TournamentMatch)
        .where(TournamentMatch.tournament_id == tournament.id)
        .order_by(TournamentMatch.order_index, TournamentMatch.id)
    ).all()
    live_rows = db.scalars(
        select(LiveMatch)
        .where(LiveMatch.tournament_id == tournament.id, LiveMatch.status == "live")
        .order_by(LiveMatch.id.desc())
    ).all()
    live_by_match = {
        row.tournament_match_id: row for row in live_rows if row.tournament_match_id
    }
    team_names = {team.id: team.name for team in teams}
    group_names = {group.id: group.name for group in groups}
    category_names = {category.id: category.name for category in categories}
    courts = db.scalars(
        select(TournamentCourt)
        .where(TournamentCourt.tournament_id == tournament.id)
        .order_by(TournamentCourt.order_index, TournamentCourt.id)
    ).all()
    court_names = {court.id: court.name for court in courts}
    assignment_rows = db.execute(
        select(
            TournamentMatchReferee.tournament_match_id,
            TournamentMatchReferee.referee_id,
            RefereeAccount.full_name,
        )
        .join(RefereeAccount, RefereeAccount.id == TournamentMatchReferee.referee_id)
        .where(TournamentMatchReferee.tournament_id == tournament.id)
    ).all()
    assignments = {
        match_id: (referee_id, full_name)
        for match_id, referee_id, full_name in assignment_rows
    }
    return {
        "tournament": {
            "id": tournament.id,
            "name": tournament.name,
            "status": _effective_status(tournament),
            "sport": tournament.sport,
            "format": tournament.format,
            "matchType": tournament.match_type,
            "startDate": tournament.start_date,
            "endDate": tournament.end_date,
            "clubId": tournament.club_id,
            "clubName": club.name if club else "",
            "clubSlug": club.slug if club else "",
            "liveRules": _stored_live_rules(tournament),
        },
        "referee": _referee_profile(account),
        "matches": [
            {
                "id": match.id,
                "categoryId": match.category_id,
                "categoryName": category_names.get(match.category_id),
                "groupId": match.group_id,
                "groupName": group_names.get(match.group_id),
                "stage": match.stage,
                "roundName": match.round_name,
                "team1Id": match.team1_id,
                "team2Id": match.team2_id,
                "team1Name": team_names.get(match.team1_id, "Chưa xác định"),
                "team2Name": team_names.get(match.team2_id, "Chưa xác định"),
                "score": match.score,
                "status": match.status,
                "orderIndex": match.order_index,
                "scheduledAt": match.scheduled_at,
                "courtId": match.court_id,
                "courtName": (
                    court_names.get(match.court_id) if match.court_id is not None else None
                ),
                "assignedRefereeId": assignments.get(match.id, (None, None))[0],
                "assignedRefereeName": assignments.get(match.id, (None, None))[1],
                "assignedToMe": assignments.get(match.id, (None, None))[0] == account.id,
                "live": (
                    _summary_from_full(_snapshot(db, live_by_match[match.id], include_history=False))
                    if match.id in live_by_match
                    else None
                ),
            }
            for match in matches
        ],
        "liveMatches": [
            _summary_from_full(_snapshot(db, row, include_history=False))
            for row in live_rows
        ],
        "courts": [
            {
                "id": court.id,
                "name": court.name,
                "orderIndex": court.order_index,
            }
            for court in courts
        ],
        "serverTime": _iso(utcnow()),
    }


@router.get("/referee/tournaments/{tournament_id}")
def referee_tournament_detail(
    tournament_id: int, request: Request, db: Session = Depends(get_db)
):
    account, tournament = _require_account_membership(db, request, tournament_id)
    return _tournament_workspace(db, account, tournament)


def _membership_active(account_id: int, tournament_id: int) -> bool:
    with SessionLocal() as db:
        return referee_has_tournament_membership(db, account_id, tournament_id)


async def _referee_portal_stream(
    request: Request, topics: list[str], account_id: int, tournament_id: int, initial_factory
):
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
                alive = await asyncio.to_thread(
                    _membership_active, account_id, tournament_id
                )
                if not alive:
                    yield _sse(
                        "expired",
                        {"message": "Bạn đã bị gỡ khỏi danh sách trọng tài của giải."},
                    )
                    break
                yield ": ping\n\n"
                continue
            event = item.get("event") or "live_update"
            data = item.get("data")
            if event == "expired":
                yield _sse("expired", data or {})
                break
            yield _sse(event, data)
    finally:
        live_hub.unsubscribe(sub)


@router.get("/referee/tournaments/{tournament_id}/stream")
async def stream_referee_tournament(tournament_id: int, request: Request):
    def _authorize():
        with SessionLocal() as db:
            payload = require_referee_account(request)
            account_id = int(payload["accountId"])
            if not referee_has_tournament_membership(db, account_id, tournament_id):
                raise HTTPException(
                    status_code=403,
                    detail="Bạn chưa được phân công làm trọng tài giải đấu này.",
                )
            tournament = db.get(Tournament, tournament_id)
            if tournament is None:
                raise HTTPException(status_code=404, detail="Không tìm thấy giải đấu")
            return account_id, tournament.club_id

    account_id, club_id = await asyncio.to_thread(_authorize)

    def _initial():
        with SessionLocal() as db:
            payload = require_referee_account(request)
            account = db.get(RefereeAccount, int(payload["accountId"]))
            tournament = db.get(Tournament, tournament_id)
            if account is None or tournament is None:
                raise HTTPException(status_code=401, detail="Phiên trọng tài đã hết hiệu lực.")
            return _tournament_workspace(db, account, tournament)

    return StreamingResponse(
        _referee_portal_stream(
            request,
            [f"tournament:{tournament_id}", f"club:{club_id}", f"refacct:{account_id}"],
            account_id,
            tournament_id,
            _initial,
        ),
        media_type="text/event-stream",
        headers=SSE_HEADERS,
    )
