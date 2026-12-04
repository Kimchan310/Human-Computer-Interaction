"""LLM 호출 래퍼: 호출별 모델 배분, 형식 검사·재요청 (가짜 클라이언트, 네트워크 없음)"""

import json
from types import SimpleNamespace

import pytest

from server import llm

SCHEMA = {"type": "object", "properties": {"question": {"anyOf": [{"type": "string"}, {"type": "null"}]},
                                           "n": {"type": "integer"}},
          "required": ["question", "n"], "additionalProperties": False}


TRUNCATED = object()


class FakeClient:
    def __init__(self, replies):
        self.replies = list(replies)
        self.calls = []
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self.create))
        self.options = {}

    def with_options(self, **kwargs):              # 호출별 시간 제한 (llm.STEP_TIMEOUTS)
        self.options = kwargs
        return self

    def create(self, **kwargs):
        self.calls.append(kwargs)
        content = self.replies.pop(0)
        if isinstance(content, Exception):
            raise content
        finish = "stop"
        if content is TRUNCATED:                       # 추론만 하다 최대 길이에서 잘린 응답
            content, finish = "", "length"
        return SimpleNamespace(choices=[SimpleNamespace(
            finish_reason=finish, message=SimpleNamespace(content=content, refusal=None))])


@pytest.fixture
def fake(monkeypatch):
    clients = {}

    def install(replies):
        client = FakeClient(replies)
        monkeypatch.setattr(llm, "_make_client", lambda tier: clients.setdefault(tier.name, client))
        llm._clients.clear()
        return client
    monkeypatch.setenv("OPENAI_API_KEY", "test")
    monkeypatch.setenv("DEEPSEEK_API_KEY", "test")
    yield install
    llm._clients.clear()


def test_routes_user_facing_to_writer_and_internal_to_fast():
    assert llm.route("step4_tail_question") == "writer"
    assert llm.route("draft_final") == "writer"
    assert llm.route("step1_query") == "fast"
    assert llm.route("metrics") == "fast"
    assert llm.tier_config("writer").model == "gpt-5.6-luna"
    assert llm.tier_config("fast").model == "deepseek-v4-flash"


def test_route_override(monkeypatch):
    monkeypatch.setenv("LLM_ROUTE_STEP5_FOLLOWUP", "fast")
    assert llm.route("step5_followup") == "fast"


def test_writer_uses_strict_schema(fake):
    client = fake([json.dumps({"question": "Q", "n": 1})])
    assert llm.complete_json("step4_tail_question", "sys", "user", SCHEMA) == {"question": "Q", "n": 1}
    call = client.calls[0]
    assert call["model"] == "gpt-5.6-luna" and call["response_format"]["type"] == "json_schema"
    assert "max_completion_tokens" in call


def test_fast_uses_json_mode_and_retries_bad_output(fake):
    client = fake(['```json\n{"question": "Q"}\n```', '{"question": null, "n": 2}'])
    assert llm.complete_json("step1_query", "sys", "user", SCHEMA) == {"question": None, "n": 2}
    first, second = client.calls
    assert first["model"] == "deepseek-v4-flash" and first["response_format"] == {"type": "json_object"}
    assert "JSON 스키마" in first["messages"][0]["content"] and "max_tokens" in first
    assert "$.n: 빠짐" in second["messages"][-1]["content"]


def test_gives_up_after_two_bad_outputs(fake):
    fake(["not json", '{"question": 3, "n": 1}'])
    with pytest.raises(llm.LLMError):
        llm.complete_json("metrics", "sys", "user", SCHEMA)


def test_missing_key_is_clear_error(monkeypatch):
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)
    monkeypatch.delenv("FAST_API_KEY", raising=False)
    monkeypatch.delenv("MINIAPP_LLM_API_KEY", raising=False)  # server/.env가 로드돼 있으면 게이트웨이 키로 대체된다
    llm._clients.clear()
    with pytest.raises(llm.LLMError, match="DEEPSEEK_API_KEY"):
        llm._make_client(llm.tier_config("fast"))


def test_schema_errors():
    assert llm.schema_errors({"question": "a", "n": 1}, SCHEMA) == []
    assert llm.schema_errors({"question": "a", "n": True}, SCHEMA) == ["$.n: integer이어야 함"]
    assert "$.x: 스키마에 없는 키" in llm.schema_errors({"question": "a", "n": 1, "x": 0}, SCHEMA)


def test_vibehub_gateway_is_default_for_both_tiers(monkeypatch):
    for k in ("OPENAI_API_KEY", "DEEPSEEK_API_KEY", "WRITER_API_KEY", "FAST_API_KEY", "WRITER_BASE_URL", "FAST_BASE_URL"):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv("MINIAPP_LLM_BASE_URL", "https://gateway.example/v1")
    monkeypatch.setenv("MINIAPP_LLM_API_KEY", "gw-key")
    for name in ("writer", "fast"):
        tier = llm.tier_config(name)
        assert tier.base_url == "https://gateway.example/v1" and tier.api_key == "gw-key"
    assert llm.tier_config("writer").model == "gpt-5.6-luna"
    assert llm.tier_config("fast").model == "deepseek-v4-flash"


def test_style_profile_uses_json_mode(fake, monkeypatch):
    client = fake([json.dumps({"question": "Q", "n": 1})])
    llm.complete_json("style_profile", "sys", "user", SCHEMA)
    assert client.calls[0]["response_format"] == {"type": "json_object"}
    monkeypatch.setenv("LLM_STRICT_STYLE_PROFILE", "1")
    assert llm.strict_schema("style_profile", llm.tier_config("writer")) is True


def test_truncated_reply_is_retried_once(fake):
    client = fake([TRUNCATED, json.dumps({"question": "Q", "n": 1})])
    assert llm.complete_json("step4_tail_question", "sys", "user", SCHEMA) == {"question": "Q", "n": 1}
    assert len(client.calls) == 2 and client.calls[0]["messages"] == client.calls[1]["messages"]


def test_truncated_twice_raises(fake):
    fake([TRUNCATED, TRUNCATED])
    with pytest.raises(llm.TruncatedError, match="LLM_MAX_TOKENS_STEP4_TAIL_QUESTION"):
        llm.complete_json("step4_tail_question", "sys", "user", SCHEMA)


def test_max_tokens_per_step(monkeypatch):
    monkeypatch.setenv("LLM_MAX_TOKENS_STYLE_PROFILE", "24000")
    assert llm.max_tokens("style_profile") == 24000
    assert llm.max_tokens("draft") == llm.MAX_TOKENS


class BadRequestError(Exception):
    """openai.BadRequestError 대신 (이름으로 구분한다)"""


def test_aspects_turn_reasoning_off(fake):
    client = fake([json.dumps({"question": "Q", "n": 1})] * 2)
    llm.complete_json("step3_aspects", "sys", "user", SCHEMA)
    assert client.calls[0]["extra_body"] == {"reasoning": {"enabled": False}}
    llm.complete_json("step1_query", "sys", "user", SCHEMA)
    assert "extra_body" not in client.calls[1]


def test_reasoning_override(monkeypatch):
    monkeypatch.setenv("LLM_REASONING_STEP3_ASPECTS", "on")
    monkeypatch.setenv("LLM_REASONING_METRICS", "off")
    assert llm.reasoning_off("step3_aspects") is False
    assert llm.reasoning_off("metrics") is True


def test_reasoning_param_dropped_when_api_rejects_it(fake):
    client = fake([BadRequestError("UnsupportedParamsError: does not support parameters: ['reasoning']"),
                   json.dumps({"question": "Q", "n": 1})])
    assert llm.complete_json("step3_aspects", "sys", "user", SCHEMA) == {"question": "Q", "n": 1}
    assert "extra_body" in client.calls[0] and "extra_body" not in client.calls[1]


def test_other_bad_request_is_not_retried(fake):
    fake([BadRequestError("invalid model")])
    with pytest.raises(BadRequestError):
        llm.complete_json("step3_aspects", "sys", "user", SCHEMA)


def test_metrics_call_is_fast_and_bounded(fake):
    """지표는 /draft 응답이 기다리는 호출: 추론을 끄고, 시간 제한·재시도 없음으로 오래 붙잡지 않는다."""
    client = fake([json.dumps({"covered": [], "sentences": []})])
    llm.complete_json("metrics", "sys", "user", {"type": "object"})
    assert client.calls[0]["extra_body"] == {"reasoning": {"enabled": False}}
    assert client.options == {"timeout": llm.STEP_TIMEOUTS["metrics"], "max_retries": 0}
