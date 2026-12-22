from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import (
    AuditLog,
    Club,
    Match,
    Member,
    SuperAdmin,
    Tournament,
    TournamentGroup,
    TournamentMatch,
    TournamentMatchReferee,
    TournamentTeam,
    Transaction,
)
from ..schemas import (
    AuditLogOut,
    ClubAuthOut,
    ClubCreate,
    ClubOut,
    SuperAccessLogCreate,
    SuperAuthOut,
    SuperClubCredentialsUpdate,
    SuperClubRow,
    SuperLogin,
    SuperMeOut,
    SuperOverviewOut,
    SuperPasswordUpdate,
    SuperRecentMatch,
    SuperRecentTransaction,
    SuperTotals,
)
from ..security import (
    create_club_admin_token,
    create_super_admin_token,
    hash_password,
    require_super_admin,
    verify_password,
)
from .clubs import create_club_record

router = APIRouter(prefix="/super", tags=["super-admin"])


def record_audit(
    db: Session,
    *,
    actor: str,
    role: str,
    action: str,
    club_id: int | None = None,
    details: str | None = None,
) -> None:
    db.add(
        AuditLog(
            actor=actor or "unknown",
            role=role,
            action=action,
            club_id=club_id,
            details=details,
        )
    )


def _find_super_admin(db: Session, username: str) -> SuperAdmin | None:
    return db.scalar(
        select(SuperAdmin).where(func.lower(SuperAdmin.username) == username.strip().lower())
    )


def _counts_by_club(db: Session, model, column) -> dict[int, int]:
    rows = db.execute(select(column, func.count(model.id)).group_by(column)).all()
    return {club_id: count for club_id, count in rows}


def _fund_sums_by_club(db: Session) -> dict[int, dict[str, int]]:
    rows = db.execute(
        select(
            Transaction.club_id,
            Transaction.category,
            func.coalesce(func.sum(Transaction.amount), 0),
        ).group_by(Transaction.club_id, Transaction.category)
    ).all()
    sums: dict[int, dict[str, int]] = {}
    for club_id, category, total in rows:
        entry = sums.setdefault(club_id, {"income": 0, "expense": 0})
        entry["income" if category == "income" else "expense"] += int(total or 0)
    return sums


def _club_rows(db: Session) -> list[SuperClubRow]:
    clubs = db.scalars(select(Club).order_by(Club.id)).all()
    member_counts = _counts_by_club(db, Member, Member.club_id)
    match_counts = _counts_by_club(db, Match, Match.club_id)
    tournament_counts = _counts_by_club(db, Tournament, Tournament.club_id)
    fund_sums = _fund_sums_by_club(db)

    rows: list[SuperClubRow] = []
    for club in clubs:
        data = ClubOut.model_validate(club).model_dump(by_alias=False)
        income = fund_sums.get(club.id, {}).get("income", 0)
        expense = fund_sums.get(club.id, {}).get("expense", 0)
        rows.append(
            SuperClubRow(
                **data,
                member_count=member_counts.get(club.id, 0),
                match_count=match_counts.get(club.id, 0),
                tournament_count=tournament_counts.get(club.id, 0),
                total_income=income,
                total_expense=expense,
                balance=income - expense,
            )
        )
    return rows


@router.post("/login", response_model=SuperAuthOut)
def super_login(payload: SuperLogin, db: Session = Depends(get_db)):
    admin = _find_super_admin(db, payload.username)
    if admin is None or not verify_password(payload.password, admin.password_hash):
        raise HTTPException(status_code=401, detail="Tài khoản hoặc mật khẩu Super Admin không đúng")
    record_audit(db, actor=admin.username, role="super_admin", action="super_login")
    db.commit()
    return SuperAuthOut(username=admin.username, super_token=create_super_admin_token(admin.username))


@router.get("/me", response_model=SuperMeOut)
def super_me(
    db: Session = Depends(get_db),
    payload: dict = Depends(require_super_admin),
):
    admin = _find_super_admin(db, str(payload.get("username", "")))
    if admin is None:
        raise HTTPException(status_code=401, detail="Tài khoản Super Admin không còn tồn tại")
    return SuperMeOut(username=admin.username, created_at=admin.created_at)


@router.post("/password")
def change_super_password(
    payload: SuperPasswordUpdate,
    db: Session = Depends(get_db),
    admin_payload: dict = Depends(require_super_admin),
):
    admin = _find_super_admin(db, str(admin_payload.get("username", "")))
    if admin is None:
        raise HTTPException(status_code=401, detail="Tài khoản Super Admin không còn tồn tại")
    if not verify_password(payload.current_password, admin.password_hash):
        raise HTTPException(status_code=400, detail="Mật khẩu hiện tại không đúng")

    new_password = str(payload.new_password or "").strip()
    if len(new_password) < 8:
        raise HTTPException(status_code=400, detail="Mật khẩu mới phải có ít nhất 8 ký tự")

    admin.password_hash = hash_password(new_password)
    db.commit()
    return {"success": True, "message": "Đã đổi mật khẩu Super Admin"}


@router.get("/overview", response_model=SuperOverviewOut)
def super_overview(
    db: Session = Depends(get_db),
    _payload: dict = Depends(require_super_admin),
):
    clubs = _club_rows(db)

    match_fund = db.scalar(select(func.coalesce(func.sum(Match.total_fund_collected), 0))) or 0
    transaction_count = db.scalar(select(func.count(Transaction.id))) or 0

    totals = SuperTotals(
        club_count=len(clubs),
        member_count=sum(row.member_count for row in clubs),
        match_count=sum(row.match_count for row in clubs),
        tournament_count=sum(row.tournament_count for row in clubs),
        transaction_count=transaction_count,
        total_income=sum(row.total_income for row in clubs),
        total_expense=sum(row.total_expense for row in clubs),
        balance=sum(row.balance for row in clubs),
        match_fund_collected=int(match_fund),
    )

    match_rows = db.execute(
        select(Match, Club.name)
        .join(Club, Club.id == Match.club_id)
        .order_by(Match.played_at.desc(), Match.id.desc())
        .limit(8)
    ).all()
    recent_matches = [
        SuperRecentMatch(
            id=match.id,
            club_id=match.club_id,
            club_name=club_name,
            team1_name=match.team1_name,
            team2_name=match.team2_name,
            detail_score=match.detail_score,
            winner_team=match.winner_team,
            played_at=match.played_at,
        )
        for match, club_name in match_rows
    ]

    tx_rows = db.execute(
        select(Transaction, Club.name)
        .join(Club, Club.id == Transaction.club_id)
        .order_by(Transaction.date.desc(), Transaction.id.desc())
        .limit(8)
    ).all()
    recent_transactions = [
        SuperRecentTransaction(
            id=tx.id,
            club_id=tx.club_id,
            club_name=club_name,
            type=tx.type,
            category=tx.category,
            amount=tx.amount,
            description=tx.description,
            date=tx.date,
        )
        for tx, club_name in tx_rows
    ]

    return SuperOverviewOut(
        totals=totals,
        clubs=clubs,
        recent_matches=recent_matches,
        recent_transactions=recent_transactions,
    )


@router.get("/clubs", response_model=list[SuperClubRow])
def super_list_clubs(
    db: Session = Depends(get_db),
    _payload: dict = Depends(require_super_admin),
):
    return _club_rows(db)


@router.post("/clubs", response_model=ClubOut, status_code=201)
def super_create_club(
    payload: ClubCreate,
    db: Session = Depends(get_db),
    super_payload: dict = Depends(require_super_admin),
):
    club = create_club_record(db, payload)
    record_audit(
        db,
        actor=str(super_payload.get("username", "")),
        role="super_admin",
        action="super_create_club",
        club_id=club.id,
        details=f"slug=/{club.slug}",
    )
    db.commit()
    return club


@router.post("/clubs/{club_id}/access-log")
def super_log_club_access(
    club_id: int,
    payload: SuperAccessLogCreate,
    db: Session = Depends(get_db),
    super_payload: dict = Depends(require_super_admin),
):
    club = db.get(Club, club_id)
    if club is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy câu lạc bộ")
    mode = (payload.mode or "view").strip().lower()
    if mode not in ("view", "impersonate"):
        raise HTTPException(status_code=400, detail="Chế độ truy cập không hợp lệ")
    action = "super_view_club" if mode == "view" else "super_impersonate_club"
    record_audit(
        db,
        actor=str(super_payload.get("username", "")),
        role="super_admin",
        action=action,
        club_id=club.id,
        details=f"slug=/{club.slug}",
    )
    db.commit()
    return {"success": True}


@router.get("/audit-logs", response_model=list[AuditLogOut])
def super_audit_logs(
    db: Session = Depends(get_db),
    _super: dict = Depends(require_super_admin),
):
    return db.scalars(select(AuditLog).order_by(AuditLog.id.desc()).limit(100)).all()


@router.patch("/clubs/{club_id}/credentials", response_model=ClubOut)
def super_update_credentials(
    club_id: int,
    payload: SuperClubCredentialsUpdate,
    db: Session = Depends(get_db),
    super_payload: dict = Depends(require_super_admin),
):
    club = db.get(Club, club_id)
    if club is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy câu lạc bộ")

    admin_username = (payload.admin_username or "").strip()
    admin_password = (payload.admin_password or "").strip()
    view_password = (payload.view_password or "").strip()

    if not admin_username and not admin_password and not view_password:
        raise HTTPException(status_code=400, detail="Vui lòng nhập thông tin cần thay đổi")

    new_admin_hash = hash_password(admin_password) if admin_password else club.admin_password_hash
    new_view_hash = hash_password(view_password) if view_password else club.view_password_hash
    if admin_password and view_password and admin_password == view_password:
        raise HTTPException(status_code=400, detail="Mật khẩu Admin và mật khẩu CLB phải khác nhau")

    if admin_username:
        club.admin_username = admin_username
    club.admin_password_hash = new_admin_hash
    club.view_password_hash = new_view_hash

    record_audit(
        db,
        actor=str(super_payload.get("username", "")),
        role="super_admin",
        action="super_update_club_credentials",
        club_id=club.id,
        details=", ".join(
            field
            for field, changed in (
                ("admin_username", bool(admin_username)),
                ("admin_password", bool(admin_password)),
                ("view_password", bool(view_password)),
            )
            if changed
        ),
    )
    db.commit()
    db.refresh(club)
    return club


@router.delete("/clubs/{club_id}")
def super_delete_club(
    club_id: int,
    db: Session = Depends(get_db),
    super_payload: dict = Depends(require_super_admin),
):
    club = db.get(Club, club_id)
    if club is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy câu lạc bộ")
    club_slug = club.slug

    tournament_ids = select(Tournament.id).where(Tournament.club_id == club_id)
    db.execute(
        delete(TournamentMatchReferee).where(
            TournamentMatchReferee.club_id == club_id
        )
    )
    db.execute(delete(TournamentMatch).where(TournamentMatch.tournament_id.in_(tournament_ids)))
    db.execute(delete(TournamentTeam).where(TournamentTeam.tournament_id.in_(tournament_ids)))
    db.execute(delete(TournamentGroup).where(TournamentGroup.tournament_id.in_(tournament_ids)))
    db.execute(delete(Match).where(Match.club_id == club_id))
    db.execute(delete(Transaction).where(Transaction.club_id == club_id))
    db.execute(delete(Tournament).where(Tournament.club_id == club_id))
    db.execute(delete(Member).where(Member.club_id == club_id))
    db.delete(club)
    record_audit(
        db,
        actor=str(super_payload.get("username", "")),
        role="super_admin",
        action="super_delete_club",
        club_id=club_id,
        details=f"slug=/{club_slug}",
    )
    db.commit()
    return {"success": True, "message": "Đã xóa câu lạc bộ và toàn bộ dữ liệu liên quan"}


@router.post("/clubs/{club_id}/impersonate", response_model=ClubAuthOut)
def super_impersonate(
    club_id: int,
    db: Session = Depends(get_db),
    super_payload: dict = Depends(require_super_admin),
):
    club = db.get(Club, club_id)
    if club is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy câu lạc bộ")
    if not club.admin_username:
        raise HTTPException(status_code=400, detail="CLB này chưa thiết lập tài khoản Admin")

    record_audit(
        db,
        actor=str(super_payload.get("username", "")),
        role="super_admin",
        action="super_impersonate_club",
        club_id=club.id,
        details=f"slug=/{club.slug}",
    )
    db.commit()
    return ClubAuthOut(
        club=ClubOut.model_validate(club),
        admin_token=create_club_admin_token(club.id, club.admin_username),
    )
