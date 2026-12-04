from tests.entry_helpers import enter
import threading
import time
from fastapi.testclient import TestClient
from server import app as module
from server import storage
from server.state import SessionState

PUBLIC = {'status', 'differentiation_strength', 'experiential_strength', 'improvement', 'classification'}


def empty(status):
    return {'status': status, 'differentiation_strength': None, 'experiential_strength': None, 'improvement': None, 'classification': None}

client = TestClient(module.app)


def create():
    token = enter(client).json()['token']
    headers = {'Authorization': f'Bearer {token}'}
    sid = client.post('/api/sessions', json={}, headers=headers).json()['state']['session_id']
    body = {'title':'카페', 'blocks':[{'id':'test', 'text':'창가에 햇빛이 들어왔어요. 커피 향이 오래 남았어요.', 'locked':True}]}
    assert client.put(f'/api/sessions/{sid}/article',json=body,headers=headers).status_code == 200
    return token, headers, sid, body


def wait_result(sid, headers):
    for _ in range(200):
        result = client.get(f'/api/sessions/{sid}/analysis',headers=headers).json()
        if result['status'] != 'running': return result
        time.sleep(.01)
    raise AssertionError('analysis did not finish')


def test_analysis_is_cached_persisted_redacted_and_independent(monkeypatch):
    token, headers, sid, body = create()
    calls = []
    def analyze(*_, **__):
        calls.append(1)
        return {'status':'ready', 'differentiation_strength':'“창가에 햇빛이 들어왔어요.” 장면이 잘 보여요.',
                'experiential_strength':'“커피 향이 오래 남았어요.” 감각이 살아 있어요.', 'improvement':None,
                'classification':{'where':'카페','what':['음료']},
                'differentiation':{'score':.9,'level':'HIGH'}, 'experiential_analysis':{'primary_type':'REVIEW'}}
    monkeypatch.setattr(module, 'DEMO_MODE', False)
    monkeypatch.setattr(module, 'compute_metrics', lambda *_, **__: None)
    monkeypatch.setattr(module.final_analysis_service,'analyze',analyze)
    url=f'/api/sessions/{sid}/analysis'
    assert client.post(url,headers=headers).status_code == 200
    result=wait_result(sid,headers)
    assert result['status']=='ready' and set(result)==PUBLIC
    assert result['classification']=={'where':'카페','what':['음료']}
    assert client.post(url,headers=headers).json() == result
    assert len(calls)==1
    saved=SessionState.model_validate_json(storage.load_session(storage.user_for_token(token)['id'],sid))
    assert saved.final_analysis['differentiation']['score']==.9
    state=client.get(f'/api/sessions/{sid}',headers=headers).json()['state']
    assert state['article']['blocks'][0]['text']==body['blocks'][0]['text']
    assert 'final_analysis' not in state
    assert client.get(url).status_code==401
    body['blocks'][0]['text']='바뀐 경험을 적었어요.'
    client.put(f'/api/sessions/{sid}/article',json=body,headers=headers)
    assert client.get(url,headers=headers).json()['status']=='not_analyzed'


def test_edit_during_analysis_discards_old_result_and_deduplicates(monkeypatch):
    _,headers,sid,body=create()
    started, release=threading.Event(),threading.Event()
    calls=[]
    def analyze(*_, **__):
        calls.append(1); started.set(); release.wait(3)
        return {'status':'ready','differentiation_strength':'이전 글 분석'}
    monkeypatch.setattr(module,'DEMO_MODE',False)
    monkeypatch.setattr(module,'compute_metrics',lambda *_, **__: None)
    monkeypatch.setattr(module.final_analysis_service,'analyze',analyze)
    url=f'/api/sessions/{sid}/analysis'
    try:
        client.post(url,headers=headers); assert started.wait(2)
        client.post(url,headers=headers)
        assert len(calls)==1
        body['title']='새 제목'
        client.put(f'/api/sessions/{sid}/article',json=body,headers=headers)
    finally: release.set()
    for _ in range(200):
        with module._analysis_guard:
            active=sid in module._analysis_jobs
        if not active: break
        time.sleep(.01)
    assert client.get(url,headers=headers).json()==empty('not_analyzed')


def test_demo_does_not_present_fake_reference_results():
    _,headers,sid,_=create()
    client.post(f'/api/sessions/{sid}/analysis',headers=headers)
    assert wait_result(sid,headers)==empty('unavailable')
