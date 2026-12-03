"""사진 5단계: Vision 확인(가짜 Claude), 남은 사진 질문 고르기, 답 → 문단+사진 넣기, API"""

import uuid

from fastapi.testclient import TestClient

from server import storage
from server.app import app
from server.photo_placement import Rhythm, plan, verify
from server.photo_questions import insert_with_photo, pick
from server.state import Article, Block

client = TestClient(app)


def cap(type_, menu="", **kw):
    return {"type": type_, "menu": menu, "shot": "전체", "detail": f"{type_} {menu}".strip(), "text_in_photo": "",
            "quality": "좋음", "privacy": False, **kw}


def photo(pid, type_, menu="", order=0, status="active", flags=None, **kw):
    return {"id": pid, "status": status, "upload_order": order, "taken_at": None, "flags": flags or [],
            "caption": cap(type_, menu, **kw)}


ART = Article(blocks=[Block(id="a", text="간판이 하얀 가게예요."), Block(id="b", text="크림 파스타가 꾸덕했어요.")])
IMG = lambda pid: {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": pid}}  # noqa: E731


# ---------------------------------------------------------------- Vision 확인
def test_verify_drops_only_photos_judged_wrong_and_sends_images():
    seen = []

    def fake(system, content):
        seen.extend(c for c in content if c["type"] == "image")
        return {"checks": [{"photo_id": "p1", "keep": False, "reason": "피자 사진"}]}

    pls = [{"after": "b", "photo_ids": ["p0", "p1"], "confidence": 90}, {"after": "a", "photo_ids": ["p1"], "confidence": 80}]
    got = verify(pls, ART, IMG, fake)
    assert got == [{"after": "b", "photo_ids": ["p0"], "confidence": 90}]
    assert [i["source"]["data"] for i in seen] == ["p0", "p1", "p1"]


def test_plan_runs_verify_after_matching():
    def match(system, content):
        return {"placements": [{"after": "b", "photo_ids": ["p0"], "confidence": 90, "reason": ""}]}

    def reject(system, content):
        return {"checks": [{"photo_id": "p0", "keep": False, "reason": "안 맞음"}]}

    photos = [photo("p0", "음식", "크림 파스타")]
    assert plan(ART, photos, Rhythm(), [], [], call=match)[0]["photo_ids"] == ["p0"]
    assert plan(ART, photos, Rhythm(), [], [], call=match, verify_call=reject, image_of=IMG) == []


def test_verify_failure_keeps_matching_result():
    from server.claude import ClaudeError

    def broken(system, content):
        raise ClaudeError("연결 실패")

    pls = [{"after": "b", "photo_ids": ["p0"], "confidence": 90}]
    assert verify(pls, ART, IMG, broken) == pls


# ---------------------------------------------------------------- 질문할 사진 고르기
def test_pick_prefers_missing_types_skips_bad_and_dedups():
    photos = [photo("p0", "음식", "크림 파스타", order=0), photo("p1", "음식", "크림 파스타", order=1),
              photo("p2", "메뉴판", order=2), photo("p3", "외관", order=3, flags=["흐림"]),
              photo("p4", "영수증", order=4), photo("p5", "내부", order=5, privacy=True),
              photo("p6", "음식", "피자", order=6, status="excluded"), photo("p7", "음료", "라떼", order=7),
              photo("p8", "내부", order=8)]
    art = Article(blocks=ART.blocks + [Block(kind="image", image_ids=["p8"])])     # 내부는 이미 글에 있음
    got = [p["id"] for p in pick(photos, art, already={"p2"})]
    # 메뉴판(p2)은 이미 물음, 외관은 흐림, 영수증·개인정보·뺀 사진 제외, 같은 메뉴는 한 장만, 내부는 글에 이미 있는 종류
    assert got == ["p0", "p7"]


# ---------------------------------------------------------------- 답 → 문단 + 사진
def test_insert_with_photo_after_paragraph_following_earlier_photo():
    photos = [photo("p0", "외관", order=0), photo("p1", "메뉴판", order=1), photo("p2", "음식", order=2)]
    art = Article(blocks=[Block(id="a", text="가게 도착"), Block(id="i0", kind="image", image_ids=["p0"]),
                          Block(id="b", text="자리에 앉음"), Block(id="c", text="파스타 맛"),
                          Block(id="i2", kind="image", image_ids=["p2"])])
    new, ids = insert_with_photo(art, photos, "p1", "메뉴판에서 한참 고민했어요.")
    assert [b.id if b.id not in ids else ("NEW" if b.kind == "text" else "IMG") for b in new.blocks] == [
        "a", "i0", "b", "NEW", "IMG", "c", "i2"]
    assert new.blocks[4].image_ids == ["p1"] and new.blocks[4].auto


def test_insert_with_photo_goes_before_closing_paragraph_when_no_earlier_photo():
    new, _ = insert_with_photo(ART, [photo("p0", "음식")], "p0", "맛있었어요.")
    assert [b.text or "IMG" for b in new.blocks] == ["간판이 하얀 가게예요.", "맛있었어요.", "IMG", "크림 파스타가 꾸덕했어요."]
    one = Article(blocks=[Block(id="a", text="한 문단")])
    assert [b.kind for b in insert_with_photo(one, [photo("p0", "음식")], "p0", "답")[0].blocks] == ["text", "text", "image"]


# ---------------------------------------------------------------- API (데모 LLM)
def test_photo_question_flow():
    token = client.post("/api/auth/signup", json={"email": f"pq{uuid.uuid4().hex[:6]}@b.co", "password": "password1",
                                                  "blog_name": "b", "blog_url": "https://blog.naver.com/p"}).json()["token"]
    h = {"Authorization": f"Bearer {token}"}
    uid = client.get("/api/me", headers=h).json()["user"]["id"]
    sid = client.post("/api/sessions", json={}, headers=h).json()["state"]["session_id"]
    client.put(f"/api/sessions/{sid}/article", headers=h, json={"title": "t", "blocks": [{"text": "파스타가 맛있었어요."}]})
    ids = []
    for kind in ("메뉴판", "외관"):
        p = storage.add_photo(uid, sid, f"{kind}.jpg", None, 10, 10)
        storage.update_photo(uid, p["id"], caption=cap(kind))
        ids.append(p["id"])

    assert client.post(f"/api/sessions/{sid}/photo-questions", headers=h).status_code == 409   # 아직 질문 중
    client.post(f"/api/sessions/{sid}/messages", json={"stop": True}, headers=h)
    st = client.post(f"/api/sessions/{sid}/photo-questions", headers=h).json()["state"]
    qs = st["photo_questions"]
    assert {q["photo_id"] for q in qs} == set(ids) and all(q["options"] for q in qs)

    r = client.post(f"/api/sessions/{sid}/photo-questions/{ids[0]}", json={"answer": "메뉴가 많아서 고민했어요"},
                    headers=h).json()
    blocks = r["state"]["article"]["blocks"]
    assert [b["kind"] for b in blocks] == ["text", "text", "image"]       # 문단이 하나뿐이면 그 뒤에
    assert blocks[2]["image_ids"] == [ids[0]] and blocks[1]["text"] == "메뉴가 많아서 고민했어요"
    assert len(r["added"]) == 2

    r = client.post(f"/api/sessions/{sid}/photo-questions/{ids[1]}", json={"skip": True}, headers=h).json()
    assert [q["status"] for q in r["state"]["photo_questions"]] == ["answered", "skipped"]
    # 다 답했으면 새로 만들 사진이 없다
    again = client.post(f"/api/sessions/{sid}/photo-questions", headers=h).json()["state"]["photo_questions"]
    assert len(again) == 2
