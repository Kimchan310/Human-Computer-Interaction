"""질문 루프 단위 테스트 (가짜 LLM·가짜 검색, API 키 불필요). 실행: python -m pytest tests"""

import numpy as np
import pytest

from rag.vector_db import VectorDB
from server.question_loop import CLOSING_MESSAGE, MAX_FOLLOWUPS, MEMO_FALLBACK_QUESTION, QuestionLoop


def make_docs(n, prefix="doc"):
    return [{"doc_id": f"{prefix}_{i}", "title": f"t{i}", "url": f"u{i}", "body": f"본문 {i}"} for i in range(n)]


class FakeLLM:
    """step 이름별로 미리 정한 응답을 차례로 돌려준다."""

    def __init__(self, tails=None, followups=None, targets=None, experience=None, empathy="", edit_intents=None,
                 memo_openings=None):
        self.calls = []
        self.memo_openings = list(memo_openings or [])  # opening_from_memo 응답 차례
        self.edit_intents = list(edit_intents or [])  # edit_intent 응답 차례: instruction 문자열 또는 None(답변)
        self.experience = list(experience or [])     # step1 has_experience 응답 차례 (없으면 True)
        self.empathy = empathy
        self.tails = list(tails or [])
        self.followups = list(followups or [])
        self.targets = list(targets or [])

    def __call__(self, step, system, user, schema):
        self.calls.append((step, system, user))
        if step == "opening_from_memo":
            if self.memo_openings:
                return {"question": self.memo_openings.pop(0)}
            return {"question": "메모 속 그날 이야기를 더 들려주세요."}
        if step == "step1_query":
            has = self.experience.pop(0) if self.experience else True
            return {"has_experience": has, "query": "성수동 카페 방문 후기" if has else None}
        if step == "step3_aspects":
            ids = [line.split('"')[1] for line in user.splitlines() if line.startswith("<doc id=")]
            return {"aspects": [
                {"name": "분위기", "elements": [{"name": "조명", "doc_ids": ids[:2] + ["doc_없음"]},
                                               {"name": "음악", "doc_ids": ids[2:3]}]},
                {"name": "가격", "elements": [{"name": "메뉴별 가격대", "doc_ids": ids[3:4]}]},
            ]}
        if step == "step4_tail_question":
            q = self.tails.pop(0) if self.tails else None
            t = self.targets.pop(0) if self.targets else "분위기/조명"
            return {"empathy": self.empathy, "question": q, "target": t, "reason": "r"}
        if step == "step5_followup":
            q = self.followups.pop(0) if self.followups else None
            return {"need_followup": q is not None, "question": q, "reason": "r"}
        if step == "edit_intent":
            instr = self.edit_intents.pop(0) if self.edit_intents else None
            return {"is_edit_request": instr is not None, "instruction": instr}
        raise AssertionError(step)

    def steps(self):
        return [c[0] for c in self.calls]


class FakeSearch:
    def __init__(self, docs):
        self.docs = docs
        self.excludes = []

    def __call__(self, query, exclude, k):
        exclude = set(exclude)
        self.excludes.append(exclude)
        return [d for d in self.docs if d["doc_id"] not in exclude][:k]


def test_first_answer_runs_round_and_asks_tail_question():
    llm, search = FakeLLM(tails=["조명은 어떤 느낌이었나요?"]), FakeSearch(make_docs(15))
    loop = QuestionLoop(llm, search)
    s, opening = loop.start()
    reply = loop.handle_user_message(s, "성수동 카페에 다녀왔어요")

    assert reply == "조명은 어떤 느낌이었나요?"
    assert llm.steps() == ["step1_query", "step3_aspects", "step4_tail_question"]
    assert len(s.cached_docs) == 10 and len(s.used_doc_ids) == 10 and s.round == 1
    assert s.aspect_map["분위기"]["조명"] == ["doc_0", "doc_1"]          # 없는 doc_id는 버림
    assert s.asked_questions[-1].kind == "tail"
    assert [m.role for m in s.conversation] == ["assistant", "user", "assistant"]
    # Step 4에는 원문을 넣지 않는다
    assert "본문 0" not in llm.calls[-1][2]


def test_followups_capped_then_next_tail():
    llm = FakeLLM(tails=["Q1", "Q2"], followups=["F1", "F2", "F3"])
    loop = QuestionLoop(llm, FakeSearch(make_docs(15)))
    s, _ = loop.start()
    assert loop.handle_user_message(s, "카페 다녀옴") == "Q1"
    assert loop.handle_user_message(s, "좋았어요") == "F1"
    assert loop.handle_user_message(s, "창가 자리였어요") == "F2"
    # 추가질문 2회 소진 → Step 5 없이 다음 꼬리질문
    assert loop.handle_user_message(s, "그냥요") == "Q2"
    assert llm.steps().count("step5_followup") == MAX_FOLLOWUPS
    assert [q.kind for q in s.asked_questions] == ["opening", "tail", "followup", "followup", "tail"]
    assert s.followup_count == 0


def test_step5_gets_reference_docs_for_target():
    llm = FakeLLM(tails=["Q1", "Q2"], followups=[None])
    loop = QuestionLoop(llm, FakeSearch(make_docs(15)))
    s, _ = loop.start()
    loop.handle_user_message(s, "카페")
    loop.handle_user_message(s, "답")
    step5_input = [c for c in llm.calls if c[0] == "step5_followup"][0][2]
    assert "본문 0" in step5_input and "본문 1" in step5_input and "본문 5" not in step5_input
    assert [d.doc_id for d in loop.reference_docs(s, "차별점")] == []
    assert {d.doc_id for d in loop.reference_docs(s, "분위기")} == {"doc_0", "doc_1", "doc_2"}


def test_null_tail_starts_new_round_excluding_used_docs():
    llm = FakeLLM(tails=[None, "새 라운드 질문"])
    search = FakeSearch(make_docs(25))
    loop = QuestionLoop(llm, search)
    s, _ = loop.start()
    assert loop.handle_user_message(s, "카페") == "새 라운드 질문"
    assert s.round == 2
    assert search.excludes[1] == {f"doc_{i}" for i in range(10)}
    assert [d.doc_id for d in s.cached_docs] == [f"doc_{i}" for i in range(10, 20)]
    assert len(s.used_doc_ids) == 20


def test_partial_then_empty_search_finishes():
    llm = FakeLLM(tails=[None, None])
    loop = QuestionLoop(llm, FakeSearch(make_docs(13)))
    s, _ = loop.start()
    assert loop.handle_user_message(s, "카페") == CLOSING_MESSAGE
    assert s.round == 2                            # 10개 → 3개 → 0개
    assert s.finished and s.finish_reason == "no_more_docs"


def test_max_rounds_finishes():
    llm = FakeLLM(tails=[None] * 5)
    loop = QuestionLoop(llm, FakeSearch(make_docs(100)))
    s, _ = loop.start()
    assert loop.handle_user_message(s, "카페") == CLOSING_MESSAGE
    assert s.round == 3 and s.finish_reason == "max_rounds"
    assert llm.steps().count("step1_query") == 3


@pytest.mark.parametrize("msg,stop", [("이제 그만 물어봐도 돼요", False), ("", True)])
def test_user_stop(msg, stop):
    llm = FakeLLM(tails=["Q1"])
    loop = QuestionLoop(llm, FakeSearch(make_docs(15)))
    s, _ = loop.start()
    loop.handle_user_message(s, "카페")
    n = len(llm.calls)
    assert loop.handle_user_message(s, msg, stop=stop) == CLOSING_MESSAGE
    assert s.finish_reason == "user_stop" and len(llm.calls) == n
    assert loop.handle_user_message(s, "더 얘기할래요") == CLOSING_MESSAGE    # 종료 후엔 추가 호출 없음
    assert len(llm.calls) == n


def test_vector_db_search_orders_and_excludes(tmp_path):
    docs = make_docs(3)
    emb = np.array([[1, 0], [0.6, 0.8], [0, 1]], dtype=np.float32)
    VectorDB(docs, emb).save(tmp_path)
    db = VectorDB.load(tmp_path)
    q = np.array([1, 0], dtype=np.float32)
    assert [d["doc_id"] for d in db.search(q, k=2)] == ["doc_0", "doc_1"]
    assert [d["doc_id"] for d in db.search(q, k=5, exclude={"doc_0"})] == ["doc_1", "doc_2"]


def test_split_chunks():
    from rag.embedder import split_chunks
    chunks = split_chunks("가" * 200 + ". " + "나" * 200 + ". 다.", max_chars=300)
    assert len(chunks) == 2 and all(len(c) <= 300 for c in chunks)


# ---------------------------------------------------------------- 넘어가기 / 메모 / 더 쓰러 가기
from server.question_loop import NO_EXPERIENCE_MESSAGE, OPENING_REASON, REOPEN_MESSAGE, fmt_conversation  # noqa: E402


def test_skip_records_target_and_moves_on():
    llm = FakeLLM(tails=["Q1", "Q2"], followups=["F1"], targets=["분위기/조명", "가격/메뉴별 가격대"])
    loop = QuestionLoop(llm, FakeSearch(make_docs(15)))
    s, _ = loop.start()
    assert loop.handle_user_message(s, "카페 다녀왔어요") == "Q1"
    n5 = llm.steps().count("step5_followup")
    assert loop.handle_user_message(s, "", skip=True) == "Q2"
    assert llm.steps().count("step5_followup") == n5          # 넘기면 추가질문 없이 다음 꼬리질문
    assert [q.target for q in s.skipped] == ["분위기/조명"]
    assert s.conversation[-2].kind == "skip"
    step4_input = [c for c in llm.calls if c[0] == "step4_tail_question"][-1][2]
    assert "분위기/조명" in step4_input.split("<skipped_questions>")[1]


def test_step4_choosing_skipped_target_is_retried():
    llm = FakeLLM(tails=["Q1", "같은 주제 또", "다른 질문"],
                  targets=["분위기/조명", "분위기/조명", "가격/메뉴별 가격대"])
    loop = QuestionLoop(llm, FakeSearch(make_docs(15)))
    s, _ = loop.start()
    loop.handle_user_message(s, "카페")
    assert loop.handle_user_message(s, "", skip=True) == "다른 질문"
    assert "같은 주제 또" not in [q.question for q in s.asked_questions]


def test_skip_opening_without_story():
    llm = FakeLLM()
    loop = QuestionLoop(llm, FakeSearch(make_docs(15)))
    s, _ = loop.start()
    assert loop.handle_user_message(s, "", skip=True) == NO_EXPERIENCE_MESSAGE
    assert llm.calls == [] and s.needs_topic


def test_start_from_memo():
    llm = FakeLLM(tails=["Q1"])
    loop = QuestionLoop(llm, FakeSearch(make_docs(15)))
    s, first = loop.start(memo_text="성수 카페 창가 자리, 비 오는 날", memo_id="m1")
    assert first == "메모 속 그날 이야기를 더 들려주세요."
    assert s.memo_id == "m1" and s.conversation[0].kind == "memo"
    loop.handle_user_message(s, "토요일 오후였어요")
    query_input = [c for c in llm.calls if c[0] == "step1_query"][0][2]
    assert "성수 카페 창가 자리" in query_input                 # 메모가 검색 쿼리 재료에 들어감


def test_memo_opening_retries_when_it_mentions_reviews():
    llm = FakeLLM(memo_openings=["다른 분들 후기에서 웨이팅 이야기가 많던데, 얼마나 기다리셨어요?", "그날 어떤 메뉴를 드셨어요?"])
    s, first = QuestionLoop(llm, FakeSearch(make_docs(15))).start(memo_text="떡볶이 먹음")
    assert first == "그날 어떤 메뉴를 드셨어요?"
    assert llm.steps() == ["opening_from_memo", "opening_from_memo"]
    assert "후기·리뷰를 언급하지 말고" in llm.calls[1][2]


def test_memo_opening_falls_back_when_reviews_persist():
    llm = FakeLLM(memo_openings=["다른 분들은 맵다던데요?", "후기를 보니 줄이 길던데요?"])
    _, first = QuestionLoop(llm, FakeSearch(make_docs(15))).start(memo_text="떡볶이 먹음")
    assert first == MEMO_FALLBACK_QUESTION


def test_reopen_asks_missing_items_first():
    llm = FakeLLM(tails=[None, None, None, "부족한 것 질문"], targets=["", "", "", "가격/메뉴별 가격대"])
    docs = make_docs(30)
    loop = QuestionLoop(llm, FakeSearch(docs), get_docs=lambda ids: [d for d in docs if d["doc_id"] in set(ids)])
    s, _ = loop.start()
    assert loop.handle_user_message(s, "카페") == CLOSING_MESSAGE
    assert s.finished and s.round == 3
    s.skipped.append(s.asked_questions[0].model_copy(update={"target": "분위기/음악"}))
    reply = loop.reopen(s, ["가격/메뉴별 가격대", "분위기/음악"])
    assert reply == f"{REOPEN_MESSAGE}\n\n부족한 것 질문"
    assert not s.finished and s.round_limit == 5
    step4_input = [c for c in llm.calls if c[0] == "step4_tail_question"][-1][2]
    assert '["가격/메뉴별 가격대"]' in step4_input                # 넘긴 항목은 우선순위에서 제외
    assert {d.doc_id for d in s.cached_docs} >= {"doc_0", "doc_1"}  # 지난 라운드 참고 글 다시 불러옴
    assert s.priority_targets == []                              # 물어본 항목은 우선순위에서 빠짐


# ---------------------------------------------------------------- 작성 AI 호출 규칙
def test_opening_question_and_reason():
    loop = QuestionLoop(FakeLLM(), FakeSearch(make_docs(15)))
    s, first = loop.start()
    assert first == "최근에 글로 남기고 싶었던 경험이 있나요? 있다면 자세히 작성해주세요."
    assert s.conversation[0].reason == OPENING_REASON


def test_no_experience_shows_topic_then_recovers():
    llm = FakeLLM(tails=["Q1"], experience=[False, True])
    search = FakeSearch(make_docs(15))
    loop = QuestionLoop(llm, search)
    s, _ = loop.start()
    assert loop.handle_user_message(s, "딱히 생각이 안 나요") == NO_EXPERIENCE_MESSAGE
    assert s.needs_topic and s.round == 0 and search.excludes == []     # 검색하지 않음
    assert s.material_count() == 0                                      # "생각이 안 나요"는 글 재료가 아님
    assert loop.handle_user_message(s, "어제 성수 카페에 갔어요") == "Q1"
    assert not s.needs_topic and s.round == 1


def test_empathy_and_reason_attached_to_question():
    llm = FakeLLM(tails=["조명은 어땠어요?"], empathy="창가 자리였군요!")
    loop = QuestionLoop(llm, FakeSearch(make_docs(15)))
    s, _ = loop.start()
    reply = loop.handle_user_message(s, "성수 카페 창가 자리에 앉았어요")
    assert reply == "창가 자리였군요!\n\n조명은 어땠어요?"
    last = s.conversation[-1]
    assert last.content == "조명은 어땠어요?" and last.empathy == "창가 자리였군요!" and last.reason == "r"
    assert s.asked_questions[-1].reason == "r"
    # Step 4에는 요소별 참고 글 수가 들어감
    step4_input = [c for c in llm.calls if c[0] == "step4_tail_question"][-1][2]
    assert '"조명": 2' in step4_input


def test_not_included_answer_skips_followup_and_draft():
    llm = FakeLLM(tails=["Q1", "Q2"], followups=["F1"])
    loop = QuestionLoop(llm, FakeSearch(make_docs(15)))
    s, _ = loop.start()
    loop.handle_user_message(s, "성수 카페에 다녀왔어요")
    n5 = llm.steps().count("step5_followup")
    assert loop.handle_user_message(s, "조명은 그냥 그랬어요", include=False) == "Q2"
    assert llm.steps().count("step5_followup") == n5          # 추가질문 없이 다음 꼬리질문
    assert s.material_count() == 1
    loop_text = fmt_conversation(s)
    draft_text = fmt_conversation(s, for_draft=True)
    assert "조명은 그냥 그랬어요 (글에 반영 안 함)" in loop_text   # 질문 루프는 알고 있음 (다시 묻지 않게)
    assert "조명은 그냥 그랬어요" not in draft_text and "Q1" not in draft_text
    assert "성수 카페에 다녀왔어요" in draft_text


# ---------------------------------------------------------------- 글 수정 부탁
def _with_article(s, *texts):
    from server.state import Block
    s.article.blocks = [Block(text=t) for t in texts]


def test_edit_request_needs_article_and_hint_before_calling_llm():
    llm = FakeLLM(tails=["Q1"], edit_intents=["카페 이야기를 아래로 옮기기"])
    loop = QuestionLoop(llm, FakeSearch(make_docs(15)))
    s, _ = loop.start()
    assert loop.detect_edit_request(s, "카페 내용 아래로 옮겨줘") is None      # 아직 글이 없음
    _with_article(s, "카페에 갔어요.")
    assert loop.detect_edit_request(s, "토요일 오후에 갔어요") is None          # 수정 부탁일 만한 말이 없음
    assert "edit_intent" not in llm.steps()
    assert loop.detect_edit_request(s, "카페 내용 아래로 옮겨줘") == "카페 이야기를 아래로 옮기기"
    assert llm.steps() == ["edit_intent"]
    assert "카페 내용 아래로 옮겨줘" in llm.calls[-1][2]


def test_edit_hint_but_llm_says_answer():
    llm = FakeLLM(edit_intents=[None])
    loop = QuestionLoop(llm, FakeSearch(make_docs(15)))
    s, _ = loop.start()
    _with_article(s, "카페에 갔어요.")
    assert loop.detect_edit_request(s, "직원 말투가 친절했어요") is None


def test_record_edit_request_reasks_same_question_without_advancing():
    llm = FakeLLM(tails=["조명은 어땠어요?", "Q2"])
    loop = QuestionLoop(llm, FakeSearch(make_docs(15)))
    s, _ = loop.start()
    loop.handle_user_message(s, "성수동 카페에 다녀왔어요")
    asked, rounds, calls = len(s.asked_questions), s.round, len(llm.calls)

    reply = loop.record_edit_request(s, "마지막 문장은 빼줘", "마지막 문장 삭제", "마지막 문장을 뺐어요.")
    assert reply == "마지막 문장을 뺐어요.\n\n조명은 어땠어요?"
    assert len(s.asked_questions) == asked and s.round == rounds and len(llm.calls) == calls
    assert s.conversation[-2].kind == "request" and s.material_count() == 1
    assert s.edit_requests == ["마지막 문장 삭제"]
    assert s.conversation[-1].reason == s.asked_questions[-1].reason
    assert "글 수정 부탁" in fmt_conversation(s)
    assert "마지막 문장은 빼줘" not in fmt_conversation(s, for_draft=True)

    # 다음 답변은 원래 꼬리질문에 대한 답으로 이어진다 (Step 5)
    loop.handle_user_message(s, "노란 조명이라 따뜻했어요")
    assert llm.steps()[-2:] == ["step5_followup", "step4_tail_question"]


def test_apply_edit_output_edits_locked_only_on_request_and_records_removed():
    """대화로 직접 부탁한 수정만 잠긴 문단을 바꿀 수 있다 (프롬프트가 부탁이 그 문단을 가리킬 때만 고친다).
    고친 뒤에도 잠근 채로 둬서 다음 글 반영(merge_draft)에서는 바뀌지 않는다."""
    from server.draft_writer import apply_edit_output, merge_draft
    from server.state import Article, Block
    cur = Article(title="t", blocks=[Block(id="a", text="직접 쓴 문단", locked=True),
                                     Block(id="b", text="카페 이야기"), Block(id="c", text="뺄 문장")])
    out = {"title": "t", "blocks": [{"id": "b", "text": "카페 이야기"}, {"id": "a", "text": "짧게 고친 문단"}],
           "removed_texts": ["뺄 문장"]}
    new = apply_edit_output(cur, out)
    assert [(b.text, b.locked) for b in new.blocks if b.id == "a"] == [("짧게 고친 문단", True)]
    assert "뺄 문장" not in new.plain_text() and new.deleted_texts == ["뺄 문장"]
    # 부탁이 아닌 글 반영은 잠긴 문단을 그대로 지킨다
    again = merge_draft(new, {"title": "t", "blocks": [{"id": "a", "text": "AI가 바꿈"}, {"id": "b", "text": "카페 이야기"}]})
    assert [b.text for b in again.blocks if b.id == "a"] == ["짧게 고친 문단"]
    # 부탁으로 뺀 잠긴 문단은 다시 넣지 않는다
    gone = apply_edit_output(cur, {"title": "t", "blocks": [{"id": "b", "text": "카페 이야기"}, {"id": "c", "text": "뺄 문장"}],
                                   "removed_texts": ["직접 쓴 문단"]})
    assert "직접 쓴 문단" not in gone.plain_text()
    # 빠뜨렸지만 뺀다고 하지 않은 잠긴 문단은 다시 넣는다
    kept = apply_edit_output(cur, {"title": "t", "blocks": [{"id": "b", "text": "카페 이야기"}], "removed_texts": []})
    assert "직접 쓴 문단" in kept.plain_text()


# ---------------------------------------------------------------- 진행도가 꽉 참 → 자동 종료
def test_complete_withdraws_unseen_question_and_finishes_once():
    from server.question_loop import COMPLETE_MESSAGE
    llm = FakeLLM(tails=["조명은 어땠어요?", "Q2", "Q3"])
    loop = QuestionLoop(llm, FakeSearch(make_docs(15)))
    s, _ = loop.start()
    loop.handle_user_message(s, "성수동 카페에 다녀왔어요")
    n_asked = len(s.asked_questions)
    assert loop.complete(s)
    assert s.finished and s.finish_reason == "complete" and s.completed
    assert s.conversation[-1].content == COMPLETE_MESSAGE
    assert all(m.content != "조명은 어땠어요?" for m in s.conversation)        # 아직 안 보인 질문은 거둬들임
    assert len(s.asked_questions) == n_asked - 1
    loop.reopen(s, [])
    assert not loop.complete(s)                                                 # 더 쓰러 가기 뒤엔 자동 종료 안 함


def test_round_fixes_must_have():
    llm = FakeLLM(tails=["Q1"])
    loop = QuestionLoop(llm, FakeSearch(make_docs(15)))
    s, _ = loop.start()
    s.all_aspects = {"분위기": {"조명": ["x1", "x2", "x3"]}}
    loop.handle_user_message(s, "성수동 카페에 다녀왔어요")
    assert s.must_have_fixed == ["분위기/조명"]


def test_passive_answer_moves_to_next_tail_without_followup():
    llm = FakeLLM(tails=["조명은 어땠어요?", "Q2", "Q3"], followups=["조명이랑 음악은 어울렸나요?"],
                  targets=["분위기/조명", "분위기/음악", "가격/메뉴별 가격대"])
    loop = QuestionLoop(llm, FakeSearch(make_docs(15)))
    s, _ = loop.start()
    loop.handle_user_message(s, "성수 카페에 다녀왔어요")
    n5 = llm.steps().count("step5_followup")
    assert loop.handle_user_message(s, "조명은 기억 안나") == "Q2"
    assert llm.steps().count("step5_followup") == n5          # 추가질문 없이 바로 다음 꼬리질문
    assert s.conversation[-2].include is False                # 글에는 쓰지 않음
    assert loop.handle_user_message(s, "그냥 그랬어") == "Q3"
    assert [q.kind for q in s.asked_questions] == ["opening", "tail", "tail", "tail"]


def test_detailed_answer_still_gets_followup():
    llm = FakeLLM(tails=["Q1"], followups=["F1"])
    loop = QuestionLoop(llm, FakeSearch(make_docs(15)))
    s, _ = loop.start()
    loop.handle_user_message(s, "성수 카페에 다녀왔어요")
    assert loop.handle_user_message(s, "기억은 잘 안 나지만 노란 조명이 아늑하고 따뜻했어요") == "F1"
