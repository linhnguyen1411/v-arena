from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Club
from ..schemas import (
    ClubAuthMultipleOut,
    ClubAuthOut,
    ClubCreate,
    ClubLogin,
    ClubOut,
    ClubUpdate,
    ViewVerify,
    ViewVerifyBySlug,
)
from ..security import (
    create_club_admin_token,
    create_club_view_token,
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


@router.get("", response_model=list[ClubOut])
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

    clean_slug = slugify(payload.slug or payload.name) or f"clb-{int(vietnam_today().strftime('%Y%m%d'))}"
    if db.scalar(select(Club.id).where(Club.slug == clean_slug)) is not None:
        raise HTTPException(
            status_code=400,
            detail="Slug này đã được sử dụng, vui lòng chọn slug khác.",
        )

    club = Club(
        name=payload.name.strip(),
        slug=clean_slug,
        phone=payload.phone.strip(),
        admin_username=payload.admin_username.strip(),
        admin_password_hash=hash_password(admin_password),
        view_password_hash=hash_password(view_password),
        description=payload.description or "",
        location=payload.location or "",
        default_loss_fee_per_player=int(payload.default_loss_fee_per_player or 20000),
        currency=payload.currency or "VND",
    )
    db.add(club)
    db.commit()
    db.refresh(club)
    return club


@router.post("", response_model=ClubAuthOut, status_code=201)
def create_club(payload: ClubCreate, db: Session = Depends(get_db)):
    club = create_club_record(db, payload)
    token = create_club_admin_token(club.id, club.admin_username or payload.admin_username)
    return ClubAuthOut(club=ClubOut.model_validate(club), admin_token=token)


@router.get("/slug/{slug}", response_model=ClubOut)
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
        "club": ClubOut.model_validate(club),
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

    for field in ("name", "description", "location", "phone"):
        if field in data and data[field] is not None:
            setattr(club, field, data[field])
    if data.get("default_loss_fee_per_player") is not None:
        club.default_loss_fee_per_player = int(data["default_loss_fee_per_player"])

    db.commit()
    db.refresh(club)
    return club
