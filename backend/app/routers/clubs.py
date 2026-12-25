import hashlib
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import hlcp, satellite
from ..database import get_db
from ..models import Club, ClubJoinToken, RefereeAccount, Tournament, TournamentReferee
from ..schemas import (
    ClubAuthMultipleOut,
    ClubAuthOut,
    ClubCreate,
    ClubLogin,
    ClubOut,
    ClubPublicOut,
    ClubUpdate,
    JoinTokenCreate,
    JoinTokenVerify,
    ViewVerify,
    ViewVerifyBySlug,
)
from ..security import (
    create_club_admin_token,
    create_club_view_token,
    get_referee_account_payload,
    hash_password,
    require_club_admin,
    slugify,
    verify_password,
    vietnam_today,
)

router = APIRouter(prefix="/clubs", tags=["clubs"])


def _get_club(db: Session, club_id: int) -> Club:
    club = db.get(Club, club_id)
    if club is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy câu lạc bộ")
    return club


def _ensure_unique_slug(db: Session, clean_slug: str, exclude_club_id: int | None = None) -> None:
    stmt = select(Club.id).where(Club.slug == clean_slug)
    if exclude_club_id is not None:
        stmt = stmt.where(Club.id != exclude_club_id)
    if db.scalar(stmt) is not None:
        raise HTTPException(
            status_code=400,
            detail="Slug này đã được sử dụng, vui lòng chọn slug khác.",
        )


@router.get("", response_model=list[ClubPublicOut])
def list_clubs(db: Session = Depends(get_db)):
    return db.scalars(select(Club).order_by(Club.id)).all()


def create_club_record(db: Session, payload: ClubCreate) -> Club:
    required = {
        "Tên CLB": payload.name,
        "ID đăng nhập Admin": payload.admin_username,
        "Mật khẩu Admin": payload.admin_password,
        "Mật khẩu CLB": payload.view_password,
        "SĐT": payload.phone,
    }
    missing = [label for label, value in required.items() if not str(value or "").strip()]
    if missing:
        raise HTTPException(
            status_code=400,
            detail="Vui lòng nhập đầy đủ Tên CLB, ID đăng nhập Admin, Mật khẩu Admin, Mật khẩu CLB và SĐT",
        )

    admin_password = str(payload.admin_password).strip()
    view_password = str(payload.view_password).strip()
    if view_password == admin_password:
        raise HTTPException(
            status_code=400,
            detail="Mật khẩu CLB (xem trang) và Mật khẩu Admin phải khác nhau để đảm bảo bảo mật",
        )

    sport = str(payload.sport or "").strip() or "Cầu lông"
    region = str(payload.region or "").strip()
    clean_slug = slugify(payload.slug or payload.name) or f"clb-{int(vietnam_today().strftime('%Y%m%d'))}"
    _ensure_unique_slug(db, clean_slug)

    club = Club(
        name=payload.name.strip(),
        slug=clean_slug,
        phone=payload.phone.strip(),
        admin_username=payload.admin_username.strip(),
        admin_password_hash=hash_password(admin_password),
        view_password_hash=hash_password(view_password),
        description=payload.description or "",
        location=payload.location or "",
        sport=sport,
        region=region,
        default_loss_fee_per_player=int(payload.default_loss_fee_per_player or 20000),
        currency=payload.currency or "VND",
    )
    db.add(club)
    db.commit()
    db.refresh(club)
    return club


@router.post("", response_model=ClubAuthOut, status_code=201)
def create_club(
    payload: ClubCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    club = create_club_record(db, payload)
    token = create_club_admin_token(club.id, club.admin_username or payload.admin_username)
    if satellite.classify_club(club) == "real":
        background_tasks.add_task(
            hlcp.send_event,
            "signup",
            {"signup_channel": "web_form", "role": "club_admin"},
            object_type="user",
            object_id=f"club:{club.id}",
        )
        background_tasks.add_task(
            hlcp.send_event,
            "club_create",
            {"sport": (club.sport or "Cầu lông").strip() or "Cầu lông"},
            object_type="club",
            object_id=str(club.id),
        )
    return ClubAuthOut(club=ClubOut.model_validate(club), admin_token=token)


@router.get("/slug/{slug}", response_model=ClubPublicOut)
def get_club_by_slug(slug: str, db: Session = Depends(get_db)):
    club = db.scalar(select(Club).where(Club.slug == slug.strip().lower()))
    if club is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy câu lạc bộ")
    return club


@router.post("/login", response_model=ClubAuthOut | ClubAuthMultipleOut)
def login_any_club(payload: ClubLogin, db: Session = Depends(get_db)):
    username = payload.username.strip()
    if not username or not payload.password:
        raise HTTPException(status_code=400, detail="Vui lòng nhập ID đăng nhập và mật khẩu")

    candidates = db.scalars(
        select(Club)
        .where(func.lower(Club.admin_username) == username.lower())
        .order_by(Club.id.desc())
    ).all()
    verified = [club for club in candidates if verify_password(payload.password, club.admin_password_hash)]

    if not verified:
        raise HTTPException(status_code=401, detail="ID đăng nhập hoặc mật khẩu Admin không đúng")

    def to_auth(club: Club) -> ClubAuthOut:
        return ClubAuthOut(
            club=ClubOut.model_validate(club),
            admin_token=create_club_admin_token(club.id, club.admin_username or username),
        )

    if len(verified) == 1:
        return to_auth(verified[0])
    return ClubAuthMultipleOut(matches=[to_auth(club) for club in verified])


@router.post("/verify-view")
def verify_view_by_slug(payload: ViewVerifyBySlug, db: Session = Depends(get_db)):
    clean_slug = payload.slug.strip().strip("/").lower()
    if not clean_slug or not payload.password:
        raise HTTPException(status_code=400, detail="Vui lòng nhập đường dẫn /ten-clb và mật khẩu CLB")

    club = db.scalar(select(Club).where(Club.slug == clean_slug))
    if club is None:
        raise HTTPException(status_code=404, detail=f"Không tìm thấy CLB /{clean_slug}")
    if not club.view_password_hash:
        raise HTTPException(
            status_code=403,
            detail="CLB này chưa thiết lập mật khẩu xem. Vui lòng đăng nhập bằng tài khoản Admin.",
        )
    if not verify_password(payload.password, club.view_password_hash):
        raise HTTPException(status_code=401, detail="Mật khẩu câu lạc bộ không chính xác")

    return {
        "success": True,
        "club": ClubPublicOut.model_validate(club),
        "viewToken": create_club_view_token(club.id),
    }


@router.post("/{club_id}/login", response_model=ClubAuthOut)
def login_club(club_id: int, payload: ClubLogin, db: Session = Depends(get_db)):
    club = _get_club(db, club_id)
    if not payload.username or not payload.password:
        raise HTTPException(status_code=400, detail="Vui lòng nhập ID đăng nhập và mật khẩu")
    if not club.admin_username or not club.admin_password_hash:
        raise HTTPException(status_code=401, detail="CLB này chưa thiết lập tài khoản Admin")

    if (
        club.admin_username.lower() != payload.username.strip().lower()
        or not verify_password(payload.password, club.admin_password_hash)
    ):
        raise HTTPException(status_code=401, detail="ID đăng nhập hoặc mật khẩu Admin không đúng")

    return ClubAuthOut(
        club=ClubOut.model_validate(club),
        admin_token=create_club_admin_token(club.id, club.admin_username),
    )


@router.post("/{club_id}/verify-view")
def verify_view(club_id: int, payload: ViewVerify, db: Session = Depends(get_db)):
    club = _get_club(db, club_id)
    if not payload.password:
        raise HTTPException(status_code=400, detail="Vui lòng nhập mật khẩu câu lạc bộ")
    if not club.view_password_hash:
        raise HTTPException(
            status_code=403,
            detail="CLB này chưa thiết lập mật khẩu xem. Vui lòng đăng nhập Admin để cài đặt mật khẩu CLB.",
        )
    if not verify_password(payload.password, club.view_password_hash):
        raise HTTPException(status_code=401, detail="Mật khẩu câu lạc bộ không chính xác")
    return {"success": True, "viewToken": create_club_view_token(club.id)}


def _referee_has_open_tournament_in_club(db: Session, account_id: int, club_id: int) -> bool:
    membership = db.scalar(
        select(TournamentReferee.id)
        .join(Tournament, Tournament.id == TournamentReferee.tournament_id)
        .where(
            TournamentReferee.referee_id == account_id,
            TournamentReferee.club_id == club_id,
            TournamentReferee.revoked_at.is_(None),
            Tournament.club_id == club_id,
            Tournament.status != "completed",
        )
        .limit(1)
    )
    return membership is not None


@router.post("/{club_id}/verify-referee-view")
def verify_referee_view(club_id: int, request: Request, db: Session = Depends(get_db)):
    _get_club(db, club_id)
    payload = get_referee_account_payload(request)
    if not payload:
        raise HTTPException(
            status_code=401,
            detail="Phiên đăng nhập trọng tài không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại hoặc nhập mật khẩu CLB.",
        )
    account_id = int(payload.get("accountId", -1))
    if db.get(RefereeAccount, account_id) is None:
        raise HTTPException(
            status_code=401,
            detail="Tài khoản trọng tài không còn tồn tại. Vui lòng nhập mật khẩu CLB để tiếp tục xem.",
        )
    if not _referee_has_open_tournament_in_club(db, account_id, club_id):
        raise HTTPException(
            status_code=403,
            detail="Bạn không còn là trọng tài của giải đang diễn ra tại CLB này (giải có thể đã kết thúc). Vui lòng nhập mật khẩu CLB để tiếp tục xem.",
        )
    return {
        "success": True,
        "viewToken": create_club_view_token(club_id, referee_id=account_id),
    }


@router.post("/{club_id}/join-tokens", response_model=dict, status_code=201)
def create_join_token(
    club_id: int,
    payload: JoinTokenCreate,
    db: Session = Depends(get_db),
    admin: dict = Depends(require_club_admin),
):
    """Create a revocable, expiring one-tap join token (password is never embedded)."""
    club = _get_club(db, club_id)
    ttl = max(5, min(int(payload.ttl_minutes or 60), 24 * 60))
    raw_token = secrets.token_urlsafe(24)
    token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
    now = datetime.now(timezone.utc)
    record = ClubJoinToken(
        club_id=club.id,
        token_hash=token_hash,
        expires_at=now + timedelta(minutes=ttl),
        created_by=admin.get("username") or club.admin_username or "admin",
        created_at=now,
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    return {
        "id": record.id,
        "token": raw_token,
        "expiresAt": record.expires_at.isoformat(),
        "expiresInMinutes": ttl,
    }


@router.get("/{club_id}/join-tokens")
def list_join_tokens(
    club_id: int,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_club_admin),
):
    _get_club(db, club_id)
    now = datetime.now(timezone.utc)
    rows = db.scalars(
        select(ClubJoinToken)
        .where(ClubJoinToken.club_id == club_id)
        .order_by(ClubJoinToken.id.desc())
        .limit(30)
    ).all()
    return [
        {
            "id": row.id,
            "expiresAt": row.expires_at.isoformat(),
            "revokedAt": row.revoked_at.isoformat() if row.revoked_at else None,
            "createdAt": row.created_at.isoformat(),
            "createdBy": row.created_by,
            "active": row.revoked_at is None and row.expires_at > now,
        }
        for row in rows
    ]


@router.delete("/{club_id}/join-tokens/{token_id}")
def revoke_join_token(
    club_id: int,
    token_id: int,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_club_admin),
):
    _get_club(db, club_id)
    row = db.scalar(
        select(ClubJoinToken).where(
            ClubJoinToken.id == token_id,
            ClubJoinToken.club_id == club_id,
        )
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy mã QR vào nhanh")
    if row.revoked_at is None:
        row.revoked_at = datetime.now(timezone.utc)
        db.commit()
    return {"success": True, "message": "Đã thu hồi mã QR vào nhanh"}


@router.post("/{club_id}/verify-join-token")
def verify_join_token(club_id: int, payload: JoinTokenVerify, db: Session = Depends(get_db)):
    club = _get_club(db, club_id)
    raw_token = (payload.token or "").strip()
    if not raw_token:
        raise HTTPException(status_code=400, detail="Thiếu mã vào nhanh")
    token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
    row = db.scalar(
        select(ClubJoinToken).where(
            ClubJoinToken.club_id == club.id,
            ClubJoinToken.token_hash == token_hash,
        )
    )
    now = datetime.now(timezone.utc)
    if row is None or row.revoked_at is not None or row.expires_at <= now:
        raise HTTPException(
            status_code=401,
            detail="Mã QR đã hết hạn hoặc đã bị thu hồi. Vui lòng nhập mật khẩu CLB hoặc xin mã mới.",
        )
    return {
        "success": True,
        "viewToken": create_club_view_token(
            club.id,
            join_token_id=row.id,
            expires_ms=int(row.expires_at.timestamp() * 1000),
        ),
        "expiresAt": row.expires_at.isoformat(),
    }


@router.put("/{club_id}", response_model=ClubOut)
def update_club(
    club_id: int,
    payload: ClubUpdate,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_club_admin),
):
    club = _get_club(db, club_id)
    data = payload.model_dump(exclude_unset=True, by_alias=False)

    view_password = data.pop("view_password", None)
    if view_password and str(view_password).strip():
        clean_password = str(view_password).strip()
        if verify_password(clean_password, club.admin_password_hash):
            raise HTTPException(status_code=400, detail="Mật khẩu CLB phải khác mật khẩu Admin")
        club.view_password_hash = hash_password(clean_password)

    if data.get("slug") is not None and str(data["slug"]).strip():
        clean_slug = slugify(str(data["slug"]).strip())
        if not clean_slug:
            raise HTTPException(status_code=400, detail="Slug không hợp lệ")
        _ensure_unique_slug(db, clean_slug, exclude_club_id=club.id)
        club.slug = clean_slug

    for field in ("name", "description", "location", "phone", "sport", "region"):
        if field in data and data[field] is not None:
            setattr(club, field, str(data[field]).strip() if field in ("sport", "region") else data[field])
    if "is_public" in data and data["is_public"] is not None:
        club.is_public = bool(data["is_public"])
    if data.get("default_loss_fee_per_player") is not None:
        club.default_loss_fee_per_player = int(data["default_loss_fee_per_player"])

    db.commit()
    db.refresh(club)
    return club


@router.get("/{club_id}/admin", response_model=ClubOut)
def get_club_admin_detail(
    club_id: int,
    db: Session = Depends(get_db),
    _admin: dict = Depends(require_club_admin),
):
    return _get_club(db, club_id)
