import base64
import hashlib
import hmac
import json
import re
import time
import unicodedata
from datetime import date, datetime
from zoneinfo import ZoneInfo

from fastapi import HTTPException, Request

from .config import TOKEN_SECRET

VN_TZ = ZoneInfo("Asia/Ho_Chi_Minh")
TOKEN_LIFETIME_MS = 1000 * 60 * 60 * 24 * 30


def hash_password(password: str) -> str:
    salt = __import__("secrets").token_hex(16)
    derived = hashlib.scrypt(password.encode("utf-8"), salt=salt.encode("utf-8"), n=16384, r=8, p=1, dklen=64)
    return f"{salt}:{derived.hex()}"


def verify_password(password: str, stored_hash: str | None) -> bool:
    if not stored_hash or ":" not in stored_hash:
        return False
    salt, expected = stored_hash.split(":", 1)
    try:
        derived = hashlib.scrypt(password.encode("utf-8"), salt=salt.encode("utf-8"), n=16384, r=8, p=1, dklen=64)
        return hmac.compare_digest(derived.hex(), expected)
    except (ValueError, TypeError):
        return False


def _b64encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _b64decode(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def _sign(encoded: str) -> str:
    digest = hmac.new(TOKEN_SECRET.encode("utf-8"), encoded.encode("ascii"), hashlib.sha256).digest()
    return _b64encode(digest)


def _create_token(prefix: str, payload: dict) -> str:
    encoded = _b64encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    return f"{prefix}.{encoded}.{_sign(encoded)}"


def _decode_token(prefix: str, token: str) -> dict | None:
    parts = token.split(".")
    if len(parts) != 3 or parts[0] != prefix:
        return None
    _, encoded, signature = parts
    if not hmac.compare_digest(signature, _sign(encoded)):
        return None
    try:
        payload = json.loads(_b64decode(encoded))
    except (ValueError, TypeError):
        return None
    if int(payload.get("exp", 0)) < int(time.time() * 1000):
        return None
    return payload


def create_club_admin_token(club_id: int, username: str) -> str:
    return _create_token(
        "club",
        {
            "clubId": club_id,
            "username": username,
            "role": "club_admin",
            "exp": int(time.time() * 1000) + TOKEN_LIFETIME_MS,
        },
    )


def create_club_view_token(
    club_id: int,
    *,
    join_token_id: int | None = None,
    referee_id: int | None = None,
    expires_ms: int | None = None,
) -> str:
    exp = int(time.time() * 1000) + TOKEN_LIFETIME_MS
    if expires_ms is not None:
        exp = min(exp, int(expires_ms))
    payload: dict = {
        "clubId": club_id,
        "role": "club_view",
        "exp": exp,
    }
    if join_token_id is not None:
        payload["joinTokenId"] = join_token_id
    if referee_id is not None:
        payload["refereeId"] = int(referee_id)
    return _create_token("view", payload)


def create_super_admin_token(username: str) -> str:
    return _create_token(
        "root",
        {
            "username": username,
            "role": "super_admin",
            "exp": int(time.time() * 1000) + TOKEN_LIFETIME_MS,
        },
    )


INVITE_TOKEN_LIFETIME_MS = 1000 * 60 * 60 * 24 * 365 * 10


def create_tournament_invite_token(tournament_id: int, version: int) -> str:
    return _create_token(
        "inv",
        {
            "tid": int(tournament_id),
            "ver": int(version),
            "exp": int(time.time() * 1000) + INVITE_TOKEN_LIFETIME_MS,
        },
    )


def decode_tournament_invite_token(token: str) -> dict | None:
    if not token or not token.startswith("inv."):
        return None
    payload = _decode_token("inv", token)
    if payload and payload.get("tid") is not None:
        return payload
    return None


def create_referee_token(account_id: int) -> str:
    return _create_token(
        "refacct",
        {
            "accountId": int(account_id),
            "role": "referee",
            "exp": int(time.time() * 1000) + TOKEN_LIFETIME_MS,
        },
    )


def get_referee_account_payload(request: Request) -> dict | None:
    candidate = request.headers.get("x-referee-session")
    if not candidate:
        auth_header = request.headers.get("authorization", "")
        if auth_header.startswith("Bearer "):
            candidate = auth_header[7:].strip()
    if not candidate or not candidate.startswith("refacct."):
        return None
    payload = _decode_token("refacct", candidate)
    if payload and payload.get("role") == "referee" and payload.get("accountId") is not None:
        return payload
    return None


def require_referee_account(request: Request) -> dict:
    payload = get_referee_account_payload(request)
    if not payload:
        raise HTTPException(
            status_code=401,
            detail="Phiên đăng nhập trọng tài không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.",
        )
    return payload


def get_super_admin_payload(request: Request) -> dict | None:
    candidate = request.headers.get("x-super-token")
    if not candidate:
        auth_header = request.headers.get("authorization", "")
        if auth_header.startswith("Bearer "):
            candidate = auth_header[7:].strip()
    if not candidate or not candidate.startswith("root."):
        return None
    payload = _decode_token("root", candidate)
    if payload and payload.get("role") == "super_admin":
        return payload
    return None


def require_super_admin(request: Request) -> dict:
    payload = get_super_admin_payload(request)
    if not payload:
        raise HTTPException(
            status_code=403,
            detail="Chỉ Super Admin mới có quyền thực hiện thao tác này. Vui lòng đăng nhập Super Admin!",
        )
    return payload


def get_admin_payload(request: Request) -> dict | None:
    candidate = request.headers.get("x-club-token")
    if not candidate:
        auth_header = request.headers.get("authorization", "")
        if auth_header.startswith("Bearer "):
            candidate = auth_header[7:].strip()
    if not candidate or not candidate.startswith("club."):
        return None
    payload = _decode_token("club", candidate)
    if payload and payload.get("role") == "club_admin":
        return payload
    return None


def get_view_payload(request: Request) -> dict | None:
    candidate = request.headers.get("x-view-token")
    if not candidate:
        auth_header = request.headers.get("authorization", "")
        if auth_header.startswith("Bearer "):
            candidate = auth_header[7:].strip()
    if not candidate or not candidate.startswith("view."):
        return None
    payload = _decode_token("view", candidate)
    if payload and payload.get("role") == "club_view":
        return payload
    return None


def get_club_access(request: Request) -> tuple[str, dict] | None:
    admin = get_admin_payload(request)
    if admin:
        return "club_admin", admin
    view = get_view_payload(request)
    if view:
        return "club_view", view
    super_payload = get_super_admin_payload(request)
    if super_payload:
        return "super_admin", super_payload
    return None


def require_club_access(request: Request, club_id: int, db=None) -> dict:
    """Require a club view token, club admin token, or super-admin token for this club."""
    access = get_club_access(request)
    if not access:
        raise HTTPException(
            status_code=401,
            detail="Cần nhập mật khẩu xem câu lạc bộ hoặc đăng nhập để xem dữ liệu này.",
        )
    role, payload = access
    if role == "super_admin":
        return {**payload, "role": role}
    if int(payload.get("clubId", -1)) != club_id:
        raise HTTPException(
            status_code=403,
            detail="Bạn không có quyền xem dữ liệu của câu lạc bộ này.",
        )
    join_token_id = payload.get("joinTokenId")
    if role == "club_view" and join_token_id is not None:
        # Join-token sessions must honor expiry/revocation even after the view token was issued.
        from .models import ClubJoinToken
        from datetime import datetime, timezone

        row = db.get(ClubJoinToken, int(join_token_id)) if db is not None else None
        now = datetime.now(timezone.utc)
        if (
            row is None
            or row.club_id != club_id
            or row.revoked_at is not None
            or row.expires_at <= now
        ):
            raise HTTPException(
                status_code=401,
                detail="Mã QR vào nhanh đã hết hạn hoặc đã bị thu hồi. Vui lòng nhập mật khẩu CLB hoặc xin mã mới.",
            )
    referee_id = payload.get("refereeId")
    if role == "club_view" and referee_id is not None:
        # Referee bypass lasts only while the referee still belongs to a
        # non-completed tournament of this club.
        from sqlalchemy import select
        from .models import Tournament, TournamentReferee

        active = None
        if db is not None:
            active = db.scalar(
                select(TournamentReferee.id)
                .join(Tournament, Tournament.id == TournamentReferee.tournament_id)
                .where(
                    TournamentReferee.referee_id == int(referee_id),
                    TournamentReferee.club_id == club_id,
                    TournamentReferee.revoked_at.is_(None),
                    Tournament.club_id == club_id,
                    Tournament.status != "completed",
                )
                .limit(1)
            )
        if active is None:
            raise HTTPException(
                status_code=401,
                detail="Quyền xem CLB bằng tài khoản trọng tài đã hết hiệu lực do giải đấu đã kết thúc hoặc quyền trọng tài đã thay đổi. Vui lòng nhập mật khẩu CLB để tiếp tục xem.",
            )
    return payload


def require_club_admin(request: Request, club_id: int) -> dict:
    payload = get_admin_payload(request)
    if not payload or int(payload.get("clubId", -1)) != club_id:
        raise HTTPException(
            status_code=403,
            detail="Chỉ Admin CLB mới có quyền thực hiện thao tác này. Vui lòng đăng nhập Admin!",
        )
    return payload


def slugify(value: str) -> str:
    normalized = unicodedata.normalize("NFD", value.lower())
    without_marks = "".join(ch for ch in normalized if unicodedata.category(ch) != "Mn")
    without_marks = without_marks.replace("đ", "d")
    cleaned = re.sub(r"[^a-z0-9\s-]", "", without_marks).strip()
    return re.sub(r"-+", "-", re.sub(r"\s+", "-", cleaned))


def vietnam_now() -> datetime:
    return datetime.now(VN_TZ)


def vietnam_today() -> date:
    return vietnam_now().date()


def vietnam_date_str(value: datetime) -> str:
    if value.tzinfo is None:
        value = value.replace(tzinfo=ZoneInfo("UTC"))
    return value.astimezone(VN_TZ).strftime("%Y-%m-%d")


def format_thousands(value: int) -> str:
    return f"{int(value):,}".replace(",", ".")
