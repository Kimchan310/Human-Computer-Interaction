from server import cover_photo
from server.state import Article, Block, CoverPick


def photo(pid, kind, menu="", shot="전체", w=1200, h=900, flags=None, privacy=False, status="active"):
    return {"id": pid, "status": status, "width": w, "height": h, "flags": flags or [],
            "caption": {"type": kind, "menu": menu, "shot": shot, "detail": "", "text_in_photo": "",
                        "quality": "좋음", "privacy": privacy}}


def article(title, *ids):
    blocks = [Block(id="t1", text="다녀왔어요.")]
    blocks += [Block(id=f"i{n}", kind="image", image_ids=[i]) for n, i in enumerate(ids)]
    return Article(title=title, blocks=blocks)


def test_rule_prefers_menu_in_title_and_skips_receipts():
    photos = [photo("r", "영수증"), photo("o", "외관"), photo("p", "음식", "트러플 파스타"), photo("s", "음식", "샐러드")]
    a = article("성수 트러플 파스타 맛집", "r", "o", "s", "p")
    pick = cover_photo.recommend(photos, a)
    assert pick.photo_id == "p"
    assert "트러플 파스타" in pick.reason
    assert "r" not in pick.alternatives and pick.alternatives[0] == "s"


def test_only_placed_photos_and_none_without_photos():
    photos = [photo("p", "음식", "파스타"), photo("q", "음식", "파스타")]
    assert cover_photo.recommend(photos, article("파스타")) is None
    assert cover_photo.recommend(photos, article("파스타", "q")).photo_id == "q"


def test_llm_pick_is_used_and_bad_answer_falls_back():
    photos = [photo("a", "음식", "파스타"), photo("b", "외관")]
    a = article("파스타 맛집", "a", "b")
    good = cover_photo.recommend(photos, a, lambda *args: {"photo_id": "b", "reason": "가게가 잘 보여요"})
    assert (good.photo_id, good.reason) == ("b", "가게가 잘 보여요")
    bad = cover_photo.recommend(photos, a, lambda *args: {"photo_id": "zzz", "reason": "?"})
    assert bad.photo_id == "a"

    def boom(*args):
        raise RuntimeError("down")
    assert cover_photo.recommend(photos, a, boom).photo_id == "a"


def test_still_valid_keeps_user_choice_until_photo_leaves():
    a = article("파스타", "a", "b")
    user = CoverPick(photo_id="b", chosen_by="user")
    assert cover_photo.still_valid(user, a)
    a.title = "바뀐 제목"
    assert cover_photo.still_valid(user, a)
    assert not cover_photo.still_valid(user, article("파스타", "a"))
    rec = CoverPick(photo_id="a", text_hash=a.text_hash(), placed=a.placed_image_ids())
    assert cover_photo.still_valid(rec, a)
    a.blocks[0].text = "글이 바뀌었어요."
    assert not cover_photo.still_valid(rec, a)
