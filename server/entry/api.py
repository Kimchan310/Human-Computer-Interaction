"""진입 API. 블로그 ID만으로는 이전 기록을 열지 않는다: 블로그 ID + 비밀번호 4자리(register/login)로만 연다.
"ID 없이 진행하기"는 비밀번호 없는 탭 세션(start)."""
from typing import Dict, Optional
from uuid import UUID
import threading
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from . import default_profiles, pin as pins, publish, store
from .crawler import EntryError, fetch_public_posts, normalize_blog_id, sufficient_posts
from .. import storage
from ..style_profile import extract_profile


class StartRequest(BaseModel):
    request_id: UUID
    blog_id: Optional[str] = Field(default=None, max_length=100)


class CheckRequest(BaseModel):
    blog_id: str = Field(min_length=1, max_length=100)


class RegisterRequest(BaseModel):
    request_id: UUID
    blog_id: str = Field(min_length=1, max_length=100)
    pin: str = Field(min_length=1, max_length=10)


class LoginRequest(BaseModel):
    blog_id: str = Field(min_length=1, max_length=100)
    pin: str = Field(min_length=1, max_length=10)


EASY_PIN = '0000, 1234 같은 쉬운 번호는 쓸 수 없어요.'


def limit(request: Request):
    """IP 기준: 1분에 30번이 넘는 ID 확인·등록·로그인 요청은 막는다."""
    host = request.client.host if request.client else 'unknown'
    if not pins.limiter.allow(host):
        raise HTTPException(429, '요청이 너무 많아요. 잠시 후 다시 시도해 주세요.')


def blog_of(raw):
    try:
        return normalize_blog_id(raw)
    except (EntryError, ValueError) as e:
        raise HTTPException(400, str(e))


class DefaultRequest(BaseModel):
    profile_id: str = Field(min_length=1, max_length=100)


def run_analysis(blog_id, generation, complete_json):
    stopped = threading.Event()
    def keep_alive():
        while not stopped.wait(30):
            store.heartbeat(blog_id, generation)
    worker = threading.Thread(target=keep_alive, daemon=True)
    worker.start()
    try:
        posts = sufficient_posts(fetch_public_posts(blog_id))
        features, examples = extract_profile(posts, complete_json)
        if not features.get('voice') or not features.get('layout'):
            raise ValueError('empty profile')
        store.complete(blog_id, generation, {'features': features, 'examples': examples, 'post_count': len(posts)})
    except EntryError as e:
        store.complete(blog_id, generation, status=e.code, error=str(e))
    except Exception:
        store.complete(blog_id, generation, status='analysis_error',
                       error='문체를 분석하지 못했어요. 잠시 후 다시 시도해 주세요.')
    finally:
        stopped.set()
        worker.join(timeout=1)


# [프로필 동기화] 사용자별 마지막 실패 문구. 분석 중에는 새 'building' 행이 생기고,
# 실패하면 그 행을 지워 이전 문체를 그대로 쓴다 (글쓰기는 늘 마지막 ready 문체를 쓴다).
REFRESH_ERRORS: Dict[int, str] = {}


def run_refresh(uid, blog_id, profile_id, complete_json):
    try:
        posts = sufficient_posts(fetch_public_posts(blog_id))
        features, examples = extract_profile(posts, complete_json)
        if not features.get('voice') or not features.get('layout'):
            raise ValueError('empty profile')
        storage.finish_profile(profile_id, features, examples, len(posts))
        store.refresh_cache(blog_id, {'features': features, 'examples': examples, 'post_count': len(posts)})
        store.mark_personal(uid)
    except Exception as e:
        REFRESH_ERRORS[uid] = str(e) if isinstance(e, EntryError) else '문체를 다시 분석하지 못했어요. 잠시 후 다시 시도해 주세요.'
        with storage.connect() as c:
            c.execute("DELETE FROM style_profiles WHERE id=? AND status='building'", (profile_id,))


def catalog():
    # 잘못된 협업 데이터는 선택 가능한 프로필로 노출하지 않는다.
    result, seen = [], set()
    for item in default_profiles.DEFAULT_PROFILES:
        if not isinstance(item, dict):
            continue
        profile = item.get('profile')
        if (not isinstance(item.get('id'), str) or not item['id'] or item['id'] in seen
                or len(item['id']) > 100 or not isinstance(item.get('name'), str) or not item['name'].strip()
                or not isinstance(item.get('description'), str) or not isinstance(profile, dict)
                or not isinstance(profile.get('features'), dict) or not profile['features']
                or not isinstance(profile.get('examples', []), list)
                or not isinstance(profile['features'].get('voice'), dict)
                or not isinstance(profile['features'].get('layout'), dict)
                or any(not isinstance(ex, dict) or not isinstance(ex.get('excerpt'), str) for ex in profile.get('examples', []))):
            continue
        result.append(item)
        seen.add(item['id'])
    return result


def sample_sentences(item):
    # 카드에 보여 줄 예시 문장. 원문 발췌(examples)는 보내지 않는다.
    value = item.get('sample_sentences')
    if not isinstance(value, list):
        return []
    return [s for s in value if isinstance(s, str) and s.strip()]


def make_router(session_user, complete_json):
    router = APIRouter(prefix='/api/entry', tags=['entry'])

    def schedule(blog_id, tasks):
        generation = store.claim(blog_id)
        if generation:
            tasks.add_task(run_analysis, blog_id, generation, complete_json)

    @router.post('/start')
    def start(req: StartRequest, tasks: BackgroundTasks):
        if req.request_id.version != 4:
            raise HTTPException(400, '요청 번호를 다시 생성해 주세요.')
        try:
            blog_id = normalize_blog_id(req.blog_id) if req.blog_id is not None else None
            user = store.create_session(str(req.request_id), blog_id)
        except (EntryError, ValueError) as e:
            raise HTTPException(400, str(e))
        if blog_id and store.entry_for(user["id"])["status"] != "ready":
            schedule(blog_id, tasks)
        state = store.resolve(user['id'])
        return {'token': storage.issue_token(user['id']), 'user': user,
                'profile': storage.latest_profile(user['id']), 'entry': state}

    def signed_in(user, tasks):
        entry = store.entry_for(user['id'])
        if entry['blog_id'] and entry['status'] != 'ready':
            schedule(entry['blog_id'], tasks)
        return {'token': storage.issue_token(user['id']), 'user': user,
                'profile': storage.latest_profile(user['id']), 'entry': store.resolve(user['id'])}

    @router.post('/check', dependencies=[Depends(limit)])
    def check(req: CheckRequest):
        """① ID 확인: 비밀번호가 정해진 ID인지만 알려 준다."""
        blog_id = blog_of(req.blog_id)
        return {'blog_id': blog_id, 'registered': store.is_registered(blog_id)}

    @router.post('/register', dependencies=[Depends(limit)])
    def register(req: RegisterRequest, tasks: BackgroundTasks):
        """② 처음 쓰는 ID에 비밀번호 4자리를 정하고 바로 들어간다 (문체 분석 시작)."""
        if req.request_id.version != 4:
            raise HTTPException(400, '요청 번호를 다시 생성해 주세요.')
        blog_id = blog_of(req.blog_id)
        if not pins.valid_format(req.pin):
            raise HTTPException(400, '비밀번호는 숫자 4자리로 정해 주세요.')
        if pins.is_easy(req.pin):
            raise HTTPException(400, EASY_PIN)
        try:
            user = store.register(str(req.request_id), blog_id, pins.hash_pin(req.pin))
        except ValueError as e:
            raise HTTPException(400, str(e))
        if user is None:
            raise HTTPException(409, '이미 비밀번호가 정해진 블로그 ID예요. 비밀번호로 들어와 주세요.')
        return signed_in(user, tasks)

    @router.post('/login', dependencies=[Depends(limit)])
    def login(req: LoginRequest, tasks: BackgroundTasks):
        """③ ID + 비밀번호 확인 후 그 ID의 작업 공간(메모, 글, 문체)으로 들어간다.
        틀리면 401 {message, remaining}, 잠기면 423 {message, locked_until(초 단위 시각)}."""
        blog_id = blog_of(req.blog_id)
        result, value = store.login(blog_id, req.pin if pins.valid_format(req.pin) else '')
        if result == 'unknown':
            raise HTTPException(404, '비밀번호가 정해지지 않은 블로그 ID예요.')
        if result == 'locked':
            raise HTTPException(423, {'message': '여러 번 틀려서 10분 뒤에 다시 시도할 수 있어요.', 'locked_until': value})
        if result == 'wrong':
            raise HTTPException(401, {'message': '비밀번호가 맞지 않아요. {n}번 더 틀리면 10분 동안 잠겨요.',
                                      'remaining': value})
        return signed_in(value, tasks)

    @router.get('')
    def status(user=Depends(session_user)):
        state = store.resolve(user['id'])
        return {'entry': state, 'profile': storage.latest_profile(user['id'])}

    @router.post('/retry')
    def retry(tasks: BackgroundTasks, user=Depends(session_user)):
        entry = store.entry_for(user['id'])
        if not entry or not entry['blog_id']:
            raise HTTPException(400, '블로그 ID를 먼저 입력해 주세요.')
        if entry['status'] != 'ready':
            schedule(entry['blog_id'], tasks)
        return {'entry': store.resolve(user['id']), 'profile': storage.latest_profile(user['id'])}

    @router.post('/refresh')
    def refresh(tasks: BackgroundTasks, user=Depends(session_user)):
        """[프로필 동기화] 블로그 최신 공개 글로 문체를 다시 분석한다. 끝날 때까지 글쓰기는 이전 문체를 쓴다."""
        entry = store.entry_for(user['id'])
        if not entry or not entry['blog_id']:
            raise HTTPException(400, '블로그 ID로 들어온 경우에만 다시 분석할 수 있어요.')
        latest = storage.latest_profile(user['id'])
        if latest and latest['status'] == 'building':
            raise HTTPException(409, '이미 문체를 분석하고 있어요.')
        REFRESH_ERRORS.pop(user['id'], None)
        profile_id = storage.start_profile(user['id'])
        tasks.add_task(run_refresh, user['id'], entry['blog_id'], profile_id, complete_json)
        return {'profile': storage.latest_profile(user['id']), 'error': None}

    @router.get('/refresh')
    def refresh_status(user=Depends(session_user)):
        """동기화 진행: 분석 중이면 profile.status가 building. 실패했으면 error에 이유 (이전 문체는 그대로)."""
        return {'profile': storage.latest_profile(user['id']), 'error': REFRESH_ERRORS.get(user['id'])}

    @router.get('/publish-cycle')
    def publish_cycle(user=Depends(session_user)):
        """[프로필 > 발행 주기] 내 블로그 최근 글 30개로 주간 · 월간 발행 수 (표본 블로거와 같은 기준).
        reason: no_blog(블로그 ID 없이 들어옴) · few_posts(글이 2개 미만) · error(네이버를 못 읽음)"""
        entry = store.entry_for(user['id'])
        if not entry or not entry['blog_id']:
            return {'mine': None, 'reason': 'no_blog'}
        try:
            return publish.cycle_for(entry['blog_id'])
        except publish.PublishError as e:
            return {'mine': None, 'reason': 'error', 'message': str(e)}

    @router.get('/defaults')
    def defaults():
        return {'profiles': [{'id': p['id'], 'name': p['name'], 'description': p['description'],
                              'sample_sentences': sample_sentences(p)} for p in catalog()]}

    @router.post('/default')
    def select_default(req: DefaultRequest, user=Depends(session_user)):
        state = store.resolve(user['id'])
        if state['status'] not in ('default', 'insufficient'):
            raise HTTPException(409, '기본 문체를 선택할 수 있는 진입 단계가 아닙니다.')
        item = next((p for p in catalog() if p['id'] == req.profile_id), None)
        if item is None:
            raise HTTPException(404, '선택한 기본 문체를 찾지 못했어요. 목록을 새로 불러와 주세요.')
        store.apply_profile(user['id'], {**item['profile'], 'post_count': 0}, 'default')
        return {'entry': store.resolve(user['id']), 'profile': storage.latest_profile(user['id'])}

    @router.post('/default/change')
    def change_default(req: DefaultRequest, user=Depends(session_user)):
        """[프로필 > 문체 바꾸기] 기본 문체로 시작한 사용자만 다른 기본 문체로 바꿀 수 있다."""
        state = store.resolve(user['id'])
        if state.get('source') != 'default' or state['status'] != 'ready':
            raise HTTPException(409, '기본 문체를 쓰는 경우에만 문체를 바꿀 수 있어요.')
        latest = storage.latest_profile(user['id'])
        if latest and latest['status'] == 'building':
            raise HTTPException(409, '이미 문체를 분석하고 있어요.')
        item = next((p for p in catalog() if p['id'] == req.profile_id), None)
        if item is None:
            raise HTTPException(404, '선택한 기본 문체를 찾지 못했어요. 목록을 새로 불러와 주세요.')
        store.switch_default(user['id'], item['profile'])
        return {'entry': store.resolve(user['id']), 'profile': storage.latest_profile(user['id'])}

    return router
