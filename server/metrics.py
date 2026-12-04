"""
글 지표

- 들어가야 할 내용 %: 공통 DB에서 여러 글(MUST_MIN_DOCS개 이상)이 다룬 항목 중, 내 글이 다룬 비율
- 차별성 있는 내용 %: 내 글의 문장 중, 공통 측면에 없는 '나만의 구체적 경험·감정' 문장의 비율

LLM은 항목별·문장별 판정만 하고, 퍼센트는 코드에서 계산한다.

진행도 (0~1, 꽉 차면 질문 자동 종료):
    0.35 × 분량        글자 수 ÷ 목표 (내 블로그 글 평균의 70%, 최대 1)
  + 0.35 × 들어가야 할 내용   coverage (기준 항목이 없으면 이 몫은 나머지 둘에 나눠 줌)
  + 0.30 × 나만의 이야기     distinct 문장 수 ÷ 3 (최대 1)
들어가야 할 내용의 기준 항목은 처음 정해지면 세션에 고정한다(must_have_fixed).
라운드가 늘며 기준이 늘어나 글은 그대로인데 coverage가 떨어지는 일을 막기 위해서다.
"""

from __future__ import annotations

import json
import re
from typing import Callable

from .state import Metrics, SessionState

MUST_MIN_DOCS = 3
MIN_SENTENCE_CHARS = 4

W_LENGTH, W_COVERAGE, W_DISTINCT = 0.35, 0.35, 0.30
DISTINCT_GOAL = 3              # '나만의 이야기' 문장이 이만큼 있으면 그 몫은 꽉 참
LENGTH_RATIO = 0.7             # 목표 분량 = 내 블로그 글 평균 글자 수 × 0.7
DEFAULT_LENGTH_TARGET = 1200   # 문체 분석이 없을 때 (공백 제외 글자 수)
MIN_LENGTH_TARGET = 300

SCHEMA_METRICS = {
    "type": "object",
    "properties": {
        "covered": {"type": "array", "items": {"type": "string"}},
        "sentences": {"type": "array", "items": {
            "type": "object",
            "properties": {"index": {"type": "integer"},
                           "label": {"type": "string", "enum": ["distinct", "aspect", "other"]}},
            "required": ["index", "label"],
            "additionalProperties": False,
        }},
    },
    "required": ["covered", "sentences"],
    "additionalProperties": False,
}


def must_have_items(all_aspects: dict, min_docs: int = MUST_MIN_DOCS) -> list:
    """여러 글에 등장한 하위 요소 → 없으면 여러 글에 등장한 측면. 참고 글이 많은 항목부터."""
    items = [(f"{a}/{e}", len(set(ids))) for a, els in all_aspects.items() for e, ids in els.items()]
    items = [x for x in items if x[1] >= min_docs]
    if not items:
        items = [(a, len({i for ids in els.values() for i in ids})) for a, els in all_aspects.items()]
        items = [x for x in items if x[1] >= min_docs]
    return [name for name, _ in sorted(items, key=lambda x: -x[1])]


def fix_must_have(s: SessionState):
    """기준 항목이 아직 없으면 지금 측면으로 정해서 고정한다 (라운드가 끝날 때마다 부른다)."""
    if not s.must_have_fixed:
        s.must_have_fixed = must_have_items(s.all_aspects)


def length_target(profile) -> int:
    """목표 분량: 내 블로그 글 평균 글자 수(공백 제외)의 70%. 문체 분석이 없으면 기본값."""
    try:
        avg = int(profile["features"]["layout"]["metrics"]["avg_post_chars"])
    except (TypeError, KeyError, ValueError):
        avg = 0
    return max(MIN_LENGTH_TARGET, round(avg * LENGTH_RATIO)) if avg else DEFAULT_LENGTH_TARGET


def compute_progress(chars: int, target: int, coverage, distinct_count: int) -> tuple:
    """(진행도, 분량 비율). coverage는 0~100 또는 None(기준 항목 없음)."""
    length = min(1.0, chars / target) if target else 0.0
    distinct = min(1.0, distinct_count / DISTINCT_GOAL)
    if coverage is None:
        progress = (W_LENGTH * length + W_DISTINCT * distinct) / (W_LENGTH + W_DISTINCT)
    else:
        progress = W_LENGTH * length + W_COVERAGE * coverage / 100 + W_DISTINCT * distinct
    return round(min(1.0, progress), 4), round(length, 4)


def keep_progress(prev: Metrics | None, new: Metrics) -> Metrics:
    """글이 줄지 않았는데 진행도가 내려가지 않게 이전 값을 유지한다.

    LLM 판정(나만의 이야기·다룬 항목)이 실행마다 흔들리거나, 필수 항목이 뒤늦게 생겨
    coverage 몫(35%)이 0부터 다시 시작하면, 글을 더 썼는데도 진행도가 떨어질 수 있다.
    사용자가 글을 지워 분량이 줄었을 때만 내려가는 것을 허용한다."""
    if prev is None or new.length_ratio < prev.length_ratio or new.progress >= prev.progress:
        return new
    return new.model_copy(update={"progress": prev.progress})


def split_sentences(text: str) -> list:
    parts = re.split(r"(?<=[.!?。~])\s+|\n+", text)
    return [p.strip() for p in parts if len(p.strip()) >= MIN_SENTENCE_CHARS]


def compute_metrics(s: SessionState, complete_json: Callable, target_chars: int = DEFAULT_LENGTH_TARGET) -> Metrics:
    from .question_loop import _load, fmt_conversation

    sentences = split_sentences(s.article.plain_text())
    must = s.must_have_fixed or must_have_items(s.all_aspects)
    chars = len(re.sub(r"\s", "", s.article.plain_text()))
    if not sentences:
        coverage = 0 if must else None
        progress, length = compute_progress(chars, target_chars, coverage, 0)
        return Metrics(coverage=coverage, distinctiveness=0, must_have=must, missing=must,
                       text_hash=s.article.text_hash(), progress=progress, length_ratio=length,
                       length_target=target_chars)

    user = (
        f"<must_have>\n{json.dumps(must, ensure_ascii=False)}\n</must_have>\n\n"
        f"<common_aspects>\n{json.dumps({a: list(e) for a, e in s.all_aspects.items()}, ensure_ascii=False)}"
        f"\n</common_aspects>\n\n"
        f"<conversation>\n{fmt_conversation(s, for_draft=True)}\n</conversation>\n\n"
        "<sentences>\n" + "\n".join(f"{i}. {t}" for i, t in enumerate(sentences)) + "\n</sentences>"
    )
    result = complete_json("metrics", _load("metrics.md"), user, SCHEMA_METRICS)

    covered = [m for m in must if m in set(result.get("covered", []))]
    labels = {r["index"]: r["label"] for r in result.get("sentences", []) if 0 <= r.get("index", -1) < len(sentences)}
    distinct = sum(1 for i in range(len(sentences)) if labels.get(i) == "distinct")
    coverage = round(100 * len(covered) / len(must)) if must else None
    progress, length = compute_progress(chars, target_chars, coverage, distinct)
    return Metrics(
        coverage=coverage,
        progress=progress, length_ratio=length, length_target=target_chars, distinct_count=distinct,
        distinctiveness=round(100 * distinct / len(sentences)),
        must_have=must, covered=covered, missing=[m for m in must if m not in covered],
        sentence_count=len(sentences), text_hash=s.article.text_hash(),
    )
