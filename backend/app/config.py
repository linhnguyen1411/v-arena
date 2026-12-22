import os
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_DIR = BACKEND_DIR.parent

DB_PATH = Path(os.getenv("VARENA_DB_PATH", BACKEND_DIR / "varena.db"))
DATABASE_URL = f"sqlite:///{DB_PATH}"
TOKEN_SECRET = os.getenv("SESSION_SECRET", "v-arena-local-secret-2026")
AUTO_SEED = os.getenv("VARENA_AUTO_SEED", "0") == "1"
FRONTEND_DIST = Path(os.getenv("VARENA_FRONTEND_DIST", PROJECT_DIR / "dist"))
# Super admin credentials must come from the environment. No defaults are shipped.
SUPER_ADMIN_USERNAME = (os.getenv("SUPER_ADMIN_USERNAME", "") or "").strip()
SUPER_ADMIN_PASSWORD = os.getenv("SUPER_ADMIN_PASSWORD", "") or ""
MAX_TOURNAMENT_GROUPS = max(1, min(int(os.getenv("VARENA_MAX_TOURNAMENT_GROUPS", "8") or "8"), 26))
WEAK_PASSWORDS = {
    "root12345",
    "password",
    "password123",
    "123456789012",
    "admin",
    "admin123",
    "admin123456",
    "root",
    "changeme",
}


def validate_super_admin_config() -> None:
    """Fail fast when super-admin env credentials are missing or weak."""
    username = SUPER_ADMIN_USERNAME.strip()
    password = SUPER_ADMIN_PASSWORD
    if not username or not password:
        raise RuntimeError(
            "Thiếu cấu hình Super Admin: bắt buộc đặt biến môi trường "
            "SUPER_ADMIN_USERNAME và SUPER_ADMIN_PASSWORD (mật khẩu mạnh, tối thiểu 12 ký tự, có chữ và số)."
        )
    lowered = password.lower()
    if (
        len(password) < 12
        or lowered in WEAK_PASSWORDS
        or lowered == username.lower()
        or not any(ch.isalpha() for ch in password)
        or not any(ch.isdigit() for ch in password)
    ):
        raise RuntimeError(
            "SUPER_ADMIN_PASSWORD quá yếu: cần tối thiểu 12 ký tự, gồm cả chữ và số, "
            "không dùng mật khẩu mặc định/phổ biến."
        )

# Satellite configuration: brand/domain/URLs live here (env) only.
SERVICE_KEY = os.getenv("VARENA_SERVICE_KEY", "varena").strip() or "varena"
SERVICE_VERSION = os.getenv("VARENA_VERSION", "1.0.0").strip() or "1.0.0"
APP_ENV = (os.getenv("VARENA_ENV", "production") or "production").strip().lower()
PUBLIC_URL = (os.getenv("VARENA_PUBLIC_URL", "https://v-arena.houseandlife.vn") or "").rstrip("/")
ADMIN_URL = (os.getenv("VARENA_ADMIN_URL") or f"{PUBLIC_URL}/super-admin").rstrip("/")
BRAND_NAME = os.getenv("VARENA_BRAND_NAME", "V-ARENA").strip() or "V-ARENA"
BRAND_OWNER = os.getenv("VARENA_BRAND_OWNER", "House & Life").strip() or "House & Life"
HOTLINE = os.getenv("VARENA_HOTLINE", "0905 777 594").strip()

# Google Identity Services client ID for referee accounts (public value; empty = disabled).
GOOGLE_CLIENT_ID = (os.getenv("GOOGLE_CLIENT_ID", "") or "").strip()

# Main CMS connection (server-side only; never shipped to the frontend).
CMS_CONTRACT_VERSION = "2026-12-satellite-v1"
CMS_BASE_URL = (os.getenv("CMS_BASE_URL", "") or "").strip().rstrip("/")
CMS_SATELLITE_TOKEN = os.getenv("CMS_SATELLITE_TOKEN", "")
CMS_CALLBACK_SECRET = os.getenv("CMS_CALLBACK_SECRET", "")
CMS_TIMEOUT_SECONDS = float(os.getenv("CMS_TIMEOUT_SECONDS", "2.5") or "2.5")
CMS_CACHE_TTL_SECONDS = int(os.getenv("CMS_CACHE_TTL_SECONDS", "300") or "300")

# HLCP/1 satellite integration (server-side only; never shipped to the frontend).
HLCP_HMAC_SECRET = (
    os.getenv("HLCP_VARENA_HMAC_SECRET", "") or os.getenv("HLCP_HMAC_SECRET", "")
).strip()
HLCP_SUMMARY_SECRET = (os.getenv("HLCP_SUMMARY_SECRET", "") or HLCP_HMAC_SECRET).strip()
HLCP_CALLER_SERVICE_KEY = os.getenv("HLCP_CALLER_SERVICE_KEY", "houseandlife").strip() or "houseandlife"
HLCP_REQUEST_TIMEOUT_SECONDS = min(CMS_TIMEOUT_SECONDS, float(os.getenv("HLCP_TIMEOUT_SECONDS", "1.5") or "1.5"))
HLCP_MANIFEST_UPDATED_AT = (
    os.getenv("HLCP_MANIFEST_UPDATED_AT", "2026-12-17T00:00:00+07:00") or "2026-12-17T00:00:00+07:00"
).strip()
