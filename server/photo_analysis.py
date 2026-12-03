"""
사진 정리 (LLM 없이 코드로): 비슷한 사진 묶기 + 흐림·어두움 수치

- 지문: dHash 64비트 (사진을 9x8 흑백으로 줄여 옆 칸끼리 밝기 비교). 같은 장면을 연달아 찍은 사진은 거의 같다.
- 비슷한 사진: 지문 차이(해밍 거리)가 HASH_DISTANCE 이하이고, 둘 다 촬영 시각이 있으면 BURST_SECONDS 안에 찍은 것.
- 묶음마다 대표 사진 하나만 active, 나머지는 candidate(후보 컷). 대표는 가장 선명한 사진.
  단, 글에 이미 들어간 사진이 있으면 그 사진이 대표다 (사용자가 보고 있는 사진을 바꾸지 않는다).
- 사용자가 뺀 사진(excluded)은 상태를 바꾸지 않는다.
"""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
from typing import Iterable, Optional

import numpy as np
from PIL import Image

HASH_DISTANCE = 10
BURST_SECONDS = 120
DARK_LUMA = 55          # 평균 밝기(0~255)가 이보다 낮으면 어두움
BLUR_RATIO = 0.35       # 이 글 사진들의 선명도 중앙값 대비 이보다 낮으면 흐림
BLUR_ABS = 60.0         #   그리고 선명도 절댓값도 이보다 낮아야 흐림 (모두 흐린 글에서 다 흐림으로 잡지 않게)


def dhash(img: Image.Image) -> str:
    g = np.asarray(img.convert("L").resize((9, 8), Image.LANCZOS), dtype=np.int16)
    bits = (g[:, 1:] > g[:, :-1]).flatten()
    return f"{int(''.join('1' if b else '0' for b in bits), 2):016x}"


def hamming(a: str, b: str) -> int:
    return bin(int(a, 16) ^ int(b, 16)).count("1")


def sharpness(img: Image.Image) -> float:
    """라플라시안 분산: 경계가 또렷할수록 크다. 512px 썸네일 기준."""
    g = np.asarray(img.convert("L"), dtype=np.float32)
    lap = (g[1:-1, :-2] + g[1:-1, 2:] + g[:-2, 1:-1] + g[2:, 1:-1] - 4 * g[1:-1, 1:-1])
    return float(lap.var())


def brightness(img: Image.Image) -> float:
    return float(np.asarray(img.convert("L"), dtype=np.float32).mean())


def measure(thumb_path: Path) -> dict:
    """썸네일 → {"phash", "sharpness", "brightness"}"""
    with Image.open(thumb_path) as img:
        return {"phash": dhash(img), "sharpness": round(sharpness(img), 1), "brightness": round(brightness(img), 1)}


def _time(p: dict) -> Optional[datetime]:
    try:
        return datetime.fromisoformat(p["taken_at"]) if p.get("taken_at") else None
    except ValueError:
        return None


def similar(a: dict, b: dict) -> bool:
    if not a.get("phash") or not b.get("phash") or hamming(a["phash"], b["phash"]) > HASH_DISTANCE:
        return False
    ta, tb = _time(a), _time(b)
    return ta is None or tb is None or abs((ta - tb).total_seconds()) <= BURST_SECONDS


def cluster(photos: list[dict], placed: Iterable[str] = ()) -> dict[str, dict]:
    """photos: id, phash, sharpness, taken_at, status, upload_order.
    → {photo_id: {"cluster_id", "status"}} 바뀌어야 할 값 (사용자가 뺀 사진은 status를 넣지 않음)."""
    placed = set(placed)
    parent = {p["id"]: p["id"] for p in photos}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for i, a in enumerate(photos):
        for b in photos[i + 1:]:
            if similar(a, b):
                parent[find(a["id"])] = find(b["id"])

    groups: dict[str, list[dict]] = {}
    for p in photos:
        groups.setdefault(find(p["id"]), []).append(p)

    out = {}
    for members in groups.values():
        members.sort(key=lambda p: p.get("upload_order", 0))
        cid = members[0]["id"] if len(members) > 1 else None
        usable = [p for p in members if p.get("status") != "excluded"]
        in_post = [p for p in usable if p["id"] in placed]
        best = (in_post or sorted(usable, key=lambda p: -(p.get("sharpness") or 0)))[:1]
        for p in members:
            change = {"cluster_id": cid}
            if p.get("status") != "excluded":
                change["status"] = "active" if (p in best or p["id"] in placed) else "candidate"
            out[p["id"]] = change
    return out


def quality_flags(photo: dict, median_sharpness: float) -> list[str]:
    """화면에 보여 줄 품질 경고: 흐림, 어두움"""
    flags = []
    s = photo.get("sharpness")
    if s is not None and s < BLUR_ABS and s < median_sharpness * BLUR_RATIO:
        flags.append("흐림")
    if photo.get("brightness") is not None and photo["brightness"] < DARK_LUMA:
        flags.append("어두움")
    return flags
