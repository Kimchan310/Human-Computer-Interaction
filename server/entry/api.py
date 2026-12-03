"""비밀번호 없는 진입 API. 블로그 ID는 사용자 소유권 확인에 절대 쓰지 않는다."""
from typing import Optional
from uuid import UUID
import threading
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, Field
from . import default_profiles, store
from .crawler import EntryError, fetch_public_posts, normalize_blog_id, sufficient_posts
from .. import storage
from ..style_profile import extract_profile


class StartRequest(BaseModel):
    request_id: UUID
    blog_id: Optional[str] = Field(default=None, max_length=100)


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

    return router
