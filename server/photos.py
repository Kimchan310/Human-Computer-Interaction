"""
사진 업로드 처리: 원본 → 방향 바로잡기 → 큰 사진(긴 변 1600px) + 썸네일(긴 변 512px) JPEG, EXIF 촬영 시각.

원본은 저장하지 않는다. 화면에 보이는 사진과 LLM에 보내는 사진은 모두 이 두 크기로 충분하다.
"""

from __future__ import annotations

import io
from datetime import datetime
from pathlib import Path
from typing import Optional

from PIL import Image, ImageOps, UnidentifiedImageError

FULL_SIZE = 1600
THUMB_SIZE = 512
MAX_BYTES = 25 * 1024 * 1024
MAX_PHOTOS_PER_SESSION = 60

_EXIF_IFD = 0x8769
_DATETIME_ORIGINAL = 36867
_DATETIME = 306


class PhotoError(ValueError):
    pass


def taken_at(img: Image.Image) -> Optional[str]:
    """EXIF 촬영 시각 → "2026-11-30T19:42:05". 없거나 형식이 이상하면 None."""
    try:
        exif = img.getexif()
        raw = exif.get_ifd(_EXIF_IFD).get(_DATETIME_ORIGINAL) or exif.get(_DATETIME)
    except Exception:
        return None
    if not raw:
        return None
    try:
        return datetime.strptime(str(raw).strip("\x00 "), "%Y:%m:%d %H:%M:%S").isoformat()
    except ValueError:
        return None


def _resized(img: Image.Image, size: int) -> bytes:
    out = img.copy()
    out.thumbnail((size, size), Image.LANCZOS)
    buf = io.BytesIO()
    out.save(buf, "JPEG", quality=85, optimize=True)
    return buf.getvalue()


def process(data: bytes) -> dict:
    """올린 파일 바이트 → {"taken_at", "width", "height", "full": bytes, "thumb": bytes}"""
    if len(data) > MAX_BYTES:
        raise PhotoError("사진 한 장이 25MB를 넘어요.")
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except (UnidentifiedImageError, OSError):
        raise PhotoError("사진 파일을 읽지 못했어요. JPG·PNG·WEBP로 올려 주세요. (아이폰 HEIC는 아직 안 돼요)")
    when = taken_at(img)
    img = ImageOps.exif_transpose(img)               # 세로로 찍은 사진이 눕지 않게
    if img.mode != "RGB":
        img = img.convert("RGB")
    full = _resized(img, FULL_SIZE)
    w, h = Image.open(io.BytesIO(full)).size
    return {"taken_at": when, "width": w, "height": h, "full": full, "thumb": _resized(img, THUMB_SIZE)}


def save_files(full_path: Path, thumb_path: Path, processed: dict):
    full_path.parent.mkdir(parents=True, exist_ok=True)
    full_path.write_bytes(processed["full"])
    thumb_path.write_bytes(processed["thumb"])
