"""
트렌드 지속 기간 분석 v2 (NAVER API HUB 검색어 트렌드)

v1에서 달라진 점
  - 키워드를 '묶음(최대 5개) 호출'로도 조회해서 모든 키워드를 하나의 공통 눈금(규모)에 올림.
    겹치는 키워드를 다리로 삼아 호출 간 '환율'을 구하고, 겹침이 여러 개면 최소제곱으로 한 번에 풀이.
  - 지속 기간(모양)은 v1처럼 '단독 호출' 데이터로 계산 -> 키워드 하나가 그래프를 독점해 해상도가 가장 좋음.
  - 키워드별 규모(peak_scale), 규모 구간(소/중/대), 규모 가중 평균, 규모 구간별 평균을 추가.
  - 선택 옵션 --floor: 공통 눈금 기준 '최소 화제 수준'을 주면 작은 키워드의 잔물결이 10% 선에 걸리는 문제를 막음.

흐름
  0) 키워드마다 단독 호출(주간)                      -> 모양(지속 기간)
  1) 묶음 1라운드: 5개씩, 직전 묶음의 중간 크기 키워드를 다리로 이어 붙임
  2) 묶음 2라운드: 1라운드로 구한 대략적 크기 순으로 정렬해 2개씩 겹치게 5개 묶음 (비슷한 크기끼리 묶여 해상도 향상)
  3) 모든 묶음 호출을 한꺼번에 최소제곱으로 풀어 키워드별 공통 눈금 규모(peak_scale)를 구함
     * peak_scale: 가장 큰 키워드의 원본 정점 = 100 으로 맞춘, 각 키워드의 원본 정점 크기
  4) 단독 호출 시계열을 스무딩 -> 정점에서 좌우로 걸어 기준선별 지속 기간 계산 (v1과 동일, 하한 옵션만 추가)

준비
  pip install pandas requests numpy
  PowerShell:
    $env:NAVER_CLIENT_ID="..."
    $env:NAVER_CLIENT_SECRET="..."

키워드 파일(keywords.txt) - 한 줄에 하나
  두쫀쿠
  한정선=한정선 도시락,한정선 세트      # "대표어=별칭1,별칭2"

실행 예
  python trend_lifecycle_v2.py keywords.txt --start 2025-01-06
  python trend_lifecycle_v2.py keywords.txt --floor 2     # 공통 눈금 2 미만은 '화제 아님'으로 취급
  python trend_lifecycle_v2.py keywords.txt --no-scale    # v1처럼 단독 호출만
  python trend_lifecycle_v2.py --demo                     # API 없이 합성 데이터로 동작 확인(참값 비교 포함)
"""

import argparse
import hashlib
import json
import os
import sys
import time
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd
import requests

API_URL = "https://naverapihub.apigw.ntruss.com/search-trend/v1/search"
CACHE_DIR = Path(".cache_trend")
THRESHOLDS = (10, 20, 50)  # 정점 대비 %, 기준선
MAX_GROUPS = 5             # API는 한 번에 최대 5개 그룹
LOW_RES_PEAK = 5.0         # 묶음 호출에서 한 번도 이 값(0~100)을 못 넘은 키워드는 규모 해상도 낮음


# ================================================================ 1) 데이터 수집
def last_completed_sunday(today: date | None = None) -> date:
    """진행 중인 주는 값이 덜 쌓여 '가짜 하락'이 생김 -> 마지막으로 끝난 일요일까지만 조회."""
    today = today or date.today()
    return today - timedelta(days=today.weekday() + 1)


def to_weekly_series(data: list[dict]) -> pd.Series:
    """[{period, ratio}] -> 월요일 기준 7일 간격 시리즈. 응답에서 빠진 주는 0으로 채움."""
    if not data:
        return pd.Series(dtype=float)
    s = pd.Series({pd.Timestamp(d["period"]): float(d["ratio"]) for d in data}).sort_index()
    s.index = s.index - pd.to_timedelta(s.index.weekday, unit="D")  # 그 주의 월요일로 정렬
    s = s[~s.index.duplicated(keep="last")]
    full = pd.date_range(s.index.min(), s.index.max(), freq="7D")
    return s.reindex(full).fillna(0.0)


def align(series_map: dict[str, pd.Series]) -> dict[str, pd.Series]:
    """한 번의 호출 안에 있는 그룹들을 같은 주 격자에 맞춤(없는 주는 0)."""
    non_empty = [s for s in series_map.values() if len(s)]
    if not non_empty:
        return series_map
    grid = pd.date_range(min(s.index.min() for s in non_empty),
                         max(s.index.max() for s in non_empty), freq="7D")
    return {k: (s.reindex(grid).fillna(0.0) if len(s) else pd.Series(0.0, index=grid))
            for k, s in series_map.items()}


def fetch_groups(groups: list[tuple[str, list[str]]], start: str, end: str,
                 client_id: str, client_secret: str, use_cache: bool = True) -> dict[str, pd.Series]:
    """그룹 1~5개를 한 번에 호출. 반환: {그룹이름: 주간 ratio 시리즈}."""
    body = {
        "startDate": start,
        "endDate": end,
        "timeUnit": "week",
        "keywordGroups": [{"groupName": n, "keywords": k} for n, k in groups],
    }
    key = hashlib.md5(json.dumps(body, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    cache_file = CACHE_DIR / f"{key}.json"

    if use_cache and cache_file.exists():  # 호출 한도 절약
        payload = json.loads(cache_file.read_text(encoding="utf-8"))
    else:
        headers = {
            "X-NCP-APIGW-API-KEY-ID": client_id,
            "X-NCP-APIGW-API-KEY": client_secret,
            "Content-Type": "application/json",
        }
        names = ", ".join(n for n, _ in groups)
        payload = None
        for attempt in range(4):
            r = requests.post(API_URL, headers=headers, json=body, timeout=30)
            if r.status_code == 200:
                payload = r.json()
                break
            if r.status_code in (429, 500, 502, 503, 504):
                time.sleep(2 ** attempt)
                continue
            raise RuntimeError(f"[{names}] API 오류 {r.status_code}: {r.text[:300]}")
        if payload is None:
            raise RuntimeError(f"[{names}] 재시도 후에도 실패")
        CACHE_DIR.mkdir(exist_ok=True)
        cache_file.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        time.sleep(0.2)

    out = {}
    for i, res in enumerate(payload["results"]):
        name = res.get("title") or groups[i][0]
        out[name] = to_weekly_series(res["data"])
    return align(out)


# ================================================================ 2) 공통 눈금(규모) 추정
def sliding_windows(order: list[str], size: int = MAX_GROUPS, overlap: int = 2) -> list[list[str]]:
    """크기순으로 정렬된 키워드를 overlap개씩 겹치는 size개 묶음으로 자름."""
    n, step = len(order), size - overlap
    wins, i = [], 0
    while True:
        wins.append(order[i:i + size])
        if i + size >= n:
            break
        i += step
    return wins


def estimate_totals(calls: list[dict[str, pd.Series]]) -> pd.DataFrame:
    """
    호출 g 안에서 키워드 k의 주간 ratio 합 A_gk = (호출 g의 눈금) x (키워드 k의 실제 총량 T_k).
    로그를 취하면 log A_gk = x_k + u_g (덧셈 모형) -> 가중 최소제곱으로 모든 호출을 한꺼번에 풀이.
    반환: logT(상대 총량의 로그, 상수 차이만 의미 없음), 관측 횟수, 최대 관측 정점, 잔차 %
    """
    obs = []  # (호출 번호, 키워드, 합, 정점)
    for gi, call in enumerate(calls):
        if len(call) < 2:
            continue
        for kw, s in call.items():
            a = float(s.sum())
            if a > 0:
                obs.append((gi, kw, a, float(s.max())))
    if not obs:
        raise RuntimeError("묶음 호출에서 쓸 수 있는 데이터가 없습니다.")

    kws = sorted({o[1] for o in obs})
    gs = sorted({o[0] for o in obs})

    # 호출들이 서로 연결돼 있는지 검사 (연결이 끊기면 서로 다른 눈금이라 비교 불가)
    parent = {}

    def find(x):
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for gi, kw, _, _ in obs:
        parent[find(("g", gi))] = find(("k", kw))
    if len({find(("k", kw)) for kw in kws}) > 1:
        raise RuntimeError("묶음 호출들이 서로 겹치지 않아 하나의 눈금으로 이을 수 없습니다.")

    ki = {k: i for i, k in enumerate(kws)}
    gi_ = {g: i for i, g in enumerate(gs)}
    K, G = len(kws), len(gs)
    X = np.zeros((len(obs), K + G))
    y = np.zeros(len(obs))
    w = np.zeros(len(obs))
    for r, (g, kw, a, p) in enumerate(obs):
        X[r, ki[kw]] = 1.0
        X[r, K + gi_[g]] = 1.0
        y[r] = np.log(a)
        w[r] = min(max(p / 20.0, 0.05), 1.0)  # 정점이 작게 보이는(해상도 낮은) 관측은 비중을 낮춤

    gauge = np.zeros((1, K + G))
    gauge[0, K] = 1.0  # 첫 호출의 눈금을 기준(u=0)으로 고정
    A = np.vstack([X * w[:, None], gauge * 10.0])
    b = np.concatenate([y * w, [0.0]])
    sol, *_ = np.linalg.lstsq(A, b, rcond=None)

    resid = y - X @ sol
    rows = []
    for kw in kws:
        idx = [r for r, o in enumerate(obs) if o[1] == kw]
        rms = float(np.sqrt(np.mean(resid[idx] ** 2))) if len(idx) >= 2 else np.nan
        rows.append({
            "keyword": kw,
            "logT": float(sol[ki[kw]]),
            "n_obs": len(idx),
            "best_peak": max(obs[r][3] for r in idx),
            "resid_pct": (np.exp(rms) - 1) * 100 if rms == rms else np.nan,
        })
    return pd.DataFrame(rows).set_index("keyword")


def peak_scales(est: pd.DataFrame, singles: dict[str, pd.Series], ref: str | None = None) -> pd.DataFrame:
    """
    키워드 k의 원본 정점 크기 maxV_k = T_k x (단독호출 정점 / 단독호출 합)
    peak_scale = 기준 키워드(ref)의 정점을 100으로 맞춘 값. ref가 없거나 측정 못 했으면 가장 큰 키워드 = 100
    """
    lm = {}
    for kw in est.index:
        s = singles.get(kw)
        if s is None or s.sum() <= 0:
            continue
        lm[kw] = est.loc[kw, "logT"] + np.log(s.max() / s.sum())
    lm = pd.Series(lm)
    base = lm[ref] if (ref is not None and ref in lm.index) else lm.max()
    ps = 100.0 * np.exp(lm - base)
    out = est.rename(columns={"n_obs": "scale_n_obs", "best_peak": "scale_best_peak",
                              "resid_pct": "scale_resid_pct"}).copy()
    out["peak_scale"] = ps
    return out[["peak_scale", "scale_best_peak", "scale_n_obs", "scale_resid_pct"]]


def assign_tiers(scale_df: pd.DataFrame) -> pd.DataFrame:
    """peak_scale 순위로 3등분 (소/중/대)."""
    ps = scale_df["peak_scale"].dropna()
    tier = pd.Series("미측정", index=scale_df.index, dtype=object)
    if len(ps) >= 3:
        tier.loc[ps.index] = pd.qcut(ps.rank(method="first"), 3, labels=["소", "중", "대"]).astype(str)
    elif len(ps) > 0:
        tier.loc[ps.index] = "-"
    scale_df = scale_df.copy()
    scale_df["size_tier"] = tier
    return scale_df


def measure_scale(names: list[str], singles: dict[str, pd.Series], fetch,
                  ref: str | None = None) -> tuple[pd.DataFrame, int]:
    """묶음 호출 1·2라운드를 돌려 키워드별 공통 눈금 규모를 반환. (결과표, 묶음 호출 횟수)"""
    calls: list[dict[str, pd.Series]] = []

    if len(names) <= MAX_GROUPS:
        calls.append(fetch(names))
    else:
        # --- 1라운드: 직전 묶음의 '중간 크기' 키워드를 다리로 이어 붙임
        call = fetch(names[:MAX_GROUPS])
        calls.append(call)
        rest = names[MAX_GROUPS:]
        while rest:
            order = sorted(call, key=lambda k: call[k].max(), reverse=True)
            usable = [k for k in order if call[k].max() >= LOW_RES_PEAK] or order  # 너무 작은 건 다리로 부적합
            bridge = usable[len(usable) // 2]
            batch = [bridge] + rest[:MAX_GROUPS - 1]
            rest = rest[MAX_GROUPS - 1:]
            call = fetch(batch)
            calls.append(call)

        # --- 2라운드: 대략적 크기순 정렬 후 2개씩 겹치는 묶음 (비슷한 크기끼리 -> 해상도 향상)
        rough = estimate_totals(calls)
        order = list(rough.sort_values("logT", ascending=False).index)
        for win in sliding_windows(order):
            try:
                calls.append(fetch(win))
            except Exception as e:  # 한 묶음이 실패해도 나머지로 풀이
                print(f"  (경고) 2라운드 묶음 실패, 건너뜀: {e}")

    est = estimate_totals(calls)
    return assign_tiers(peak_scales(est, singles, ref)), len(calls)


# ================================================================ 3) 지속 기간 계산
def lifecycle(s: pd.Series, threshold: float) -> dict:
    """
    정점에서 좌우로 걸어가며 threshold(%) 이상인 연속 구간을 '이번 트렌드의 한 파동'으로 본다.
    - ongoing      : 마지막 주까지도 기준선 이상 -> 아직 안 끝남 (지속 기간은 '최소값')
    - left_censored: 조회 시작 시점부터 이미 기준선 이상 -> 시작이 창 밖 (지속 기간은 '최소값')
    - below_floor  : 기준선이 정점보다 높아 한 번도 '화제' 기준에 못 미침 (하한 옵션 사용 시)
    """
    if threshold > 100:
        return {"start": None, "peak": None, "end": None, "duration_weeks": 0, "rise_weeks": None,
                "decay_weeks": None, "half_life_weeks": None, "ongoing": False,
                "left_censored": False, "below_floor": True}
    v = s.to_numpy()
    n = len(v)
    p = int(v.argmax())

    i = p
    while i - 1 >= 0 and v[i - 1] >= threshold:
        i -= 1
    j = p
    while j + 1 < n and v[j + 1] >= threshold:
        j += 1

    half = next((k - p for k in range(p + 1, n) if v[k] < 50), None)  # 정점 후 50% 아래까지 걸린 주 수

    return {
        "start": s.index[i].date(),
        "peak": s.index[p].date(),
        "end": s.index[j].date(),
        "duration_weeks": j - i + 1,
        "rise_weeks": p - i,
        "decay_weeks": j - p,
        "half_life_weeks": half,
        "ongoing": j == n - 1,
        "left_censored": i == 0,
        "below_floor": False,
    }


def quality_flag(raw: pd.Series) -> str:
    if len(raw) == 0:
        return "no_data"
    parts = []
    if (raw == 0).mean() > 0.5:
        parts.append("sparse(0인 주 50%+)")
    if len(raw) < 12:
        parts.append("short(12주 미만)")
    return "; ".join(parts)


def analyze(series_by_kw: dict[str, pd.Series], window: int = 3,
            scale_df: pd.DataFrame | None = None, floor: float = 0.0):
    rows, long_rows = [], []
    for kw, raw in series_by_kw.items():
        flag = quality_flag(raw)
        info = scale_df.loc[kw] if (scale_df is not None and kw in scale_df.index) else None
        ps = float(info["peak_scale"]) if info is not None and pd.notna(info["peak_scale"]) else np.nan
        extra = {
            "peak_scale": round(ps, 2) if ps == ps else np.nan,
            "size_tier": info["size_tier"] if info is not None else "미측정",
            "scale_best_peak": round(float(info["scale_best_peak"]), 2) if info is not None else np.nan,
            "scale_n_obs": info["scale_n_obs"] if info is not None else np.nan,
            "scale_resid_pct": round(float(info["scale_resid_pct"]), 2)
            if info is not None and pd.notna(info["scale_resid_pct"]) else np.nan,
        }
        if scale_df is not None:
            if ps != ps:
                flag = "; ".join(x for x in (flag, "no_scale") if x)
            elif extra["scale_best_peak"] < LOW_RES_PEAK:
                flag = "; ".join(x for x in (flag, f"scale_low_res(<{LOW_RES_PEAK:g})") if x)

        if len(raw) == 0 or raw.max() <= 0:
            rows.append({"keyword": kw, "flag": flag or "no_data", **extra})
            continue

        sm_raw = raw.rolling(window, center=True, min_periods=1).mean() if window > 1 else raw
        s = sm_raw / sm_raw.max() * 100                     # 모양 분석용: 정점 = 100
        sigma = ps / 100.0 if ps == ps else np.nan           # 원본 정점 100 <-> 공통 눈금 peak_scale
        sm_peak_common = sm_raw.max() * sigma if sigma == sigma else np.nan

        for t in THRESHOLDS:
            eff = float(t)
            if floor > 0 and sm_peak_common == sm_peak_common:
                eff = max(eff, floor / sm_peak_common * 100)  # 공통 눈금 하한을 정점 대비 %로 환산
            rows.append({"keyword": kw, "flag": flag, **extra, "threshold_pct": t,
                         "eff_threshold_pct": round(eff, 1), **lifecycle(s, eff)})

        common = sm_raw * sigma if sigma == sigma else pd.Series(np.nan, index=s.index)
        long_rows += [{"keyword": kw, "week": d.date(), "ratio_raw": raw[d], "ratio_smooth": s[d],
                       "ratio_common": common[d]} for d in s.index]
    return pd.DataFrame(rows), pd.DataFrame(long_rows)


# ================================================================ 4) 요약
def _prep(res: pd.DataFrame) -> pd.DataFrame:
    ok = res.dropna(subset=["threshold_pct"]).copy()
    for c in ("ongoing", "left_censored", "below_floor"):
        ok[c] = ok[c].fillna(False).astype(bool)
    ok["complete"] = ~(ok["ongoing"] | ok["left_censored"] | ok["below_floor"])
    return ok


def summarize(res: pd.DataFrame) -> pd.DataFrame:
    """기준선별 평균/중앙값. 끝난 트렌드 기준(대표값) + 진행 중 포함(하한값) + 규모 가중 평균."""
    if "threshold_pct" not in res.columns:  # 분석에 성공한 키워드가 하나도 없는 경우
        return pd.DataFrame()
    ok = _prep(res)
    out = []
    for t, g in ok.groupby("threshold_pct"):
        measured = g[~g["below_floor"]]
        done = g[g["complete"]]
        wd = done.dropna(subset=["peak_scale"])
        wmean = (wd["duration_weeks"] * wd["peak_scale"]).sum() / wd["peak_scale"].sum() \
            if len(wd) and wd["peak_scale"].sum() > 0 else None
        out.append({
            "threshold_pct": int(t),
            "n_total": len(g),
            "n_complete": len(done),
            "n_ongoing": int(g["ongoing"].sum()),
            "n_left_censored": int(g["left_censored"].sum()),
            "n_below_floor": int(g["below_floor"].sum()),
            "mean_weeks_complete": round(done["duration_weeks"].mean(), 2) if len(done) else None,
            "median_weeks_complete": done["duration_weeks"].median() if len(done) else None,
            "wmean_weeks_complete(규모가중)": round(wmean, 2) if wmean is not None else None,
            "mean_weeks_all(하한)": round(measured["duration_weeks"].mean(), 2) if len(measured) else None,
            "median_weeks_all(하한)": measured["duration_weeks"].median() if len(measured) else None,
        })
    return pd.DataFrame(out)


def summarize_tier(res: pd.DataFrame) -> pd.DataFrame:
    """규모 구간(소/중/대)별 평균 지속 기간."""
    if "threshold_pct" not in res.columns or "size_tier" not in res.columns:
        return pd.DataFrame()
    ok = _prep(res)
    rows = []
    for (t, tier), g in ok.groupby(["threshold_pct", "size_tier"]):
        done = g[g["complete"]]
        measured = g[~g["below_floor"]]
        rows.append({
            "threshold_pct": int(t), "size_tier": tier, "n_total": len(g), "n_complete": len(done),
            "mean_weeks_complete": round(done["duration_weeks"].mean(), 2) if len(done) else None,
            "median_weeks_complete": done["duration_weeks"].median() if len(done) else None,
            "mean_weeks_all(하한)": round(measured["duration_weeks"].mean(), 2) if len(measured) else None,
        })
    out = pd.DataFrame(rows)
    out["_o"] = out["size_tier"].map({"대": 0, "중": 1, "소": 2}).fillna(3)
    return out.sort_values(["threshold_pct", "_o"]).drop(columns="_o")


def parse_keywords(path: str) -> dict[str, list[str]]:
    groups: dict[str, list[str]] = {}
    for line in Path(path).read_text(encoding="utf-8").splitlines():
        line = line.split("#")[0].strip()
        if not line:
            continue
        if "=" in line:
            name, aliases = line.split("=", 1)
            name = name.strip()
            groups[name] = [name] + [a.strip() for a in aliases.split(",") if a.strip()]
        else:
            groups[line] = [line]
    return groups


# ================================================================ 데모(합성 API)
def demo_backend(n: int = 13, seed: int = 0):
    """참값(실제 검색량)을 아는 가짜 API. 호출 안의 최댓값을 100으로 맞추는 진짜 API 동작을 흉내냄."""
    rng = np.random.default_rng(seed)
    weeks = 60
    idx = pd.date_range("2025-01-06", periods=weeks, freq="7D")
    sizes = rng.permutation(np.geomspace(2, 300, n))  # 가장 큰 것과 작은 것이 150배 차이
    names = [f"키워드{i + 1:02d}" for i in range(n)]
    truth = {}
    x = np.arange(weeks)
    for name, size in zip(names, sizes):
        center = int(rng.integers(8, 52))
        rise, decay = rng.uniform(1, 6), rng.uniform(2, 14)
        shape = np.where(x < center, np.exp(-(center - x) / rise), np.exp(-(x - center) / decay))
        truth[name] = pd.Series(size * shape + size * 0.01 * rng.random(weeks), index=idx)

    def fetch(names_):
        top = max(truth[k].max() for k in names_)
        return {k: (truth[k] / top * 100).round(5) for k in names_}  # 소수 5자리로 반올림

    return names, truth, fetch


def print_demo_check(truth: dict[str, pd.Series], scale_df: pd.DataFrame):
    true_max = pd.Series({k: v.max() for k, v in truth.items()})
    true_ps = 100 * true_max / true_max.max()
    cmp = pd.DataFrame({"참값": true_ps.round(2), "추정": scale_df["peak_scale"].round(2)})
    cmp["오차%"] = ((cmp["추정"] / cmp["참값"] - 1) * 100).round(1)
    print("\n== [데모 전용] 규모 복원 확인 (참값 vs 추정, 가장 큰 키워드=100) ==")
    print(cmp.sort_values("참값", ascending=False).to_string())
    print(f"절대 오차 중앙값 {cmp['오차%'].abs().median():.1f}%, 최대 {cmp['오차%'].abs().max():.1f}%")


# ================================================================ main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("keywords_file", nargs="?")
    ap.add_argument("--start", default="2025-01-06", help="월요일 권장. 트렌드가 뜨기 한참 전부터 잡을 것")
    ap.add_argument("--end", default=None, help="기본값: 마지막으로 끝난 일요일")
    ap.add_argument("--smooth", type=int, default=3, help="이동평균 창(주). 1이면 끔")
    ap.add_argument("--floor", type=float, default=0.0,
                    help="공통 눈금(가장 큰 키워드의 정점=100) 기준 최소 화제 수준. 0이면 끔")
    ap.add_argument("--no-scale", action="store_true", help="묶음 호출(규모 추정)을 건너뛰고 단독 호출만")
    ap.add_argument("--no-cache", action="store_true")
    ap.add_argument("--demo", action="store_true", help="합성 데이터로 실행(API 호출 없음)")
    ap.add_argument("--demo-n", type=int, default=13, help="데모 키워드 수")
    ap.add_argument("--outdir", default="out")
    a = ap.parse_args()

    truth = None
    if a.demo:
        names, truth, fetch_one = demo_backend(a.demo_n)
        groups = {n: [n] for n in names}

        def fetch(names_):
            return fetch_one(names_)
    else:
        if not a.keywords_file:
            sys.exit("키워드 파일을 지정하세요. (또는 --demo)")
        if not API_URL.startswith("https://naverapihub"):
            sys.exit("API_URL 줄이 올바르지 않습니다. 파일 위쪽의 API_URL을 원래 주소로 되돌려 주세요. "
                     "(이 줄에는 키를 적지 않습니다. 키는 환경변수로만 넣습니다.)")
        cid, sec = os.getenv("NAVER_CLIENT_ID"), os.getenv("NAVER_CLIENT_SECRET")
        if not cid or not sec:
            sys.exit("환경변수 NAVER_CLIENT_ID / NAVER_CLIENT_SECRET 을 설정하세요.")
        end = a.end or last_completed_sunday().isoformat()
        groups = parse_keywords(a.keywords_file)
        n = len(groups)
        n_scale = 0 if (a.no_scale or n < 2) else \
            (1 if n <= MAX_GROUPS else -(-(n - 1) // (MAX_GROUPS - 1)) + len(sliding_windows(list(groups))))
        print(f"조회 기간 {a.start} ~ {end}, 키워드 {n}개")
        print(f"호출 예정: 단독 {n}회 + 묶음 약 {n_scale}회 (이미 받은 것은 캐시 사용)")

        def fetch(names_):
            return fetch_groups([(k, groups[k]) for k in names_], a.start, end, cid, sec, not a.no_cache)

    # --- 0) 단독 호출: 모양(지속 기간)
    singles: dict[str, pd.Series] = {}
    for name in groups:
        try:
            singles[name] = fetch([name])[name]
            print(f"  ok  {name}")
        except Exception as e:  # 한 키워드 실패가 전체를 막지 않게
            print(f"  실패 {name}: {e}")
    if not singles:
        sys.exit("성공한 키워드가 하나도 없어서 분석을 중단합니다. 위의 '실패' 메시지를 확인하세요.")

    # --- 1~3) 묶음 호출: 규모
    scale_df = None
    if not a.no_scale and len(singles) > 1:
        try:
            scale_df, n_calls = measure_scale(list(singles), singles, fetch)
            ok_res = scale_df["scale_resid_pct"].dropna()
            cons = f", 환율 일관성 오차 중앙값 {ok_res.median():.1f}%" if len(ok_res) else ""
            print(f"\n규모 추정 완료: 묶음 호출 {n_calls}회{cons}")
        except Exception as e:
            print(f"\n(경고) 규모 추정 실패 -> 규모 없이 진행합니다: {e}")
    if a.floor > 0 and scale_df is None:
        print("(경고) 규모가 없어서 --floor 를 적용하지 못했습니다.")

    # --- 4) 지속 기간 분석
    res, long_df = analyze(singles, a.smooth, scale_df, a.floor)
    summ = summarize(res)
    tier = summarize_tier(res)

    out = Path(a.outdir)
    out.mkdir(exist_ok=True)
    res.to_csv(out / "lifecycle_by_keyword.csv", index=False, encoding="utf-8-sig")
    summ.to_csv(out / "lifecycle_summary.csv", index=False, encoding="utf-8-sig")
    tier.to_csv(out / "lifecycle_by_tier.csv", index=False, encoding="utf-8-sig")
    long_df.to_csv(out / "series_weekly.csv", index=False, encoding="utf-8-sig")

    pd.set_option("display.width", 220)
    pd.set_option("display.max_columns", 30)
    print("\n== 키워드별 (기준선 20%) ==")
    cols = ["keyword", "flag", "peak_scale", "size_tier", "eff_threshold_pct", "start", "peak", "end",
            "duration_weeks", "half_life_weeks", "ongoing", "left_censored", "below_floor"]
    sub = res[res["threshold_pct"] == 20] if "threshold_pct" in res.columns else res
    print(sub[[c for c in cols if c in sub.columns]].to_string(index=False))
    print("\n== 기준선별 요약 ==")
    print(summ.to_string(index=False))
    if len(tier) and not (tier["size_tier"] == "미측정").all():
        print("\n== 규모 구간별 요약 ==")
        print(tier.to_string(index=False))
    if truth is not None and scale_df is not None:
        print_demo_check(truth, scale_df)
    print(f"\n저장 폴더: {out}  (lifecycle_by_keyword / lifecycle_summary / lifecycle_by_tier / series_weekly .csv)")


if __name__ == "__main__":
    main()