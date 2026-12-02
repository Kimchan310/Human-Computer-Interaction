"""
문체 프로필: 사용자 블로그의 최신 글 N개 → 문체 특징 + few-shot 발췌

- 가입할 때와 사용자가 'RE'를 누를 때 백그라운드로 실행한다.
- 공통 DB 전처리(db/crawler/preprocess.py)는 이모지·ㅋㅋ·!! 를 지우는데, 그게 바로 문체라서
  내 글은 보이지 않는 문자만 지우는 가벼운 정리만 한다.
- 문체는 두 갈래로 나눈다.
    voice  (말투): 말투, 끝맺음, 문장 길이, 말맛 기호(ㅋㅋ·!·~), 말버릇
    layout (구조): 문단 나누기, 사진 주기, 이모지·스티커, 해시태그, 내 다른 글 추천, 지도·장소 정보, 소제목, 전개
  각 갈래마다 LLM이 쓴 설명과, 코드로 직접 센 정량 지표(metrics)가 함께 붙는다.
- 내 글은 크롤러의 markers 모드로 가져와서 본문에 [IMG] [MAP: ..] [STICKER] [QUOTE] [LINK: ..] 자리 표시가 남아 있다.
"""

from __future__ import annotations

import re
import statistics
import time
from collections import Counter
from typing import Callable

from . import storage

POSTS_FOR_PROFILE = 10
MAX_EXAMPLES = 5

# 말투 점수: LLM이 1~5점으로 매기는 축 (prompts/style_profile.md 와 이름을 맞춘다)
SCORE_AXES = {
    "formality": "격식 (1 아주 편한 반말 ~ 5 공식적인 합니다체)",
    "emotion": "감정 표현 (1 담담함 ~ 5 감탄·감정이 매우 풍부)",
    "reader_engagement": "독자에게 말 걸기 (1 혼잣말·기록 ~ 5 계속 독자에게 질문·권유)",
    "information_density": "정보 밀도 (1 감상 위주 ~ 5 가격·위치·수치 등 정보 위주)",
    "humor": "유머·장난기 (1 진지함 ~ 5 드립·과장이 많음)",
}

# 갈래별 항목: 키 → (라벨, 종류). 프롬프트·초안·수정 API가 모두 이 표를 따른다.
VOICE_FIELDS = {
    "tone": ("말투", "text"),
    "sentence_endings": ("자주 쓰는 끝맺음", "list"),
    "sentence_length": ("문장 길이와 리듬", "text"),
    "expressions": ("ㅋㅋ·느낌표·물결 같은 말맛 기호", "text"),
    "habits": ("말버릇", "list"),
}
LAYOUT_FIELDS = {
    "paragraphing": ("문단 나누기", "text"),
    "image_rhythm": ("사진 넣는 주기", "text"),
    "emoji": ("이모지·스티커", "text"),
    "hashtags": ("해시태그", "text"),
    "self_promotion": ("내 다른 글 추천", "text"),
    "place_info": ("지도·장소 정보", "text"),
    "subheadings": ("소제목·인용구", "text"),
    "flow": ("글 전개", "text"),
}


def _obj(fields: dict) -> dict:
    return {"type": "object",
            "properties": {k: ({"type": "array", "items": {"type": "string"}} if kind == "list" else {"type": "string"})
                           for k, (_, kind) in fields.items()},
            "required": list(fields), "additionalProperties": False}


SCHEMA_PROFILE = {
    "type": "object",
    "properties": {
        "features": {
            "type": "object",
            "properties": {
                "summary": {"type": "string"},
                "voice": _obj(VOICE_FIELDS),
                "layout": _obj(LAYOUT_FIELDS),
                "scores": {
                    "type": "object",
                    "properties": {k: {
                        "type": "object",
                        "properties": {"score": {"type": "integer"}, "reason": {"type": "string"}},
                        "required": ["score", "reason"],
                        "additionalProperties": False,
                    } for k in SCORE_AXES},
                    "required": list(SCORE_AXES),
                    "additionalProperties": False,
                },
            },
            "required": ["summary", "voice", "layout", "scores"],
            "additionalProperties": False,
        },
        "examples": {"type": "array", "items": {
            "type": "object",
            "properties": {"post_index": {"type": "integer"}, "excerpt": {"type": "string"}},
            "required": ["post_index", "excerpt"],
            "additionalProperties": False,
        }},
    },
    "required": ["features", "examples"],
    "additionalProperties": False,
}


def blog_id_from_url(blog_url: str) -> str:
    m = re.match(r"https?://(?:m\.)?blog\.naver\.com/([A-Za-z0-9_-]+)/?$", blog_url.strip())
    if not m:
        raise ValueError(f"네이버 블로그 메인화면 주소가 아닙니다: {blog_url}")
    return m.group(1)


def light_clean(lines: list[str], title: str) -> str:
    """보이지 않는 문자만 정리. 제목 중복 줄 제거, 빈 줄 3개 이상은 1개로."""
    lines = [l.replace("​", "").rstrip() for l in lines]
    if lines and lines[0].strip() == title.strip():
        lines = lines[1:]
    text = "\n".join(lines).strip()
    return re.sub(r"\n{3,}", "\n\n", text)


def fetch_latest_posts(blog_url: str, n: int = POSTS_FOR_PROFILE, delay: float = 1.0) -> list[dict]:
    """사용자 블로그에서 최신 글 n개를 가져온다. [{log_no, title, body, url, published_at}]
    본문에는 사진·지도 등의 자리 표시([IMG] 등)가 들어 있다."""
    import requests

    from db.crawler.collect_urls import latest_urls
    from db.crawler.crawl_posts import crawl

    blog_id = blog_id_from_url(blog_url)
    session = requests.Session()
    posts = []
    for url in latest_urls(blog_id, n, session):
        try:
            log_no, d = crawl(url, session, markers=True)
        except Exception as e:                       # 글 하나 실패해도 나머지는 계속
            print(f"[style_profile] 글 가져오기 실패 {url}: {e}")
            continue
        body = light_clean(d["body"], d["title"])
        if body:
            posts.append({"log_no": log_no, "title": d["title"], "body": body,
                          "url": d["url"], "published_at": d["published_at"]})
        time.sleep(delay)
    return posts


# ---------------------------------------------------------------- 자리 표시
_MARKER_LINE = re.compile(r"^\[(IMG(?: x(\d+))?|STICKER|MAP|LINK|QUOTE|LINE|VIDEO|[A-Z]+)(?::[^\]]*)?\]")
_INLINE_LINK = re.compile(r"\s*\[LINK: [^\]]*\]")
_HASHTAG = re.compile(r"(?<![\w&])#[^\s#]+")


def _marker(line: str) -> str | None:
    """자리 표시 줄이면 종류(IMG, MAP, ...)를, 아니면 None."""
    m = _MARKER_LINE.match(line.strip())
    return m.group(1).split(" ")[0] if m else None


def _img_count(line: str) -> int:
    m = re.match(r"^\[IMG(?: x(\d+))?\]", line.strip())
    return (int(m.group(1)) if m.group(1) else 1) if m else 0


def strip_markers(text: str) -> str:
    """자리 표시를 지운 순수한 글. 말투 지표와 few-shot 발췌에 쓴다. ([QUOTE] 는 글만 남긴다)"""
    out = []
    for line in text.split("\n"):
        kind = _marker(line)
        if kind == "QUOTE":
            out.append(line.strip()[len("[QUOTE]"):].strip())
        elif kind is None:
            out.append(_INLINE_LINK.sub("", line))
    return re.sub(r"\n{3,}", "\n\n", "\n".join(out)).strip()


_MARKER_WORDS = [
    (re.compile(r"\[IMG x(\d+)\]"), r"사진 \1장 묶음"),
    (re.compile(r"\[IMG\]"), "사진"),
    (re.compile(r"\[MAP(?::\s*([^\]]*))?\]"), "지도"),
    (re.compile(r"\[LINK(?::[^\]]*)?\]"), "링크"),
    (re.compile(r"\[STICKER\]"), "스티커"),
    (re.compile(r"\[QUOTE\]"), "인용구"),
    (re.compile(r"\[VIDEO\]"), "동영상"),
    (re.compile(r"\[LINE\]"), "구분선"),
]


def unmark(value):
    """LLM이 설명에 자리 표시를 그대로 옮겨 적었을 때 말로 바꾼다. (초안에 [IMG]가 새어 나가지 않게)"""
    if isinstance(value, list):
        return [unmark(v) for v in value]
    if not isinstance(value, str):
        return value
    for pattern, word in _MARKER_WORDS:
        value = pattern.sub(word, value)
    return value


# ---------------------------------------------------------------- 정량 지표 (코드로 직접 센다)
_EMOJI = re.compile("[\U0001F000-\U0001FAFF☀-➿⭐❤️]")
_LAUGH = re.compile(r"[ㅋㅎ]{2,}")
_SENT_SPLIT = re.compile(r"(?<=[.!?~…])\s+")
_TRAIL = re.compile(r"[^가-힣A-Za-z0-9]+$")          # 기호·이모지·자모(ㅋㅎㅠ)·이모티콘

ENDING_STYLES = ("합니다체", "해요체", "한다체", "반말", "음슴체", "기타")


def _ending_style(core: str) -> str:
    if core.endswith(("니다", "니까", "십시오")):
        return "합니다체"
    if core.endswith(("요", "죠")):
        return "해요체"
    if core.endswith(("함", "음", "임", "됨", "슴", "듯")):
        return "음슴체"
    if core.endswith("다"):
        return "한다체"
    if core.endswith(("어", "아", "지", "야", "네", "냐", "게", "걸", "군", "자")):
        return "반말"
    return "기타"


def _core(s: str) -> str:
    """끝에 붙은 기호·이모지·ㅋㅋ·이모티콘을 뗀 문장 본체."""
    return _TRAIL.sub("", _EMOJI.sub("", s)).strip()


def _sentences(text: str) -> list[str]:
    """문장 핵심 목록. 네이버 글은 문장 중간에서 줄을 바꾸는 일이 많아서,
    끝맺음(요·다·함…)이나 문장 부호·이모지로 끝나는 줄까지를 한 문장으로 잇는다.
    이모지·ㅋㅋ만 있는 줄과 해시태그는 문장으로 안 센다."""
    cores, buf = [], []

    def flush():
        core = _core(" ".join(buf))
        if len(core) >= 2:
            cores.append(core)
        buf.clear()

    for line in text.split("\n"):
        line = _HASHTAG.sub("", line).strip()
        if not line:
            flush()
            continue
        for piece in _SENT_SPLIT.split(line):
            piece = piece.strip()
            if not piece:
                continue
            buf.append(piece)
            core = _core(piece)
            closed = (core != piece and not piece.endswith((",", "(", ":"))) or _ending_style(core) != "기타"
            if closed or len(buf) >= 4:
                flush()
    flush()
    return cores


def _chars(text: str) -> int:
    return len(re.sub(r"\s", "", text))


def _per_1k(count: int, chars: int) -> float:
    return round(count * 1000 / chars, 1) if chars else 0.0


def _mean(xs: list, nd: int = 1) -> float:
    return round(statistics.mean(xs), nd) if xs else 0.0


def _ratio(n: int, total: int) -> float:
    return round(n / total, 2) if total else 0.0


def voice_metrics(posts: list[dict]) -> dict:
    """말투 지표: 문장 길이, 끝맺음, 말맛 기호."""
    text = "\n\n".join(strip_markers(p["body"]) for p in posts if p.get("body"))
    chars = _chars(text)
    cores = _sentences(text)
    lengths = [len(c) for c in cores]
    styles = Counter(_ending_style(c) for c in cores)
    endings = Counter(c[-2:] for c in cores)
    n = len(cores) or 1
    return {
        "sentence_count": len(cores),
        "avg_sentence_chars": _mean(lengths),
        "median_sentence_chars": statistics.median(lengths) if lengths else 0,
        "short_sentence_ratio": _ratio(sum(l < 20 for l in lengths), n),   # 20자 미만
        "long_sentence_ratio": _ratio(sum(l >= 60 for l in lengths), n),   # 60자 이상
        "per_1k_chars": {
            "laugh": _per_1k(len(_LAUGH.findall(text)), chars),            # ㅋㅋ·ㅎㅎ 묶음 수
            "exclamation": _per_1k(text.count("!"), chars),
            "question": _per_1k(text.count("?"), chars),
            "tilde": _per_1k(text.count("~"), chars),
            "ellipsis": _per_1k(len(re.findall(r"\.{2,}|…", text)), chars),
            "crying": _per_1k(len(re.findall(r"[ㅠㅜ]{2,}", text)), chars),
        },
        "ending_style_ratio": {k: _ratio(styles[k], n) for k in ENDING_STYLES if styles[k]},
        "top_endings": [{"ending": e, "ratio": _ratio(c, n)} for e, c in endings.most_common(8)],
    }


def _post_layout(body: str, blog_id: str) -> dict:
    """글 하나의 구조를 센다."""
    lines = body.split("\n")
    nonempty = [l for l in lines if l.strip()]
    total = len(nonempty) or 1

    # 문단: 빈 줄·자리 표시·해시태그 줄로 끊기는 글 줄 묶음
    paragraphs, cur = [], []
    for l in lines + [""]:
        is_text = l.strip() and _marker(l) is None and not _HASHTAG.sub("", l).strip() == ""
        if is_text:
            cur.append(_INLINE_LINK.sub("", l))
        elif cur:
            paragraphs.append(cur)
            cur = []

    # 사진: 묶음 크기와, 사진 사이에 들어간 문장 수
    image_blocks, gaps, sent_since = [], [], None
    for l in lines:
        k = _img_count(l)
        if k:
            if image_blocks and image_blocks[-1][1] == "open":
                image_blocks[-1][0] += k                 # 줄바꿈 없이 연달아 붙은 사진은 한 묶음
            else:
                if sent_since is not None:
                    gaps.append(sent_since)
                image_blocks.append([k, "open"])
            sent_since = 0
        elif l.strip():
            if image_blocks:
                image_blocks[-1][1] = "closed"
            if sent_since is not None and _marker(l) is None:
                sent_since += len(_sentences(_INLINE_LINK.sub("", l)))
    first = next((_marker(l) or "TEXT" for l in nonempty if _marker(l) != "STICKER"), "TEXT")

    hashtag_lines = [i for i, l in enumerate(nonempty) if _HASHTAG.search(l) and _marker(l) is None]
    hashtags = [t for i in hashtag_lines for t in _HASHTAG.findall(nonempty[i])]
    maps = [i for i, l in enumerate(nonempty) if _marker(l) == "MAP"]
    links = re.findall(r"https?://[^\s\]|]+", body)
    own = [u for u in links if re.search(rf"blog\.naver\.com/(?:{re.escape(blog_id)}/|PostView\.naver\?blogId={re.escape(blog_id)})", u)] if blog_id else []
    text = strip_markers(body)

    return {
        "chars": _chars(text),
        "paragraphs": [(len(p), len(_sentences("\n".join(p)))) for p in paragraphs],
        "images": sum(b[0] for b in image_blocks),
        "image_blocks": [b[0] for b in image_blocks],
        "sentences_between_images": gaps,
        "starts_with_image": first == "IMG",
        "emoji": len(_EMOJI.findall(text)),
        "stickers": sum(_marker(l) == "STICKER" for l in nonempty),
        "hashtags": len(hashtags),
        "hashtags_at_end": bool(hashtag_lines) and min(hashtag_lines) >= total * 0.8,
        "maps": len(maps),
        "map_position": (maps[0] / total) if maps else None,
        "own_links": len(own),
        "other_links": len(links) - len(own),
        "quotes": sum(_marker(l) == "QUOTE" for l in nonempty),
    }


def layout_metrics(posts: list[dict]) -> dict:
    """구조 지표: 문단, 사진 주기, 이모지·스티커, 해시태그, 내 글 추천, 지도, 소제목."""
    per = []
    for p in posts:
        if not p.get("body"):
            continue
        m = re.search(r"blog\.naver\.com/([A-Za-z0-9_-]+)", p.get("url", ""))
        per.append(_post_layout(p["body"], m.group(1) if m else ""))
    n = len(per)
    paras = [x for d in per for x in d["paragraphs"]]
    with_img = [d for d in per if d["images"]]
    with_tags = [d for d in per if d["hashtags"]]
    with_map = [d for d in per if d["maps"]]
    chars = sum(d["chars"] for d in per)
    return {
        "post_count": n,
        "avg_post_chars": round(chars / n) if n else 0,
        "paragraphs": {
            "avg_per_post": _mean([len(d["paragraphs"]) for d in per]),
            "avg_lines": _mean([l for l, _ in paras]),
            "avg_sentences": _mean([s for _, s in paras]),
            "one_sentence_ratio": _ratio(sum(s <= 1 for _, s in paras), len(paras)),
        },
        "images": {
            "posts_with_images_ratio": _ratio(len(with_img), n),
            "avg_per_post": _mean([d["images"] for d in per]),
            "avg_bundle_size": _mean([b for d in per for b in d["image_blocks"]]),
            "avg_sentences_between": _mean([g for d in per for g in d["sentences_between_images"]]),
            "chars_per_image": round(sum(d["chars"] for d in with_img) / sum(d["images"] for d in with_img))
                               if with_img else 0,
            "starts_with_image_ratio": _ratio(sum(d["starts_with_image"] for d in per), n),
        },
        "emoji": {
            "per_1k_chars": _per_1k(sum(d["emoji"] for d in per), chars),
            "stickers_per_post": _mean([d["stickers"] for d in per]),
        },
        "hashtags": {
            "posts_with_hashtags_ratio": _ratio(len(with_tags), n),
            "avg_count": _mean([d["hashtags"] for d in with_tags]),
            "at_end_ratio": _ratio(sum(d["hashtags_at_end"] for d in with_tags), len(with_tags)),
        },
        "self_promotion": {
            "posts_with_own_links_ratio": _ratio(sum(d["own_links"] > 0 for d in per), n),
            "avg_own_links": _mean([d["own_links"] for d in per]),
            "posts_with_other_links_ratio": _ratio(sum(d["other_links"] > 0 for d in per), n),
        },
        "place_info": {
            "posts_with_map_ratio": _ratio(len(with_map), n),
            "map_position": (_mean([d["map_position"] for d in with_map], 2) if with_map else None),  # 0 맨 위 ~ 1 맨 아래
        },
        "subheadings": {"quotes_per_post": _mean([d["quotes"] for d in per])},
    }


def compute_metrics(posts: list[dict]) -> dict:
    """글에서 문체를 숫자로 센다. LLM 감이 아니라 실제 값이라 초안과 비교할 때 기준이 된다.
    문장 나누기·끝맺음 분류는 규칙 기반이라 근사치다. 사진·지도 등은 크롤러 자리 표시가 있어야 잡힌다."""
    return {"voice": voice_metrics(posts), "layout": layout_metrics(posts)}


def _pct(x) -> str:
    return f"{round((x or 0) * 100)}%"


def voice_metrics_text(m: dict) -> str:
    per = m.get("per_1k_chars", {})
    styles = ", ".join(f"{k} {_pct(v)}" for k, v in m.get("ending_style_ratio", {}).items())
    tops = ", ".join(f'"~{t["ending"]}" {_pct(t["ratio"])}' for t in m.get("top_endings", []))
    return "\n".join([
        f"- 문장 {m.get('sentence_count')}개, 길이 평균 {m.get('avg_sentence_chars')}자 · 중앙값 {m.get('median_sentence_chars')}자, "
        f"20자 미만 {_pct(m.get('short_sentence_ratio'))}, 60자 이상 {_pct(m.get('long_sentence_ratio'))}",
        f"- 1000자당: ㅋㅋ/ㅎㅎ {per.get('laugh')}, 느낌표 {per.get('exclamation')}, 물음표 {per.get('question')}, "
        f"물결 {per.get('tilde')}, 말줄임 {per.get('ellipsis')}, ㅠㅠ {per.get('crying')}",
        f"- 끝맺음 비율(근사): {styles}",
        f"- 자주 나온 끝 두 글자: {tops}",
    ])


def layout_metrics_text(m: dict) -> str:
    pa, im, em = m.get("paragraphs", {}), m.get("images", {}), m.get("emoji", {})
    ht, sp, pl = m.get("hashtags", {}), m.get("self_promotion", {}), m.get("place_info", {})
    pos = pl.get("map_position")
    where = "" if pos is None else (" (주로 글 앞부분)" if pos < 0.33 else " (주로 글 끝부분)" if pos > 0.66 else " (주로 글 중간)")
    return "\n".join([
        f"- 글 {m.get('post_count')}개, 글당 평균 {m.get('avg_post_chars')}자(공백 제외)",
        f"- 문단: 글당 {pa.get('avg_per_post')}개, 문단당 {pa.get('avg_lines')}줄 · {pa.get('avg_sentences')}문장, "
        f"한 문장짜리 문단 {_pct(pa.get('one_sentence_ratio'))}",
        f"- 사진: 사진 있는 글 {_pct(im.get('posts_with_images_ratio'))}, 글당 {im.get('avg_per_post')}장, "
        f"한 번에 {im.get('avg_bundle_size')}장씩, 사진 사이 평균 {im.get('avg_sentences_between')}문장, "
        f"사진 1장당 글 {im.get('chars_per_image')}자, 사진으로 시작하는 글 {_pct(im.get('starts_with_image_ratio'))}",
        f"- 이모지: 1000자당 {em.get('per_1k_chars')}개, 스티커 글당 {em.get('stickers_per_post')}개",
        f"- 해시태그: 쓰는 글 {_pct(ht.get('posts_with_hashtags_ratio'))}, 쓸 때 평균 {ht.get('avg_count')}개, "
        f"글 끝에 모아 둠 {_pct(ht.get('at_end_ratio'))}",
        f"- 내 다른 글 링크: 넣는 글 {_pct(sp.get('posts_with_own_links_ratio'))}, 글당 {sp.get('avg_own_links')}개 "
        f"(다른 사이트 링크 넣는 글 {_pct(sp.get('posts_with_other_links_ratio'))})",
        f"- 지도: 넣는 글 {_pct(pl.get('posts_with_map_ratio'))}{where}",
        f"- 인용구(소제목) 글당 {m.get('subheadings', {}).get('quotes_per_post')}개",
    ])


def _norm(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip()


def extract_profile(posts: list[dict], complete_json: Callable) -> tuple[dict, list[dict]]:
    """코드로 정량 지표를 세고, LLM으로 말투·구조 특징과 점수·발췌를 뽑는다. 원문에 없는 발췌는 버린다."""
    metrics = compute_metrics(posts)
    text = "\n\n".join(f'<post index="{i}">\n제목: {p["title"]}\n{p["body"]}\n</post>'
                       for i, p in enumerate(posts))
    system = _load_prompt()
    user = (f"<posts>\n{text}\n</posts>\n\n"
            f"<metrics_voice>\n{voice_metrics_text(metrics['voice'])}\n</metrics_voice>\n\n"
            f"<metrics_layout>\n{layout_metrics_text(metrics['layout'])}\n</metrics_layout>")
    result = complete_json("style_profile", system, user, SCHEMA_PROFILE)

    examples, seen = [], set()
    for ex in result.get("examples", []):
        i, excerpt = ex.get("post_index"), strip_markers(ex.get("excerpt", ""))
        if not isinstance(i, int) or not 0 <= i < len(posts) or not excerpt:
            continue
        if _norm(excerpt) not in _norm(strip_markers(posts[i]["body"])) or _norm(excerpt) in seen:
            continue                                   # 원문 그대로가 아니면 few-shot으로 쓰지 않음
        seen.add(_norm(excerpt))
        examples.append({"title": posts[i]["title"], "excerpt": excerpt})
        if len(examples) == MAX_EXAMPLES:
            break
    if not examples:                                   # 발췌가 하나도 안 맞으면 글 앞부분으로 대신
        for p in posts[:3]:
            examples.append({"title": p["title"], "excerpt": strip_markers(p["body"]).split("\n\n")[0][:600]})

    f = result["features"]
    scores = {}
    for k in SCORE_AXES:                               # 1~5 밖의 값은 잘라낸다
        v = (f.get("scores") or {}).get(k)
        if isinstance(v, dict) and isinstance(v.get("score"), int):
            scores[k] = {"score": min(5, max(1, v["score"])), "reason": unmark(v.get("reason", ""))}
    features = {
        "summary": unmark(f.get("summary", "")),
        "voice": {**{k: unmark(v) for k, v in f.get("voice", {}).items()},
                  "scores": scores, "metrics": metrics["voice"]},
        "layout": {**{k: unmark(v) for k, v in f.get("layout", {}).items()},
                   "metrics": metrics["layout"]},
    }
    return features, examples


def split_features(features: dict | None) -> tuple[dict, dict]:
    """(voice, layout). 예전(갈래 없이 한 층) 프로필도 읽는다."""
    f = features or {}
    if "voice" in f or "layout" in f:
        return f.get("voice") or {}, f.get("layout") or {}
    voice = {k: f[k] for k in ("tone", "sentence_endings", "sentence_length", "habits") if k in f}
    if f.get("emoji_and_symbols"):
        voice["expressions"] = f["emoji_and_symbols"]
    layout = {k: v for k, v in (("paragraphing", f.get("formatting")), ("flow", f.get("structure"))) if v}
    return voice, layout


def _load_prompt() -> str:
    from .question_loop import _load
    return _load("style_profile.md")


def build_profile(user: dict, profile_id: int, complete_json: Callable,
                  fetch_posts: Callable[[str], list[dict]] = fetch_latest_posts):
    """백그라운드 작업: 글 가져오기 → 개인 DB 저장 → 프로필 생성. 실패하면 failed로 기록."""
    try:
        posts = fetch_posts(user["blog_url"])
        if not posts:
            raise RuntimeError("블로그에서 글을 가져오지 못했어요. 블로그 주소와 공개 설정을 확인해 주세요.")
        storage.save_user_posts(user["id"], posts)
        features, examples = extract_profile(posts, complete_json)
        storage.finish_profile(profile_id, features, examples, len(posts))
    except Exception as e:
        storage.fail_profile(profile_id, str(e))
