from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import case, delete, func, or_, select
from sqlalchemy.orm import Session

from ..audit import record_audit
from ..database import get_db
from ..images import normalize_club_logo
from ..models import (
    AuditLog,
    Club,
    ClubJoinToken,
    LiveMatch,
    LiveReferee,
    LiveScoreEvent,
    Match,
    Member,
    SuperAdmin,
    Tournament,
    TournamentCategory,
    TournamentCourt,
    TournamentGroup,
    TournamentMatch,
    TournamentMatchReferee,
    TournamentReferee,
    TournamentRefereeInvite,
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
    SuperClubUpdate,
    SuperLogin,
    SuperMeOut,
    SuperOverviewOut,
    SuperPasswordUpdate,
    SuperRecentMatch,
    SuperRecentTransaction,
    SuperTotals,
    SuperTournamentRow,
)
from ..security import (
    create_club_admin_token,
    create_super_admin_token,
    hash_password,
    require_super_admin,
    slugify,
    verify_password,
)
from ..services import recompute_member_stats
from .clubs import _ensure_unique_slug, create_club_record
from .tournaments import publish_tournament_changed

router = APIRouter(prefix="/super", tags=["super-admin"])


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
    limit: int = Query(default=100, ge=1, le=500),
    club_id: int | None = Query(default=None),
    action: str | None = Query(default=None),
    role: str | None = Query(default=None),
    q: str | None = Query(default=None),
    db: Session = Depends(get_db),
    _super: dict = Depends(require_super_admin),
):
    stmt = select(AuditLog)
    if club_id is not None:
        stmt = stmt.where(AuditLog.club_id == club_id)
    if action and action.strip():
        stmt = stmt.where(AuditLog.action == action.strip())
    if role and role.strip():
        stmt = stmt.where(AuditLog.role == role.strip())
    if q and q.strip():
        pattern = f"%{q.strip().lower()}%"
        stmt = stmt.where(
            or_(
                func.lower(AuditLog.actor).like(pattern),
                func.lower(func.coalesce(AuditLog.details, "")).like(pattern),
            )
        )
    return db.scalars(stmt.order_by(AuditLog.id.desc()).limit(limit)).all()


@router.patch("/clubs/{club_id}", response_model=ClubOut)
def super_update_club(
    club_id: int,
    payload: SuperClubUpdate,
    db: Session = Depends(get_db),
    super_payload: dict = Depends(require_super_admin),
):
    club = db.get(Club, club_id)
    if club is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy câu lạc bộ")
    data = payload.model_dump(exclude_unset=True, by_alias=False)
    if not data:
        raise HTTPException(status_code=400, detail="Vui lòng nhập thông tin cần thay đổi")
    changed: list[str] = []

    if "name" in data and data["name"] is not None:
        clean_name = str(data["name"]).strip()
        if not clean_name:
            raise HTTPException(status_code=400, detail="Tên CLB không được để trống")
        if clean_name != club.name:
            club.name = clean_name
            changed.append("name")

    if "slug" in data and data["slug"] is not None:
        clean_slug = slugify(str(data["slug"]).strip())
        if not clean_slug:
            raise HTTPException(status_code=400, detail="Slug không hợp lệ")
        _ensure_unique_slug(db, clean_slug, exclude_club_id=club.id)
        if clean_slug != club.slug:
            club.slug = clean_slug
            changed.append("slug")

    for field in ("description", "location", "phone", "region"):
        if field in data and data[field] is not None:
            next_value = str(data[field])
            if field in ("phone", "region"):
                next_value = next_value.strip()
            if next_value != (getattr(club, field) or ""):
                setattr(club, field, next_value)
                changed.append(field)

    if "sport" in data and data["sport"] is not None:
        next_sport = str(data["sport"]).strip() or "Cầu lông"
        if next_sport != club.sport:
            club.sport = next_sport
            changed.append("sport")

    if "logo_url" in data:
        next_logo = normalize_club_logo(data["logo_url"])
        if next_logo != club.logo_url:
            club.logo_url = next_logo
            changed.append("logo_url")

    if "is_public" in data and data["is_public"] is not None:
        next_public = bool(data["is_public"])
        if next_public != club.is_public:
            club.is_public = next_public
            changed.append("is_public")

    if "data_class" in data and data["data_class"] is not None:
        next_class = str(data["data_class"]).strip().lower()
        if next_class not in ("real", "demo"):
            raise HTTPException(
                status_code=400,
                detail="Phân loại dữ liệu chỉ nhận 'real' hoặc 'demo'",
            )
        if next_class != (club.data_class or "real"):
            club.data_class = next_class
            changed.append("data_class")

    if "default_loss_fee_per_player" in data and data["default_loss_fee_per_player"] is not None:
        try:
            next_fee = int(data["default_loss_fee_per_player"])
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Mức phạt thua không hợp lệ")
        if next_fee < 0:
            raise HTTPException(status_code=400, detail="Mức phạt thua phải lớn hơn hoặc bằng 0")
        if next_fee != club.default_loss_fee_per_player:
            club.default_loss_fee_per_player = next_fee
            changed.append("default_loss_fee_per_player")

    if changed:
        record_audit(
            db,
            actor=str(super_payload.get("username", "")),
            role="super_admin",
            action="super_update_club",
            club_id=club.id,
            details=f"fields={','.join(changed)}",
        )
    db.commit()
    db.refresh(club)
    return club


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


@router.get("/tournaments", response_model=list[SuperTournamentRow])
def super_list_tournaments(
    status: str | None = Query(default=None),
    club_id: int | None = Query(default=None),
    q: str | None = Query(default=None),
    db: Session = Depends(get_db),
    _payload: dict = Depends(require_super_admin),
):
    stmt = (
        select(Tournament, Club.name, Club.slug)
        .join(Club, Club.id == Tournament.club_id)
        .order_by(Tournament.id.desc())
    )
    if status and status.strip():
        stmt = stmt.where(Tournament.status == status.strip())
    if club_id is not None:
        stmt = stmt.where(Tournament.club_id == club_id)
    if q and q.strip():
        pattern = f"%{q.strip().lower()}%"
        stmt = stmt.where(
            or_(
                func.lower(Tournament.name).like(pattern),
                func.lower(Club.name).like(pattern),
                func.lower(Club.slug).like(pattern),
            )
        )
    rows = db.execute(stmt).all()
    if not rows:
        return []
    tournament_ids = [tournament.id for tournament, _, _ in rows]

    category_counts = dict(
        db.execute(
            select(TournamentCategory.tournament_id, func.count(TournamentCategory.id))
            .where(TournamentCategory.tournament_id.in_(tournament_ids))
            .group_by(TournamentCategory.tournament_id)
        ).all()
    )
    team_counts = dict(
        db.execute(
            select(TournamentTeam.tournament_id, func.count(TournamentTeam.id))
            .where(TournamentTeam.tournament_id.in_(tournament_ids))
            .group_by(TournamentTeam.tournament_id)
        ).all()
    )
    match_counts: dict[int, tuple[int, int]] = {}
    for tid, total, completed in db.execute(
        select(
            TournamentMatch.tournament_id,
            func.count(TournamentMatch.id),
            func.coalesce(
                func.sum(case((TournamentMatch.status == "completed", 1), else_=0)), 0
            ),
        )
        .where(TournamentMatch.tournament_id.in_(tournament_ids))
        .group_by(TournamentMatch.tournament_id)
    ).all():
        match_counts[tid] = (int(total or 0), int(completed or 0))

    return [
        SuperTournamentRow(
            id=tournament.id,
            club_id=tournament.club_id,
            club_name=club_name,
            club_slug=club_slug,
            name=tournament.name,
            sport=tournament.sport,
            format=tournament.format,
            match_type=tournament.match_type,
            status=tournament.status,
            start_date=tournament.start_date,
            end_date=tournament.end_date,
            category_count=int(category_counts.get(tournament.id, 0) or 0),
            team_count=int(team_counts.get(tournament.id, 0) or 0),
            match_count=match_counts.get(tournament.id, (0, 0))[0],
            completed_match_count=match_counts.get(tournament.id, (0, 0))[1],
            created_at=tournament.created_at,
        )
        for tournament, club_name, club_slug in rows
    ]


@router.delete("/tournaments/{tournament_id}")
def super_delete_tournament(
    tournament_id: int,
    db: Session = Depends(get_db),
    super_payload: dict = Depends(require_super_admin),
):
    tournament = db.get(Tournament, tournament_id)
    if tournament is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy giải đấu")
    club_id = tournament.club_id
    tournament_name = tournament.name

    match_ids = db.scalars(
        select(TournamentMatch.id).where(TournamentMatch.tournament_id == tournament_id)
    ).all()
    live_conditions = [LiveMatch.tournament_id == tournament_id]
    if match_ids:
        live_conditions.append(LiveMatch.tournament_match_id.in_(match_ids))
    live_match_ids = db.scalars(select(LiveMatch.id).where(or_(*live_conditions))).all()
    if live_match_ids:
        db.execute(delete(LiveScoreEvent).where(LiveScoreEvent.live_match_id.in_(live_match_ids)))
        db.execute(delete(LiveReferee).where(LiveReferee.live_match_id.in_(live_match_ids)))
        db.execute(delete(LiveMatch).where(LiveMatch.id.in_(live_match_ids)))

    db.execute(
        delete(TournamentMatchReferee).where(TournamentMatchReferee.tournament_id == tournament_id)
    )
    db.execute(delete(TournamentMatch).where(TournamentMatch.tournament_id == tournament_id))
    db.execute(delete(TournamentTeam).where(TournamentTeam.tournament_id == tournament_id))
    db.execute(delete(TournamentGroup).where(TournamentGroup.tournament_id == tournament_id))
    db.execute(delete(TournamentCourt).where(TournamentCourt.tournament_id == tournament_id))
    db.execute(delete(TournamentCategory).where(TournamentCategory.tournament_id == tournament_id))
    db.execute(
        delete(TournamentRefereeInvite).where(
            TournamentRefereeInvite.tournament_id == tournament_id
        )
    )
    db.execute(delete(TournamentReferee).where(TournamentReferee.tournament_id == tournament_id))
    for linked_match in db.scalars(
        select(Match).where(Match.tournament_id == tournament_id)
    ).all():
        linked_match.tournament_id = None
    db.delete(tournament)
    db.flush()
    recompute_member_stats(db, club_id)
    record_audit(
        db,
        actor=str(super_payload.get("username", "")),
        role="super_admin",
        action="super_delete_tournament",
        club_id=club_id,
        details=f"tournament_id={tournament_id}, name={tournament_name}",
    )
    db.commit()
    publish_tournament_changed(club_id, tournament_id, "deleted")
    return {"success": True, "message": "Đã xóa giải đấu và toàn bộ dữ liệu liên quan"}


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

    tournament_ids = db.scalars(
        select(Tournament.id).where(Tournament.club_id == club_id)
    ).all()
    live_match_ids = db.scalars(
        select(LiveMatch.id).where(LiveMatch.club_id == club_id)
    ).all()
    if live_match_ids:
        db.execute(delete(LiveScoreEvent).where(LiveScoreEvent.live_match_id.in_(live_match_ids)))
        db.execute(delete(LiveReferee).where(LiveReferee.live_match_id.in_(live_match_ids)))
        db.execute(delete(LiveMatch).where(LiveMatch.id.in_(live_match_ids)))
    db.execute(delete(LiveReferee).where(LiveReferee.club_id == club_id))
    db.execute(delete(LiveMatch).where(LiveMatch.club_id == club_id))
    db.execute(delete(TournamentMatchReferee).where(TournamentMatchReferee.club_id == club_id))
    if tournament_ids:
        db.execute(
            delete(TournamentMatchReferee).where(
                TournamentMatchReferee.tournament_id.in_(tournament_ids)
            )
        )
        db.execute(
            delete(TournamentMatch).where(TournamentMatch.tournament_id.in_(tournament_ids))
        )
        db.execute(
            delete(TournamentTeam).where(TournamentTeam.tournament_id.in_(tournament_ids))
        )
        db.execute(
            delete(TournamentGroup).where(TournamentGroup.tournament_id.in_(tournament_ids))
        )
        db.execute(
            delete(TournamentCourt).where(TournamentCourt.tournament_id.in_(tournament_ids))
        )
        db.execute(
            delete(TournamentCategory).where(
                TournamentCategory.tournament_id.in_(tournament_ids)
            )
        )
        db.execute(
            delete(TournamentRefereeInvite).where(
                TournamentRefereeInvite.tournament_id.in_(tournament_ids)
            )
        )
        db.execute(
            delete(TournamentReferee).where(TournamentReferee.tournament_id.in_(tournament_ids))
        )
    db.execute(
        delete(TournamentRefereeInvite).where(TournamentRefereeInvite.club_id == club_id)
    )
    db.execute(delete(TournamentReferee).where(TournamentReferee.club_id == club_id))
    db.execute(delete(ClubJoinToken).where(ClubJoinToken.club_id == club_id))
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
