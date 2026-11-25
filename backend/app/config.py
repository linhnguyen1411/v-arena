import os
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_DIR = BACKEND_DIR.parent

DB_PATH = Path(os.getenv("VARENA_DB_PATH", BACKEND_DIR / "varena.db"))
DATABASE_URL = f"sqlite:///{DB_PATH}"
TOKEN_SECRET = os.getenv("SESSION_SECRET", "v-arena-local-secret-2026")
AUTO_SEED = os.getenv("VARENA_AUTO_SEED", "1") != "0"
FRONTEND_DIST = Path(os.getenv("VARENA_FRONTEND_DIST", PROJECT_DIR / "dist"))
SUPER_ADMIN_USERNAME = os.getenv("SUPER_ADMIN_USERNAME", "root")
SUPER_ADMIN_PASSWORD = os.getenv("SUPER_ADMIN_PASSWORD", "root12345")
