"""
글이 완성된 뒤, 글에 들어가지 못한 사진으로 경험 질문하기 (최대 3장).

- 고르는 사진: 쓸 사진(active), 설명 있음, 글에 없음, 품질 경고·개인정보 없음, 영수증·사람 사진 아님.
  글에 아직 없는 종류(외관·메뉴판 등)를 먼저, 그다음 음식·음료, 그다음 촬영 순서.
- 질문: 사진을 설명해 달라는 게 아니라, 사진에 보이는 것에 대한 '그때의 경험'을 묻는다. 버튼 선택지 2~3개.
  추가 사진은 요청하지 않는다.
- 답하면: 사용자 말투로 문단 하나를 쓰고, 그 문단 바로 뒤에 사진을 넣는다.
  자리는 촬영 시각으로: 이 사진보다 먼저 찍은 사진 중 글에 있는 마지막 사진 다음 문단 뒤. 없으면 글 끝.
  글 끝이 되면 마지막 문단(보통 마무리 인사) 앞에 넣는다.
"""

from __future__ import annotations

import json
from typing import Callable

from .state import Article, Block, PhotoQuestion

MAX_QUESTIONS = 3
SKIP_TYPES = {"영수증", "사람"}

SCHEMA_QUESTIONS = {
    "type": "object",
    "properties": {"questions": {"type": "array", "items": {
        "type": "object",
        "properties": {
            "photo_id": {"type": "string"},
            "question": {"type": "string"},
            "options": {"type": "array", "items": {"type": "string"}},
            "reason": {"type": "string"},
        },
        "required": ["photo_id", "question", "options", "reason"],
        "additionalProperties": False,
    }}},
    "required": ["questions"],
    "additionalProperties": False,
}

SYSTEM_QUESTIONS = """사용자가 블로그 글을 다 썼는데, 올린 사진 중 몇 장이 글에 들어가지 못했다.
사진마다 그 사진에 보이는 것에 대한 사용자의 '그때 경험'을 묻는 질문을 하나씩 만든다.

- 사진을 설명해 달라고 하지 않는다 ("이 사진은 뭔가요?" X). 사진에 보이는 것을 이미 안다는 듯이 묻는다.
  예: 메뉴판 사진 → "메뉴 고를 때 고민한 메뉴가 있었어요?", 반찬 사진 → "이 반찬, 직접 만든 느낌이었어요?"
- 한 문장, 친근한 해요체. 사진을 더 올려 달라고 하지 않는다.
- options: 사용자가 눌러서 바로 답할 수 있는 짧은 답 2~3개 (각 15자 이내).
- reason: 왜 이 질문을 하는지 한 문장 (예: "글에 가게 외관 이야기가 없어서요").
- <photos>의 모든 사진에 대해 하나씩, photo_id는 그대로."""

SCHEMA_PARAGRAPH = {
    "type": "object",
    "properties": {"text": {"type": "string"}},
    "required": ["text"],
    "additionalProperties": False,
}

SYSTEM_PARAGRAPH = """사용자의 블로그 글에 사진 한 장과 함께 들어갈 문단 하나를 쓴다.
- <answer>(사진에 대한 사용자의 답)에 있는 내용만 쓴다. 없는 경험·맛·감정을 지어내지 않는다.
- <article>의 흐름에 자연스럽게 이어지게, 이미 쓴 내용은 되풀이하지 않는다.
- 1~3문장. 아래 사용자 문체를 따른다."""


def _order(p: dict) -> tuple:
    return (p.get("taken_at") is None, p.get("taken_at") or "", p.get("upload_order", 0))


def pick(photos: list[dict], article: Article, already: set) -> list[dict]:
    """질문할 사진 고르기 (이미 질문한 사진은 빼고)."""
    placed = set(article.placed_image_ids())
    by_id = {p["id"]: p for p in photos}
    placed_types = {(by_id[i].get("caption") or {}).get("type") for i in placed if i in by_id}
    pool = [p for p in photos
            if p["status"] == "active" and p.get("caption") and p["id"] not in placed and p["id"] not in already
            and not p.get("flags") and not p["caption"].get("privacy") and p["caption"].get("type") not in SKIP_TYPES]

    def rank(p):
        kind = p["caption"].get("type")
        return (kind in placed_types, kind not in ("음식", "음료"), _order(p))

    chosen, kinds = [], set()
    for p in sorted(pool, key=rank):                  # 같은 종류는 한 장만 (다양하게)
        key = (p["caption"].get("type"), p["caption"].get("menu"))
        if key in kinds:
            continue
        kinds.add(key)
        chosen.append(p)
        if len(chosen) == MAX_QUESTIONS:
            break
    return chosen


def make_questions(photos: list[dict], article: Article, complete_json: Callable) -> list[PhotoQuestion]:
    if not photos:
        return []
    lines = [json.dumps({"photo_id": p["id"], "type": p["caption"].get("type", ""), "menu": p["caption"].get("menu", ""),
                         "detail": p["caption"].get("detail", ""), "text_in_photo": p["caption"].get("text_in_photo", "")},
                        ensure_ascii=False) for p in photos]
    user = f"<article>\n{article.plain_text()}\n</article>\n\n<photos>\n" + "\n".join(lines) + "\n</photos>"
    out = complete_json("photo_question", SYSTEM_QUESTIONS, user, SCHEMA_QUESTIONS)
    ids = {p["id"] for p in photos}
    qs, seen = [], set()
    for q in out.get("questions", []):
        if q.get("photo_id") in ids and q["photo_id"] not in seen and q.get("question", "").strip():
            seen.add(q["photo_id"])
            qs.append(PhotoQuestion(photo_id=q["photo_id"], question=q["question"].strip(),
                                    options=[o.strip() for o in q.get("options", []) if o.strip()][:3],
                                    reason=q.get("reason", "").strip()))
    return qs


def write_paragraph(article: Article, photo: dict, question: str, answer: str, style: str,
                    complete_json: Callable) -> str:
    user = (f"<article>\n{article.plain_text()}\n</article>\n\n"
            f"<photo>{json.dumps(photo.get('caption') or {}, ensure_ascii=False)}</photo>\n"
            f"<question>{question}</question>\n<answer>\n{answer}\n</answer>")
    out = complete_json("photo_paragraph", SYSTEM_PARAGRAPH + "\n\n" + style, user, SCHEMA_PARAGRAPH)
    return (out.get("text") or "").strip()


def insert_with_photo(article: Article, photos: list[dict], photo_id: str, text: str) -> tuple[Article, list[str]]:
    """문단 + 사진 블록을 촬영 순서에 맞는 자리에 넣는다. → (새 글, [문단 id, 사진 블록 id])"""
    by_id = {p["id"]: p for p in photos}
    me = by_id.get(photo_id, {})
    blocks = list(article.blocks)
    at = len(blocks)
    earlier = [i for i, b in enumerate(blocks) if b.kind == "image"
               and any(_order(by_id.get(pid, {})) <= _order(me) for pid in b.image_ids if pid in by_id)]
    if earlier:
        j = earlier[-1] + 1                            # 그 사진 다음 문단 뒤
        while j < len(blocks) and blocks[j].kind == "image":
            j += 1
        at = j + 1 if j < len(blocks) else len(blocks)
    texts = [i for i, b in enumerate(blocks) if b.kind == "text"]
    if at >= len(blocks) and len(texts) >= 2:
        at = texts[-1]                                 # 글 끝이면 마지막 문단(마무리) 앞에
    para = Block(text=text)
    image = Block(kind="image", image_ids=[photo_id], auto=True)
    blocks[at:at] = [para, image]
    return article.model_copy(update={"blocks": blocks}), [para.id, image.id]
