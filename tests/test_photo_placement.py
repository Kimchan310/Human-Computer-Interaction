"""사진 4단계: 자동 배치 (빈칸, 코드 규칙, 검사, 넣기, 새 문단에만 추가 배치, API)"""

import uuid

from fastapi.testclient import TestClient

from server import storage
from server.app import app
from server.photo_placement import START, Rhythm, apply, free_slots, plan, rhythm_from_profile, rule_match, validate
from server.state import Article, Block

client = TestClient(app)


def txt(i, t):
    return Block(id=i, text=t)


def img(i, *ids, locked=False):
    return Block(id=i, kind="image", image_ids=list(ids), locked=locked)


def photo(pid, type_, menu="", order=0, status="active", t=None):
    return {"id": pid, "status": status, "upload_order": order, "taken_at": t,
            "caption": {"type": type_, "menu": menu, "shot": "전체", "detail": f"{type_} {menu}".strip()}}


ART = Article(blocks=[txt("a", "성수역에서 5분 걸으면 하얀 간판이 보여요."),
                      txt("b", "창가 좌석이 예뻐서 분위기가 좋았어요."),
                      txt("c", "트러플 크림 파스타를 시켰는데 진짜 꾸덕했어요.")])


# ---------------------------------------------------------------- 빈칸
def test_free_slots_skip_places_already_followed_by_photo():
    art = Article(blocks=[txt("a", "가"), img("i", "p0"), txt("b", "나"), txt("c", "다")])
    assert free_slots(art) == [START, "b", "c"]
    assert free_slots(Article(blocks=[img("i", "p0"), txt("a", "가")])) == ["a"]


def test_rhythm_from_profile():
    prof = {"features": {"layout": {"image_rhythm": "문단마다 한 장",
                                    "metrics": {"images": {"avg_bundle_size": 2.4, "avg_sentences_between": 1.6,
                                                           "starts_with_image_ratio": 0.7}}}}}
    r = rhythm_from_profile(prof)
    assert (r.bundle, r.sentences_between, r.starts_with_image, r.note) == (2, 1.6, True, "문단마다 한 장")
    assert rhythm_from_profile(None) == Rhythm()


# ---------------------------------------------------------------- 코드 규칙
def test_rule_match_menu_and_type_words():
    photos = [photo("p0", "외관", order=0), photo("p1", "음식", "트러플 크림 파스타", order=1),
              photo("p2", "내부", order=2), photo("p3", "영수증", order=3)]
    got = {pl["after"]: pl["photo_ids"] for pl in rule_match(photos, ART, free_slots(ART))}
    assert got == {"a": ["p0"], "b": ["p2"], "c": ["p1"]}


# ---------------------------------------------------------------- 검사
def test_validate_drops_unknown_low_confidence_duplicates_and_caps_bundle():
    photos = [photo(f"p{i}", "음식", "파스타", order=i) for i in range(4)]
    raw = [{"after": "c", "photo_ids": ["p2", "p0", "p1", "zz"], "confidence": 90, "reason": ""},
           {"after": "b", "photo_ids": ["p0", "p3"], "confidence": 70, "reason": ""},     # p0 중복
           {"after": "nope", "photo_ids": ["p3"], "confidence": 99, "reason": ""},
           {"after": "a", "photo_ids": ["p3"], "confidence": 30, "reason": ""}]
    got = validate(raw, photos, ART, free_slots(ART), Rhythm(bundle=2, sentences_between=1))
    assert [(g["after"], g["photo_ids"]) for g in got] == [("b", ["p3"]), ("c", ["p0", "p1"])]


def test_validate_start_only_for_exterior_unless_user_starts_with_photo():
    photos = [photo("p0", "음식", "파스타"), photo("p1", "외관")]
    raw = [{"after": START, "photo_ids": ["p0", "p1"], "confidence": 90, "reason": ""}]
    assert validate(raw, photos, ART, free_slots(ART), Rhythm(bundle=2))[0]["photo_ids"] == ["p1"]
    assert validate(raw, photos, ART, free_slots(ART), Rhythm(bundle=2, starts_with_image=True))[0]["photo_ids"] == ["p0", "p1"]


def test_validate_keeps_gap_from_previous_photo():
    photos = [photo("p0", "외관"), photo("p1", "내부"), photo("p2", "음식", "파스타")]
    raw = [{"after": "a", "photo_ids": ["p0"], "confidence": 70, "reason": ""},
           {"after": "b", "photo_ids": ["p1"], "confidence": 70, "reason": ""},
           {"after": "c", "photo_ids": ["p2"], "confidence": 90, "reason": ""}]
    got = validate(raw, photos, ART, free_slots(ART), Rhythm(sentences_between=4))   # 최소 2문장 간격
    # a: 앞에 사진이 없으니 둔다. b: a 사진 뒤 1문장뿐이라 버림. c: 1문장 뒤지만 확신 85 이상이라 남김
    assert [g["after"] for g in got] == ["a", "c"]


# ---------------------------------------------------------------- 넣기 · 추가 배치
def test_apply_inserts_unlocked_auto_blocks_and_skips_missing_anchor():
    plan_ = [{"after": "c", "photo_ids": ["p1"]}, {"after": "gone", "photo_ids": ["p2"]}, {"after": START, "photo_ids": ["p0"]}]
    art, new = apply(ART, plan_)
    assert [(b.kind, b.image_ids, b.auto, b.locked) for b in art.blocks if b.kind == "image"] == [
        ("image", ["p0"], True, False), ("image", ["p1"], True, False)]
    assert len(new) == 2 and art.plain_text() == ART.plain_text()          # 글은 그대로


def test_plan_old_photos_only_go_to_new_paragraphs():
    photos = [photo("p0", "음식", "트러플 크림 파스타")]
    # p0는 지난번에 내놓았는데 못 넣은 사진. a,b,c는 이미 본 문단 → 새 문단 d가 없으면 넣지 않는다.
    assert plan(ART, photos, Rhythm(), seen_blocks=["a", "b", "c"], offered=["p0"], call=None) == []
    art = Article(blocks=ART.blocks + [txt("d", "트러플 크림 파스타 양도 많았어요.")])
    got = plan(art, photos, Rhythm(), seen_blocks=["a", "b", "c"], offered=["p0"], call=None)
    assert [g["after"] for g in got] == ["d"]


def test_plan_ignores_excluded_candidates_uncaptioned_and_placed():
    photos = [photo("p0", "음식", "트러플 크림 파스타", status="excluded"),
              photo("p1", "음식", "트러플 크림 파스타", status="candidate"),
              {**photo("p2", "외관"), "caption": None},
              photo("p3", "내부")]
    art = Article(blocks=ART.blocks + [img("i", "p3")])
    assert plan(art, photos, Rhythm(), [], [], call=None) == []


def test_plan_uses_claude_output_through_validate():
    calls = []

    def fake(system, content):
        calls.append(content[0]["text"])
        return {"placements": [{"after": "c", "photo_ids": ["p1"], "confidence": 88, "reason": "파스타 이야기"}]}

    got = plan(ART, [photo("p1", "음식", "트러플 크림 파스타")], Rhythm(), [], [], call=fake)
    assert got[0]["photo_ids"] == ["p1"] and '<p id="c">' in calls[0] and '"p1"' in calls[0]


# ---------------------------------------------------------------- API (데모: 코드 규칙)
def test_place_endpoint_puts_photo_after_matching_paragraph():
    token = client.post("/api/auth/signup", json={"email": f"pl{uuid.uuid4().hex[:6]}@b.co", "password": "password1",
                                                  "blog_name": "b", "blog_url": "https://blog.naver.com/p"}).json()["token"]
    h = {"Authorization": f"Bearer {token}"}
    user_id = client.get("/api/me", headers=h).json()["user"]["id"]
    sid = client.post("/api/sessions", json={}, headers=h).json()["state"]["session_id"]
    client.put(f"/api/sessions/{sid}/article", headers=h, json={"title": "t", "blocks": [
        {"text": "트러플 크림 파스타가 꾸덕했어요."}, {"text": "직원분이 친절했어요."}]})
    p = storage.add_photo(user_id, sid, "pasta.jpg", None, 10, 10)
    storage.update_photo(user_id, p["id"], caption={"type": "음식", "menu": "트러플 크림 파스타", "shot": "전체",
                                                    "detail": "파스타", "text_in_photo": "", "quality": "좋음",
                                                    "privacy": False})
    body = client.post(f"/api/sessions/{sid}/photos/place", json={}, headers=h).json()
    blocks = body["state"]["article"]["blocks"]
    assert body["count"] == 1 and [b["kind"] for b in blocks] == ["text", "image", "text"]
    assert blocks[1]["image_ids"] == [p["id"]] and blocks[1]["auto"] is True
    # 같은 글을 다시 배치해도 두 번 넣지 않는다
    again = client.post(f"/api/sessions/{sid}/photos/place", json={}, headers=h).json()
    assert again["count"] == 0
