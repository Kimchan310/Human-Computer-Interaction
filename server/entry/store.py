"""기존 사용자별 소유권을 재사용하며 블로그 캐시는 읽기 전용 원본으로 분리한다."""
import json
import re
import secrets
import time
import uuid
from .. import storage
from . import pin as pins

SCHEMA = """
CREATE TABLE IF NOT EXISTS blog_style_cache (
 blog_id TEXT PRIMARY KEY, profile TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS blog_style_jobs (
 blog_id TEXT PRIMARY KEY, generation TEXT NOT NULL, status TEXT NOT NULL,
 error TEXT, started_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS entry_sessions (
 user_id INTEGER PRIMARY KEY REFERENCES users(id), request_id TEXT UNIQUE NOT NULL,
 blog_id TEXT, source TEXT, status TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS entry_credentials (
 blog_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), pin_hash TEXT NOT NULL,
 failed INTEGER NOT NULL DEFAULT 0, locked_until REAL, created_at TEXT NOT NULL
);
"""
LEASE_SECONDS = 900


def init_db():
    with storage.connect() as c:
        c.executescript(SCHEMA)
        # 기존 계정의 공개 게시글 근거가 있는 완료 프로필만 이관한다.
        # 비공개 초안, 토큰, 사용자별 수정 이력은 공유하지 않는다.
        rows = c.execute("""SELECT u.id, u.blog_url, p.features, p.examples, p.post_count, p.created_at
          FROM users u JOIN style_profiles p ON p.user_id=u.id
          WHERE u.is_demo=0 AND p.status='ready' AND p.features IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM entry_sessions e WHERE e.user_id=u.id)
          ORDER BY p.id DESC""").fetchall()
        for row in rows:
            match = re.fullmatch(r'https://(?:m\.)?blog\.naver\.com/([a-zA-Z0-9_-]+)/?', row['blog_url'])
            if not match:
                continue
            bid = match.group(1).lower()
            posts = c.execute('SELECT url FROM user_posts WHERE user_id=?', (row['id'],)).fetchall()
            if len(posts) < 2 or not all(re.match(r'https://(?:m\.)?blog\.naver\.com/' + re.escape(bid) + r'/\d+', p['url'], re.I) for p in posts):
                continue
            profile = {'features': json.loads(row['features']), 'examples': json.loads(row['examples'] or '[]'),
                       'post_count': row['post_count']}
            c.execute('INSERT OR IGNORE INTO blog_style_cache VALUES (?,?,?,?)',
                      (bid, json.dumps(profile, ensure_ascii=False), row['created_at'], row['created_at']))


def _new_workspace(c, request_id, blog_id):
    cur = c.execute('INSERT INTO users (email,password_hash,salt,blog_name,blog_url,created_at) VALUES (?,?,?,?,?,?)',
                    (f'{uuid.uuid4().hex}@session.invalid', '!', '', blog_id or '기본 문체',
                     f'https://blog.naver.com/{blog_id}' if blog_id else '', storage.now()))
    uid = cur.lastrowid
    c.execute('INSERT INTO entry_sessions VALUES (?,?,?,?,?)',
              (uid, request_id, blog_id, None, 'building' if blog_id else 'default'))
    return uid


def create_session(request_id, blog_id):
    """비밀번호 없는 작업 공간 (ID 없이 진행하기). 블로그 ID를 넣어도 이전 기록은 열지 않는다:
    이전 기록은 비밀번호 로그인(login)으로만 열린다."""
    with storage.connect() as c:
        c.execute('BEGIN IMMEDIATE')
        previous = c.execute('SELECT * FROM entry_sessions WHERE request_id=?', (request_id,)).fetchone()
        if previous:
            if previous['blog_id'] != blog_id:
                raise ValueError('다른 요청에 사용한 요청 번호입니다.')
            # request_id는 브라우저가 만든 고엔트로피 요청 비밀값. 재전송은 같은 세션.
            return storage.get_user(previous['user_id'], c)
        return storage.get_user(_new_workspace(c, request_id, blog_id), c)


# ---------------------------------------------------------------- 블로그 ID + 비밀번호 4자리

def is_registered(blog_id):
    with storage.connect() as c:
        return c.execute('SELECT 1 FROM entry_credentials WHERE blog_id=?', (blog_id,)).fetchone() is not None


def register(request_id, blog_id, pin_hash):
    """처음 쓰는 ID에 비밀번호를 정하고 새 작업 공간을 만든다. 이미 등록된 ID면 None."""
    with storage.connect() as c:
        c.execute('BEGIN IMMEDIATE')
        if c.execute('SELECT 1 FROM entry_credentials WHERE blog_id=?', (blog_id,)).fetchone():
            return None
        if c.execute('SELECT 1 FROM entry_sessions WHERE request_id=?', (request_id,)).fetchone():
            raise ValueError('다른 요청에 사용한 요청 번호입니다.')
        uid = _new_workspace(c, request_id, blog_id)
        c.execute('INSERT INTO entry_credentials (blog_id,user_id,pin_hash,failed,locked_until,created_at) VALUES (?,?,?,?,?,?)',
                  (blog_id, uid, pin_hash, 0, None, storage.now()))
        return storage.get_user(uid, c)


def login(blog_id, pin):
    """('ok', user) | ('unknown', None) | ('locked', 잠금 해제 시각) | ('wrong', 남은 횟수).
    잠긴 동안에는 맞는 번호여도 열지 않는다. 맞으면 틀린 횟수를 지운다."""
    with storage.connect() as c:
        row = c.execute('SELECT * FROM entry_credentials WHERE blog_id=?', (blog_id,)).fetchone()
    if row is None:
        return 'unknown', None
    now = time.time()
    if row['locked_until'] and row['locked_until'] > now:
        return 'locked', row['locked_until']
    ok = pins.check_pin(pin, row['pin_hash'])  # bcrypt는 느려서 트랜잭션 밖에서 확인한다
    with storage.connect() as c:
        c.execute('BEGIN IMMEDIATE')
        cur = c.execute('SELECT failed, locked_until FROM entry_credentials WHERE blog_id=?', (blog_id,)).fetchone()
        if cur['locked_until'] and cur['locked_until'] > now:
            return 'locked', cur['locked_until']
        # 잠금이 풀렸으면 횟수를 처음부터 센다
        failed = 0 if cur['locked_until'] else cur['failed']
        if ok:
            c.execute('UPDATE entry_credentials SET failed=0, locked_until=NULL WHERE blog_id=?', (blog_id,))
            return 'ok', storage.get_user(row['user_id'], c)
        failed += 1
        if failed >= pins.MAX_FAILS:
            until = now + pins.LOCK_SECONDS
            c.execute('UPDATE entry_credentials SET failed=?, locked_until=? WHERE blog_id=?', (failed, until, blog_id))
            return 'locked', until
        c.execute('UPDATE entry_credentials SET failed=?, locked_until=NULL WHERE blog_id=?', (failed, blog_id))
        return 'wrong', pins.MAX_FAILS - failed


def entry_for(uid):
    with storage.connect() as c:
        row = c.execute('SELECT * FROM entry_sessions WHERE user_id=?', (uid,)).fetchone()
    return dict(row) if row else None


def claim(blog_id):
    """SQLite transaction: 프로세스 사이에도 한 작업만 생성한다. 재시도는 generation으로 fencing."""
    with storage.connect() as c:
        c.execute('BEGIN IMMEDIATE')
        if c.execute('SELECT 1 FROM blog_style_cache WHERE blog_id=?', (blog_id,)).fetchone():
            return None
        job = c.execute('SELECT * FROM blog_style_jobs WHERE blog_id=?', (blog_id,)).fetchone()
        if job and job['status'] == 'building' and time.time() - job['started_at'] < LEASE_SECONDS:
            return None
        generation = secrets.token_hex(24)
        c.execute('INSERT OR REPLACE INTO blog_style_jobs VALUES (?,?,?,?,?)',
                  (blog_id, generation, 'building', None, time.time()))
        return generation


def complete(blog_id, generation, profile=None, status='ready', error=None):
    with storage.connect() as c:
        c.execute('BEGIN IMMEDIATE')
        job = c.execute('SELECT generation FROM blog_style_jobs WHERE blog_id=?', (blog_id,)).fetchone()
        if not job or job['generation'] != generation:
            return
        if profile is not None:
            c.execute('INSERT OR IGNORE INTO blog_style_cache VALUES (?,?,?,?)',
                      (blog_id, json.dumps(profile, ensure_ascii=False), storage.now(), storage.now()))
        c.execute('UPDATE blog_style_jobs SET status=?,error=? WHERE blog_id=? AND generation=?',
                  (status, error, blog_id, generation))


def apply_profile(uid, profile, source, conn=None):
    def apply(c):
        current = c.execute('SELECT status FROM entry_sessions WHERE user_id=?', (uid,)).fetchone()
        if current['status'] == 'ready':
            return
        c.execute('INSERT INTO style_profiles (user_id,status,features,examples,post_count,created_at) VALUES (?,?,?,?,?,?)',
                  (uid, 'ready', json.dumps(profile['features'], ensure_ascii=False),
                   json.dumps(profile.get('examples', []), ensure_ascii=False), profile.get('post_count', 0), storage.now()))
        c.execute("UPDATE entry_sessions SET status='ready',source=? WHERE user_id=?", (source, uid))
    if conn is not None:
        apply(conn)
    else:
        with storage.connect() as c:
            c.execute('BEGIN IMMEDIATE')
            apply(c)


def resolve(uid):
    with storage.connect() as c:
        c.execute('BEGIN IMMEDIATE')
        row = c.execute('SELECT * FROM entry_sessions WHERE user_id=?', (uid,)).fetchone()
        if row is None:
            return {'status': 'legacy', 'source': None}
        result = {'status': row['status'], 'source': row['source'], 'blog_id': row['blog_id'], 'message': None}
        if row['status'] in ('ready', 'default'):
            return result
        cached = c.execute('SELECT profile FROM blog_style_cache WHERE blog_id=?', (row['blog_id'],)).fetchone()
        if cached:
            apply_profile(uid, json.loads(cached['profile']), 'personal', c)
            return {**result, 'status': 'ready', 'source': 'personal'}
        job = c.execute('SELECT * FROM blog_style_jobs WHERE blog_id=?', (row['blog_id'],)).fetchone()
        if job and job['status'] != 'building':
            return {**result, 'status': job['status'], 'message': job['error']}
        if not job or time.time() - job['started_at'] >= LEASE_SECONDS:
            return {**result, 'status': 'error', 'message': '분석이 중단되었어요. 다시 시도해 주세요.'}
        return result


def heartbeat(blog_id, generation):
    with storage.connect() as c:
        c.execute("UPDATE blog_style_jobs SET started_at=? WHERE blog_id=? AND generation=? AND status='building'",
                  (time.time(), blog_id, generation))


def refresh_cache(blog_id, profile):
    """[프로필 동기화] 최신 글로 다시 분석한 공개 문체로 캐시를 바꾼다 (다음에 같은 ID로 들어와도 새 문체)."""
    with storage.connect() as c:
        c.execute('INSERT OR REPLACE INTO blog_style_cache VALUES (?,?,COALESCE((SELECT created_at FROM blog_style_cache WHERE blog_id=?),?),?)',
                  (blog_id, json.dumps(profile, ensure_ascii=False), blog_id, storage.now(), storage.now()))


def mark_personal(uid):
    """동기화로 개인 문체를 얻었으면 (예전에 글이 부족해 기본 문체였어도) 개인 문체로 표시한다."""
    with storage.connect() as c:
        c.execute("UPDATE entry_sessions SET source='personal' WHERE user_id=?", (uid,))



def switch_default(uid, profile):
    """[프로필 > 문체 바꾸기] 기본 문체를 쓰는 사용자가 다른 기본 문체로 바꾼다. 새 ready 행을 더해 그게 최신 문체가 된다."""
    with storage.connect() as c:
        c.execute('BEGIN IMMEDIATE')
        c.execute('INSERT INTO style_profiles (user_id,status,features,examples,post_count,created_at) VALUES (?,?,?,?,?,?)',
                  (uid, 'ready', json.dumps(profile['features'], ensure_ascii=False),
                   json.dumps(profile.get('examples', []), ensure_ascii=False), 0, storage.now()))
