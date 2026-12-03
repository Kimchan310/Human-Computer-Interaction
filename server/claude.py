"""
사진 기능 전용 모델 호출: 시스템 프롬프트 + 내용(글·사진) → JSON(dict)

두 경로 중 하나로 부른다. 내용(content)은 Anthropic 형식 블록으로 받고, 게이트웨이 경로에서는 바꿔서 보낸다.
- anthropic: ANTHROPIC_API_KEY가 있을 때. 모델은 부르는 쪽이 준 이름 (PHOTO_CAPTION_MODEL 등).
             형식은 output_config.format(json_schema)으로 강제한다.
             fallback=True: 안전 판정으로 거절되면 서버가 다른 모델로 다시 시도한다 (server-side fallback).
- gateway:   VibeHub LLM 게이트웨이 (MINIAPP_LLM_BASE_URL / MINIAPP_LLM_API_KEY). llm.py로 부른다.
             모델은 step마다 llm.ROUTES의 등급(writer/fast)을 따른다. 이때 model·effort·fallback 인자는 쓰지 않는다.
PHOTO_LLM=anthropic|gateway 로 직접 고를 수 있다. 비우면 Anthropic 키가 있으면 anthropic, 없으면 gateway.
둘 다 없으면 enabled()가 False → 부르는 쪽이 코드 규칙으로 대신한다.
"""

from __future__ import annotations

import json
import os

FALLBACK_BETA = "server-side-fallback-2026-07-01"
PHOTO_STEPS = ("photo_caption", "photo_place", "photo_verify")


class ClaudeError(RuntimeError):
    pass


def _anthropic_ready() -> bool:
    return bool(os.getenv("ANTHROPIC_API_KEY", "").strip())


def _gateway_ready() -> bool:
    from . import llm
    return all(llm.tier_config(llm.route(step)).api_key for step in PHOTO_STEPS)


def provider() -> str | None:
    """'anthropic' | 'gateway' | None(사진 모델 없음)"""
    choice = os.getenv("PHOTO_LLM", "").strip().lower()
    if choice == "anthropic":
        return "anthropic" if _anthropic_ready() else None
    if choice == "gateway":
        return "gateway" if _gateway_ready() else None
    if _anthropic_ready():
        return "anthropic"
    return "gateway" if _gateway_ready() else None


def enabled() -> bool:
    return provider() is not None


def _to_chat_content(content: list) -> list:
    """Anthropic 블록(text / image base64) → Chat Completions 블록(text / image_url data URL)"""
    out = []
    for block in content:
        if block.get("type") == "image":
            src = block["source"]
            out.append({"type": "image_url", "image_url": {"url": f"data:{src['media_type']};base64,{src['data']}"}})
        else:
            out.append({"type": "text", "text": block["text"]})
    return out


def _call_gateway(step: str, system: str, content: list, schema: dict) -> dict:
    from . import llm
    try:
        return llm.complete_json(step, system, _to_chat_content(content), schema)
    except Exception as e:                            # 연결·한도·형식 오류 모두 → 부르는 쪽이 코드 규칙으로 대신
        raise ClaudeError(f"{step}: 게이트웨이 모델 호출 실패 ({type(e).__name__}: {e})") from e


_client = None


def client():
    global _client
    if _client is None:
        import anthropic
        _client = anthropic.Anthropic(timeout=120.0, max_retries=2)
    return _client


def call_json(model: str, system: str, content: list, schema: dict, effort: str = "low",
              max_tokens: int = 8000, fallback: bool = False, step: str = "photo_caption") -> dict:
    """step: 게이트웨이 경로에서 모델 등급을 고르는 호출 이름 (llm.ROUTES)."""
    if provider() == "gateway":
        return _call_gateway(step, system, content, schema)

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
