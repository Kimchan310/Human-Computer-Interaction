"""
답변 ↔ 사진 연결: 질문에 답할 때마다, 그 답이 이야기하는 사진을 찾아 조용히 기록해 둔다.

- 묻지 않는다. 연결은 나중에 사진 자동 배치(photo_placement)가 자리를 고를 때 힌트(said)로만 쓴다.
- 후보: 쓸 사진(active), 설명 있음, 아직 글에 없음, 아직 다른 답과 연결되지 않음.
- 1단계 코드 규칙 (비용 0): 답에 메뉴 이름이 나오면 그 메뉴 사진, 간판·창가·메뉴판처럼 뚜렷한 낱말이면 그 종류 사진.
- 2단계 모델 (규칙으로 못 찾았을 때만): 사진 설명(텍스트)과 답만 보내 고른다. 이미지는 보내지 않는다.
  사진 설명 목록을 프롬프트 앞에 두어 세션 안에서 캐시가 잘 걸리게 한다. 모델 등급: fast (llm.ROUTES "photo_link").
- 답 하나 처리는 응답을 막지 않게 백그라운드에서 한다 (app.py).
"""

from __future__ import annotations

import json
from typing import Callable, Optional

from .state import Article, PhotoLink

MIN_ANSWER_CHARS = 8          # 이보다 짧은 답은 모델에 묻지 않는다 ("네", "좋았어요" 등)
MAX_LINKS_PER_ANSWER = 4
SAID_CHARS = 200              # 배치 힌트로 넘길 답 길이

# 답에서 쓰는 뚜렷한 낱말만 (photo_placement.TYPE_WORDS보다 좁게: "맛", "자리"처럼 흔한 말은 뺀다)
TYPE_WORDS = {
    "외관": ["외관", "간판", "입구", "가게 앞", "건물"],
    "내부": ["인테리어", "좌석", "창가", "테이블", "매장 안", "내부"],
    "메뉴판": ["메뉴판", "가격표"],
    "음료": ["커피", "라떼", "음료", "맥주", "와인", "칵테일"],
}

SCHEMA = {
    "type": "object",
    "properties": {"photo_ids": {"type": "array", "items": {"type": "string"}}},
    "required": ["photo_ids"],
    "additionalProperties": False,
}

SYSTEM = """맛집·여행 블로그를 쓰는 사용자가 질문에 답했다. 사용자가 올린 사진 중 이 답이 직접 이야기하는 사진을 고른다.

입력
- <photos>: 사진 설명 (id, 종류, 메뉴, 구도, 설명). 사진 자체는 보이지 않는다.
- <question>: 사용자가 답한 질문.
- <answer>: 사용자의 답.

규칙
- 답에 나온 것(메뉴, 공간, 장면)이 사진에 보일 때만 고른다. 예: "창가 자리에 앉았다" → 창가·좌석 사진, "파스타가 꾸덕했다" → 파스타 사진.
- 맛·서비스·가격 느낌처럼 사진에 보이지 않는 이야기만 있으면 고르지 않는다.
- 애매하면 고르지 않는다. 빈 목록이 흔한 정답이다.
- 최대 4장."""


def candidates(photos: list[dict], article: Article, linked: set) -> list[dict]:
    placed = set(article.placed_image_ids())
    return [p for p in photos if p.get("status") == "active" and p.get("caption")
            and p["id"] not in placed and p["id"] not in linked]


def _squash(s: str) -> str:
    return s.replace(" ", "")


def rule_links(answer: str, cands: list[dict]) -> list[str]:
    """메뉴 이름이 답에 나오면 그 메뉴 사진 전부. 없으면 뚜렷한 종류 낱말이 나온 종류의 사진."""
    flat = _squash(answer)
    by_menu = [p["id"] for p in cands
               if (m := (p["caption"].get("menu") or "").strip()) and len(_squash(m)) >= 2 and _squash(m) in flat]
    if by_menu:
        return by_menu[:MAX_LINKS_PER_ANSWER]
    kinds = {t for t, words in TYPE_WORDS.items() if any(w in answer for w in words)}
    return [p["id"] for p in cands if p["caption"].get("type") in kinds][:MAX_LINKS_PER_ANSWER]


def _photo_lines(cands: list[dict]) -> str:
    return "\n".join(json.dumps({"id": p["id"], **{k: p["caption"].get(k, "") for k in ("type", "menu", "shot", "detail")}},
                                ensure_ascii=False) for p in cands)


def model_links(answer: str, question: str, cands: list[dict], complete_json: Callable) -> list[str]:
    user = (f"<photos>\n{_photo_lines(cands)}\n</photos>\n\n"       # 세션 안에서 거의 그대로 → 앞에 둔다 (캐시)
            f"<question>{question}</question>\n<answer>{answer}</answer>")
    out = complete_json("photo_link", SYSTEM, user, SCHEMA)
    ok = {p["id"] for p in cands}
    return [i for i in dict.fromkeys(out.get("photo_ids") or []) if i in ok][:MAX_LINKS_PER_ANSWER]


def find_links(answer: str, question: str, photos: list[dict], article: Article, linked: set,
               complete_json: Optional[Callable] = None) -> list[PhotoLink]:
    """답 하나 → 새 연결 목록. 규칙으로 못 찾고 complete_json이 있으면 모델에 묻는다. 모델이 실패하면 빈 목록."""
    answer = answer.strip()
    cands = candidates(photos, article, linked)
    if not answer or not cands:
        return []
    ids, source = rule_links(answer, cands), "rule"
    if not ids and complete_json is not None and len(answer) >= MIN_ANSWER_CHARS:
        try:
            ids, source = model_links(answer, question, cands, complete_json), "model"
        except Exception as e:  # noqa: BLE001 — 연결은 힌트일 뿐이라 실패해도 넘어간다
            print(f"[photo_links] 모델 실패, 연결 없이 진행: {e}")
            ids = []
    return [PhotoLink(photo_id=i, answer=answer[:SAID_CHARS], source=source) for i in ids]


def last_question(conversation: list, answer_index: int) -> str:
    """answer_index번째 메시지(사용자 답) 바로 앞의 AI 질문."""
    for m in reversed(conversation[:answer_index]):
        if m.role == "assistant":
            return m.content
    return ""


def said_map(links: list[PhotoLink]) -> dict[str, str]:
    """photo_id → 그 사진과 연결된 답 (먼저 연결된 것)."""
    out: dict[str, str] = {}
    for link in links:
        out.setdefault(link.photo_id, link.answer)
    return out
