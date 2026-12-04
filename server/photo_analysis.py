"""
사진 정리 (LLM 없이 코드로): 비슷한 사진 묶기 + 흐림·어두움 수치

- 지문: dHash 64비트 (사진을 9x8 흑백으로 줄여 옆 칸끼리 밝기 비교). 같은 장면을 연달아 찍은 사진은 거의 같다.
- 구도 지문: 16x16 흑백 격자 + 4x4 색 격자. 조금 옮기거나(±2칸) 밝기가 달라도 같은 구도면 비슷하게 나온다.
- 비슷한 사진: (dHash 차이가 HASH_DISTANCE 이하 또는 구도가 거의 같음) 이고, 색이 크게 다르지 않고,
  둘 다 촬영 시각이 있으면 BURST_SECONDS 안에 찍은 것.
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
BURST_SECONDS = 300
GRID = 16               # 구도 격자 (흑백)
COLOR_GRID = 4          # 색 격자
MAX_SHIFT = 2           # 구도 비교 때 허용하는 어긋남 (격자 칸)
# 같은 구도: (상관계수 ≥ 0.80 이고 색 차이 ≤ 28) 또는 (상관계수 ≥ 0.68 이고 색 차이 ≤ 15, 색까지 거의 같을 때)
LAYOUT_RULES = ((0.80, 28.0), (0.68, 15.0))
COLOR_MAX = 40.0        # 색 차이가 이보다 크면 dHash가 같아도 다른 사진 (예: 색만 다른 단색 이미지)
DARK_LUMA = 55          # 평균 밝기(0~255)가 이보다 낮으면 어두움
BLUR_RATIO = 0.35       # 이 글 사진들의 선명도 중앙값 대비 이보다 낮으면 흐림
BLUR_ABS = 60.0         #   그리고 선명도 절댓값도 이보다 낮아야 흐림 (모두 흐린 글에서 다 흐림으로 잡지 않게)


def dhash(img: Image.Image) -> str:
    g = np.asarray(img.convert("L").resize((9, 8), Image.LANCZOS), dtype=np.int16)
    bits = (g[:, 1:] > g[:, :-1]).flatten()
    return f"{int(''.join('1' if b else '0' for b in bits), 2):016x}"


def hamming(a: str, b: str) -> int:
    return bin(int(a.split(":")[0], 16) ^ int(b.split(":")[0], 16)).count("1")


def layout(img: Image.Image) -> str:
    """구도 지문: 16x16 흑백 + 4x4 RGB 평균을 hex로."""
    g = np.asarray(img.convert("L").resize((GRID, GRID), Image.BOX), dtype=np.uint8)
    c = np.asarray(img.convert("RGB").resize((COLOR_GRID, COLOR_GRID), Image.BOX), dtype=np.uint8)
    return g.tobytes().hex() + c.tobytes().hex()


def fingerprint(img: Image.Image) -> str:
    """저장용 지문: "dhash:구도". 예전 사진은 dhash만 있을 수 있다."""
    return f"{dhash(img)}:{layout(img)}"


def _layout_arrays(fp: str):
    parts = fp.split(":")
    if len(parts) < 2 or len(parts[1]) != 2 * (GRID * GRID + COLOR_GRID * COLOR_GRID * 3):
        return None
    raw = np.frombuffer(bytes.fromhex(parts[1]), dtype=np.uint8).astype(np.float32)
    return raw[:GRID * GRID].reshape(GRID, GRID), raw[GRID * GRID:].reshape(COLOR_GRID, COLOR_GRID, 3)


def _corr(a: np.ndarray, b: np.ndarray) -> float:
    a, b = a - a.mean(), b - b.mean()
    d = float(np.sqrt((a * a).sum() * (b * b).sum()))
    return float((a * b).sum() / d) if d > 1e-6 else (1.0 if np.allclose(a, b) else 0.0)


def layout_similarity(fa: str, fb: str) -> Optional[tuple[float, float]]:
    """(흑백 구도 상관계수 최댓값, 색 차이). 밝기 차이는 정규화로, 약간의 이동은 ±MAX_SHIFT칸 비교로 흡수."""
    la, lb = _layout_arrays(fa), _layout_arrays(fb)
    if la is None or lb is None:
        return None
    (ga, ca), (gb, cb) = la, lb
    best = -1.0
    n = GRID
    for dy in range(-MAX_SHIFT, MAX_SHIFT + 1):
        for dx in range(-MAX_SHIFT, MAX_SHIFT + 1):
            a = ga[max(dy, 0):n + min(dy, 0), max(dx, 0):n + min(dx, 0)]
            b = gb[max(-dy, 0):n + min(-dy, 0), max(-dx, 0):n + min(-dx, 0)]
            best = max(best, _corr(a, b))
    # 색: 전체 밝기 차이는 빼고 비교 (노출만 다른 연사 컷)
    color = float(np.abs((ca - ca.mean()) - (cb - cb.mean())).mean())
    return best, color


def same_scene(fa: str, fb: str) -> bool:
    """dHash가 가깝거나 구도가 거의 같으면 같은 장면. 구도 지문이 없으면 dHash만 본다."""
    sim = layout_similarity(fa, fb)
    if sim is None:
        return hamming(fa, fb) <= HASH_DISTANCE
    corr, color = sim
    if color > COLOR_MAX:
        return False
    return hamming(fa, fb) <= HASH_DISTANCE or any(corr >= c and color <= d for c, d in LAYOUT_RULES)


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
        return {"phash": fingerprint(img), "sharpness": round(sharpness(img), 1), "brightness": round(brightness(img), 1)}


def _time(p: dict) -> Optional[datetime]:
    try:
        return datetime.fromisoformat(p["taken_at"]) if p.get("taken_at") else None
    except ValueError:
        return None


def similar(a: dict, b: dict) -> bool:
    if not a.get("phash") or not b.get("phash"):
        return False
    if not same_scene(a["phash"], b["phash"]):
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
