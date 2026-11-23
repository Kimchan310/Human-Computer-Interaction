"""1차 전처리: 여러 JSON/JSONL을 합치고, 불필요한 공백·빈 문자열을 정리한다.

원칙
- 원본 파일은 읽기만 한다 (수정/삭제 없음). 결과는 별도 폴더에 저장한다.
- 지우는 것: 불필요한 공백, 보이지 않는 문자, 이모지(개수는 세지 않음),
  body 안에서 title과 똑같은 줄(크롤러가 넣은 제목 중복).
- 빈 줄: 여러 개 이어지면 1개만 남겨 문단 구분으로 쓰고, 앞뒤 빈 줄은 지운다.
- 따옴표(" ' “ ” ‘ ’)는 지우지 않는다. (--remove-quotes 로 지울 수 있음)
- 그 외 글자(쉼표 등 문장부호, 해시태그, 주소 줄, 말투, 문단 순서)는 바꾸지 않는다.
- 없는 값을 만들어 채우지 않는다. 결측/이상은 보고서에만 기록한다.
- 이번 단계에서 하지 않는 것: UI 문구 제거, 해시태그 분리, 날짜 변환, 분류 태깅.

사용법
    python preprocess.py all_posts.jsonl                      # 파일 하나
    python preprocess.py raw_dir/ a.jsonl b.json              # 폴더+파일 여러 개
    python preprocess.py all_posts.jsonl --blank-mode remove  # 빈 줄을 전부 삭제
출력 (기본)
    processed/cleaned_posts.jsonl
    reports/preprocessing_report.csv
"""
import argparse
import csv
import json
import re
import sys
from pathlib import Path

REQUIRED = ("blog_id", "log_no", "title", "published_at", "url", "body")
ISO_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$")
URL_LOGNO_RE = re.compile(r"(?:logNo=|/)(\d{9,})")

# 보이지 않는 문자: 폭 없는 문자는 삭제, 특수 공백은 일반 공백으로
ZERO_WIDTH = "​‌‍⁠﻿"
SPECIAL_SPACES = "     　"
CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
SPACE_RUN_RE = re.compile(r"[ \t]{2,}")

# 따옴표: " ' 와 둥근 따옴표 “ ” ‘ ’  (쉼표 등 다른 문장부호는 건드리지 않는다)
QUOTE_RE = re.compile("[\"'“”‘’]")
# 이모지/그림 기호: 이모티콘 블록, 기타 기호(★♥✨ 등), 딩뱃, 키캡, 변형 선택자
EMOJI_RE = re.compile("[\U0001F000-\U0001FAFF☀-➿⬀-⯿⌀-⏿︎️⃣]")
REMOVE = {"quotes": False, "emoji": True}   # main()에서 옵션으로 바뀜 (따옴표는 기본 보존)


# ---------- 읽기 ----------
def iter_files(inputs):
    for p in map(Path, inputs):
        if p.is_dir():
            yield from sorted(f for f in p.rglob("*") if f.suffix.lower() in (".json", ".jsonl"))
        elif p.exists():
            yield p
        else:
            print(f"[경고] 없는 경로: {p}", file=sys.stderr)


def load_records(path: Path):
    """파일 하나에서 (레코드, 원본위치) 를 낸다. 깨진 줄은 건너뛰고 위치를 알린다."""
    text = path.read_text(encoding="utf-8-sig")
    if path.suffix.lower() == ".jsonl":
        for i, line in enumerate(text.splitlines(), 1):
            if not line.strip():
                continue
            try:
                yield json.loads(line), f"{path.name}:{i}"
            except json.JSONDecodeError as e:
                print(f"[경고] JSON 오류 {path.name}:{i} ({e})", file=sys.stderr)
        return
    try:
        obj = json.loads(text)
    except json.JSONDecodeError as e:
        print(f"[경고] JSON 오류 {path.name} ({e})", file=sys.stderr)
        return
    for k, rec in enumerate(obj if isinstance(obj, list) else [obj]):
        yield rec, f"{path.name}#{k}"


# ---------- 정제 ----------
def clean_line(line: str):
    """한 줄의 공백만 정리. (정제된 줄, 바뀐 항목 집합)"""
    changed = set()
    s = line
    if any(c in s for c in ZERO_WIDTH):
        s = s.translate({ord(c): None for c in ZERO_WIDTH})
        changed.add("zero_width")
    if any(c in s for c in SPECIAL_SPACES):
        s = s.translate({ord(c): " " for c in SPECIAL_SPACES})
        changed.add("special_space")
    if CTRL_RE.search(s):
        s = CTRL_RE.sub("", s)
        changed.add("control_char")
    if REMOVE["quotes"] and QUOTE_RE.search(s):
        s = QUOTE_RE.sub("", s)
        changed.add("quote")
    if REMOVE["emoji"] and EMOJI_RE.search(s):
        s = EMOJI_RE.sub(" ", s)            # 공백으로 바꿔서 "진해요😊정말"이 "진해요정말"로 붙지 않게
        changed.add("emoji")
    if SPACE_RUN_RE.search(s):
        s = SPACE_RUN_RE.sub(" ", s)
        changed.add("multi_space")
    stripped = s.strip()
    if stripped != s:
        changed.add("edge_space")
    return stripped, changed


def to_lines(body):
    """body(리스트 또는 문자열) -> 줄 리스트"""
    if isinstance(body, str):
        return body.splitlines()
    if isinstance(body, list):
        return ["" if x is None else str(x) for x in body]
    return []


def clean_body(body, blank_mode: str, title: str = ""):
    """body -> (정제된 리스트, 통계 dict, 제목과 같아서 지운 원본 줄 리스트)"""
    lines = to_lines(body)
    title_clean = clean_line(title)[0] if title else ""

    stats = {"lines_before": len(lines), "empty_before": sum(1 for x in lines if not x.strip()),
             "fixed": {}}
    cleaned, removed_title = [], []
    for ln in lines:
        c, ch = clean_line(ln)
        if title_clean and c == title_clean:          # body 안의 제목 중복 줄 삭제
            removed_title.append(ln)
            stats["fixed"]["title_dup"] = stats["fixed"].get("title_dup", 0) + 1
            continue
        for k in ch:
            stats["fixed"][k] = stats["fixed"].get(k, 0) + 1
        cleaned.append(c)

    if blank_mode == "remove":              # 빈 줄 전부 삭제
        out = [x for x in cleaned if x]
    else:                                    # collapse: 연속 빈 줄은 1개로, 앞뒤 빈 줄은 삭제
        out = []
        for x in cleaned:
            if x == "" and (not out or out[-1] == ""):
                continue
            out.append(x)
        while out and out[-1] == "":
            out.pop()

    stats["lines_after"] = len(out)
    stats["empty_after"] = sum(1 for x in out if x == "")
    return out, stats, removed_title


def squash(text_or_lines) -> str:
    """공백 종류를 전부 제거한 문자열 (내용 보존 검증용)."""
    s = "\n".join(text_or_lines) if isinstance(text_or_lines, list) else str(text_or_lines)
    s = s.translate({ord(c): None for c in ZERO_WIDTH})
    if REMOVE["quotes"]:        # 제거하기로 한 문자는 비교에서도 뺀다
        s = QUOTE_RE.sub("", s)
    if REMOVE["emoji"]:
        s = EMOJI_RE.sub("", s)
    return re.sub(r"\s+", "", s)


# ---------- 정규화/검증 ----------
def log_no_of(rec):
    v = str(rec.get("log_no") or "").strip()
    if v:
        return v
    m = URL_LOGNO_RE.search(str(rec.get("url") or ""))
    return m.group(1) if m else ""


def check_record(rec, log_no):
    """결측/이상 플래그 (값은 만들지 않는다)."""
    flags = []
    for k in REQUIRED:
        if k == "log_no":                    # 크롤러 JSON에는 log_no 필드가 없고 url에서 얻으므로 따로 확인
            continue
        if k not in rec:
            flags.append(f"필드없음:{k}")
        elif k != "body" and not str(rec[k] or "").strip():
            flags.append(f"빈값:{k}")
    if not log_no:
        flags.append("log_no를 찾을 수 없음")
    pub = str(rec.get("published_at") or "").strip()
    if pub and not ISO_RE.match(pub):
        flags.append("날짜형식이상")
    return flags


def process(inputs, blank_mode, skip=frozenset()):
    seen = {}           # (blog_id, log_no) -> 최종 레코드 인덱스
    cleaned_rows, report = [], []
    n_read = 0
    for path in iter_files(inputs):
        if path.resolve() in skip:           # 이전 실행 결과 파일은 다시 읽지 않음
            continue
        for rec, where in load_records(path):
            n_read += 1
            if not isinstance(rec, dict):
                report.append({"source": where, "status": "제외", "flags": "레코드가 객체가 아님"})
                continue
            blog_id = str(rec.get("blog_id") or "").strip()
            log_no = log_no_of(rec)
            flags = check_record(rec, log_no)
            row = {"blog_id": blog_id, "log_no": log_no, "source": where}

            title = str(rec.get("title") or "").strip()
            key = (blog_id, log_no)
            if blog_id and log_no and key in seen:
                prev = cleaned_rows[seen[key]]
                same = squash(prev["body"]) == squash(clean_body(rec.get("body"), blank_mode, title)[0])
                row.update(status="중복제거", flags="; ".join(flags + [
                    "내용 동일" if same else "내용 다름(첫 번째 유지, 확인 필요)"]))
                report.append(row)
                continue

            raw_lines = to_lines(rec.get("body"))
            body, st, removed_title = clean_body(raw_lines, blank_mode, title)
            # 검증: 지우기로 한 것(공백·이모지·제목 중복 줄) 외에 글자가 바뀌지 않았는지
            kept_raw = list(raw_lines)
            for ln in removed_title:
                kept_raw.remove(ln)
            preserved = squash(kept_raw) == squash(body)
            if not preserved:
                flags.append("내용 변경됨(검증 실패)")
            if not body:
                flags.append("본문 비어 있음")

            out = {k: rec[k] for k in rec if k not in ("body", "log_no")}
            out.update({"blog_id": blog_id, "log_no": log_no,
                        "title": title,
                        "published_at": str(rec.get("published_at") or "").strip(),
                        "url": str(rec.get("url") or "").strip(), "body": body})
            # 키 순서 고정
            out = {k: out[k] for k in ("blog_id", "log_no", "title", "published_at", "url")} | \
                  {k: v for k, v in out.items() if k not in REQUIRED} | {"body": body}

            if blog_id and log_no:
                seen[key] = len(cleaned_rows)
            cleaned_rows.append(out)
            row.update(
                status="정상" if not flags else "확인필요",
                lines_before=st["lines_before"], lines_after=st["lines_after"],
                empty_before=st["empty_before"], empty_after=st["empty_after"],
                chars_before=len("\n".join(raw_lines)),
                chars_after=len("\n".join(body)),
                removed_title_lines=st["fixed"].get("title_dup", 0),
                fixed_zero_width=st["fixed"].get("zero_width", 0),
                fixed_special_space=st["fixed"].get("special_space", 0),
                fixed_control_char=st["fixed"].get("control_char", 0),
                fixed_quote=st["fixed"].get("quote", 0),
                fixed_emoji=st["fixed"].get("emoji", 0),
                fixed_multi_space=st["fixed"].get("multi_space", 0),
                fixed_edge_space=st["fixed"].get("edge_space", 0),
                content_preserved="Y" if preserved else "N",
                flags="; ".join(flags))
            report.append(row)
    return cleaned_rows, report, n_read


COLUMNS = ["blog_id", "log_no", "source", "status", "lines_before", "lines_after",
           "empty_before", "empty_after", "chars_before", "chars_after", "removed_title_lines",
           "fixed_zero_width", "fixed_special_space", "fixed_control_char",
           "fixed_quote", "fixed_emoji", "fixed_multi_space", "fixed_edge_space", "content_preserved", "flags"]


def main():
    ap = argparse.ArgumentParser(description="1차 전처리(공백/빈 문자열 정리)")
    ap.add_argument("inputs", nargs="+", help="JSON/JSONL 파일 또는 폴더")
    ap.add_argument("--out", default="processed/cleaned_.jsonl")
    ap.add_argument("--report", default="reports/preprocessing_.csv")
    ap.add_argument("--blank-mode", choices=["collapse", "remove"], default="collapse",
                    help="collapse: 연속 빈 줄을 1개로(문단 구분 유지, 기본) / remove: 빈 줄 전부 삭제")
    ap.add_argument("--remove-quotes", action="store_true", help="따옴표를 지운다 (기본: 보존)")
    ap.add_argument("--keep-emoji", action="store_true", help="이모지를 지우지 않는다")
    a = ap.parse_args()
    REMOVE["quotes"] = a.remove_quotes
    REMOVE["emoji"] = not a.keep_emoji

    out_p, rep_p = Path(a.out), Path(a.report)
    for p in (out_p, rep_p):
        for src in a.inputs:                       # 원본을 덮어쓰지 않도록 보
            if p.resolve() == Path(src).resolve():
                sys.exit(f"출력 경로가 입력과 같습니다: {p}")
        p.parent.mkdir(parents=True, exist_ok=True)

    rows, report, n_read = process(a.inputs, a.blank_mode, {out_p.resolve(), rep_p.resolve()})
    rows.sort(key=lambda r: (r["blog_id"], r["published_at"], r["log_no"]))

    with out_p.open("w", encoding="utf-8", newline="\n") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    with rep_p.open("w", encoding="utf-8-sig", newline="") as f:   # utf-8-sig: 엑셀에서 한글 안 깨짐
        w = csv.DictWriter(f, fieldnames=COLUMNS, extrasaction="ignore")
        w.writeheader()
        w.writerows(report)

    n_dup = sum(1 for r in report if r.get("status") == "중복제거")
    n_chk = sum(1 for r in report if r.get("status") == "확인필요")
    n_bad = sum(1 for r in report if r.get("content_preserved") == "N")
    print(f"읽음 {n_read}개 → 저장 {len(rows)}개 (중복 제거 {n_dup}, 확인 필요 {n_chk}, 내용 변경 {n_bad})")
    print(f"결과: {out_p}\n보고서: {rep_p}")


if __name__ == "__main__":
    main()
