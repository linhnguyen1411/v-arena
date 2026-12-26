import base64
import binascii
import re

from fastapi import HTTPException

MAX_CLUB_LOGO_DATA_URL_CHARS = 600_000
_IMAGE_DATA_URL_PATTERN = re.compile(
    r"^data:image/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$"
)


def normalize_club_logo(value: str | None) -> str | None:
    raw = str(value or "").strip()
    if not raw:
        return None
    if len(raw) > MAX_CLUB_LOGO_DATA_URL_CHARS:
        raise HTTPException(
            status_code=400,
            detail=(
                "Logo CLB quá lớn. Vui lòng chọn ảnh nhỏ hơn "
                "(tối đa khoảng 450 KB sau khi nén)."
            ),
        )
    match = _IMAGE_DATA_URL_PATTERN.match(raw)
    if not match:
        raise HTTPException(
            status_code=400,
            detail="Logo CLB không hợp lệ. Chỉ hỗ trợ ảnh JPEG, PNG hoặc WebP.",
        )
    compact = re.sub(r"\s+", "", match.group(2))
    try:
        decoded = base64.b64decode(compact, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(
            status_code=400,
            detail="Dữ liệu logo CLB bị lỗi. Vui lòng chọn ảnh khác.",
        )
    if not decoded:
        raise HTTPException(
            status_code=400,
            detail="Dữ liệu logo CLB bị lỗi. Vui lòng chọn ảnh khác.",
        )
    return f"data:image/{match.group(1)};base64,{compact}"
