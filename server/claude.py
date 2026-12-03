"""
Claude 호출 (사진 기능 전용): 시스템 프롬프트 + 내용(글·사진) → JSON(dict)

- 키: ANTHROPIC_API_KEY (server/.env). 없으면 enabled()가 False → 부르는 쪽이 코드 규칙으로 대신한다.
- 형식: output_config.format(json_schema)으로 강제한다.
- fallback=True: 안전 판정으로 거절되면 서버가 다른 모델로 다시 시도한다 (server-side fallback, Sonnet 5.5 이상).
"""

from __future__ import annotations

import json
import os

FALLBACK_BETA = "server-side-fallback-2026-07-01"


class ClaudeError(RuntimeError):
    pass


def enabled() -> bool:
    return bool(os.getenv("ANTHROPIC_API_KEY", "").strip())


_client = None


def client():
    global _client
    if _client is None:
        import anthropic
        _client = anthropic.Anthropic(timeout=120.0, max_retries=2)
    return _client


def call_json(model: str, system: str, content: list, schema: dict, effort: str = "low",
              max_tokens: int = 8000, fallback: bool = False) -> dict:
    import anthropic

    extra = {"extra_headers": {"anthropic-beta": FALLBACK_BETA}, "extra_body": {"fallbacks": "default"}} if fallback else {}
    try:
        resp = client().messages.create(
            model=model, max_tokens=max_tokens, system=system,
            messages=[{"role": "user", "content": content}],
            output_config={"effort": effort, "format": {"type": "json_schema", "schema": schema}},
            **extra,
        )
    except anthropic.APIConnectionError as e:
        raise ClaudeError(f"Claude에 연결하지 못했어요: {e}")
    except anthropic.RateLimitError as e:
        raise ClaudeError(f"Claude 사용량 한도에 걸렸어요: {e}")
    except anthropic.APIStatusError as e:
        raise ClaudeError(f"Claude 오류 {e.status_code}: {e.message}")
    if resp.stop_reason == "refusal":
        raise ClaudeError("Claude가 요청을 거절했어요.")
    if resp.stop_reason == "max_tokens":
        raise ClaudeError("Claude 응답이 최대 길이에서 잘렸어요.")
    text = next((b.text for b in resp.content if b.type == "text"), "")
    try:
        return json.loads(text)
    except json.JSONDecodeError as e:
        raise ClaudeError(f"Claude 응답이 JSON이 아니에요: {e}")
