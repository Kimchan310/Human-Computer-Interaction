"""블로그 ID + 비밀번호 4자리: ID 확인, 비밀번호 정하기, 로그인, 쉬운 번호, 잠금, IP 제한, 이전 기록 열기."""
import uuid

import pytest
from fastapi.testclient import TestClient
from server import app as module, demo, storage
from server.entry import api, default_profiles, pin as pins, store
from server.style_profile import extract_profile

client = TestClient(module.app)


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    monkeypatch.setattr(storage, 'DB_PATH', tmp_path / 'pin.db')
    storage.init_db()
    store.init_db()
    posts = [{**p, 'body': p['body'] * 8} for p in demo.sample_posts()]
    monkeypatch.setattr(api, 'fetch_public_posts', lambda _: posts)
    monkeypatch.setattr(api, 'extract_profile', lambda posts, _: extract_profile(posts, demo.fake_complete_json))
    monkeypatch.setattr(default_profiles, 'DEFAULT_PROFILES', [])
    pins.limiter.reset()
    yield
    pins.limiter.reset()


def check(blog):
    r = client.post('/api/entry/check', json={'blog_id': blog})
    assert r.status_code == 200, r.text
    return r.json()['registered']


def register(blog='someone', pin='2580'):
    return client.post('/api/entry/register', json={'blog_id': blog, 'pin': pin, 'request_id': str(uuid.uuid4())})


def login(blog='someone', pin='2580'):
    return client.post('/api/entry/login', json={'blog_id': blog, 'pin': pin})


def auth(r):
    return {'Authorization': 'Bearer ' + r.json()['token']}


def test_check_register_then_login_reopens_same_records():
    assert check('Someone') is False
    first = register('Someone')
    assert first.status_code == 200, first.text
    h1 = auth(first)
    assert first.json()['entry']['blog_id'] == 'someone'
    assert check('someone') is True
    # 이전 기록: 메모, 글, 문체
    assert client.post('/api/memos', json={'text': '을지로 국밥'}, headers=h1).status_code == 200
    sid = client.post('/api/sessions', json={}, headers=h1).json()['state']['session_id']
    assert client.get('/api/entry', headers=h1).json()['entry']['status'] == 'ready'

    again = login('SOMEONE')
    assert again.status_code == 200, again.text
    h2 = auth(again)
    assert again.json()['user']['id'] == first.json()['user']['id']
    assert again.json()['entry']['status'] == 'ready'
    assert [m['text'] for m in client.get('/api/memos', headers=h2).json()['memos']] == ['을지로 국밥']
    assert client.get(f'/api/sessions/{sid}', headers=h2).status_code == 200


def test_pin_is_stored_only_as_bcrypt_hash():
    assert register(pin='2580').status_code == 200
    with storage.connect() as c:
        row = c.execute('SELECT pin_hash FROM entry_credentials WHERE blog_id=?', ('someone',)).fetchone()
    assert row['pin_hash'] != '2580' and row['pin_hash'].startswith('$2')
    assert pins.check_pin('2580', row['pin_hash']) and not pins.check_pin('2581', row['pin_hash'])


def test_register_only_for_new_ids():
    assert register(pin='2580').status_code == 200
    r = register(pin='3691')
    assert r.status_code == 409
    assert login(pin='3691').status_code == 401        # 두 번째 등록 시도로 비밀번호가 바뀌지 않는다
    assert login(pin='2580').status_code == 200


@pytest.mark.parametrize('easy', ['0000', '1111', '9999', '0123', '1234', '6789', '9876', '3210', '4321'])
def test_easy_pins_are_rejected(easy):
    assert pins.is_easy(easy)
    r = register(pin=easy)
    assert r.status_code == 400 and '쉬운 번호' in r.json()['detail']
    assert check('someone') is False


@pytest.mark.parametrize('ok', ['2580', '1357', '0912', '7890', '1235'])
def test_normal_pins_are_allowed(ok):
    assert not pins.is_easy(ok)


@pytest.mark.parametrize('bad', ['123', '12345', 'abcd', '12a4', ''])
def test_pin_must_be_four_digits(bad):
    r = register(pin=bad)
    assert r.status_code in (400, 422)


def test_unknown_id_login_is_404():
    assert login('nobody').status_code == 404


def test_five_wrong_pins_lock_for_ten_minutes(monkeypatch):
    assert register(pin='2580').status_code == 200
    for remaining in (4, 3, 2, 1):
        r = login(pin='1357')
        assert r.status_code == 401
        assert r.json()['detail']['remaining'] == remaining
    r = login(pin='1357')                                # 5번째 틀림 → 잠금
    assert r.status_code == 423
    until = r.json()['detail']['locked_until']
    assert '10분' in r.json()['detail']['message']
    assert login(pin='2580').status_code == 423          # 잠긴 동안에는 맞는 번호여도 안 열린다

    # 10분이 지나면 다시 들어갈 수 있고, 횟수는 처음부터 센다
    real = store.time.time
    monkeypatch.setattr(store.time, 'time', lambda: until + 1)
    r = login(pin='1357')
    assert r.status_code == 401 and r.json()['detail']['remaining'] == 4
    assert login(pin='2580').status_code == 200
    monkeypatch.setattr(store.time, 'time', real)


def test_success_resets_wrong_count():
    assert register(pin='2580').status_code == 200
    assert login(pin='1357').status_code == 401
    assert login(pin='2580').status_code == 200
    assert login(pin='1357').json()['detail']['remaining'] == 4


def test_ip_rate_limit():
    pins.limiter.limit = 5
    try:
        codes = [client.post('/api/entry/check', json={'blog_id': 'someone'}).status_code for _ in range(7)]
    finally:
        pins.limiter.limit = 30
    assert codes[:5] == [200] * 5 and codes[5:] == [429, 429]


def test_guest_start_is_unchanged():
    r = client.post('/api/entry/start', json={'blog_id': None, 'request_id': str(uuid.uuid4())})
    assert r.status_code == 200
    assert r.json()['entry']['status'] == 'default'
