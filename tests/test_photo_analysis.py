from tests.entry_helpers import enter
"""사진 3단계: 비슷한 사진 묶기, 흐림·어두움, 사진 설명(가짜 Claude), 업로드 뒤 백그라운드 정리"""

import io
import uuid

import numpy as np
from fastapi.testclient import TestClient
from PIL import Image, ImageFilter

from server import photo_caption
from server.app import app
from server.photo_analysis import (brightness, cluster, dhash, fingerprint, hamming, quality_flags, same_scene,
                                   sharpness, similar)

client = TestClient(app)


def pattern(seed: int, size=(512, 384)) -> Image.Image:
    rng = np.random.default_rng(seed)
    small = (rng.random((12, 16, 3)) * 255).astype("uint8")
    return Image.fromarray(small).resize(size, Image.NEAREST)


# ---------------------------------------------------------------- 수치
def test_dhash_same_scene_close_different_scene_far():
    a, b = pattern(1), pattern(1).filter(ImageFilter.GaussianBlur(1))
    assert hamming(dhash(a), dhash(b)) <= 10
    assert hamming(dhash(a), dhash(pattern(2))) > 10


def scene(seed, size=(640, 480)) -> Image.Image:
    """도형 몇 개가 놓인 부드러운 장면 (실제 사진처럼 큰 덩어리가 있는 구도)"""
    from PIL import ImageDraw
    rng = np.random.default_rng(seed)
    img = Image.new("RGB", size, tuple(int(v) for v in rng.integers(60, 200, 3)))
    d = ImageDraw.Draw(img)
    for _ in range(6):
        x, y, s = rng.integers(0, size[0]), rng.integers(0, size[1]), rng.integers(60, 220)
        (d.ellipse if rng.random() < .5 else d.rectangle)([x, y, x + s, y + s * .8],
                                                         fill=tuple(int(v) for v in rng.integers(0, 255, 3)))
    return img.filter(ImageFilter.GaussianBlur(3))


def thumb(img: Image.Image) -> str:
    img = img.copy()
    img.thumbnail((512, 512))
    return fingerprint(img)


def test_same_scene_catches_shifted_zoomed_and_brighter_shots():
    from PIL import ImageEnhance
    for seed in range(4):
        base = scene(seed)
        a = thumb(base.crop((40, 30, 600, 450)))
        for variant in (base.crop((80, 55, 640, 475)),                                  # 옆으로 옮겨 찍음
                        base.crop((68, 51, 572, 429)),                                  # 조금 당겨 찍음
                        ImageEnhance.Brightness(base.crop((40, 30, 600, 450))).enhance(1.35)):   # 노출만 다름
            assert same_scene(a, thumb(variant))
        assert not same_scene(a, thumb(scene(seed + 100).crop((40, 30, 600, 450))))


def test_same_scene_rejects_same_shape_different_color_and_reads_old_hashes():
    green, blue = Image.new("RGB", (400, 300), (60, 140, 90)), Image.new("RGB", (400, 300), (60, 110, 180))
    assert hamming(dhash(green), dhash(blue)) == 0 and not same_scene(fingerprint(green), fingerprint(blue))
    assert same_scene(H1, H1b) and not same_scene(H1, H2)      # 예전 지문(dHash만)도 그대로 비교


def test_sharpness_and_brightness():
    img = pattern(3)
    assert sharpness(img) > sharpness(img.filter(ImageFilter.GaussianBlur(4)))
    assert brightness(Image.new("RGB", (10, 10), (20, 20, 20))) < 55


def test_quality_flags():
    assert quality_flags({"sharpness": 10, "brightness": 120}, median_sharpness=500) == ["흐림"]
    assert quality_flags({"sharpness": 10, "brightness": 120}, median_sharpness=20) == []   # 다 흐리면 표시 안 함
    assert quality_flags({"sharpness": 900, "brightness": 30}, median_sharpness=500) == ["어두움"]


# ---------------------------------------------------------------- 묶기
H1, H1b, H2 = dhash(pattern(1)), dhash(pattern(1).filter(ImageFilter.GaussianBlur(1))), dhash(pattern(2))


def ph(i, h, sharp=100, t=None, status="active"):
    return {"id": i, "phash": h, "sharpness": sharp, "taken_at": t, "status": status, "upload_order": int(i[1:])}


def test_similar_needs_close_time_when_both_have_time():
    assert similar(ph("p0", H1, t="2026-11-30T19:00:00"), ph("p1", H1b, t="2026-11-30T19:01:00"))
    assert not similar(ph("p0", H1, t="2026-11-30T19:00:00"), ph("p1", H1b, t="2026-11-30T21:00:00"))


def test_cluster_keeps_sharpest_and_marks_others_candidate():
    out = cluster([ph("p0", H1, sharp=50), ph("p1", H1b, sharp=300), ph("p2", H2)])
    assert out["p1"]["status"] == "active" and out["p0"]["status"] == "candidate"
    assert out["p0"]["cluster_id"] == out["p1"]["cluster_id"] == "p0"
    assert out["p2"] == {"cluster_id": None, "status": "active"}


def test_cluster_prefers_photo_already_in_post_and_leaves_excluded_alone():
    out = cluster([ph("p0", H1, sharp=50), ph("p1", H1b, sharp=300), ph("p2", H1, status="excluded")], placed=["p0"])
    assert out["p0"]["status"] == "active" and out["p1"]["status"] == "candidate"
    assert "status" not in out["p2"]


# ---------------------------------------------------------------- 설명 (가짜 Claude)
def test_caption_batches_share_menu_names(tmp_path, monkeypatch):
    monkeypatch.setattr(photo_caption, "BATCH", 2)
    path = tmp_path / "a.jpg"
    pattern(1).save(path)
    seen_menus = []

    def fake(system, content):
        seen_menus.append(content[0]["text"].split("<known_menus>")[1])
        n = sum(c["type"] == "image" for c in content)
        return {"photos": [{"index": i, "type": "음식", "menu": "트러플 크림 파스타", "shot": "전체", "detail": "d",
                            "text_in_photo": "", "quality": "좋음", "privacy": False} for i in range(n)] +
                          [{"index": 99, "type": "음식", "menu": "", "shot": "전체", "detail": "범위 밖",
                            "text_in_photo": "", "quality": "좋음", "privacy": False}],
                "menu_names": ["트러플 크림 파스타"]}

    photos = [{"id": f"p{i}"} for i in range(3)]
    caps, menus = photo_caption.caption_photos(photos, lambda p: path, context="파스타 먹음", call=fake)
    assert set(caps) == {"p0", "p1", "p2"} and menus == ["트러플 크림 파스타"]
    assert '"트러플 크림 파스타"' not in seen_menus[0] and '"트러플 크림 파스타"' in seen_menus[1]   # 둘째 묶음에 전달


def test_failed_batch_is_skipped(tmp_path):
    path = tmp_path / "a.jpg"
    pattern(1).save(path)

    def broken(system, content):
        raise photo_caption.CaptionError("거절")

    caps, menus = photo_caption.caption_photos([{"id": "p0"}], lambda p: path, call=broken)
    assert caps == {} and menus == []


# ---------------------------------------------------------------- 업로드 → 백그라운드 정리 (데모: 가짜 설명)
def jpeg(img: Image.Image, when=None) -> bytes:
    exif = Image.Exif()
    if when:
        exif.get_ifd(0x8769)[36867] = when
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=95, exif=exif.tobytes())
    return buf.getvalue()


def test_upload_runs_grouping_and_captions():
    token = enter(client).json()["token"]
    h = {"Authorization": f"Bearer {token}"}
    sid = client.post("/api/sessions", json={}, headers=h).json()["state"]["session_id"]
    files = [("files", ("a1.jpg", jpeg(pattern(1, (1200, 900)), "2026:11:30 19:00:00"), "image/jpeg")),
             ("files", ("a2.jpg", jpeg(pattern(1, (1200, 900)).filter(ImageFilter.GaussianBlur(2)), "2026:11:30 19:00:05"), "image/jpeg")),
             ("files", ("b.jpg", jpeg(pattern(2, (1200, 900)), "2026:11:30 19:20:00"), "image/jpeg"))]
    r = client.post(f"/api/sessions/{sid}/photos", files=files, headers=h).json()
    assert r["analyzing"] is True and r["captioning"] is True
    view = client.get(f"/api/sessions/{sid}/photos", headers=h).json()       # TestClient: 백그라운드 작업은 응답 직후 끝남
    by = {p["filename"]: p for p in view["photos"]}
    assert view["analyzing"] is False
    assert by["a1.jpg"]["status"] == "active" and by["a2.jpg"]["status"] == "candidate"   # 흐린 쪽이 후보
    assert by["a1.jpg"]["cluster_id"] == by["a2.jpg"]["cluster_id"] and by["b.jpg"]["cluster_id"] is None
    assert all(p["caption"] and p["caption"]["detail"].startswith("(데모)") for p in view["photos"])
    assert all(isinstance(p["flags"], list) for p in view["photos"])
