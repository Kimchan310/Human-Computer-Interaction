from server import claude, llm


def _env(monkeypatch, anthropic="", gateway="", choice=""):
    for key in ("ANTHROPIC_API_KEY", "MINIAPP_LLM_API_KEY", "PHOTO_LLM", "WRITER_API_KEY", "FAST_API_KEY",
                "OPENAI_API_KEY", "DEEPSEEK_API_KEY"):
        monkeypatch.delenv(key, raising=False)
    if anthropic:
        monkeypatch.setenv("ANTHROPIC_API_KEY", anthropic)
    if gateway:
        monkeypatch.setenv("MINIAPP_LLM_API_KEY", gateway)
    if choice:
        monkeypatch.setenv("PHOTO_LLM", choice)


def test_provider_prefers_anthropic_then_gateway(monkeypatch):
    _env(monkeypatch)
    assert claude.provider() is None and not claude.enabled()
    _env(monkeypatch, gateway="g")
    assert claude.provider() == "gateway"
    _env(monkeypatch, anthropic="a", gateway="g")
    assert claude.provider() == "anthropic"
    _env(monkeypatch, anthropic="a", gateway="g", choice="gateway")
    assert claude.provider() == "gateway"
    _env(monkeypatch, gateway="g", choice="anthropic")
    assert claude.provider() is None


def test_gateway_converts_images_and_uses_step(monkeypatch):
    _env(monkeypatch, gateway="g")
    seen = {}

    def fake(step, system, user, schema):
        seen.update(step=step, user=user)
        return {"ok": True}

    monkeypatch.setattr(llm, "complete_json", fake)
    content = [{"type": "text", "text": "<photo index=\"0\">"},
               {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": "QUJD"}}]
    assert claude.call_json("claude-haiku-5-5", "sys", content, {}, step="photo_verify") == {"ok": True}
    assert seen["step"] == "photo_verify"
    assert seen["user"] == [{"type": "text", "text": "<photo index=\"0\">"},
                            {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64,QUJD"}}]


def test_gateway_errors_become_claude_error(monkeypatch):
    _env(monkeypatch, gateway="g")

    def boom(*a, **k):
        raise llm.LLMError("형식 오류")

    monkeypatch.setattr(llm, "complete_json", boom)
    try:
        claude.call_json("m", "sys", [{"type": "text", "text": "x"}], {}, step="photo_place")
    except claude.ClaudeError as e:
        assert "photo_place" in str(e)
    else:
        raise AssertionError("ClaudeError가 나야 함")
