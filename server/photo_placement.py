"""
사진 자동 배치: 사진 설명(캡션) + 글 → 어느 문단 뒤에 어떤 사진을 넣을지.

원칙
- 글은 바꾸지 않는다. 사진은 문단 사이 빈칸(slot)에만 넣는다. "START" = 첫 문단 앞.
- 이미 있는 사진 블록(사용자가 넣거나 옮긴 것, 앞서 자동으로 넣은 것)은 옮기지 않는다.
- 사용자가 뺀 사진(excluded)·후보 컷(candidate)·설명이 아직 없는 사진은 넣지 않는다.
- 사진 넣는 주기는 사용자 블로그에서 잰 값(문체 프로필 layout.metrics.images)을 따른다.

언제 어느 빈칸을 쓰나
- 처음 보는 사진: 모든 빈칸.
- 지난번에 넣지 못한 사진: 그 뒤로 새로 생긴 문단 뒤 빈칸만 (이미 본 자리에 다시 끼워 넣지 않는다).

답변 힌트: 질문 답변 때 연결해 둔 사진(server/photo_links.py)은 photo["said"]에 그 답이 들어온다.
      모델에는 그대로 보여 주고, 코드 규칙은 그 답과 가장 많이 겹치는 문단을 고른다.
매칭: 사진 모델이 있으면 모델로 (ANTHROPIC_API_KEY: PHOTO_PLACE_MODEL, 기본 claude-sonnet-5-5 /
      없으면 VibeHub 게이트웨이 writer 등급, 기본 gpt-5.6-luna), 둘 다 없으면 코드 규칙(메뉴명·종류 낱말).
어느 쪽이든 결과는 validate()가 코드로 다시 거른다.
"""

from __future__ import annotations

import json
import math
import os
import re
from dataclasses import dataclass
from typing import Callable, Optional

from .metrics import split_sentences
from .state import Article, Block

START = "START"
MIN_CONFIDENCE = 50

TYPE_WORDS = {
    "외관": ["외관", "간판", "입구", "건물", "가게 앞", "찾아"],
    "내부": ["내부", "인테리어", "좌석", "자리", "분위기", "테이블", "창가", "매장"],
    "메뉴판": ["메뉴판", "메뉴", "가격", "주문"],
    "음식": ["맛", "먹", "요리", "음식"],
    "음료": ["커피", "음료", "라떼", "술", "맥주", "와인", "차"],
}


@dataclass
class Rhythm:
    bundle: int = 1                    # 한 자리에 붙여 넣는 사진 수
    sentences_between: float = 3.0     # 사진 사이 문장 수 (평균)
    starts_with_image: bool = False    # 글을 사진으로 시작하는 편인지
    note: str = ""                     # 문체 프로필의 '사진 넣는 주기' 설명

    @property
    def min_gap(self) -> int:
        """새로 넣는 사진 앞에 최소한 있어야 할 문장 수 (평균의 절반)"""
        return max(1, math.floor(self.sentences_between / 2))


def rhythm_from_profile(profile: Optional[dict]) -> Rhythm:
    from .style_profile import split_features

    _, layout = split_features((profile or {}).get("features"))
    im = (layout.get("metrics") or {}).get("images") or {}
    r = Rhythm(note=str(layout.get("image_rhythm") or ""))
    if im.get("avg_bundle_size"):
        r.bundle = min(4, max(1, round(im["avg_bundle_size"])))
    if im.get("avg_sentences_between"):
        r.sentences_between = max(1.0, float(im["avg_sentences_between"]))
    if im.get("starts_with_image_ratio") is not None:
        r.starts_with_image = im["starts_with_image_ratio"] >= 0.5
    return r


# ---------------------------------------------------------------- 빈칸
def free_slots(article: Article) -> list[str]:
    """사진을 넣을 수 있는 빈칸: 글 문단 뒤(바로 뒤가 사진이 아닌 곳) + 글 맨 앞(첫 블록이 사진이 아니면)."""
    blocks = article.blocks
    out = []
    if blocks and blocks[0].kind == "text":
        out.append(START)
    for i, b in enumerate(blocks):
        if b.kind == "text" and b.text.strip() and not (i + 1 < len(blocks) and blocks[i + 1].kind == "image"):
            out.append(b.id)
    return out


def scene_key(caption: dict) -> str:
    if caption.get("type") in ("음식", "음료") and caption.get("menu"):
        return f'{caption["type"]}:{caption["menu"]}'
    return caption.get("type") or "기타"


def _order(p: dict) -> tuple:
    return (p.get("taken_at") is None, p.get("taken_at") or "", p.get("upload_order", 0))


# ---------------------------------------------------------------- 답변 힌트 (photo_links)
SAID_MIN_OVERLAP = 0.3   # 답의 낱말 중 이만큼이 문단에 나와야 그 문단으로 본다


def _words(text: str) -> set[str]:
    """두 글자 이상 어절의 앞 두 글자 (조사·어미가 달라도 겹치게: '파스타가'·'파스타는' → '파스')."""
    return {w[:2] for w in re.findall(r"[가-힣A-Za-z0-9]{2,}", text)}


def said_slot(said: str, texts: dict[str, str], slots: list[str]) -> tuple[Optional[str], float]:
    """사용자가 그 사진을 이야기한 답과 가장 많이 겹치는 빈칸 문단, 그리고 겹친 비율."""
    want = _words(said)
    if not want:
        return None, 0.0
    best, best_score = None, 0.0
    for sid in slots:
        if sid == START:
            continue
        score = len(want & _words(texts.get(sid, ""))) / len(want)
        if score > best_score:
            best, best_score = sid, score
    return best, best_score


# ---------------------------------------------------------------- 코드 규칙 매칭 (Claude가 없을 때)
def rule_match(photos: list[dict], article: Article, slots: list[str]) -> list[dict]:
    """메뉴 이름이 나온 문단 → 그 음식 사진, 답변 때 이 사진을 이야기한 말이 들어간 문단 → 그 사진,
    종류 낱말(간판·좌석·메뉴판…)이 나온 문단 → 그 종류 사진. (확신: 메뉴 80 > 답변 70 > 종류 55)"""
    texts = {b.id: b.text for b in article.text_blocks()}
    by_slot: dict[str, list[str]] = {}
    conf: dict[str, int] = {}
    for p in sorted(photos, key=_order):
        cap = p["caption"]
        menu = (cap.get("menu") or "").strip()
        hit, score = None, 0
        for sid in slots:
            if sid == START:
                continue
            t = texts.get(sid, "")
            if menu and (menu in t or menu.replace(" ", "") in t.replace(" ", "")):
                hit, score = sid, 80
                break
            if hit is None and any(w in t for w in TYPE_WORDS.get(cap.get("type"), [])):
                hit, score = sid, 55
        if score < 80 and p.get("said"):           # 답변 때 이 사진을 이야기한 말 → 그 말이 들어간 문단
            sid, overlap = said_slot(p["said"], texts, slots)
            if sid and overlap >= SAID_MIN_OVERLAP:
                hit, score = sid, 70
        if hit:
            by_slot.setdefault(hit, []).append(p["id"])
            conf[hit] = max(conf.get(hit, 0), score)
    return [{"after": s, "photo_ids": ids, "confidence": conf[s], "reason": "글에 나온 낱말과 사진 설명이 겹침"}
            for s, ids in by_slot.items()]


# ---------------------------------------------------------------- Claude 매칭
SCHEMA = {
    "type": "object",
    "properties": {"placements": {"type": "array", "items": {
        "type": "object",
        "properties": {
            "after": {"type": "string"},
            "photo_ids": {"type": "array", "items": {"type": "string"}},
            "confidence": {"type": "integer"},
            "reason": {"type": "string"},
        },
        "required": ["after", "photo_ids", "confidence", "reason"],
        "additionalProperties": False,
    }}},
    "required": ["placements"],
    "additionalProperties": False,
}

SYSTEM = """블로그 글에 사용자가 올린 사진을 넣을 자리를 고른다. 글은 바꾸지 않고, 문단 사이 빈칸에만 사진을 넣는다.

입력
- <paragraphs>: 글 문단 (id와 내용). 이미 들어간 사진은 [사진: 설명]으로 보인다.
- <slots>: 사진을 넣을 수 있는 빈칸. 문단 id = 그 문단 바로 뒤, START = 글 맨 앞.
- <photos>: 넣을 사진 (촬영 순서대로). 사진 종류·메뉴·설명이 있다.
- <rhythm>: 이 사용자가 블로그에 사진을 넣는 습관.

규칙
1. 문단 내용과 사진이 분명히 이어질 때만 넣는다. 메뉴 이야기 뒤에 그 메뉴 사진, 가게 찾아간 이야기 뒤에 외관 사진처럼.
   애매하면 넣지 않는다. 모든 사진을 넣을 필요는 없다.
2. 사진 한 장은 한 곳에만. 같은 빈칸에 여러 장을 넣으면 한 묶음으로 나란히 보인다 (최대 rhythm의 묶음 크기).
3. 같은 장면(같은 메뉴, 같은 종류)의 사진은 같은 빈칸에 모은다.
4. 사진 순서는 되도록 촬영 순서를 따른다.
5. 사진 사이 간격은 rhythm의 문장 수에 맞춘다. 문단마다 다 넣지 않아도 된다.
6. confidence: 0~100. 문단과 사진이 확실히 이어지면 80 이상, 그럴듯하면 60, 애매하면 넣지 않는다.
7. reason: 왜 이 자리인지 한 문장.
8. said가 있는 사진: 사용자가 질문에 답하며 이 사진에 보이는 것을 이야기한 말이다. 그 말이 담긴 문단 뒤가 가장 좋은 자리다."""


def _paragraphs_text(article: Article, captions: dict[str, dict]) -> str:
    lines = []
    for b in article.blocks:
        if b.kind == "image":
            lines.append("[사진: " + " / ".join((captions.get(i) or {}).get("detail", "사진") for i in b.image_ids) + "]")
        elif b.text.strip():
            lines.append(f'<p id="{b.id}">{b.text}</p>')
    return "\n".join(lines)


def claude_match(photos: list[dict], article: Article, slots: list[str], rhythm: Rhythm,
                 captions: dict[str, dict], call: Callable) -> list[dict]:
    photo_lines = [json.dumps({"id": p["id"], "order": i + 1, **{k: p["caption"].get(k, "") for k in
                               ("type", "menu", "shot", "detail")}, **({"said": p["said"]} if p.get("said") else {})},
                              ensure_ascii=False)
                   for i, p in enumerate(sorted(photos, key=_order))]
    rhythm_text = (f"- 사진 사이 평균 {rhythm.sentences_between:.1f}문장\n- 한 자리 묶음 크기 최대 {rhythm.bundle}장\n"
                   f"- 글을 사진으로 시작하는 편: {'예' if rhythm.starts_with_image else '아니오'}"
                   + (f"\n- 설명: {rhythm.note}" if rhythm.note else ""))
    text = (f"<paragraphs>\n{_paragraphs_text(article, captions)}\n</paragraphs>\n\n"
            f"<slots>{json.dumps(slots)}</slots>\n\n<photos>\n" + "\n".join(photo_lines) + "\n</photos>\n\n"
            f"<rhythm>\n{rhythm_text}\n</rhythm>")
    return call(SYSTEM, [{"type": "text", "text": text}]).get("placements", [])


def call_claude(system: str, content: list) -> dict:
    from .claude import call_json
    return call_json(os.getenv("PHOTO_PLACE_MODEL", "claude-sonnet-5-5"), system, content, SCHEMA,
                     effort=os.getenv("PHOTO_PLACE_EFFORT", "medium"), fallback=True, step="photo_place")


# ---------------------------------------------------------------- 코드 검사
def validate(placements: list[dict], photos: list[dict], article: Article, slots: list[str],
             rhythm: Rhythm) -> list[dict]:
    """- 모르는 사진·빈칸, 낮은 확신, 두 번 쓴 사진은 버린다.
    - 한 빈칸에 묶음 크기보다 많으면 촬영 순서로 앞 사진만.
    - START는 사진으로 시작하는 사용자이거나 외관 사진일 때만.
    - 앞 사진(원래 있던 것 포함)과 너무 가까우면(문장 수 < min_gap) 확신이 낮은 쪽부터 버린다."""
    by_id = {p["id"]: p for p in photos}
    slot_set = set(slots)
    used: set = set()
    cleaned: dict[str, dict] = {}
    for pl in sorted(placements, key=lambda x: -int(x.get("confidence", 0))):
        sid = pl.get("after")
        if sid not in slot_set or int(pl.get("confidence", 0)) < MIN_CONFIDENCE:
            continue
        ids = [i for i in dict.fromkeys(pl.get("photo_ids", [])) if i in by_id and i not in used]
        if sid == START and not rhythm.starts_with_image:
            ids = [i for i in ids if by_id[i]["caption"].get("type") == "외관"]
        if sid in cleaned:
            ids = ids[: max(0, rhythm.bundle - len(cleaned[sid]["photo_ids"]))]
            cleaned[sid]["photo_ids"] += ids
        else:
            ids = sorted(ids, key=lambda i: _order(by_id[i]))[: rhythm.bundle]
            if ids:
                cleaned[sid] = {**pl, "photo_ids": ids}
        used.update(ids)
    for c in cleaned.values():
        c["photo_ids"] = sorted(c["photo_ids"], key=lambda i: _order(by_id[i]))

    # 간격: 글 순서대로 걸으며 마지막 사진 뒤 문장 수를 센다
    keep: list[dict] = []
    since = math.inf if not (article.blocks and article.blocks[0].kind == "image") else 0
    if START in cleaned:
        keep.append(cleaned[START])
        since = 0
    for b in article.blocks:
        if b.kind == "image":
            since = 0
            continue
        since += len(split_sentences(b.text)) or 1
        c = cleaned.get(b.id)
        if c is None:
            continue
        if since >= rhythm.min_gap or c.get("confidence", 0) >= 85:
            keep.append(c)
            since = 0
    return keep


def apply(article: Article, placements: list[dict]) -> tuple[Article, list[str]]:
    """빈칸에 사진 블록을 넣는다 (잠그지 않음, auto=True). 빈칸 문단이 사라졌거나 이미 넣은 사진은 건너뛴다."""
    placed = set(article.placed_image_ids())
    blocks = list(article.blocks)
    new_ids = []
    for pl in placements:
        ids = [i for i in pl["photo_ids"] if i not in placed]
        if not ids:
            continue
        if pl["after"] == START:
            at = 0
        else:
            j = next((k for k, b in enumerate(blocks) if b.id == pl["after"]), None)
            if j is None:
                continue
            at = j + 1
        block = Block(kind="image", image_ids=ids, auto=True)
        blocks.insert(at, block)
        placed.update(ids)
        new_ids.append(block.id)
    return article.model_copy(update={"blocks": blocks}), new_ids


# ---------------------------------------------------------------- Vision 확인 (사진을 직접 보고)
VERIFY_SCHEMA = {
    "type": "object",
    "properties": {"checks": {"type": "array", "items": {
        "type": "object",
        "properties": {"photo_id": {"type": "string"}, "keep": {"type": "boolean"}, "reason": {"type": "string"}},
        "required": ["photo_id", "keep", "reason"],
        "additionalProperties": False,
    }}},
    "required": ["checks"],
    "additionalProperties": False,
}

VERIFY_SYSTEM = """블로그 글 속 사진 자리를 확인한다. 각 <placement>에는 사진이 들어갈 자리의 앞 문단·뒤 문단과 사진이 있다.
사진을 직접 보고, 그 자리 앞뒤 문단 내용과 이어지는지 사진마다 판단한다.
- keep=true: 앞 문단(또는 뒤 문단)이 이 사진에 보이는 것을 이야기한다.
- keep=false: 사진에 보이는 것이 앞뒤 문단과 다르다 (예: 문단은 파스타 이야기인데 사진은 피자, 문단은 메뉴 이야기인데 사진은 가게 외관).
  사진 설명(텍스트)만 보고 넣은 자리라 틀릴 수 있다. 사진을 보고 판단한다.
- reason: 한 문장."""


def _text_around(article: Article, after: str) -> tuple[str, str]:
    texts = article.text_blocks()
    if after == START:
        return "", texts[0].text if texts else ""
    ids = [b.id for b in texts]
    i = ids.index(after) if after in ids else -1
    return (texts[i].text if i >= 0 else "", texts[i + 1].text if 0 <= i < len(texts) - 1 else "")


def verify(placements: list[dict], article: Article, image_of: Callable[[str], dict], call: Callable) -> list[dict]:
    """사진을 직접 보여 주고 자리가 맞는지 확인한다. 맞지 않는다고 한 사진만 뺀다 (답이 없는 사진은 둔다).
    image_of(photo_id) → Claude image content block."""
    if not placements:
        return placements
    content: list = []
    for k, pl in enumerate(placements):
        before, after = _text_around(article, pl["after"])
        content.append({"type": "text", "text": f'<placement index="{k}">\n<before>{before}</before>\n<after>{after}</after>'})
        for pid in pl["photo_ids"]:
            content.append({"type": "text", "text": f'<photo id="{pid}">'})
            content.append(image_of(pid))
        content.append({"type": "text", "text": "</placement>"})
    from .claude import ClaudeError
    try:
        checks = call(VERIFY_SYSTEM, content).get("checks", [])
    except ClaudeError as e:                          # 확인이 실패하면 매칭 결과를 그대로 쓴다
        print(f"[photo_placement] 사진 확인 실패, 확인 없이 진행: {e}")
        return placements
    drop = {c["photo_id"] for c in checks if not c.get("keep", True)}
    out = []
    for pl in placements:
        ids = [i for i in pl["photo_ids"] if i not in drop]
        if ids:
            out.append({**pl, "photo_ids": ids})
    return out


def call_verify(system: str, content: list) -> dict:
    from .claude import call_json
    return call_json(os.getenv("PHOTO_VERIFY_MODEL", os.getenv("PHOTO_PLACE_MODEL", "claude-sonnet-5-5")),
                     system, content, VERIFY_SCHEMA, effort=os.getenv("PHOTO_PLACE_EFFORT", "medium"), fallback=True, step="photo_verify")


# ---------------------------------------------------------------- 한 번에
def plan(article: Article, photos: list[dict], rhythm: Rhythm, seen_blocks: list[str], offered: list[str],
         call: Optional[Callable], everything: bool = False,
         verify_call: Optional[Callable] = None, image_of: Optional[Callable] = None) -> list[dict]:
    """넣을 자리 목록. everything=True(사용자가 [자동으로 넣기]를 누름): 모든 남은 사진 × 모든 빈칸."""
    placed = set(article.placed_image_ids())
    pool = [p for p in photos if p["status"] == "active" and p.get("caption") and p["id"] not in placed]
    if not pool or not article.text_blocks():
        return []
    slots = free_slots(article)
    seen = set(seen_blocks)
    new_slots = [s for s in slots if s != START and s not in seen]
    captions = {p["id"]: p.get("caption") or {} for p in photos}

    passes = []
    if everything:
        passes.append((pool, slots))
    else:
        fresh = [p for p in pool if p["id"] not in set(offered)]
        old = [p for p in pool if p["id"] in set(offered)]
        if fresh:
            passes.append((fresh, slots))
        if old and new_slots:
            passes.append((old, new_slots))

    result: list[dict] = []
    current = article
    for pool_i, slots_i in passes:
        slots_i = [s for s in slots_i if s in free_slots(current)]
        if not slots_i:
            continue
        raw = claude_match(pool_i, current, slots_i, rhythm, captions, call) if call else rule_match(pool_i, current, slots_i)
        good = validate(raw, pool_i, current, slots_i, rhythm)
        if verify_call and image_of and good:
            good = verify(good, current, image_of, verify_call)   # 사진을 직접 보고 다시 확인
        current, _ = apply(current, good)
        result += good
    return result
