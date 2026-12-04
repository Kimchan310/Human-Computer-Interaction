"""
LLM 호출 래퍼: 시스템 프롬프트 + 입력 → JSON(dict)

호출(step)마다 두 등급 중 하나의 모델을 쓴다. 둘 다 OpenAI 호환 Chat Completions API로 부른다.
  - writer: 사용자에게 보이는 문장 (질문·공감·질문 이유, 블로그 글, 문체 프로필)  기본 gpt-5.6-luna
  - fast:   화면에 안 보이는 내부 분석 (쿼리·경험 판단, 측면 추출, 지표 문장 판정) 기본 deepseek-v4-flash

설정
  기본: VibeHub LLM 게이트웨이 하나로 두 모델을 모두 부른다.
        MINIAPP_LLM_BASE_URL / MINIAPP_LLM_API_KEY  (VibeHub 배포 앱에는 자동 주입, 로컬은 server/.env)
  등급별로 따로 쓰려면 (server/.env):
  WRITER_MODEL / WRITER_API_KEY / WRITER_BASE_URL   (게이트웨이가 없으면 OPENAI_API_KEY, OpenAI 주소)
  FAST_MODEL   / FAST_API_KEY   / FAST_BASE_URL     (게이트웨이가 없으면 DEEPSEEK_API_KEY, https://api.deepseek.com)
  WRITER_STRICT_SCHEMA=1 / FAST_STRICT_SCHEMA=0     1: response_format json_schema(strict)로 형식 강제
                                                    0: JSON 모드 + 스키마를 프롬프트에 넣고 코드로 검사
  LLM_ROUTE_<STEP>=writer|fast                      호출별 등급 바꾸기 (예: LLM_ROUTE_STEP5_FOLLOWUP=fast)
  LLM_MAX_TOKENS=16000 / LLM_MAX_TOKENS_<STEP>=...  응답 최대 길이 (전체 / 호출별)
  LLM_STRICT_<STEP>=1|0                             호출별 strict 모드 (문체 프로필은 기본 0)
  LLM_REASONING_<STEP>=on|off                       호출별 추론(생각) 켜기/끄기 (측면 추출은 기본 off)
  응답이 최대 길이에서 잘리면 한 번 더 요청한다.

형식 검사에 실패하면 오류 내용을 알려 주고 한 번 더 요청한다.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from typing import Optional

MAX_TOKENS = int(os.getenv("LLM_MAX_TOKENS", "16000"))

# 호출별로 strict json_schema를 끄는 곳. 추론 모델은 생각하는 데 쓰는 토큰도 최대 길이에 포함된다.
# 문체 프로필(큰 중첩 스키마 + 긴 입력)은 strict 모드에서 가끔 추론만 하다 최대 길이까지 다 써 버렸다
# (7번 중 3번, 32000토큰으로 늘려도 같음). JSON 모드 + 코드 검사로는 6번 모두 추론 400토큰 안에 끝났다.
STEP_STRICT_SCHEMA = {
    "style_profile": False,
}


def max_tokens(step: str) -> int:
    """LLM_MAX_TOKENS_<STEP>가 있으면 그 값, 없으면 LLM_MAX_TOKENS."""
    value = os.getenv(f"LLM_MAX_TOKENS_{step.upper()}", "").strip()
    return int(value) if value else MAX_TOKENS


def strict_schema(step: str, tier: "Tier") -> bool:
    """LLM_STRICT_<STEP>=1|0 > STEP_STRICT_SCHEMA > 등급 설정(WRITER/FAST_STRICT_SCHEMA) 순."""
    value = os.getenv(f"LLM_STRICT_{step.upper()}", "").strip()
    if value:
        return value == "1"
    return STEP_STRICT_SCHEMA.get(step, tier.strict_schema)


# 호출별로 추론(생각)을 끄는 곳. 게이트웨이(LiteLLM → OpenRouter)에는 reasoning={"enabled": false}로 보낸다
# (reasoning_effort·thinking은 400으로 거절되고, reasoning.effort=low는 긴 입력에서 무시됨).
# 측면 추출: 참고 글 10편(약 1만 5천 토큰)을 넣으면 추론만 1만 2천 토큰을 써서 43~136초 걸렸다
# → 첫 답 처리 전체가 프런트 시간 제한(150초)을 넘겼다. 추론을 끄면 약 7초, 결과 형식·측면 수도 비슷했다.
# 지표(진행도): 글 반영(/draft) 응답이 이 호출을 기다린다. 추론을 켜 두면 응답이 한참 늦어
# 화면엔 '오래 걸리고 있어요'만 뜨고 새로고침해야 글이 보였다 → 추론을 끄고 시간도 짧게 자른다(STEP_TIMEOUTS).
STEP_REASONING_OFF = {"step3_aspects", "metrics"}

# 호출별 시간 제한(초)과 재시도 없음. 실패해도 되는 부가 호출만 둔다 (지표는 실패하면 진행도만 그대로).
STEP_TIMEOUTS = {"analysis_experience": 45.0, "analysis_summary": 45.0, "metrics": 25.0}


def reasoning_off(step: str) -> bool:
    """LLM_REASONING_<STEP>=on|off > STEP_REASONING_OFF 순."""
    value = os.getenv(f"LLM_REASONING_{step.upper()}", "").strip().lower()
    if value:
        return value == "off"
    return step in STEP_REASONING_OFF

# 호출별 기본 등급
ROUTES = {
    "step1_query": "fast",
    "step3_aspects": "fast",
    "metrics": "fast",
    "analysis_experience": "fast",
    "analysis_summary": "writer",

    "edit_intent": "fast",
    "step4_tail_question": "writer",
    "step5_followup": "writer",
    "opening_from_memo": "writer",
    "draft": "writer",
    "draft_final": "writer",
    "edit_request": "writer",
    "style_profile": "writer",

    # 사진 기능 (ANTHROPIC_API_KEY가 없을 때 claude.py가 이 경로로 부른다). 두 모델 모두 이미지 입력을 받는다.
    "photo_caption": "fast",     # 사진 설명 (사진 몇 장씩, 이미지 입력)
    "photo_place": "writer",     # 문단 사이 자리 고르기 (텍스트만)
    "photo_verify": "fast",      # 넣은 자리를 사진으로 다시 확인 (이미지 입력)
    "cover_photo": "fast",       # 대표 사진 추천 (사진 설명만, 텍스트)
    "photo_link": "fast",        # 답변마다 관련 사진 찾기 (사진 설명만, 텍스트. 규칙으로 못 찾을 때만)
}


class LLMError(RuntimeError):
    pass


class TruncatedError(LLMError):
    """응답이 최대 길이에서 잘림 (추론 모델이 생각만 하다 끝나는 경우 포함)"""


@dataclass
class Tier:
    name: str
    model: str
    api_key: Optional[str]
    base_url: Optional[str]
    strict_schema: bool
    token_param: str            # OpenAI 최신 모델: max_completion_tokens, 그 밖의 호환 API: max_tokens


def _env(key: str, default: Optional[str] = None) -> Optional[str]:
    value = os.getenv(key, "").strip()
    return value or default


def tier_config(name: str) -> Tier:
    gateway_url, gateway_key = _env("MINIAPP_LLM_BASE_URL"), _env("MINIAPP_LLM_API_KEY")
    if name == "writer":
        return Tier("writer", _env("WRITER_MODEL", "gpt-5.6-luna"),
                    _env("WRITER_API_KEY", gateway_key or _env("OPENAI_API_KEY")),
                    _env("WRITER_BASE_URL", gateway_url),
                    _env("WRITER_STRICT_SCHEMA", "1") == "1",
                    _env("WRITER_TOKEN_PARAM", "max_completion_tokens"))
    if name == "fast":
        return Tier("fast", _env("FAST_MODEL", "deepseek-v4-flash"),
                    _env("FAST_API_KEY", gateway_key or _env("DEEPSEEK_API_KEY")),
                    _env("FAST_BASE_URL", gateway_url or "https://api.deepseek.com"),
                    _env("FAST_STRICT_SCHEMA", "0") == "1",
                    _env("FAST_TOKEN_PARAM", "max_tokens"))
    raise ValueError(f"알 수 없는 모델 등급: {name}")


def route(step: str) -> str:
    tier = _env(f"LLM_ROUTE_{step.upper()}", ROUTES.get(step, "writer"))
    if tier not in ("writer", "fast"):
        raise ValueError(f"LLM_ROUTE_{step.upper()}는 writer 또는 fast여야 합니다: {tier}")
    return tier


# ---------------------------------------------------------------- 클라이언트
_clients: dict = {}


def _make_client(tier: Tier):
    if not tier.api_key:
        key_name = ("MINIAPP_LLM_API_KEY(VibeHub) 또는 " +
                    ("WRITER_API_KEY/OPENAI_API_KEY" if tier.name == "writer" else "FAST_API_KEY/DEEPSEEK_API_KEY"))
        raise LLMError(f"{tier.name} 모델의 API 키가 없습니다. server/.env에 {key_name}를 넣어 주세요.")
    from openai import OpenAI

    return OpenAI(api_key=tier.api_key, base_url=tier.base_url)


def _client(tier: Tier):
    key = (tier.name, tier.base_url, tier.api_key)
    if key not in _clients:
        _clients[key] = _make_client(tier)
    return _clients[key]


# ---------------------------------------------------------------- 스키마 검사
def schema_errors(value, schema: dict, path: str = "$") -> list:
    """이 프로젝트에서 쓰는 JSON 스키마 일부(object/array/string/integer/boolean/null/enum/anyOf)만 검사."""
    if "anyOf" in schema:
        if any(not schema_errors(value, s, path) for s in schema["anyOf"]):
            return []
        return [f"{path}: 허용된 형식 중 어느 것에도 맞지 않음"]
    kind = schema.get("type")
    checks = {
        "object": lambda v: isinstance(v, dict),
        "array": lambda v: isinstance(v, list),
        "string": lambda v: isinstance(v, str),
        "integer": lambda v: isinstance(v, int) and not isinstance(v, bool),
        "boolean": lambda v: isinstance(v, bool),
        "null": lambda v: v is None,
    }
    if kind in checks and not checks[kind](value):
        return [f"{path}: {kind}이어야 함"]
    if "enum" in schema and value not in schema["enum"]:
        return [f"{path}: {schema['enum']} 중 하나여야 함"]
    errors = []
    if kind == "object":
        props = schema.get("properties", {})
        for key in schema.get("required", []):
            if key not in value:
                errors.append(f"{path}.{key}: 빠짐")
        for key, sub in props.items():
            if key in value:
                errors += schema_errors(value[key], sub, f"{path}.{key}")
        if schema.get("additionalProperties") is False:
            errors += [f"{path}.{k}: 스키마에 없는 키" for k in value if k not in props]
    elif kind == "array" and "items" in schema:
        for i, item in enumerate(value):
            errors += schema_errors(item, schema["items"], f"{path}[{i}]")
    return errors


# ---------------------------------------------------------------- 호출
def _request(tier: Tier, step: str, messages: list, schema: dict, strict: bool) -> str:
    kwargs = {"model": tier.model, "messages": messages, tier.token_param: max_tokens(step)}
    if strict:
        kwargs["response_format"] = {"type": "json_schema",
                                     "json_schema": {"name": step, "schema": schema, "strict": True}}
    else:
        kwargs["response_format"] = {"type": "json_object"}
    client = _client(tier)
    if step in ("analysis_experience", "analysis_summary"):
        # 모델이 temperature를 지원하는 경우에만 명시적으로 설정한다.
        temperature = _env("ANALYSIS_TEMPERATURE")
        if temperature is not None:
            kwargs["temperature"] = float(temperature)
    if step in STEP_TIMEOUTS:
        client = client.with_options(timeout=STEP_TIMEOUTS[step], max_retries=0)
    if reasoning_off(step):
        kwargs["extra_body"] = {"reasoning": {"enabled": False}}
    try:
        resp = client.chat.completions.create(**kwargs)
    except Exception as e:
        # 게이트웨이가 아닌 API(OpenAI·DeepSeek 직접)는 reasoning 파라미터를 모를 수 있다 → 빼고 다시
        if "extra_body" not in kwargs or "reasoning" not in str(e) or type(e).__name__ != "BadRequestError":
            raise
        del kwargs["extra_body"]
        resp = client.chat.completions.create(**kwargs)
    choice = resp.choices[0]
    if getattr(choice.message, "refusal", None):
        raise LLMError(f"{step}: 모델이 응답을 거절했습니다 ({choice.message.refusal})")
    if choice.finish_reason == "length":
        raise TruncatedError(f"{step}: 응답이 최대 길이({max_tokens(step)}토큰)에서 잘렸습니다. "
                       f"server/.env의 LLM_MAX_TOKENS_{step.upper()}로 늘릴 수 있습니다")
    if not choice.message.content:
        raise LLMError(f"{step}: 텍스트 응답이 없습니다")
    return choice.message.content


def _parse(text: str):
    text = text.strip()
    if text.startswith("```"):                      # 코드 블록으로 감싼 경우
        text = text.split("\n", 1)[1] if "\n" in text else ""
        text = text.rsplit("```", 1)[0]
    return json.loads(text)


def complete_json(step: str, system: str, user, schema: dict) -> dict:
    """step은 호출 이름 (예: "step1_query"). 이름에 따라 writer/fast 모델을 고른다.
    user: 문자열, 또는 Chat Completions content 목록 ({"type": "text"} / {"type": "image_url"})."""
    tier = tier_config(route(step))
    strict = strict_schema(step, tier)
    if not strict:
        system += ("\n\n## 출력 형식\n반드시 아래 JSON 스키마에 맞는 JSON 객체 하나만 출력한다. 다른 글은 쓰지 않는다.\n"
                   + json.dumps(schema, ensure_ascii=False))
    messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]

    problem = ""
    for attempt in range(2):
        try:
            text = _request(tier, step, messages, schema, strict)
        except TruncatedError:
            if attempt == 1:
                raise
            problem = "응답이 잘림"
            continue                                  # 잘린 응답은 버리고 같은 요청을 한 번 더

        try:
            result = _parse(text)
            errors = schema_errors(result, schema)
        except json.JSONDecodeError as e:
            result, errors = None, [f"JSON이 아님 ({e})"]
        if not errors:
            return result
        problem = "; ".join(errors[:5])
        messages += [{"role": "assistant", "content": text},
                     {"role": "user", "content": f"출력 형식이 스키마와 맞지 않습니다: {problem}\n"
                                                 "스키마에 맞는 JSON 객체 하나만 다시 출력하세요."}]
    raise LLMError(f"{step}: {tier.model} 응답이 형식에 맞지 않습니다 ({problem})")
