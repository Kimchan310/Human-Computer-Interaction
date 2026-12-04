"""
실시간 글 갱신: 대화 + 현재 글(잠긴 문단 포함) + 문체 프로필 → 새 글

"사용자가 고친 부분은 절대 다시 수정하지 않는다"는 프롬프트에만 맡기지 않고
merge_draft()가 코드로 보장한다 (예외: 사용자가 대화로 그 문단을 고쳐 달라고 직접 부탁한 경우, apply_edit_output):
  - 잠긴 문단은 LLM 출력과 상관없이 원문 그대로 다시 넣는다.
  - LLM이 빠뜨린 잠긴 문단은 원래 앞 문단 뒤에 다시 끼워 넣는다.
  - 잠긴 문단끼리의 순서는 원래 순서를 지킨다.
  - 제목이 잠겨 있으면 제목도 그대로 둔다.
"""

from __future__ import annotations

import json
import re
from typing import Callable, Optional

from .state import Article, Block, SessionState, new_block_id

SCHEMA_DRAFT = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "blocks": {"type": "array", "items": {
            "type": "object",
            "properties": {"id": {"type": "string"}, "text": {"type": "string"}},
            "required": ["id", "text"],
            "additionalProperties": False,
        }},
    },
    "required": ["title", "blocks"],
    "additionalProperties": False,
}


def style_section(profile: Optional[dict]) -> str:
    if not profile or not profile.get("features"):
        return "## 이 사용자의 문체\n(아직 문체 프로필이 없음: 담백하고 자연스러운 블로그 해요체로 쓴다)"
    # 프로필과 예시는 지시문이 아닌 사용자별 참고 데이터로 전달한다.
    data = {
        "features": profile["features"],
        "examples": [
            {"excerpt": ex.get("excerpt", "")}
            for ex in profile.get("examples", []) if ex.get("excerpt")
        ],
    }
    return json.dumps(data, ensure_ascii=False, indent=2)


def _plain(text: str) -> str:
    """비교용: 한글·영문·숫자만 남긴다 (띄어쓰기·문장부호·이모지 차이는 무시)."""
    return re.sub(r"[^가-힣A-Za-z0-9]", "", text)


def drop_title_repeat(title: str, blocks: list[Block]) -> list[Block]:
    """첫 문단이 제목을 그대로 되풀이하면 뺀다. 첫 줄만 제목이면 그 줄만 뺀다. 사용자가 쓴(잠긴) 문단은 두고."""
    if not blocks or not _plain(title) or blocks[0].locked:
        return blocks
    first = blocks[0]
    if _plain(first.text) == _plain(title):
        return blocks[1:]
    head, _, rest = first.text.partition("\n")
    if _plain(head) == _plain(title) and rest.strip():
        return [first.model_copy(update={"text": rest.strip()})] + blocks[1:]
    return blocks


def merge_draft(current: Article, output: dict, edit_request: bool = False, removed: Optional[set] = None) -> Article:
    """LLM은 글 블록만 다룬다. 사진 블록은 글을 병합한 뒤 원래 자리(바로 앞 블록 뒤)에 다시 넣는다.
    edit_request=True: 사용자가 대화로 직접 부탁한 수정. 부탁이 가리킨 잠긴 문단은 고치거나(removed에 있으면) 뺄 수 있다."""
    text_only = Article(title=current.title, title_locked=current.title_locked,
                        blocks=current.text_blocks(), deleted_texts=list(current.deleted_texts))
    merged = _merge_text(text_only, output, edit_request, removed or set())
    merged.blocks = reinsert_image_blocks(current.blocks, merged.blocks)
    return merged


def reinsert_image_blocks(original: list[Block], result: list[Block]) -> list[Block]:
    """original에 있던 사진 블록을 result에 다시 넣는다. 자리는 원래 바로 앞에 있던 블록(글·사진) 뒤.
    앞 블록이 사라졌으면 그보다 앞 블록 뒤, 아무것도 없으면 맨 앞. 사진 블록끼리 순서는 원래대로."""
    result = [b for b in result if b.kind == "text"]
    for idx, b in enumerate(original):
        if b.kind != "image":
            continue
        pos = 0
        for prev in reversed(original[:idx]):
            j = next((k for k, r in enumerate(result) if r.id == prev.id), None)
            if j is not None:
                pos = j + 1
                break
        result.insert(pos, b.model_copy())
    return result


def _merge_text(current: Article, output: dict, edit_request: bool = False, removed: Optional[set] = None) -> Article:
    removed = removed or set()
    locked = {b.id: b for b in current.blocks if b.locked}
    existing = {b.id for b in current.blocks}
    result: list[Block] = []
    used: set = set()

    for item in output.get("blocks", []):
        bid, text = item.get("id", ""), (item.get("text") or "").strip()
        if bid in locked:
            if bid not in used:
                # 사용자가 대화로 이 문단을 고쳐 달라고 한 경우만 고친 글을 받는다. 고친 뒤에도 잠근 채로 둔다
                if edit_request and text and text != locked[bid].text:
                    result.append(Block(id=bid, text=text, locked=True))
                else:
                    result.append(locked[bid].model_copy())
                used.add(bid)
        elif bid in existing and bid not in used:
            if text:
                result.append(Block(id=bid, text=text))
                used.add(bid)
        elif text:
            result.append(Block(id=new_block_id(), text=text))

    # 빠진 잠긴 문단 다시 넣기 (원래 바로 앞에 있던 문단 뒤)
    for idx, b in enumerate(current.blocks):
        if not b.locked or b.id in used:
            continue
        if edit_request and b.text.strip() in removed:
            continue                                   # 부탁으로 뺀 잠긴 문단은 다시 넣지 않는다
        pos = 0
        for prev in reversed(current.blocks[:idx]):
            j = next((k for k, r in enumerate(result) if r.id == prev.id), None)
            if j is not None:
                pos = j + 1
                break
        result.insert(pos, b.model_copy())
        used.add(b.id)

    # 잠긴 문단끼리의 순서를 원래대로
    if not edit_request:
        original_locked_order = [b.id for b in current.blocks if b.locked]
        slots = [k for k, r in enumerate(result) if r.locked]
        for k, bid in zip(slots, original_locked_order):
            result[k] = locked[bid].model_copy()

    title = current.title if current.title_locked else ((output.get("title") or "").strip() or current.title)
    result = drop_title_repeat(title, result)
    return Article(title=title, title_locked=current.title_locked, blocks=result,
                   deleted_texts=list(current.deleted_texts))


def apply_user_edit(current: Article, edited: Article) -> Article:
    """front에서 사용자가 고친 글을 받는다. 사라진 문단은 '사용자가 지운 내용'으로 기록."""
    seen, blocks = set(), []
    for b in edited.blocks:
        if b.kind == "image" and not b.image_ids:
            continue                                   # 사진을 다 뺀 사진 블록은 없앤다
        bid = b.id if b.id and b.id not in seen else new_block_id()
        seen.add(bid)
        if b.kind == "image":
            blocks.append(Block(id=bid, kind="image", image_ids=list(b.image_ids), locked=b.locked, auto=b.auto))
        else:
            blocks.append(Block(id=bid, text=b.text, locked=b.locked))
    deleted = list(current.deleted_texts)
    for b in current.text_blocks():
        if b.id not in seen and b.text.strip() and b.text not in deleted:
            deleted.append(b.text)
    return Article(title=edited.title, title_locked=edited.title_locked, blocks=blocks, deleted_texts=deleted)


def write_draft(s: SessionState, profile: Optional[dict], complete_json: Callable, final: bool = False) -> dict:
    """LLM 출력(dict)을 돌려준다. 병합은 호출하는 쪽에서 최신 글 기준으로 merge_draft로 한다.
    final=True: 질문이 끝난 뒤 글 전체를 다듬는 최종 완성. '반영 없이 넘어가기'한 답변은 항상 뺀다."""
    from .question_loop import _load, fmt_conversation

    current = {
        "title": s.article.title,
        "title_locked": s.article.title_locked,
        "blocks": [{"id": b.id, "locked": b.locked, "text": b.text} for b in s.article.text_blocks()],
    }
    user = (
        f"<conversation>\n{fmt_conversation(s, for_draft=True)}\n</conversation>\n\n"
        f"<style_profile>\n{style_section(profile)}\n</style_profile>\n\n"
        f"<current_article>\n{json.dumps(current, ensure_ascii=False, indent=1)}\n</current_article>\n\n"
        f"<deleted_by_user>\n{json.dumps(s.article.deleted_texts, ensure_ascii=False)}\n</deleted_by_user>\n\n"
        f"<user_requests>\n{json.dumps(s.edit_requests, ensure_ascii=False)}\n</user_requests>"
    )
    system = _load("draft.md") + ("\n\n" + _load("draft_final.md") if final else "")
    return complete_json("draft_final" if final else "draft", system, user, SCHEMA_DRAFT)


# ---------------------------------------------------------------- 대화 중 글 수정 부탁
SCHEMA_EDIT = {
    "type": "object",
    "properties": {
        "reply": {"type": "string"},
        "title": {"type": "string"},
        "blocks": SCHEMA_DRAFT["properties"]["blocks"],
        "removed_texts": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["reply", "title", "blocks", "removed_texts"],
    "additionalProperties": False,
}


def edit_by_request(s: SessionState, instruction: str, profile: Optional[dict], complete_json: Callable) -> dict:
    """'○○ 아래로 옮겨줘', '내 말투랑 비슷하게', '○○ 문장은 빼줘' 같은 부탁대로 지금 글을 고친 LLM 출력.
    병합은 호출하는 쪽에서 최신 글 기준으로 apply_edit_output으로 한다."""
    from .question_loop import _load

    current = {
        "title": s.article.title,
        "title_locked": s.article.title_locked,
        "blocks": [{"id": b.id, "locked": b.locked, "text": b.text} for b in s.article.text_blocks()],
    }
    user = (
        f"<request>\n{instruction}\n</request>\n\n"
        f"<style_profile>\n{style_section(profile)}\n</style_profile>\n\n"
        f"<current_article>\n{json.dumps(current, ensure_ascii=False, indent=1)}\n</current_article>"
    )
    system = _load("edit_request.md")
    return complete_json("edit_request", system, user, SCHEMA_EDIT)


def apply_edit_output(current: Article, output: dict) -> Article:
    """제목 잠금은 merge_draft가 지킨다. 잠긴 문단은 부탁이 그 문단을 가리킨 경우만 고친다 (프롬프트 edit_request.md). 부탁으로 뺀 내용은 '사용자가 지운 내용'으로 남겨 다시 쓰지 않게 한다."""
    removed = {(t or "").strip() for t in output.get("removed_texts", []) if (t or "").strip()}
    merged = merge_draft(current, output, edit_request=True, removed=removed)
    for text in output.get("removed_texts", []):
        text = (text or "").strip()
        if text and text not in merged.deleted_texts:
            merged.deleted_texts.append(text)
    return merged
