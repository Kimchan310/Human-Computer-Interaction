"""
사진 올린 뒤 백그라운드 정리: 수치 재기 → 비슷한 사진 묶기 → 설명(캡셔닝).

- 글 하나(세션)에 한 번에 하나만 돈다. 사진을 연달아 올리면 뒤 작업은 앞 작업이 끝난 뒤 남은 것만 한다.
- 설명은 사진마다 한 번만 한다 (caption이 이미 있으면 건너뜀). 사용자가 뺀 사진은 설명하지 않는다.
"""

from __future__ import annotations

import statistics
import threading
from typing import Callable, Optional

from . import photo_analysis, photo_caption, storage
from .state import SessionState

_locks: dict = {}
_locks_guard = threading.Lock()
_running: set = set()


def _lock(session_id: str) -> threading.Lock:
    with _locks_guard:
        return _locks.setdefault(session_id, threading.Lock())


def is_running(session_id: str) -> bool:
    return session_id in _running


def _session(user_id: int, session_id: str) -> Optional[SessionState]:
    raw = storage.load_session(user_id, session_id)
    return SessionState.model_validate_json(raw) if raw else None


def conversation_context(s: Optional[SessionState], limit: int = 1500) -> str:
    """캡셔닝에 줄 맥락: 사용자가 한 말(메모·답변)만. 메뉴 이름을 맞추는 데 쓴다."""
    if s is None:
        return ""
    text = "\n".join(m.content for m in s.conversation if m.role == "user" and m.kind != "skip")
    return text[-limit:]


def known_menus(photos: list[dict]) -> list[str]:
    return list(dict.fromkeys((p.get("caption") or {}).get("menu", "").strip() for p in photos
                              if (p.get("caption") or {}).get("menu", "").strip()))


def analyze_session(user_id: int, session_id: str, caption_call: Optional[Callable] = None):
    """caption_call: None이면 ANTHROPIC_API_KEY가 있을 때만 실제 Claude로 설명한다 (없으면 설명은 건너뜀)."""
    _running.add(session_id)
    try:
        with _lock(session_id):
            _analyze(user_id, session_id, caption_call)
    except Exception as e:                            # 백그라운드: 실패해도 사진은 그대로 쓸 수 있다
        print(f"[photo_service] {session_id} 정리 실패: {e}")
    finally:
        _running.discard(session_id)


def _analyze(user_id: int, session_id: str, caption_call: Optional[Callable]):
    photos = storage.list_photos(user_id, session_id)
    for p in photos:
        if p["phash"] is None or ":" not in p["phash"]:      # 구도 지문이 없는 예전 사진도 다시 잰다
            m = photo_analysis.measure(storage.photo_path(user_id, session_id, p["id"], "thumb"))
            p.update(storage.update_photo(user_id, p["id"], **m))

    s = _session(user_id, session_id)
    placed = s.article.placed_image_ids() if s else []
    for pid, change in photo_analysis.cluster(photos, placed).items():
        current = next(p for p in photos if p["id"] == pid)
        if any(current.get(k) != v for k, v in change.items()):
            storage.update_photo(user_id, pid, **change)

    call = caption_call or (photo_caption.call_claude if photo_caption.enabled() else None)
    if call is None:
        return
    photos = storage.list_photos(user_id, session_id)
    todo = [p for p in photos if p["caption"] is None and p["status"] != "excluded"]
    if not todo:
        return
    captions, _ = photo_caption.caption_photos(
        todo, lambda p: storage.photo_path(user_id, session_id, p["id"], "full"),
        context=conversation_context(s), known_menus=known_menus(photos), call=call)
    for pid, caption in captions.items():
        storage.update_photo(user_id, pid, caption=caption)


def photos_view(user_id: int, session_id: str, captioning: bool) -> dict:
    """화면용 사진 목록: 품질 경고(flags), 같은 묶음의 후보 컷 수, 정리 중인지."""
    photos = storage.list_photos(user_id, session_id)
    sharp = [p["sharpness"] for p in photos if p.get("sharpness") is not None]
    median = statistics.median(sharp) if sharp else 0.0
    for p in photos:
        flags = photo_analysis.quality_flags(p, median)
        cap = p.get("caption") or {}
        if cap.get("quality") in ("흐림", "어두움", "잘림") and cap["quality"] not in flags:
            flags.append(cap["quality"])
        if cap.get("privacy"):
            flags.append("개인정보")
        p["flags"] = flags
    return {"photos": photos, "analyzing": is_running(session_id), "captioning": captioning}
