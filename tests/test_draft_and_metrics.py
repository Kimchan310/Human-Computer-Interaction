"""실시간 글 병합(잠금 보장)과 지표 계산 테스트"""

from server.draft_writer import apply_user_edit, merge_draft
from server.metrics import compute_metrics, must_have_items, split_sentences
from server.state import Article, Block, SessionState


def art(*blocks, title="제목", title_locked=False):
    return Article(title=title, title_locked=title_locked,
                   blocks=[Block(id=i, text=t, locked=l) for i, t, l in blocks])


def test_locked_block_text_is_kept_even_if_llm_changes_it():
    cur = art(("a", "AI 문단", False), ("b", "내가 쓴 문단", True))
    out = {"title": "새 제목", "blocks": [{"id": "a", "text": "AI 고친 문단"}, {"id": "b", "text": "LLM이 바꿈"},
                                         {"id": "new", "text": "새 문단"}]}
    res = merge_draft(cur, out)
    assert [(b.text, b.locked) for b in res.blocks] == [("AI 고친 문단", False), ("내가 쓴 문단", True), ("새 문단", False)]
    assert res.blocks[0].id == "a" and res.blocks[2].id not in {"a", "b", "new"}
    assert res.title == "새 제목"


def test_missing_locked_block_is_reinserted_after_its_previous_block():
    cur = art(("a", "첫 문단", False), ("b", "잠긴 문단", True), ("c", "셋째", False))
    out = {"title": "", "blocks": [{"id": "a", "text": "첫 문단!"}, {"id": "c", "text": "셋째!"}]}
    res = merge_draft(cur, out)
    assert [b.id for b in res.blocks] == ["a", "b", "c"]
    assert res.title == "제목"                                  # 빈 제목이면 기존 유지


def test_locked_blocks_keep_original_relative_order():
    cur = art(("x", "잠금1", True), ("y", "잠금2", True))
    out = {"title": "", "blocks": [{"id": "y", "text": ""}, {"id": "new", "text": "중간"}, {"id": "x", "text": ""}]}
    res = merge_draft(cur, out)
    assert [b.text for b in res.blocks if b.locked] == ["잠금1", "잠금2"]


def test_first_block_repeating_title_is_dropped():
    out = {"title": "성수동 소금빵 맛집 다녀왔어요", "blocks": [
        {"id": "new", "text": "성수동 소금빵 맛집 다녀왔어요!"}, {"id": "new", "text": "웨이팅 30분 함"}]}
    assert [b.text for b in merge_draft(art(), out).blocks] == ["웨이팅 30분 함"]

    out["blocks"][0]["text"] = "성수동 소금빵 맛집 다녀왔어요 🥐\n무려 웨이팅 30분"
    assert merge_draft(art(), out).blocks[0].text == "무려 웨이팅 30분"


def test_locked_first_block_same_as_title_is_kept():
    cur = art(("a", "성수동 소금빵 맛집 다녀왔어요", True))
    out = {"title": "성수동 소금빵 맛집 다녀왔어요", "blocks": [{"id": "a", "text": ""}]}
    assert [b.text for b in merge_draft(cur, out).blocks] == ["성수동 소금빵 맛집 다녀왔어요"]


def test_title_lock_and_duplicate_ids():
    cur = art(("a", "문단", False), title="내 제목", title_locked=True)
    out = {"title": "AI 제목", "blocks": [{"id": "a", "text": "1"}, {"id": "a", "text": "2"}]}
    res = merge_draft(cur, out)
    assert res.title == "내 제목" and len({b.id for b in res.blocks}) == 2


def test_apply_user_edit_records_deleted_blocks():
    cur = art(("a", "지울 문단", False), ("b", "남길 문단", False))
    edited = Article(title="제목", blocks=[Block(id="b", text="남길 문단 고침", locked=True), Block(id="b", text="복제", locked=True)])
    res = apply_user_edit(cur, edited)
    assert res.deleted_texts == ["지울 문단"]
    assert res.blocks[0].locked and len({b.id for b in res.blocks}) == 2


def test_must_have_items_and_split():
    aspects = {"분위기": {"조명": ["d1", "d2", "d3"], "음악": ["d1"]}, "가격": {"가성비": ["d4", "d5"], "메뉴": ["d6"]}}
    assert must_have_items(aspects) == ["분위기/조명"]
    assert must_have_items({"가격": {"가성비": ["d4"], "메뉴": ["d5", "d6"]}}) == ["가격"]
    assert split_sentences("첫 문장이에요. 둘째 문장!\n\n셋째 문장~ 넷") == ["첫 문장이에요.", "둘째 문장!", "셋째 문장~"]


def test_compute_metrics_percentages():
    s = SessionState(all_aspects={"분위기": {"조명": ["d1", "d2", "d3"]}, "가격": {"가성비": ["d1", "d2", "d3"]}},
                     article=art(("a", "조명이 노랬어요. 창밖 고양이와 눈이 마주쳤어요. 좋았어요.", False)))

    def fake(step, system, user, schema):
        assert step == "metrics" and "2. 좋았어요." in user
        return {"covered": ["분위기/조명", "없는 항목"],
                "sentences": [{"index": 0, "label": "aspect"}, {"index": 1, "label": "distinct"},
                              {"index": 2, "label": "other"}, {"index": 9, "label": "distinct"}]}

    m = compute_metrics(s, fake)
    assert (m.coverage, m.distinctiveness) == (50, 33)
    assert m.missing == ["가격/가성비"] and m.text_hash == s.article.text_hash()


# ---------------------------------------------------------------- 진행도
from server.metrics import compute_progress, fix_must_have, length_target  # noqa: E402
from server.state import AskedQuestion, Message, Metrics  # noqa: E402


def test_must_have_sorted_by_doc_count_and_fixed_once():
    s = SessionState(all_aspects={"분위기": {"조명": ["d1", "d2", "d3"]}, "가격": {"가성비": ["d1", "d2", "d3", "d4"]}})
    fix_must_have(s)
    assert s.must_have_fixed == ["가격/가성비", "분위기/조명"]
    s.all_aspects["메뉴"] = {"맛": ["d5", "d6", "d7"]}            # 다음 라운드에 새로 기준을 넘은 항목
    fix_must_have(s)
    assert s.must_have_fixed == ["가격/가성비", "분위기/조명"]      # 고정: 분모가 늘지 않음


def test_coverage_uses_fixed_must_have():
    s = SessionState(all_aspects={"분위기": {"조명": ["d1", "d2", "d3"]}, "메뉴": {"맛": ["d5", "d6", "d7"]}},
                     must_have_fixed=["분위기/조명"])
    s.article = art(("a", "조명이 노랗고 따뜻했어요.", False))
    m = compute_metrics(s, lambda *a: {"covered": ["분위기/조명"], "sentences": []}, 1200)
    assert m.must_have == ["분위기/조명"] and m.coverage == 100


def test_length_target_from_blog_average():
    assert length_target(None) == 1200
    assert length_target({"features": {"layout": {"metrics": {"avg_post_chars": 2000}}}}) == 1400
    assert length_target({"features": {"layout": {"metrics": {"avg_post_chars": 100}}}}) == 300


def test_compute_progress_weights():
    assert compute_progress(1200, 1200, 100, 3) == (1.0, 1.0)
    assert compute_progress(600, 1200, 50, 0) == (round(0.35 * 0.5 + 0.35 * 0.5, 4), 0.5)
    p, _ = compute_progress(1200, 1200, None, 3)                    # 기준 항목이 없으면 나머지 둘로
    assert p == 1.0
    assert compute_progress(5000, 1200, 100, 10)[0] == 1.0         # 넘쳐도 1


def _metrics_state(length_ratio, progress, missing, target=""):
    s = SessionState()
    s.article = art(("a", "글", False))
    s.metrics = Metrics(missing=missing, length_ratio=length_ratio, progress=progress, text_hash=s.article.text_hash())
    if target:
        s.current_tail = AskedQuestion(question="q", target=target, kind="tail")
    return s


def test_suggest_topic_rules():
    assert _metrics_state(0.1, 0.2, ["가격/메뉴별 가격대"]).suggest_topic() == "메뉴별 가격대"  # 분량과 관계없이 추천
    assert _metrics_state(1, 0.8, ["가격/메뉴별 가격대"]).suggest_topic() == "메뉴별 가격대"
    assert _metrics_state(1, 0.8, []).suggest_topic() is None                          # 커버리지 꽉 참 → 없음
    # 지금 질문하는 항목은 건너뛰고 다음 항목
    s = _metrics_state(1, 0.8, ["가격/메뉴별 가격대", "분위기/조명"], target="가격/메뉴별 가격대")
    assert s.suggest_topic() == "조명"
    s.article = art(("a", "바뀐 글", False))                                                  # 지표가 지금 글보다 오래돼도 추천
    assert s.suggest_topic() == "조명"
    # 지금 질문하는 항목만 남았으면 그 항목
    assert _metrics_state(1, 0.8, ["가격/메뉴별 가격대"], target="가격/메뉴별 가격대").suggest_topic() == "메뉴별 가격대"


def test_draft_and_final_receive_style_as_data_without_extra_calls():
    from server.draft_writer import write_draft
    from server.state import Message

    state = SessionState(conversation=[
        Message(role="user", content="창가에 앉았고 커피가 고소했음"),
        Message(role="user", content="이건 글에 넣지 말아주세요", include=False),
    ])
    profile = {"features": {"tone": "친근한 해요체", "sentence_endings": ["더라구요"],
                             "formatting": "짧은 문단"},
               "examples": [{"excerpt": "과거 부산 여행의 예시", "title": "과거 글"}]}
    for final in (False, True):
        calls = []

        def capture(step, system, user, schema):
            calls.append(step)
            assert step == ("draft_final" if final else "draft")
            assert "친근한 해요체" in user and "더라구요" in user
            assert "과거 부산 여행의 예시" in user
            assert "친근한 해요체" not in system
            assert "창가에 앉았고 커피가 고소했음" in user
            assert "이건 글에 넣지 말아주세요" not in user
            assert "저장된 문체 프로필" in system
            return {"title": "카페", "blocks": []}

        write_draft(state, profile, capture, final=final)
        assert len(calls) == 1


def test_missing_style_profile_has_fallback():
    from server.draft_writer import style_section
    assert "해요체" in style_section(None)
    assert "해요체" in style_section({"features": {}})


def test_keep_progress_does_not_drop_unless_text_shrinks():
    from server.metrics import keep_progress
    prev = Metrics(progress=0.37, length_ratio=0.4)
    # 글은 늘었는데 필수 항목이 새로 생기거나 LLM 판정이 흔들려 계산값이 내려감 → 이전 값 유지
    assert keep_progress(prev, Metrics(progress=0.14, length_ratio=0.45)).progress == 0.37
    # 올라가면 새 값
    assert keep_progress(prev, Metrics(progress=0.5, length_ratio=0.45)).progress == 0.5
    # 사용자가 글을 지워 분량이 줄면 내려가도 됨
    assert keep_progress(prev, Metrics(progress=0.2, length_ratio=0.3)).progress == 0.2
    # 이전 지표가 없으면 그대로
    assert keep_progress(None, Metrics(progress=0.1)).progress == 0.1
