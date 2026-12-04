"""내 발행 주기: 최근 글 30개 기준 주간 · 월간 발행 수, 저장해 두고 다시 쓰기, 블로그 ID 없음 · 글 부족 · 네이버 오류."""
import uuid

import pytest
from fastapi.testclient import TestClient
from server import app as module, demo, storage
from server.entry import api, default_profiles, pin as pins, publish, store
from server.style_profile import extract_profile

client = TestClient(module.app)
DAY = 86400


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    monkeypatch.setattr(storage, 'DB_PATH', tmp_path / 'publish.db')
    storage.init_db()
    store.init_db()
    posts = [{**p, 'body': p['body'] * 8} for p in demo.sample_posts()]
    monkeypatch.setattr(api, 'fetch_public_posts', lambda _: posts)
    monkeypatch.setattr(api, 'extract_profile', lambda posts, _: extract_profile(posts, demo.fake_complete_json))
    monkeypatch.setattr(default_profiles, 'DEFAULT_PROFILES', [])
    pins.limiter.reset()


def times(n, every_days, start=1_800_000_000):
    """최신순 발행 시각 n개 (every_days일 간격)."""
    return [start - i * every_days * DAY for i in range(n)]


def test_compute_matches_sample_formula():
    # 30개를 29일에 걸쳐 올림 → 주 30/29*7 = 7.24편, 월 = 주 × 30.44 / 7
    r = publish.compute(times(30, 1))
    assert r['posts'] == 30 and r['span_days'] == 29.0
    assert r['weekly'] == round(30 / 29 * 7, 2)
    assert r['monthly'] == round(30 / 29 * 7 * 30.44 / 7, 2)


def test_only_latest_30_are_used():
    r = publish.compute(times(50, 1))
    assert r['posts'] == 30 and r['span_days'] == 29.0


def test_few_posts_and_same_day():
    assert publish.compute(times(1, 1)) is None
    r = publish.compute(times(5, 0.01))          # 하루 안에 다 올려도 하루로 센다
    assert r['span_days'] == 1.0 and r['weekly'] == 35.0


def test_result_is_cached_until_ttl():
    calls = []
    fetch = lambda b: calls.append(b) or times(30, 2)
    first = publish.cycle_for('someone', fetch=fetch, now=lambda: 1000.0)
    again = publish.cycle_for('someone', fetch=fetch, now=lambda: 1000.0 + publish.TTL_SECONDS - 1)
    assert first == again and calls == ['someone']
    publish.cycle_for('someone', fetch=fetch, now=lambda: 1000.0 + publish.TTL_SECONDS + 1)
    assert calls == ['someone', 'someone']


def login(blog):
    r = client.post('/api/entry/register', json={'blog_id': blog, 'pin': '2580', 'request_id': str(uuid.uuid4())})
    assert r.status_code == 200, r.text
    return {'Authorization': 'Bearer ' + r.json()['token']}


def test_api_returns_my_cycle(monkeypatch):
    monkeypatch.setattr(publish, 'fetch_publish_times', lambda b: times(30, 3.5))
    r = client.get('/api/entry/publish-cycle', headers=login('someone'))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body['reason'] is None and body['mine']['posts'] == 30
    assert body['mine']['weekly'] == round(30 / (29 * 3.5) * 7, 2)


def test_api_few_posts_and_error(monkeypatch):
    monkeypatch.setattr(publish, 'fetch_publish_times', lambda b: times(1, 1))
    assert client.get('/api/entry/publish-cycle', headers=login('lonely')).json() == {'mine': None, 'reason': 'few_posts'}

    def fail(_):
        raise publish.PublishError('블로그 글 목록을 읽지 못했어요. 잠시 후 다시 시도해 주세요.')
    monkeypatch.setattr(publish, 'fetch_publish_times', fail)
    body = client.get('/api/entry/publish-cycle', headers=login('offline')).json()
    assert body['mine'] is None and body['reason'] == 'error'


def test_guest_without_blog_id():
    r = client.post('/api/entry/start', json={'blog_id': None, 'request_id': str(uuid.uuid4())})
    h = {'Authorization': 'Bearer ' + r.json()['token']}
    assert client.get('/api/entry/publish-cycle', headers=h).json() == {'mine': None, 'reason': 'no_blog'}
