"""
홈 분석 대시보드 데이터 만들기 (저장소 루트의 분석 팀 zip → frontend/src/pages/home/insightData.json).

  python frontend/scripts/build_insight_data.py

- 유형 분석: '유형분석 웹팀_전달.zip'의 where_what_labels.json (블로그 음식 글 1,967편, 제목 기준 분류)
- 키워드 분석 · 생명주기: '웹팀_전달_트렌드 생명주기.zip'의 비교분석_웹용.json
화면에는 집계 숫자만 쓴다. 블로거 ID · 글 제목 · 주소는 결과 파일에 넣지 않는다.
분석 팀이 zip을 새로 올리면 이 스크립트를 다시 돌리면 된다.
"""
import collections
import json
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "frontend/src/pages/home/insightData.json"



# 생명주기에 보여 줄 키워드 (쇼핑 데이터가 있는 9개만. 나머지는 막대까지 모두 뺀다)
LIFECYCLE_KEYWORDS = {"두바이쫀득쿠키", "창억떡", "볶음너구리", "촉촉한황치즈칩", "불닭볶음탕면",
                      "바위굴", "단백질바", "초코바게트", "미니마카롱"}

def read_zip_json(zip_name: str, suffix: str):
    with zipfile.ZipFile(ROOT / zip_name) as z:
        for info in z.infolist():
            if info.filename.endswith(suffix):
                return json.loads(z.read(info).decode("utf-8"))
    raise FileNotFoundError(f"{zip_name} 안에 {suffix}가 없어요")


def types():
    labels = read_zip_json("유형분석 웹팀_전달.zip", "where_what_labels.json")
    where = collections.Counter(x["where"] for x in labels)
    what = collections.Counter(w for x in labels for w in x["what"])
    rows = lambda c: [{"name": k, "count": v} for k, v in c.most_common()]
    return {
        "posts": len(labels),
        "bloggers": len({x["blog_id"] for x in labels}),
        "where": rows(where),
        "what": rows(what),
    }


def trends():
    d = read_zip_json("웹팀_전달_트렌드 생명주기.zip", "비교분석_웹용.json")
    months = sorted({m["월"] for m in d["monthly"]})
    by_kw = collections.defaultdict(dict)
    for m in d["monthly"]:
        by_kw[m["키워드"]][m["월"]] = m
    keywords = []
    for k in d["keywords"]:
        if k["데이터_보유"] != "Y":
            continue  # 블로그·검색 데이터가 모두 있는 키워드만
        rows = by_kw[k["키워드"]]
        keywords.append({
            "name": k["키워드"],
            "recommended": k["추세_해석_권장"] == "Y",
            "blogPosts": k["블로그_전체_언급글"],
            "definition": k["블로그_정의"],
            "blog": [rows.get(m, {}).get("언급_비율_%") for m in months],
            "bloggers": [rows.get(m, {}).get("언급_블로거수") for m in months],
            "search": [rows.get(m, {}).get("검색_지수_월평균") for m in months],
            "partial": ["부분" in (rows.get(m, {}).get("관측상태") or "") for m in months],
        })
    keywords.sort(key=lambda k: (not k["recommended"], -k["blogPosts"]))
    life = [{
        "name": x["키워드"],
        "start": x["시작"], "peak": x["정점"], "end": x["종료"],
        "weeks": x["지속_주"], "ongoing": x["진행중"], "leftCut": x["좌측잘림"],
    } for x in d["shopping_lifecycle_20pct"] if x["키워드"] in LIFECYCLE_KEYWORDS]
    life.sort(key=lambda x: x["start"])
    # 완결 = 진행 중도 아니고 시작이 데이터 경계에서 잘리지도 않은 키워드 (지속 기간을 정확히 알 수 있는 것만)
    finished = [x for x in life if not x["ongoing"] and not x["leftCut"]]
    longest = max(finished, key=lambda x: x["weeks"])
    shortest = min(finished, key=lambda x: x["weeks"])
    avg = round(sum(x["weeks"] for x in finished) / len(finished), 1)
    return {
        "periods": {"blog": d["meta"]["기간"]["블로그"], "search": d["meta"]["기간"]["검색"]},
        "months": months,
        "keywords": keywords,
        "lifecycle": {
            "items": life,
            "range": ["2025-11-03", "2026-11-23"],
            "finished": {"n": len(finished), "avg": avg, "longest": [longest["name"], longest["weeks"]], "shortest": [shortest["name"], shortest["weeks"]]},
            "ongoing": sum(x["ongoing"] for x in life),
            "leftCut": sum(x["leftCut"] for x in life),
        },
    }


if __name__ == "__main__":
    data = {"types": types(), **trends()}
    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"→ {OUT.relative_to(ROOT)} ({OUT.stat().st_size // 1024} KB)")
