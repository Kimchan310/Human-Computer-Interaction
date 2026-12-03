"""API 전체 흐름 (데모 모드: 가짜 LLM, 임시 DB)"""

from fastapi.testclient import TestClient

from server.app import app

client = TestClient(app)


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def test_signup_login_profile_memo_and_writing_flow():
    r = client.post("/api/auth/signup", json={"email": "a@b.co", "password": "password1", "blog_name": "내 블로그",
                                              "blog_url": "https://blog.naver.com/someone"})
    assert r.status_code == 200, r.text
    token = r.json()["token"]
    # 백그라운드 작업(문체 프로필)은 TestClient에서 응답 직후 실행됨
    profile = client.get("/api/profile", headers=auth(token)).json()["profile"]
    assert profile["status"] == "ready" and profile["examples"]

    assert client.post("/api/auth/signup", json={"email": "a@b.co", "password": "password1", "blog_name": "x",
                                                 "blog_url": "https://blog.naver.com/x"}).status_code == 409
    assert client.post("/api/auth/login", json={"email": "a@b.co", "password": "wrongpass"}).status_code == 401
    assert client.get("/api/me").status_code == 401

    memo = client.post("/api/memos", json={"text": "비 오는 날 간 카페"}, headers=auth(token)).json()["memo"]
    r = client.post("/api/sessions", json={"memo_id": memo["id"]}, headers=auth(token)).json()
    sid, state = r["state"]["session_id"], r["state"]
    assert state["conversation"][0]["kind"] == "memo" and r["reply"].startswith("메모에")

    r = client.post(f"/api/sessions/{sid}/messages", json={"message": "토요일 오후에 창가 자리에 앉았어요"},
                    headers=auth(token)).json()
    assert r["state"]["current_question"] and r["state"]["draft_stale"]

    st = client.post(f"/api/sessions/{sid}/draft", headers=auth(token)).json()["state"]
    assert st["article"]["blocks"] and not st["draft_stale"]

    # 사용자가 첫 문단을 고치면 잠기고, 다음 글 갱신에서도 그대로
    blocks = st["article"]["blocks"]
    blocks[0] = {**blocks[0], "text": "내가 직접 쓴 첫 문단", "locked": True}
    client.put(f"/api/sessions/{sid}/article", json={"title": "내 제목", "title_locked": True, "blocks": blocks},
               headers=auth(token))
    client.post(f"/api/sessions/{sid}/messages", json={"message": "조명이 노랗고 따뜻해서 오래 앉아 있었어요"},
                headers=auth(token))
    st = client.post(f"/api/sessions/{sid}/draft", headers=auth(token)).json()["state"]
    assert st["article"]["title"] == "내 제목"
    assert st["article"]["blocks"][0] == {**blocks[0]}

    # 넘어가기 → 그만 → 지표 → 더 쓰러 가기
    r = client.post(f"/api/sessions/{sid}/messages", json={"skip": True}, headers=auth(token)).json()
    assert r["state"]["conversation"][-2]["kind"] == "skip"
    # 반영 없이 넘어가기: 대화에는 남지만 글 재료로 세지 않음
    r = client.post(f"/api/sessions/{sid}/messages", json={"message": "음악은 기억이 잘 안 나요", "include": False},
                    headers=auth(token)).json()
    assert r["state"]["conversation"][-2]["include"] is False and not r["state"]["draft_stale"]
    r = client.post(f"/api/sessions/{sid}/messages", json={"stop": True}, headers=auth(token)).json()
    assert r["state"]["finished"] and r["state"]["needs_final"] and r["state"]["draft_stale"]
    # 질문이 끝나면 최종 완성 (한 번만)
    st = client.post(f"/api/sessions/{sid}/draft", headers=auth(token)).json()["state"]
    assert not st["needs_final"] and not st["draft_stale"]
    texts = [b["text"] for b in st["article"]["blocks"]]
    assert "다음에도 또 이런 경험을 글로 남겨 보고 싶어요." in texts
    assert not any("음악은 기억이" in x for x in texts)
    st = client.post(f"/api/sessions/{sid}/metrics", headers=auth(token)).json()["state"]
    assert st["metrics"] is not None and not st["metrics_stale"]
    r = client.post(f"/api/sessions/{sid}/continue", headers=auth(token)).json()
    assert not r["state"]["finished"] and r["reply"].startswith("좋아요")

    listed = client.get("/api/sessions", headers=auth(token)).json()["sessions"]
    assert listed[0]["id"] == sid and listed[0]["title"] == "내 제목"


def test_demo_login_and_other_users_data_is_hidden():
    t1 = client.post("/api/auth/demo").json()["token"]
    t2 = client.post("/api/auth/signup", json={"email": "c@d.co", "password": "password1", "blog_name": "b",
                                               "blog_url": "https://blog.naver.com/other"}).json()["token"]
    sid = client.post("/api/sessions", json={}, headers=auth(t1)).json()["state"]["session_id"]
    assert client.get(f"/api/sessions/{sid}", headers=auth(t2)).status_code == 404
    memo = client.post("/api/memos", json={"text": "비밀 메모"}, headers=auth(t1)).json()["memo"]
    assert client.post("/api/sessions", json={"memo_id": memo["id"]}, headers=auth(t2)).status_code == 404


def test_latest_saved_tone_is_used_on_each_draft(monkeypatch):
    from server import app as module
    import json

    token = client.post('/api/auth/signup', json={
        'email': 'tone-test@example.com', 'password': 'password1',
        'blog_name': '말투 테스트', 'blog_url': 'https://blog.naver.com/tone_test',
    }).json()['token']
    headers = auth(token)
    sid = client.post('/api/sessions', json={}, headers=headers).json()['state']['session_id']
    client.post(f'/api/sessions/{sid}/messages', json={'message': '창가에서 고소한 커피를 마셨어요'}, headers=headers)
    calls = []

    def writer(step, system, user, schema):
        if step == 'metrics':                    # 글 반영 뒤 진행도 계산 (말투와 무관)
            return {'covered': [], 'sentences': []}
        profile = json.loads(user.split('<style_profile>\n')[1].split('\n</style_profile>')[0])
        calls.append(profile['features']['voice']['tone'])
        return {'title': '카페', 'blocks': [{'id': 'new', 'text': '커피가 고소했어요.'}]}

    monkeypatch.setattr(module, 'complete_json', writer)
    for tone in ['차분한 해요체', '친구에게 말하듯 반말']:
        assert client.put('/api/profile/features', json={'voice': {'tone': tone}}, headers=headers).status_code == 200
        assert client.post(f'/api/sessions/{sid}/draft', headers=headers).status_code == 200
    assert calls == ['차분한 해요체', '친구에게 말하듯 반말']

def test_edit_request_changes_article_and_reasks_question():
    token = client.post("/api/auth/demo").json()["token"]
    sid = client.post("/api/sessions", json={}, headers=auth(token)).json()["state"]["session_id"]
    client.post(f"/api/sessions/{sid}/messages", json={"message": "성수동 카페에 토요일에 갔어요"}, headers=auth(token))
    client.post(f"/api/sessions/{sid}/messages", json={"message": "조명이 노랗고 따뜻해서 오래 앉아 있었어요"},
                headers=auth(token))
    st = client.post(f"/api/sessions/{sid}/draft", headers=auth(token)).json()["state"]
    before = [b["text"] for b in st["article"]["blocks"]]
    question = st["current_question"]["question"]
    assert len(before) >= 2

    r = client.post(f"/api/sessions/{sid}/messages", json={"message": "마지막 문장은 빼줘"}, headers=auth(token)).json()
    st = r["state"]
    assert r["edited"] and r["reply"].endswith(question)
    assert st["conversation"][-2]["kind"] == "request" and not st["draft_stale"]
    assert [b["text"] for b in st["article"]["blocks"]] == before[:-1]
    assert before[-1] in st["article"]["deleted_texts"]

    # 일반 답변은 그대로 질문 루프로
    r = client.post(f"/api/sessions/{sid}/messages", json={"message": "직원분이 친절하게 설명해 주셨어요"},
                    headers=auth(token)).json()
    assert "edited" not in r and r["state"]["draft_stale"]


def test_draft_returns_progress_and_completes_when_full(monkeypatch):
    import server.app as app_module
    from server.state import Metrics

    token = client.post("/api/auth/demo").json()["token"]
    sid = client.post("/api/sessions", json={}, headers=auth(token)).json()["state"]["session_id"]
    client.post(f"/api/sessions/{sid}/messages", json={"message": "성수동 카페에 토요일에 갔어요"}, headers=auth(token))
    st = client.post(f"/api/sessions/{sid}/draft", headers=auth(token)).json()["state"]
    assert 0 <= st["progress"] < 1 and st["metrics"] and not st["finished"]

    # 진행도가 꽉 차면 질문이 자동으로 끝난다
    def full(s, complete_json, target=1200):
        return Metrics(progress=1.0, length_ratio=1.0, text_hash=s.article.text_hash())
    monkeypatch.setattr(app_module, "compute_metrics", full)
    r = client.post(f"/api/sessions/{sid}/messages", json={"message": "조명이 노랗고 따뜻해서 오래 앉아 있었어요"},
                    headers=auth(token)).json()
    hidden_question = r["state"]["conversation"][-1]["content"]
    st = client.post(f"/api/sessions/{sid}/draft", headers=auth(token)).json()["state"]
    assert st["finished"] and st["finish_reason"] == "complete" and st["needs_final"]
    assert st["conversation"][-1]["content"].startswith("글이 완성됐어요!")
    assert all(m["content"] != hidden_question for m in st["conversation"])
    st = client.post(f"/api/sessions/{sid}/draft", headers=auth(token)).json()["state"]   # 최종 완성
    assert not st["needs_final"] and st["finished"]
