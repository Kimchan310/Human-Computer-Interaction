"""답변 ↔ 사진 연결: 코드 규칙, 모델 대체, 후보 거르기, 배치 힌트, API (데모: 규칙만)"""

from fastapi.testclient import TestClient

from server import app as app_module
from server import storage
from server.app import app
from server.photo_links import find_links, rule_links, said_map
from server.photo_placement import Rhythm, free_slots, plan, rule_match
from server.state import Article, Block, PhotoLink
from tests.entry_helpers import enter

client = TestClient(app)


def photo(pid, type_, menu="", status="active", caption=True):
    return {"id": pid, "status": status, "upload_order": 0, "taken_at": None,
            "caption": {"type": type_, "menu": menu, "shot": "전체", "detail": f"{type_} {menu}".strip()} if caption else None}


PHOTOS = [photo("p0", "외관"), photo("p1", "음식", "트러플 크림 파스타"), photo("p2", "내부"), photo("p3", "음식", "티라미수")]


def test_rule_links_menu_name_first_then_distinct_type_words():
    assert rule_links("트러플크림 파스타가 정말 꾸덕했어요", PHOTOS) == ["p1"]
    assert rule_links("창가 좌석에 앉았는데 햇살이 좋았어요", PHOTOS) == ["p2"]
    assert rule_links("맛있었고 직원분도 친절했어요", PHOTOS) == []          # 흔한 말로는 연결하지 않음


def test_find_links_skips_placed_linked_excluded_and_uncaptioned():
    photos = PHOTOS + [photo("p4", "외관", status="excluded"), photo("p5", "외관", caption=False)]
    art = Article(blocks=[Block(id="i", kind="image", image_ids=["p0"])])
    got = find_links("간판이 귀여웠어요", "", photos, art, linked=set())
    assert got == []                                                  # 외관 p0은 이미 글에, p4·p5는 후보 아님
    got = find_links("창가 좌석", "", photos, Article(), linked={"p2"})
    assert got == []


def test_find_links_asks_model_only_when_rules_miss():
    calls = []

    def fake(step, system, user, schema):
        calls.append((step, user))
        return {"photo_ids": ["p3", "nope", "p3"]}

    got = find_links("마지막에 나온 디저트가 달달하니 좋았어요", "디저트는 어땠나요?", PHOTOS, Article(), set(), fake)
    assert [(g.photo_id, g.source) for g in got] == [("p3", "model")]
    assert calls[0][0] == "photo_link" and calls[0][1].startswith("<photos>") and "디저트는 어땠나요?" in calls[0][1]

    calls.clear()
    find_links("트러플 크림 파스타 최고", "", PHOTOS, Article(), set(), fake)
    find_links("좋아요", "", PHOTOS, Article(), set(), fake)          # 너무 짧은 답
    assert calls == []


def test_find_links_model_failure_is_silent():
    def boom(*a):
        raise RuntimeError("down")
    assert find_links("마지막에 나온 디저트가 달달했어요", "", PHOTOS, Article(), set(), boom) == []


def test_said_hint_places_photo_after_paragraph_with_that_answer():
    art = Article(blocks=[Block(id="a", text="성수역 근처라 찾기 쉬웠어요."),
                          Block(id="b", text="디저트로 나온 케이크가 촉촉하고 달달해서 마무리로 딱이었어요.")])
    cake = {**photo("p9", "음식", "치즈케이크")}
    assert rule_match([cake], art, free_slots(art)) == []             # 메뉴 이름이 글에 없어 규칙만으론 못 넣음
    cake["said"] = "디저트로 나온 케이크가 촉촉하고 달달했어요"
    got = rule_match([cake], art, free_slots(art))
    assert got[0]["after"] == "b" and got[0]["confidence"] == 70
    assert plan(art, [cake], Rhythm(), [], [], call=None)[0]["after"] == "b"


def test_said_map_keeps_first_link():
    links = [PhotoLink(photo_id="p1", answer="첫 답"), PhotoLink(photo_id="p1", answer="둘째 답")]
    assert said_map(links) == {"p1": "첫 답"}


def test_answer_links_photo_in_background_and_placement_uses_it():
    token = enter(client).json()["token"]
    h = {"Authorization": f"Bearer {token}"}
    user_id = client.get("/api/me", headers=h).json()["user"]["id"]
    sid = client.post("/api/sessions", json={}, headers=h).json()["state"]["session_id"]
    p = storage.add_photo(user_id, sid, "seat.jpg", None, 10, 10)
    storage.update_photo(user_id, p["id"], caption={"type": "내부", "menu": "", "shot": "전체", "detail": "창가 좌석",
                                                    "text_in_photo": "", "quality": "좋음", "privacy": False})
    client.post(f"/api/sessions/{sid}/messages", json={"message": "창가 좌석에 앉아서 햇살 받으며 먹었어요"}, headers=h)
    app_module._link_pool.submit(lambda: None).result()               # 한 줄 처리라 앞 작업이 끝난 뒤
    s = app_module._load({"id": user_id}, sid)
    assert [(link.photo_id, link.source) for link in s.photo_links] == [(p["id"], "rule")]
    assert "photo_links" not in s.public_view()
