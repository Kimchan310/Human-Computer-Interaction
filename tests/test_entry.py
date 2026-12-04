"""진입 상태 전이, 캐시, 소유권, 동시 요청 및 오류 구분 검증. 실제 모델/네트워크는 호출하지 않는다."""
import copy
import json
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from server import app as module, demo, storage
from server.entry import api, store, default_profiles
from server.entry.crawler import EntryError, INVALID, identify_blog, parse_post_list, sufficient_posts
from server.style_profile import extract_profile

client = TestClient(module.app)


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    monkeypatch.setattr(storage, 'DB_PATH', tmp_path / 'entry.db')
    storage.init_db()
    store.init_db()
    posts = [{**p, 'body': p['body'] * 8} for p in demo.sample_posts()]
    monkeypatch.setattr(api, 'fetch_public_posts', lambda _: posts)
    monkeypatch.setattr(api, 'extract_profile', lambda posts, _: extract_profile(posts, demo.fake_complete_json))
    monkeypatch.setattr(default_profiles, 'DEFAULT_PROFILES', [])


def start(blog='someone', request_id=None):
    r = client.post('/api/entry/start', json={'blog_id': blog, 'request_id': request_id or str(uuid.uuid4())})
    assert r.status_code == 200, r.text
    data = r.json()
    return data, {'Authorization': 'Bearer ' + data['token']}


def status(headers):
    r = client.get('/api/entry', headers=headers)
    assert r.status_code == 200
    return r.json()


def cache_count():
    with storage.connect() as c:
        return c.execute('SELECT count(*) FROM blog_style_cache').fetchone()[0]


def sample_default():
    features, examples = extract_profile(demo.sample_posts(), demo.fake_complete_json)
    return {'id': 'test-only', 'name': '테스트 전용', 'description': '테스트 fixture',
            'sample_sentences': ['테스트 예시 문장이에요.'],
            'profile': {'features': features, 'examples': examples}}


def test_same_blog_id_without_pin_never_reopens_account(monkeypatch):
    """비밀번호 없이(start) 같은 블로그 ID로 들어오면 새 작업 공간: 이전 기록은 비밀번호 로그인으로만 열린다 (test_entry_pin.py)."""
    calls = []
    original = api.fetch_public_posts
    monkeypatch.setattr(api, 'fetch_public_posts', lambda bid: (calls.append(bid), original(bid))[1])
    one, h1 = start('Someone')
    assert one['entry']['status'] == 'building'
    assert status(h1)['entry']['status'] == 'ready'
    sid = client.post('/api/sessions', json={}, headers=h1).json()['state']['session_id']
    two, h2 = start('someone')
    assert two['entry']['status'] == 'ready' and calls == ['someone'] and cache_count() == 1   # 문체 캐시는 다시 쓴다
    assert one['user']['id'] != two['user']['id']
    assert client.get(f'/api/sessions/{sid}', headers=h2).status_code == 404
    assert client.get('/api/me', headers=h1).status_code == 200


def test_personal_cache_reuse_and_private_space_isolation(monkeypatch):
    calls = []
    original = api.fetch_public_posts
    monkeypatch.setattr(api, 'fetch_public_posts', lambda bid: (calls.append(bid), original(bid))[1])
    one, h1 = start('Someone')
    assert one['entry']['status'] == 'building'
    assert status(h1)['entry']['status'] == 'ready'
    two, h2 = start('another')                          # 다른 블로그 ID는 다른 계정
    assert calls == ['someone', 'another']
    assert one['user']['id'] != two['user']['id']
    memo = client.post('/api/memos', json={'text': '비공개 메모'}, headers=h1).json()['memo']
    sid = client.post('/api/sessions', json={}, headers=h1).json()['state']['session_id']
    assert client.get(f'/api/sessions/{sid}', headers=h2).status_code == 404
    assert client.post('/api/sessions', json={'memo_id': memo['id']}, headers=h2).status_code == 404
    assert client.get('/api/memos', headers=h2).json()['memos'] == []
    client.put('/api/profile/features', json={'voice': {'tone': '이 세션만의 말투'}}, headers=h1)
    assert status(h2)['profile']['features']['voice']['tone'] != '이 세션만의 말투'
    _, h3 = start()                                     # 비밀번호 없이 같은 ID로 들어오면 새 작업 공간: 고친 말투는 없다
    assert status(h3)['profile']['features']['voice']['tone'] != '이 세션만의 말투'
    store.init_db()  # 재시작/재초기화에도 캐시는 유지, 세션 프로필 중복 생성 없음
    for _ in range(3): status(h1)
    with storage.connect() as c:
        assert c.execute('SELECT count(*) FROM style_profiles WHERE user_id=?', (one['user']['id'],)).fetchone()[0] == 1


@pytest.mark.parametrize('value', ['', 'bad id', '../admin', 'https://blog.naver.com/a', '한글', 'a'*51])
def test_invalid_syntax_has_no_work(value):
    r = client.post('/api/entry/start', json={'blog_id': value, 'request_id': str(uuid.uuid4())})
    assert r.status_code == 400 and r.json()['detail'] == INVALID
    assert cache_count() == 0


@pytest.mark.parametrize('code', ['invalid', 'network_error', 'crawl_error', 'analysis_error'])
def test_errors_do_not_fall_back_to_default(monkeypatch, code):
    def fail(_): raise EntryError(code, '오류 안내')
    monkeypatch.setattr(api, 'fetch_public_posts', fail)
    _, headers = start()
    assert status(headers)['entry']['status'] == code
    assert status(headers)['profile'] is None and cache_count() == 0
    assert client.post('/api/entry/default', json={'profile_id': 'test-only'}, headers=headers).status_code == 409
    assert client.post('/api/sessions', json={}, headers=headers).status_code == 403


def test_empty_and_guest_default_are_session_only(monkeypatch):
    monkeypatch.setattr(api, 'fetch_public_posts', lambda _: [])
    personal, h1 = start()
    assert status(h1)['entry']['status'] == 'insufficient'
    guest, h2 = start(None)
    assert status(h2)['entry']['status'] == 'default'
    assert client.get('/api/entry/defaults').json() == {'profiles': []}
    assert client.post('/api/entry/default', json={'profile_id': 'absent'}, headers=h2).status_code == 404
    item = sample_default()
    monkeypatch.setattr(default_profiles, 'DEFAULT_PROFILES', [item])
    public = client.get('/api/entry/defaults').json()['profiles'][0]
    assert 'profile' not in public and public['name'] == item['name']
    assert public['sample_sentences'] == item['sample_sentences']
    for headers in (h1, h2):
        r = client.post('/api/entry/default', json={'profile_id': item['id']}, headers=headers)
        assert r.status_code == 200 and r.json()['entry']['source'] == 'default'
        assert r.json()['profile']['features'] == item['profile']['features']
        assert client.post('/api/sessions', json={}, headers=headers).status_code == 200
    assert cache_count() == 0
    assert personal['user']['id'] != guest['user']['id']
    client.post('/api/auth/logout', headers=h2)
    assert client.get('/api/entry', headers=h2).status_code == 401
    _, h3 = start(None)
    assert status(h3)['profile'] is None
    assert item == sample_default()  # 원본 데이터 불변


def test_retry_after_failure_saves_only_success(monkeypatch):
    original = api.extract_profile
    def fail(*_): raise RuntimeError('secret provider detail')
    monkeypatch.setattr(api, 'extract_profile', fail)
    _, headers = start()
    result = status(headers)
    assert result['entry']['status'] == 'analysis_error' and 'secret' not in str(result)
    assert cache_count() == 0
    monkeypatch.setattr(api, 'extract_profile', original)
    assert client.post('/api/entry/retry', headers=headers).status_code == 200
    assert status(headers)['entry']['status'] == 'ready' and cache_count() == 1


def test_pending_duplicate_requests_do_not_duplicate_analysis(monkeypatch):
    entered, release = threading.Event(), threading.Event()
    original = api.fetch_public_posts
    calls = []
    def fetch(bid):
        calls.append(bid); entered.set()
        assert release.wait(5)
        return original(bid)
    monkeypatch.setattr(api, 'fetch_public_posts', fetch)
    try:
        with ThreadPoolExecutor(2) as pool:
            first = pool.submit(start)
            assert entered.wait(3)
            second, headers = start()
            assert second['entry']['status'] == 'building'
            assert client.post('/api/entry/retry', headers=headers).json()['entry']['status'] == 'building'
            release.set()
            first.result()
    finally:
        release.set()
    assert len(calls) == 1 and cache_count() == 1
    assert status(headers)['entry']['status'] == 'ready'


def test_request_replay_and_stale_worker_fencing():
    rid = str(uuid.uuid4())
    one, _ = start(request_id=rid)
    two, _ = start(request_id=rid)
    assert one['user']['id'] == two['user']['id']
    assert client.post('/api/entry/start', json={'blog_id': 'different', 'request_id': rid}).status_code == 400
    old = store.claim('stale')
    with storage.connect() as c:
        c.execute('UPDATE blog_style_jobs SET started_at=0 WHERE blog_id=?', ('stale',))
    new = store.claim('stale')
    store.complete('stale', old, sample_default()['profile'])
    with storage.connect() as c:
        assert not c.execute('SELECT 1 FROM blog_style_cache WHERE blog_id=?', ('stale',)).fetchone()
    store.complete('stale', new, sample_default()['profile'])
    assert cache_count() == 2


def test_explicit_identity_and_list_errors():
    with pytest.raises(EntryError, match='존재하지'):
        identify_blog('접근하고자하는 블로그 아이디가 없습니다.')
    for html in ('captcha', '접속이 원활하지 않습니다.', '<html>'):
        with pytest.raises(EntryError) as err: identify_blog(html)
        assert err.value.code == 'crawl_error'
    assert identify_blog("var blogId = 'someone'; <iframe id='mainFrame'>") == 'someone'
    assert parse_post_list('{"postList": []}') == []
    for text in ('{}', '{"postList": null}', '<html>', '{"postList":[{}]}'):
        with pytest.raises(EntryError) as err: parse_post_list(text)
        assert err.value.code == 'crawl_error'
    with pytest.raises(EntryError) as err: sufficient_posts([{'body': '[IMG]\n짧은 글'}])
    assert err.value.code == 'insufficient'


def test_no_legacy_entry_endpoints():
    for path in ('/api/auth/login', '/api/auth/signup', '/api/auth/demo', '/api/me/password'):
        assert client.post(path, json={}).status_code == 404


def test_selected_default_reaches_existing_writer(monkeypatch):
    item = sample_default()
    item['profile']['features']['voice']['tone'] = '세션 전용 문체'
    monkeypatch.setattr(default_profiles, 'DEFAULT_PROFILES', [item])
    _, headers = start(None)
    client.post('/api/entry/default', json={'profile_id': item['id']}, headers=headers)
    sid = client.post('/api/sessions', json={}, headers=headers).json()['state']['session_id']
    client.post(f'/api/sessions/{sid}/messages', json={'message': '커피가 고소했어요'}, headers=headers)
    seen = []
    def writer(step, system, user, schema):
        seen.append(user)
        return {'title': '커피', 'blocks': [{'id': 'new', 'text': '고소한 커피였어요.'}]}
    monkeypatch.setattr(module, 'complete_json', writer)
    assert client.post(f'/api/sessions/{sid}/draft', headers=headers).status_code == 200
    assert '세션 전용 문체' in seen[0]


def test_existing_completed_public_profile_is_imported_without_private_history():
    legacy = storage.create_user('legacy@test.invalid', 'unused-test', 'someone', 'https://blog.naver.com/someone')
    profile_id = storage.start_profile(legacy['id'])
    item = sample_default()['profile']
    storage.finish_profile(profile_id, item['features'], item['examples'], 2)
    storage.save_user_posts(legacy['id'], [
        {'log_no': str(n), 'title': '공개 글', 'body': '공개 내용', 'url': f'https://blog.naver.com/someone/{n}'}
        for n in (1, 2)
    ])
    storage.add_memo(legacy['id'], '비공개 이전 메모')
    store.init_db()
    data, headers = start()
    assert data['entry']['status'] == 'ready'
    assert client.get('/api/memos', headers=headers).json()['memos'] == []
    assert data['user']['id'] != legacy['id'] and cache_count() == 1


@pytest.mark.parametrize('http_status,html,expected', [
    (404, '접근하고자하는 블로그 아이디가 없습니다.', 'invalid'),
    (200, 'captcha', 'crawl_error'),
    (429, '접근하고자하는 블로그 아이디가 없습니다.', 'network_error'),
    (503, '서버 장애', 'network_error'),
])
def test_crawler_http_errors_are_not_empty_blogs(monkeypatch, http_status, html, expected):
    import requests
    from server.entry.crawler import fetch_public_posts
    class Response:
        status_code = http_status
        text = html
        def raise_for_status(self):
            if self.status_code >= 400: raise requests.HTTPError('provider error')
    class Session:
        def __enter__(self): return self
        def __exit__(self, *_): pass
        def get(self, *args, **kwargs): return Response()
    monkeypatch.setattr(requests, 'Session', Session)
    with pytest.raises(EntryError) as error:
        fetch_public_posts('someone')
    assert error.value.code == expected


def test_refresh_reanalyzes_latest_posts_and_keeps_old_on_failure(monkeypatch):
    """[프로필 동기화] 성공하면 새 문체가 최신, 실패하면 이전 문체를 그대로 두고 이유를 알려 준다."""
    _, h = start('refresher')
    assert status(h)['entry']['status'] == 'ready'
    first = client.get('/api/profile', headers=h).json()['profile']
    r = client.post('/api/entry/refresh', headers=h)
    assert r.status_code == 200, r.text
    after = client.get('/api/entry/refresh', headers=h).json()
    assert after['error'] is None and after['profile']['status'] == 'ready' and after['profile']['id'] != first['id']

    monkeypatch.setattr(api, 'fetch_public_posts', lambda _: (_ for _ in ()).throw(RuntimeError('boom')))
    assert client.post('/api/entry/refresh', headers=h).status_code == 200
    failed = client.get('/api/entry/refresh', headers=h).json()
    assert failed['error'] and failed['profile']['id'] == after['profile']['id'] and failed['profile']['status'] == 'ready'


def test_refresh_needs_blog_id():
    r = client.post('/api/entry/start', json={'blog_id': None, 'request_id': str(uuid.uuid4())})
    h = {'Authorization': 'Bearer ' + r.json()['token']}
    assert client.post('/api/entry/refresh', headers=h).status_code == 400



def test_default_user_can_switch_default_style(monkeypatch):
    """[프로필 > 문체 바꾸기] 기본 문체로 시작한 사람만 다른 기본 문체로 바꿀 수 있다."""
    one = sample_default()
    two = {**sample_default(), 'id': 'other', 'name': '다른 문체'}
    two['profile']['features']['voice'] = {**two['profile']['features']['voice'], 'ending': '다른 말끝'}
    monkeypatch.setattr(default_profiles, 'DEFAULT_PROFILES', [one, two])
    _, h = start(None)
    # 아직 고르기 전에는 바꾸기가 아니라 고르기
    assert client.post('/api/entry/default/change', json={'profile_id': 'other'}, headers=h).status_code == 409
    assert client.post('/api/entry/default', json={'profile_id': one['id']}, headers=h).status_code == 200
    assert client.post('/api/entry/default/change', json={'profile_id': 'absent'}, headers=h).status_code == 404
    r = client.post('/api/entry/default/change', json={'profile_id': 'other'}, headers=h)
    assert r.status_code == 200, r.text
    assert r.json()['profile']['features']['voice']['ending'] == '다른 말끝'
    assert r.json()['entry']['source'] == 'default'
    assert status(h)['profile']['features']['voice']['ending'] == '다른 말끝'
    # 블로그 문체로 들어온 사람은 바꿀 수 없다
    _, hp = start('someone')
    status(hp)
    assert client.post('/api/entry/default/change', json={'profile_id': 'other'}, headers=hp).status_code == 409


@pytest.mark.parametrize('rss,expected', [
    ('<rss><channel></channel></rss>', []),
    ('<rss><channel><item><link>https://blog.naver.com/someone/123?fromRss=true</link></item></channel></rss>', ['123']),
])
def test_list_error_on_blog_without_public_posts_falls_back_to_rss(monkeypatch, rss, expected):
    # 공개 글이 없는 블로그는 목록 API가 resultCode 'E'를 준다 → 재시도 오류가 아니라 RSS로 판정해야 한다.
    import requests
    from server.entry import crawler
    list_error = '{"resultCode":"E","resultMessage":"일시적으로 목록보기 기능에 장애가 발생하였습니다."}'
    class Response:
        status_code = 200
        def __init__(self, text): self.text, self.content = text, text.encode()
        def raise_for_status(self): pass
    class Session:
        def __enter__(self): return self
        def __exit__(self, *_): pass
        def get(self, url, **kwargs):
            if 'rss.blog' in url: return Response(rss)
            if 'PostTitleListAsync' in url: return Response(list_error)
            return Response("var blogId = 'someone'; <iframe id='mainFrame'>")
    monkeypatch.setattr(requests, 'Session', Session)
    monkeypatch.setattr(crawler.time, 'sleep', lambda _: None)
    if not expected:
        assert crawler.fetch_public_posts('someone') == []
    else:
        with pytest.raises(EntryError):  # PostView 본문이 없으므로 본문 확인 단계까지 진행됐는지만 본다
            crawler.fetch_public_posts('someone')
    with pytest.raises(EntryError) as err:
        crawler.parse_rss_log_nos(b'<html>blocked</html>')
    assert err.value.code == 'crawl_error'
