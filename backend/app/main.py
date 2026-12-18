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
    matches,
    members,
    public,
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


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(_request: Request, exc: StarletteHTTPException):
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": exc.detail},
        headers=getattr(exc, "headers", None),
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(_request: Request, exc: RequestValidationError):
    first = exc.errors()[0] if exc.errors() else {}
    location = ".".join(str(part) for part in first.get("loc", []) if part != "body")
    message = first.get("msg", "Dữ liệu không hợp lệ")
    detail = f"{location}: {message}" if location else message
    return JSONResponse(status_code=422, content={"error": detail})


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
