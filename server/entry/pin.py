"""블로그 ID + 비밀번호 4자리 (PIN).

- 저장은 bcrypt 해시만 한다 (평문 저장 금지).
- 쉬운 번호(같은 숫자 4개, 연속 숫자)는 만들 수 없다.
- 틀린 횟수 제한: ID 기준 MAX_FAILS번 틀리면 LOCK_SECONDS 동안 잠근다 (store.py).
- IP 기준으로도 짧은 시간에 너무 많이 요청하면 막는다 (RateLimiter).
"""
import re
import threading
import time
from collections import defaultdict, deque

import bcrypt

MAX_FAILS = 5
LOCK_SECONDS = 600
PIN_RE = re.compile(r'^[0-9]{4}$')


def valid_format(pin: str) -> bool:
    return isinstance(pin, str) and bool(PIN_RE.match(pin))


def is_easy(pin: str) -> bool:
    """0000~9999 같은 숫자 4개, 0123~6789 오름차순, 9876~3210 내림차순."""
    if len(set(pin)) == 1:
        return True
    steps = {int(b) - int(a) for a, b in zip(pin, pin[1:])}
    return steps in ({1}, {-1})


def hash_pin(pin: str) -> str:
    return bcrypt.hashpw(pin.encode(), bcrypt.gensalt()).decode()


def check_pin(pin: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(pin.encode(), hashed.encode())
    except ValueError:
        return False


class RateLimiter:
    """IP마다 최근 window초 안의 요청 수를 센다 (서버 한 대 기준, 메모리)."""

    def __init__(self, limit: int = 30, window: float = 60.0):
        self.limit, self.window = limit, window
        self._hits = defaultdict(deque)
        self._lock = threading.Lock()

    def allow(self, key: str) -> bool:
        now = time.time()
        with self._lock:
            hits = self._hits[key]
            while hits and now - hits[0] >= self.window:
                hits.popleft()
            if len(hits) >= self.limit:
                return False
            hits.append(now)
            return True

    def reset(self):
        with self._lock:
            self._hits.clear()


limiter = RateLimiter()
