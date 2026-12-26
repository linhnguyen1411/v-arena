import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import func, inspect, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from . import hlcp, satellite as satellite_service
from .config import AUTO_SEED, FRONTEND_DIST, SUPER_ADMIN_PASSWORD, SUPER_ADMIN_USERNAME, validate_super_admin_config
from .database import Base, SessionLocal, engine, get_db
from .models import Club, SuperAdmin
from .routers import (
    auth,
    clubs,
    finances,
    live,
    matches,
    members,
    public,
    referees,
    satellite,
    super_admin,
    tournaments,
)
from .security import hash_password


def _run_light_migrations() -> None:
    with engine.begin() as conn:
        columns = {column["name"] for column in inspect(conn).get_columns("members")}
        if "date_of_birth" not in columns:
            conn.execute(text("ALTER TABLE members ADD COLUMN date_of_birth VARCHAR(10)"))

        tournament_columns = {column["name"] for column in inspect(conn).get_columns("tournaments")}
        if "sport" not in tournament_columns:
            conn.execute(
                text("ALTER TABLE tournaments ADD COLUMN sport VARCHAR(50) NOT NULL DEFAULT 'Cầu lông'")
            )
        if "live_rules_json" not in tournament_columns:
            conn.execute(text("ALTER TABLE tournaments ADD COLUMN live_rules_json TEXT"))
        if "background_url" not in tournament_columns:
            conn.execute(text("ALTER TABLE tournaments ADD COLUMN background_url TEXT"))
        if "auto_advance_knockout" not in tournament_columns:
            conn.execute(
                text(
                    "ALTER TABLE tournaments ADD COLUMN auto_advance_knockout "
                    "BOOLEAN NOT NULL DEFAULT 1"
                )
            )
        if "has_third_place_match" not in tournament_columns:
            conn.execute(
                text(
                    "ALTER TABLE tournaments ADD COLUMN has_third_place_match "
                    "BOOLEAN NOT NULL DEFAULT 0"
                )
            )

        tournament_match_columns = {
            column["name"] for column in inspect(conn).get_columns("tournament_matches")
        }
        if "court_id" not in tournament_match_columns:
            conn.execute(text("ALTER TABLE tournament_matches ADD COLUMN court_id INTEGER"))
        if "category_id" not in tournament_match_columns:
            conn.execute(text("ALTER TABLE tournament_matches ADD COLUMN category_id INTEGER"))

        team_columns = {column["name"] for column in inspect(conn).get_columns("tournament_teams")}
        for column in ("player1_name", "player2_name"):
            if column not in team_columns:
                conn.execute(text(f"ALTER TABLE tournament_teams ADD COLUMN {column} VARCHAR(200)"))
        if "level" not in team_columns:
            conn.execute(text("ALTER TABLE tournament_teams ADD COLUMN level VARCHAR(20) NOT NULL DEFAULT ''"))
        if "gender" not in team_columns:
            conn.execute(text("ALTER TABLE tournament_teams ADD COLUMN gender VARCHAR(20) NOT NULL DEFAULT ''"))
        if "is_pending" not in team_columns:
            conn.execute(text("ALTER TABLE tournament_teams ADD COLUMN is_pending BOOLEAN NOT NULL DEFAULT 0"))
        if "category_id" not in team_columns:
            conn.execute(text("ALTER TABLE tournament_teams ADD COLUMN category_id INTEGER"))

        group_columns = {column["name"] for column in inspect(conn).get_columns("tournament_groups")}
        if "category_id" not in group_columns:
            conn.execute(text("ALTER TABLE tournament_groups ADD COLUMN category_id INTEGER"))

        member_columns = {column["name"] for column in inspect(conn).get_columns("members")}
        if "level" not in member_columns:
            conn.execute(text("ALTER TABLE members ADD COLUMN level VARCHAR(2) NOT NULL DEFAULT ''"))
        if "gender" not in member_columns:
            conn.execute(text("ALTER TABLE members ADD COLUMN gender VARCHAR(10) NOT NULL DEFAULT ''"))

        club_columns = {column["name"] for column in inspect(conn).get_columns("clubs")}
        if "data_class" not in club_columns:
            conn.execute(
                text("ALTER TABLE clubs ADD COLUMN data_class VARCHAR(20) NOT NULL DEFAULT 'real'")
            )
        if "sport" not in club_columns:
            conn.execute(
                text("ALTER TABLE clubs ADD COLUMN sport VARCHAR(50) NOT NULL DEFAULT 'Cầu lông'")
            )
        if "region" not in club_columns:
            conn.execute(text("ALTER TABLE clubs ADD COLUMN region VARCHAR(120) NOT NULL DEFAULT ''"))
        if "is_public" not in club_columns:
            conn.execute(
                text("ALTER TABLE clubs ADD COLUMN is_public BOOLEAN NOT NULL DEFAULT 0")
            )
        if "logo_url" not in club_columns:
            conn.execute(text("ALTER TABLE clubs ADD COLUMN logo_url TEXT"))

        # Backfill one default category per tournament and link legacy rows.
        tournament_rows = conn.execute(
            text(
                "SELECT id, format, match_type, status, live_rules_json, "
                "auto_advance_knockout, has_third_place_match, champion_team, "
                "runner_up_team, third_place_team FROM tournaments"
            )
        ).all()
        for row in tournament_rows:
            tid = row[0]
            existing = conn.execute(
                text("SELECT id FROM tournament_categories WHERE tournament_id = :tid ORDER BY id LIMIT 1"),
                {"tid": tid},
            ).first()
            if existing is None:
                category_status = "completed" if (row[3] or "") == "completed" else "ongoing"
                conn.execute(
                    text(
                        "INSERT INTO tournament_categories "
                        "(tournament_id, name, format, match_type, pair_gender, level, status, "
                        "champion_team, runner_up_team, third_place_team, live_rules_json, "
                        "auto_advance_knockout, has_third_place_match, order_index, created_at) "
                        "VALUES (:tid, :name, :format, :match_type, '', '', :status, "
                        ":champion, :runner_up, :third_place, :rules, :auto_advance, "
                        ":has_third, 0, CURRENT_TIMESTAMP)"
                    ),
                    {
                        "tid": tid,
                        "name": "Nội dung chính",
                        "format": row[1] or "group_stage_knockout",
                        "match_type": row[2] or "doubles",
                        "status": category_status,
                        "champion": row[7] or "Chờ xác định",
                        "runner_up": row[8] or "Chờ xác định",
                        "third_place": row[9] or "Chờ xác định",
                        "rules": row[4],
                        "auto_advance": 1 if row[5] is None else int(bool(row[5])),
                        "has_third": 1 if row[6] is None else int(bool(row[6])),
                    },
                )
                existing = conn.execute(
                    text("SELECT id FROM tournament_categories WHERE tournament_id = :tid ORDER BY id LIMIT 1"),
                    {"tid": tid},
                ).first()
            category_id = existing[0]
            for table in ("tournament_groups", "tournament_teams", "tournament_matches"):
                conn.execute(
                    text(
                        f"UPDATE {table} SET category_id = :cid "
                        "WHERE tournament_id = :tid AND category_id IS NULL"
                    ),
                    {"cid": category_id, "tid": tid},
                )

        live_columns = {column["name"] for column in inspect(conn).get_columns("live_matches")}
        if "controller_referee_account_id" not in live_columns:
            conn.execute(
                text("ALTER TABLE live_matches ADD COLUMN controller_referee_account_id INTEGER")
            )
        live_event_columns = {
            column["name"] for column in inspect(conn).get_columns("live_score_events")
        }
        if "actor_referee_account_id" not in live_event_columns:
            conn.execute(
                text("ALTER TABLE live_score_events ADD COLUMN actor_referee_account_id INTEGER")
            )

        # Throwing flowers is now visual-only; drop the old click counters.
        tables = set(inspect(conn).get_table_names())
        for legacy in ("cheer_counters", "birthday_cheers"):
            if legacy in tables:
                conn.execute(text(f"DROP TABLE {legacy}"))


def _ensure_super_admin() -> None:
    username = (SUPER_ADMIN_USERNAME or "").strip()
    password = SUPER_ADMIN_PASSWORD or ""
    if not username or not password:
        return
    with SessionLocal() as db:
        if db.scalar(select(func.count(SuperAdmin.id))) > 0:
            return
        db.add(SuperAdmin(username=username, password_hash=hash_password(password)))
        try:
            db.commit()
        except IntegrityError:
            # Another worker already seeded the first super admin.
            db.rollback()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    validate_super_admin_config()
    Base.metadata.create_all(bind=engine)
    _run_light_migrations()
    _ensure_super_admin()
    if AUTO_SEED:
        with SessionLocal() as db:
            if db.scalar(select(func.count(Club.id))) == 0:
                from .seed import seed_database

                seed_database(db)
    yield


app = FastAPI(title="V-ARENA API", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
    allow_credentials=False,
)


from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger("varena.http")

_GENERIC_HTTP_DETAILS = {
    "bad request",
    "conflict",
    "forbidden",
    "gateway timeout",
    "internal server error",
    "method not allowed",
    "no content",
    "not acceptable",
    "not found",
    "payload too large",
    "request timeout",
    "service unavailable",
    "too many requests",
    "unauthorized",
    "unprocessable entity",
}

_STATUS_MESSAGES = {
    400: "Yêu cầu không hợp lệ. Vui lòng kiểm tra dữ liệu và thử lại.",
    401: "Phiên truy cập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.",
    403: "Bạn không có quyền thực hiện thao tác này.",
    404: "Không tìm thấy nội dung yêu cầu.",
    405: "Phương thức yêu cầu không được hỗ trợ trên đường dẫn này. Vui lòng tải lại trang và thử lại.",
    408: "Yêu cầu quá thời gian chờ. Vui lòng thử lại.",
    409: "Dữ liệu đang xung đột hoặc đã thay đổi. Vui lòng tải lại trang và thử lại.",
    413: "Dữ liệu gửi lên quá lớn.",
    422: "Dữ liệu không hợp lệ. Vui lòng kiểm tra lại thông tin đã nhập.",
    429: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.",
    500: "Máy chủ đang gặp sự cố. Vui lòng thử lại sau ít phút.",
    502: "Máy chủ đang gặp sự cố. Vui lòng thử lại sau ít phút.",
    503: "Máy chủ đang gặp sự cố. Vui lòng thử lại sau ít phút.",
    504: "Máy chủ đang gặp sự cố. Vui lòng thử lại sau ít phút.",
}


def _status_message(status_code: int) -> str:
    if status_code in _STATUS_MESSAGES:
        return _STATUS_MESSAGES[status_code]
    if status_code >= 500:
        return "Máy chủ đang gặp sự cố. Vui lòng thử lại sau ít phút."
    return "Không thể xử lý yêu cầu. Vui lòng thử lại."


def _localize_http_detail(status_code: int, detail) -> str:
    if status_code >= 500:
        return _status_message(status_code)
    if isinstance(detail, str):
        text = detail.strip()
        if text and text.lower() not in _GENERIC_HTTP_DETAILS:
            return text
    return _status_message(status_code)


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(request: Request, exc: StarletteHTTPException):
    message = _localize_http_detail(exc.status_code, exc.detail)
    logger.warning(
        "HTTP %s %s -> %s | detail=%r",
        request.method,
        request.url.path,
        exc.status_code,
        exc.detail,
    )
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": message},
        headers=getattr(exc, "headers", None),
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse(
        status_code=500,
        content={"error": "Máy chủ đang gặp sự cố. Vui lòng thử lại sau ít phút."},
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    first = exc.errors()[0] if exc.errors() else {}
    location = ".".join(str(part) for part in first.get("loc", []) if part != "body")
    message = first.get("msg", "Dữ liệu không hợp lệ")
    detail = f"{location}: {message}" if location else message
    logger.warning(
        "HTTP %s %s -> 422 | detail=%r",
        request.method,
        request.url.path,
        detail,
    )
    return JSONResponse(
        status_code=422,
        content={"error": "Dữ liệu không hợp lệ. Vui lòng kiểm tra lại thông tin đã nhập."},
    )


@app.get("/api/health", tags=["health"])
def health(db: Session = Depends(get_db)):
    payload, status_code = satellite_service.build_hlcp_health(db)
    return JSONResponse(status_code=status_code, content=payload)


@app.get("/.well-known/house-life-service.json", tags=["hlcp"])
def house_life_service_manifest():
    return hlcp.build_manifest()


@app.get("/api/cms/summary", tags=["hlcp"])
def cms_summary(
    request: Request,
    from_date: str | None = Query(default=None, alias="from"),
    to_date: str | None = Query(default=None, alias="to"),
    db: Session = Depends(get_db),
):
    hlcp.require_summary_auth(request)
    return satellite_service.build_hlcp_summary(db, from_param=from_date, to_param=to_date)


app.include_router(auth.router, prefix="/api")
app.include_router(clubs.router, prefix="/api")
app.include_router(members.router, prefix="/api")
app.include_router(matches.router, prefix="/api")
app.include_router(finances.router, prefix="/api")
app.include_router(tournaments.router, prefix="/api")
app.include_router(live.router, prefix="/api")
app.include_router(referees.router, prefix="/api")
app.include_router(super_admin.router, prefix="/api")
app.include_router(public.router, prefix="/api")
app.include_router(satellite.router, prefix="/api/v1")


if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Không tìm thấy API")
        candidate = FRONTEND_DIST / full_path
        if full_path and candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(FRONTEND_DIST / "index.html")
else:

    @app.get("/", include_in_schema=False)
    def root():
        return {
            "name": "V-ARENA API",
            "docs": "/docs",
            "health": "/api/health",
            "hint": "Chạy `npm run dev` để mở giao diện Vite ở cổng 5173.",
        }
