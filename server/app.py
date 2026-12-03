"""
대화형 블로그 글쓰기 API

실행 (저장소 루트에서):
    pip install -r server/requirements.txt
    cp server/.env.example server/.env    # MINIAPP_LLM_BASE_URL, MINIAPP_LLM_API_KEY 입력
    python -m rag.build_index             # 공통 DB 벡터 인덱스 (최초 1회)
    uvicorn server.app:app --reload --port 8000

    키 없이 화면만 돌려 보려면:  DEMO_MODE=1 uvicorn server.app:app --port 8000

주요 API (로그인 후 Authorization: Bearer <token>)
    POST /api/auth/signup | login | demo | logout,  GET /api/me
    POST /api/me/password  {current_password, new_password}   비밀번호 바꾸기
    PUT  /api/me/blog      {blog_url, blog_name?}             블로그 바꾸기 (말투 다시 분석)
    DELETE /api/me         {password}                         탈퇴 (모든 데이터 삭제)
    GET  /api/profile,  POST /api/profile/refresh            문체 프로필 ('RE')
    PUT  /api/profile/features  {summary, voice{..}, layout{..}}  말투·구조 직접 고치기 (보낸 항목만)
    GET/POST /api/memos,  PUT/DELETE /api/memos/{id}   (PUT {text}: 메모 고치기, 처음 쓴 날은 그대로)
    GET/POST /api/sessions                                    작성 세션 목록 / 새 글 (memo_id로 메모에서 시작)
    GET  /api/sessions/{id}
    POST /api/sessions/{id}/messages   {message, stop, skip, include}  답변 → 다음 질문 (include=false: 반영 없이 넘어가기)
                                       글 수정 부탁("○○ 아래로 옮겨줘")이면 글만 고치고 같은 질문 (응답에 edited: true)
    POST /api/sessions/{id}/draft                             실시간 글 갱신 (질문이 끝났으면 최종 완성)
                                                              + 진행도 계산, 꽉 차면 질문 자동 종료 ('글이 완성됐어요!')
    PUT  /api/sessions/{id}/article                           사용자가 고친 글 저장 (잠금)
    POST /api/sessions/{id}/metrics                           지표 계산
    POST /api/sessions/{id}/continue                          '더 쓰러 가기'
"""

from __future__ import annotations

import os
import re
import secrets
import threading
from pathlib import Path
from typing import List, Optional

from dotenv import load_dotenv
from fastapi import BackgroundTasks, Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

load_dotenv(Path(__file__).resolve().parent / ".env")

from . import storage  # noqa: E402
from .draft_writer import (apply_edit_output, apply_user_edit, edit_by_request, merge_draft,  # noqa: E402
                           write_draft)
from .metrics import compute_metrics, length_target  # noqa: E402
from .question_loop import QuestionLoop, wants_to_stop  # noqa: E402
from .state import Article, Block, SessionState  # noqa: E402
from .style_profile import build_profile, fetch_latest_posts  # noqa: E402

DEMO_MODE = os.getenv("DEMO_MODE") == "1"

if DEMO_MODE:
    from . import demo
    complete_json, search, get_docs, fetch_posts = demo.fake_complete_json, demo.search, demo.get_docs, demo.sample_posts
else:
    from rag.retrieve import get_docs, search_similar

    from .llm import complete_json

    def search(q, exclude, k):
        return search_similar(q, exclude=exclude, k=k)

    fetch_posts = fetch_latest_posts

try:
    from openai import APIError as _APIError
except ImportError:                                  # 데모 모드에서 openai가 없어도 동작
    class _APIError(Exception):
        pass
from .llm import LLMError  # noqa: E402

DEMO_EMAIL = "demo@moa.local"

app = FastAPI()
app.add_middleware(CORSMiddleware,
                   allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
                   allow_methods=["*"], allow_headers=["*"])
storage.init_db()
loop = QuestionLoop(complete_json=complete_json, search=search, get_docs=get_docs)

_locks: dict = {}
_locks_guard = threading.Lock()


def session_lock(session_id: str) -> threading.Lock:
    with _locks_guard:
        return _locks.setdefault(session_id, threading.Lock())


# ================================================================ 인증
def current_user(authorization: str = Header(default="")) -> dict:
    token = authorization.removeprefix("Bearer ").strip()
    user = storage.user_for_token(token) if token else None
    if user is None:
        raise HTTPException(401, "로그인이 필요해요.")
    user["token"] = token
    return user


class SignupRequest(BaseModel):
    email: str
    password: str
    blog_name: str
    blog_url: str


class LoginRequest(BaseModel):
    email: str
    password: str


BLOG_URL = re.compile(r"^https://(m\.)?blog\.naver\.com/[A-Za-z0-9_-]+/?$")


def _auth_response(user: dict) -> dict:
    return {"token": storage.issue_token(user["id"]), "user": user, "profile": storage.latest_profile(user["id"])}


def _start_profile(user: dict, tasks: BackgroundTasks) -> dict:
    profile_id = storage.start_profile(user["id"])
    fetch = demo_posts if user.get("is_demo") else fetch_posts
    tasks.add_task(build_profile, user, profile_id, complete_json, fetch)
    return storage.latest_profile(user["id"])


def demo_posts(blog_url: str = "") -> list:
    from . import demo
    return demo.sample_posts()


@app.post("/api/auth/signup")
def signup(req: SignupRequest, tasks: BackgroundTasks):
    email = req.email.strip().lower()
    if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
        raise HTTPException(400, "이메일 형식을 확인해주세요.")
    if len(req.password) < 8:
        raise HTTPException(400, "비밀번호는 8자 이상이어야 해요.")
    if not req.blog_name.strip() or not BLOG_URL.match(req.blog_url.strip()):
        raise HTTPException(400, "블로그 이름과 네이버 블로그 메인화면 링크를 정확히 입력해주세요.")
    try:
        user = storage.create_user(email, req.password, req.blog_name.strip(), req.blog_url.strip())
    except storage.AuthError as e:
        raise HTTPException(409, str(e))
    res = _auth_response(user)
    res["profile"] = _start_profile(user, tasks)     # 가입하면 바로 문체 프로필 만들기 시작
    return res


@app.post("/api/auth/login")
def login(req: LoginRequest):
    try:
        user = storage.check_password(req.email.strip().lower(), req.password)
    except storage.AuthError as e:
        raise HTTPException(401, str(e))
    return _auth_response(user)


@app.post("/api/auth/demo")
def demo_login(tasks: BackgroundTasks):
    user = storage.find_user_by_email(DEMO_EMAIL)
    if user is None:
        user = storage.create_user(DEMO_EMAIL, secrets.token_urlsafe(16), "데모 블로그",
                                   "https://blog.naver.com/demo", is_demo=True)
    res = _auth_response(user)
    if res["profile"] is None:
        res["profile"] = _start_profile(user, tasks)
    return res


@app.post("/api/auth/logout")
def logout(user: dict = Depends(current_user)):
    storage.revoke_token(user["token"])
    return {"ok": True}


@app.get("/api/me")
def me(user: dict = Depends(current_user)):
    return {"user": {k: v for k, v in user.items() if k != "token"}, "profile": storage.latest_profile(user["id"]),
            "demo_mode": DEMO_MODE}


# ================================================================ 계정 설정
# 비밀번호가 틀리면 401이 아니라 400으로 답한다 (401은 화면에서 '로그인 풀림'으로 처리하기 때문).
def _not_shared_demo(user: dict):
    if user.get("is_demo"):
        raise HTTPException(403, "함께 쓰는 데모 계정은 바꿀 수 없어요.")


class PasswordRequest(BaseModel):
    current_password: str
    new_password: str


class BlogRequest(BaseModel):
    blog_url: str
    blog_name: Optional[str] = None


class DeleteAccountRequest(BaseModel):
    password: str


@app.post("/api/me/password")
def change_password(req: PasswordRequest, user: dict = Depends(current_user)):
    _not_shared_demo(user)
    if len(req.new_password) < 8:
        raise HTTPException(400, "비밀번호는 8자 이상이어야 해요.")
    try:
        storage.change_password(user["id"], req.current_password, req.new_password, keep_token=user["token"])
    except storage.AuthError as e:
        raise HTTPException(400, str(e))
    return {"ok": True}


@app.put("/api/me/blog")
def change_blog(req: BlogRequest, tasks: BackgroundTasks, user: dict = Depends(current_user)):
    """블로그 주소를 바꾸고 새 블로그로 말투를 다시 분석한다."""
    _not_shared_demo(user)
    url = req.blog_url.strip()
    if not BLOG_URL.match(url):
        raise HTTPException(400, "네이버 블로그 메인화면 링크를 정확히 입력해주세요.")
    latest = storage.latest_profile(user["id"])
    if latest and latest["status"] == "building":
        raise HTTPException(409, "말투를 분석하는 중이에요. 끝난 뒤에 바꿔 주세요.")
    blog_name = (req.blog_name or "").strip() or url.rstrip("/").rsplit("/", 1)[-1]
    updated = storage.update_blog(user["id"], blog_name, url)
    return {"user": updated, "profile": _start_profile(updated, tasks)}


@app.delete("/api/me")
def delete_account(req: DeleteAccountRequest, user: dict = Depends(current_user)):
    _not_shared_demo(user)
    try:
        storage.delete_user(user["id"], req.password)
    except storage.AuthError as e:
        raise HTTPException(400, str(e))
    return {"ok": True}


# ================================================================ 문체 프로필
@app.get("/api/profile")
def get_profile(user: dict = Depends(current_user)):
    return {"profile": storage.latest_profile(user["id"])}


@app.post("/api/profile/refresh")
def refresh_profile(tasks: BackgroundTasks, user: dict = Depends(current_user)):
    latest = storage.latest_profile(user["id"])
    if latest and latest["status"] == "building":
        return {"profile": latest}
    return {"profile": _start_profile(user, tasks)}


class VoiceEdit(BaseModel):
    """말투 (style_profile.py VOICE_FIELDS)"""
    tone: Optional[str] = None
    sentence_endings: Optional[List[str]] = None
    sentence_length: Optional[str] = None
    expressions: Optional[str] = None
    habits: Optional[List[str]] = None


class LayoutEdit(BaseModel):
    """구조 (style_profile.py LAYOUT_FIELDS)"""
    paragraphing: Optional[str] = None
    image_rhythm: Optional[str] = None
    emoji: Optional[str] = None
    hashtags: Optional[str] = None
    self_promotion: Optional[str] = None
    place_info: Optional[str] = None
    subheadings: Optional[str] = None
    flow: Optional[str] = None


class ToneEditRequest(BaseModel):
    """사용자가 고친 말투·구조. 보낸 항목만 바꾼다 (style_profile.py SCHEMA_PROFILE의 features와 같은 이름)."""
    summary: Optional[str] = None
    voice: Optional[VoiceEdit] = None
    layout: Optional[LayoutEdit] = None


def _clean_edit(value):
    if isinstance(value, list):
        return [v.strip()[:100] for v in value if v.strip()][:10]
    return value.strip()[:500]


@app.put("/api/profile/features")
def edit_profile_features(req: ToneEditRequest, user: dict = Depends(current_user)):
    """말투 직접 고치기. 다음 글 반영부터 고친 말투로 쓴다. '다시 분석'하면 새 분석으로 바뀐다."""
    _not_shared_demo(user)
    changes = {}
    for key, value in req.model_dump(exclude_none=True).items():
        if isinstance(value, dict):
            if value:
                changes[key] = {k: _clean_edit(v) for k, v in value.items()}
        else:
            changes[key] = _clean_edit(value)
    if not changes:
        raise HTTPException(400, "바꿀 내용이 없어요.")
    profile = storage.update_profile_features(user["id"], changes)
    if profile is None:
        raise HTTPException(409, "아직 분석한 말투가 없어요. 먼저 분석해 주세요.")
    return {"profile": profile}


# ================================================================ 메모
class MemoRequest(BaseModel):
    text: str


@app.get("/api/memos")
def memos(user: dict = Depends(current_user)):
    return {"memos": storage.list_memos(user["id"])}


@app.post("/api/memos")
def add_memo(req: MemoRequest, user: dict = Depends(current_user)):
    text = req.text.strip()
    if not text:
        raise HTTPException(400, "메모 내용을 입력해주세요.")
    return {"memo": storage.add_memo(user["id"], text[:2000])}


@app.put("/api/memos/{memo_id}")
def edit_memo(memo_id: str, req: MemoRequest, user: dict = Depends(current_user)):
    text = req.text.strip()
    if not text:
        raise HTTPException(400, "메모 내용을 입력해주세요.")
    memo = storage.update_memo(user["id"], memo_id, text[:2000])
    if memo is None:
        raise HTTPException(404, "메모를 찾을 수 없어요.")
    return {"memo": memo}


@app.delete("/api/memos/{memo_id}")
def delete_memo(memo_id: str, user: dict = Depends(current_user)):
    storage.delete_memo(user["id"], memo_id)
    return {"ok": True}


# ================================================================ 작성 세션
def _load(user: dict, session_id: str) -> SessionState:
    raw = storage.load_session(user["id"], session_id)
    if raw is None:
        raise HTTPException(404, "글을 찾을 수 없어요.")
    return SessionState.model_validate_json(raw)


def _save(user: dict, s: SessionState):
    storage.save_session(user["id"], s.session_id, s.model_dump_json())


def _llm_errors(fn):
    """LLM·검색 실패를 HTTP 오류로. 실패하면 상태는 저장하지 않는다."""
    try:
        return fn()
    except (LLMError, _APIError) as e:
        raise HTTPException(502, f"AI 응답을 받지 못했어요. 잠시 후 다시 시도해 주세요. ({e})")
    except FileNotFoundError as e:                   # 공통 DB 벡터 인덱스가 아직 없음
        raise HTTPException(503, str(e))


class NewSessionRequest(BaseModel):
    memo_id: Optional[str] = None


class MessageRequest(BaseModel):
    message: str = ""
    stop: bool = False
    skip: bool = False
    include: bool = True


class BlockIn(BaseModel):
    id: str = ""
    text: str
    locked: bool = False


class ArticleIn(BaseModel):
    title: str = ""
    title_locked: bool = False
    blocks: List[BlockIn] = []


@app.get("/api/sessions")
def sessions(user: dict = Depends(current_user)):
    return {"sessions": storage.list_sessions(user["id"])}


@app.post("/api/sessions")
def new_session(req: NewSessionRequest, user: dict = Depends(current_user)):
    memo = storage.get_memo(user["id"], req.memo_id) if req.memo_id else None
    if req.memo_id and memo is None:
        raise HTTPException(404, "메모를 찾을 수 없어요.")
    s, reply = _llm_errors(lambda: loop.start(memo_text=memo["text"] if memo else None,
                                              memo_id=memo["id"] if memo else None))
    _save(user, s)
    return {"reply": reply, "state": s.public_view()}


@app.get("/api/sessions/{session_id}")
def get_session(session_id: str, user: dict = Depends(current_user)):
    return {"state": _load(user, session_id).public_view()}


def _commit_loop(user: dict, working: SessionState) -> SessionState:
    """질문 루프 결과를 저장. 그사이 사용자가 고친 글·지표는 최신 것을 유지한다."""
    with session_lock(working.session_id):
        latest = _load(user, working.session_id)
        working.article, working.drafted_turns, working.metrics = latest.article, latest.drafted_turns, latest.metrics
        working.final_analysis = latest.final_analysis
        working.final_turns = latest.final_turns
        _save(user, working)
    return working


@app.post("/api/sessions/{session_id}/messages")
def send_message(session_id: str, req: MessageRequest, user: dict = Depends(current_user)):
    working = _load(user, session_id)
    message = req.message.strip()
    # 질문에 대한 답이 아니라 글 수정 부탁이면: 질문 루프는 그대로 두고 글만 고친 뒤 같은 질문을 다시 보여 준다
    if message and req.include and not (req.stop or req.skip or wants_to_stop(message)):
        instruction = _llm_errors(lambda: loop.detect_edit_request(working, message))
        if instruction:
            return _edit_request(user, working, message, instruction)
    reply = _llm_errors(lambda: loop.handle_user_message(working, req.message, stop=req.stop,
                                                               skip=req.skip, include=req.include))
    return {"reply": reply, "state": _commit_loop(user, working).public_view()}


def _edit_request(user: dict, working: SessionState, message: str, instruction: str) -> dict:
    profile = storage.latest_profile(user["id"], ready_only=True)
    output = _llm_errors(lambda: edit_by_request(working, instruction, profile, complete_json))
    with session_lock(working.session_id):
        latest = _load(user, working.session_id)     # LLM이 고치는 동안 사용자가 고친 문단도 잠금 유지
        latest.article = apply_edit_output(latest.article, output)
        reply = loop.record_edit_request(latest, message, instruction, output.get("reply", ""))
        _save(user, latest)
    return {"reply": reply, "state": latest.public_view(), "edited": True}


@app.post("/api/sessions/{session_id}/continue")
def continue_writing(session_id: str, user: dict = Depends(current_user)):
    working = _load(user, session_id)
    if not working.finished:
        raise HTTPException(409, "아직 대화가 진행 중이에요.")
    if working.metrics is None or working.metrics.text_hash != working.article.text_hash():
        target = length_target(storage.latest_profile(user["id"], ready_only=True))
        working.metrics = _llm_errors(lambda: compute_metrics(working, complete_json, target))
    reply = _llm_errors(lambda: loop.reopen(working, list(working.metrics.missing)))
    with session_lock(session_id):
        latest = _load(user, session_id)
        working.article, working.drafted_turns, working.final_turns = (latest.article, latest.drafted_turns,
                                                                       latest.final_turns)
        working.final_analysis = latest.final_analysis
        _save(user, working)
    return {"reply": reply, "state": working.public_view()}


@app.put("/api/sessions/{session_id}/article")
def edit_article(session_id: str, req: ArticleIn, user: dict = Depends(current_user)):
    edited = Article(title=req.title, title_locked=req.title_locked,
                     blocks=[Block(id=b.id, text=b.text, locked=b.locked) if b.id else
                             Block(text=b.text, locked=b.locked) for b in req.blocks])
    with session_lock(session_id):
        s = _load(user, session_id)
        s.article = apply_user_edit(s.article, edited)
        _save(user, s)
    return {"state": s.public_view()}


@app.post("/api/sessions/{session_id}/draft")
def update_draft(session_id: str, user: dict = Depends(current_user)):
    snapshot = _load(user, session_id)
    if snapshot.material_count() == 0:
        return {"state": snapshot.public_view()}     # 아직 쓸 재료가 없음
    final = snapshot.needs_final()                    # 질문이 끝났으면 글 전체를 다듬는 최종 완성
    profile = storage.latest_profile(user["id"], ready_only=True)
    output = _llm_errors(lambda: write_draft(snapshot, profile, complete_json, final=final))
    with session_lock(session_id):
        latest = _load(user, session_id)             # LLM이 쓰는 동안 사용자가 고친 문단도 잠금 유지
        latest.article = merge_draft(latest.article, output)
        latest.drafted_turns = max(latest.drafted_turns, snapshot.material_count())
        if final:
            latest.final_turns = snapshot.material_count()
        _save(user, latest)
    return {"state": _update_progress(user, latest, profile).public_view()}


def _update_progress(user: dict, s: SessionState, profile) -> SessionState:
    """글 반영 뒤 진행도(지표)를 다시 계산한다. 꽉 차면 질문을 끝낸다 ('글이 완성됐어요!').
    지표 계산이 실패해도 글 반영은 이미 저장됐으므로 오류로 돌려주지 않는다 (진행도만 그대로)."""
    try:
        metrics = compute_metrics(s, complete_json, length_target(profile))
    except (LLMError, _APIError, FileNotFoundError):
        return s
    with session_lock(s.session_id):
        latest = _load(user, s.session_id)
        if latest.article.text_hash() != metrics.text_hash:   # 그사이 사용자가 글을 고침 → 다음 반영 때 계산
            return latest
        latest.metrics = metrics
        if metrics.progress >= 1:
            loop.complete(latest)
        _save(user, latest)
    return latest


@app.post("/api/sessions/{session_id}/metrics")
def update_metrics(session_id: str, user: dict = Depends(current_user)):
    snapshot = _load(user, session_id)
    target = length_target(storage.latest_profile(user["id"], ready_only=True))
    metrics = _llm_errors(lambda: compute_metrics(snapshot, complete_json, target))
    with session_lock(session_id):
        latest = _load(user, session_id)
        latest.metrics = metrics
        _save(user, latest)
    return {"state": latest.public_view()}


@app.get("/healthz")
def healthz():
    return {"ok": True, "demo_mode": DEMO_MODE}


# 완성 글 분석은 저장/글 생성 요청과 분리하여 백그라운드 실행한다.
from concurrent.futures import ThreadPoolExecutor
from .analysis import service as final_analysis_service
from .analysis.config import Settings as AnalysisSettings

_analysis_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="final-analysis")
_analysis_jobs = set()
_analysis_guard = threading.Lock()


def _analysis_settings():
    return AnalysisSettings.from_env()


def _analysis_key(s, settings):
    return final_analysis_service.cache_key(s.article, s.article_type, settings, DEMO_MODE, s.source_doc_id, s.source_url)


def _run_final_analysis(user, snapshot, settings, key):
    try:
        if DEMO_MODE:
            # 데모의 가짜 검색 문서를 실제 비교 자료처럼 평가하지 않는다.
            result = {"status": "unavailable", "summary": None, "reason": "demo_mode"}
        else:
            result = final_analysis_service.analyze(snapshot.article, snapshot.article_type, complete_json,
                final_analysis_service.real_search, final_analysis_service.real_encode, settings,
                snapshot.source_doc_id, snapshot.source_url)
        with session_lock(snapshot.session_id):
            latest = _load(user, snapshot.session_id)
            if _analysis_key(latest, settings) == key:
                latest.final_analysis = {**result, "key": key}
                _save(user, latest)
    except Exception:
        # 삭제/동시 수정/분석 장애가 기존 글 저장 결과를 바꾸지 않게 한다.
        try:
            with session_lock(snapshot.session_id):
                latest = _load(user, snapshot.session_id)
                if _analysis_key(latest, settings) == key:
                    latest.final_analysis = {"key": key, "status": "unavailable", "summary": None}
                    _save(user, latest)
        except Exception:
            pass
    finally:
        with _analysis_guard:
            _analysis_jobs.discard(snapshot.session_id)


@app.get("/api/sessions/{session_id}/analysis")
def get_final_analysis(session_id: str, user: dict = Depends(current_user)):
    s = _load(user, session_id)
    try:
        key = _analysis_key(s, _analysis_settings())
        return final_analysis_service.public_result(s.final_analysis, key)
    except Exception:
        return {"status": "unavailable", "summary": None}


@app.post("/api/sessions/{session_id}/analysis")
def start_final_analysis(session_id: str, user: dict = Depends(current_user)):
    # 완료 화면에서 호출하며 기존 대화의 finished 상태는 변경하지 않는다.
    s = _load(user, session_id)
    try:
        settings = _analysis_settings()
        key = _analysis_key(s, settings)
    except Exception:
        return {"status": "unavailable", "summary": None}
    with _analysis_guard:
        with session_lock(session_id):
            s = _load(user, session_id)
            key = _analysis_key(s, settings)
            cached = final_analysis_service.public_result(s.final_analysis, key)
            if cached['status'] in ('ready', 'unavailable'):
                return cached
            if session_id in _analysis_jobs:
                return {"status": "running", "summary": None}
            if len(_analysis_jobs) >= 8:
                return {"status": "unavailable", "summary": None}
            if s.needs_final():
                return {"status": "not_analyzed", "summary": None}
            s.final_analysis = {"status": "running", "key": key, "summary": None}
            _save(user, s)
            _analysis_jobs.add(session_id)
        _analysis_pool.submit(_run_final_analysis, user, s, settings, key)
    return {"status": "running", "summary": None}
