"""내 발행 주기 (프로필 화면).

표본 블로거 78명(웹팀_전달/publish_pattern_weekly.csv)과 같은 기준으로 계산한다:
최근 글 POSTS개(30)의 발행 시각 → 주간 발행 수 = 글 수 ÷ (첫 글~마지막 글 일수) × 7, 월간 = 주간 × 30.44 ÷ 7.
글 본문은 읽지 않고 RSS(https://rss.blog.naver.com/{id}.xml) 한 번으로 발행 시각만 가져온다.
결과는 블로그 ID마다 TTL 동안 저장해 두고 다시 쓴다 (프로필을 열 때마다 네이버에 요청하지 않게).
"""
import json
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime

from .. import storage

POSTS = 30                 # 표본과 같은 기준: 최근 글 30개
MIN_POSTS = 2              # 기간을 잴 수 있는 최소 글 수
DAYS_PER_MONTH = 30.44
TTL_SECONDS = 12 * 3600
KST = timezone(timedelta(hours=9))

SCHEMA = """
CREATE TABLE IF NOT EXISTS blog_publish_cycle (
 blog_id TEXT PRIMARY KEY, data TEXT NOT NULL, fetched_at REAL NOT NULL
);
"""


class PublishError(Exception):
    pass


def fetch_publish_times(blog_id):
    """RSS의 pubDate 목록 (최신순, 초 단위 timestamp)."""
    import requests
    from db.crawler.collect_urls import HEADERS
    try:
        res = requests.get(f'https://rss.blog.naver.com/{blog_id}.xml', headers=HEADERS, timeout=15)
        res.raise_for_status()
        root = ET.fromstring(res.content)
    except (requests.RequestException, ET.ParseError) as e:
        raise PublishError('블로그 글 목록을 읽지 못했어요. 잠시 후 다시 시도해 주세요.') from e
    times = []
    for item in root.iter('item'):
        try:
            times.append(parsedate_to_datetime(item.findtext('pubDate') or '').timestamp())
        except (TypeError, ValueError):
            continue
    return sorted(times, reverse=True)


def compute(times):
    """최근 POSTS개 발행 시각 → {posts, first, last, span_days, weekly, monthly}. 글이 너무 적으면 None."""
    recent = sorted(times, reverse=True)[:POSTS]
    if len(recent) < MIN_POSTS:
        return None
    span_days = max((recent[0] - recent[-1]) / 86400, 1.0)   # 하루 안에 다 올렸어도 하루로 센다
    weekly = len(recent) / span_days * 7
    fmt = lambda ts: datetime.fromtimestamp(ts, KST).strftime('%Y-%m-%d')
    return {'posts': len(recent), 'first': fmt(recent[-1]), 'last': fmt(recent[0]),
            'span_days': round(span_days, 2), 'weekly': round(weekly, 2),
            'monthly': round(weekly * DAYS_PER_MONTH / 7, 2)}


def cycle_for(blog_id, fetch=None, now=time.time):
    """저장된 값이 TTL 안이면 그대로, 아니면 RSS를 읽어 다시 계산한다.
    반환: {'mine': {...} 또는 None, 'reason': None | 'few_posts'}. 네이버를 못 읽으면 PublishError."""
    with storage.connect() as c:
        c.executescript(SCHEMA)          # 표가 없으면 만든다 (DB를 새로 만든 경우에도 바로 쓸 수 있게)
        row = c.execute('SELECT data, fetched_at FROM blog_publish_cycle WHERE blog_id=?', (blog_id,)).fetchone()
    if row and now() - row['fetched_at'] < TTL_SECONDS:
        return json.loads(row['data'])
    mine = compute((fetch or fetch_publish_times)(blog_id))
    result = {'mine': mine, 'reason': None if mine else 'few_posts'}
    with storage.connect() as c:
        c.execute('INSERT OR REPLACE INTO blog_publish_cycle VALUES (?,?,?)',
                  (blog_id, json.dumps(result, ensure_ascii=False), now()))
    return result
