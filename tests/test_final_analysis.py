"""임베딩·LLM을 제어한 분석 검증. 실제 모델의 품질 평가와 구분한다."""
import math
from dataclasses import replace
import pytest

from server.analysis.config import Settings
from server.analysis import differentiation as diff, evaluation, experience, summary, service
from server.state import Article, Block, SessionState

TEXT = '창가에 앉으니 부드러운 햇빛이 테이블 위로 길게 들어왔어요. 저는 평소보다 쌉싸름한 커피 향이 오래 남아 천천히 마시게 되었어요.'
REFS = [{'doc_id': str(i), 'url': f'https://example.com/{i}', 'body': f'참고 {i}의 실내 분위기와 테이블 모습입니다. 참고 {i}의 커피와 메뉴를 소개합니다.', 'score': .8} for i in range(4)]


def encoder(cos):
    own = {diff.content_text(x) for x in diff.units(TEXT)}
    return lambda texts: [[1., 0.] if x in own else [cos, math.sqrt(1-cos*cos)] for x in texts]


@pytest.mark.parametrize('cos,level', [(.9, 'LOW'), (.65, 'MEDIUM'), (.2, 'HIGH')])
def test_quantitative_levels_from_actual_unit_embeddings(cos, level):
    result = diff.analyze(TEXT, '카페', None, lambda q,k: REFS, encoder(cos), Settings())
    assert result['level'] == level
    assert result['score'] == pytest.approx(1-cos)
    assert result['reference_count'] == 4
    assert result['evidence'][0]['quote'] in TEXT
    assert result['thresholds']['calibrated'] is False


def test_reference_dedup_self_exclusion_type_priority():
    same = [{**d, 'article_type': 'restaurant'} for d in REFS[:3]]
    candidates = [
        {'doc_id': 'self', 'body': TEXT, 'score': 1},
        {'doc_id': 'self2', 'body': TEXT.replace(' ', ''), 'score': 1},
        {**same[0], 'doc_id': 'url-duplicate'},
        *same,
        {**REFS[3], 'article_type': 'travel'},
    ]
    r = diff.analyze(TEXT, '', 'restaurant', lambda q,k: candidates, encoder(.7), Settings())
    assert r['reference_count'] == 3 and r['comparison_scope'] == 'same_type'
    assert 'self' not in r['reference_ids'] and 'self2' not in r['reference_ids']
    # 명시적인 원본 ID/URL도 제외한다.
    r = diff.analyze(TEXT, '', None, lambda q,k: REFS[:3], encoder(.7), Settings(), source_id='0')
    assert r['status'] == 'insufficient_references'


def test_missing_type_uses_topic_fallback_and_filters_low_relevance():
    r = diff.analyze(TEXT, '', 'unknown', lambda q,k: REFS, encoder(.7), Settings())
    assert r['comparison_scope'] == 'topic_fallback'
    r = diff.analyze(TEXT, '', None, lambda q,k: [{**d, 'score': .1} for d in REFS], encoder(.7), Settings())
    assert r['score'] is None and r['level'] is None


def test_short_text_does_not_claim_high_difference():
    r = diff.analyze('커피를 마셨다.', '', None, lambda *_: pytest.fail('no retrieval'), None, Settings())
    assert r['status'] == 'insufficient_text' and r['score'] is None


def test_common_facts_weight_and_numeric_mask():
    assert diff.weight('영업시간 10:00 가격 5000원') < diff.weight('저는 식감이 아쉬웠어요')
    assert diff.content_text('커피 5000원 10:00') == diff.content_text('커피 9000원 15:30')


def response(primary='VIVID', quote=TEXT):
    return {'classification': {'where': '카페', 'what': ['음료']}, 'primary_type': primary,
            'type_scores': {t: 3 if t == primary else 0 for t in experience.TYPES},
            'evidence': {t: [quote] if t == primary else [] for t in experience.TYPES}}


@pytest.mark.parametrize('kind', experience.TYPES)
def test_all_experiential_types_and_exact_evidence(kind):
    result = experience.analyze(TEXT, None, lambda *_: response(kind))
    assert result['primary_type'] == kind and result['evidence'][kind] == [TEXT]


def test_information_only_and_mixed_tie():
    info = '영업시간은 오전 열 시부터 오후 여덟 시까지입니다.'
    r = experience.analyze(info, None, lambda *_: response('INFORMATIONAL', info))
    assert r['primary_type'] == 'INFORMATIONAL'
    mixed = response('PERSONAL')
    mixed['type_scores']['VIVID'] = 3; mixed['evidence']['VIVID'] = [TEXT]
    r = experience.analyze(TEXT, None, lambda *_: mixed)
    assert r['primary_type'] == 'PERSONAL' and r['secondary_type'] == 'VIVID'


def test_invented_quotes_and_invalid_scores_cannot_establish_characteristics():
    with pytest.raises(ValueError):
        experience.analyze(TEXT, None, lambda *_: response(quote='원문에 없는 감정'))
    bad = response(); bad['type_scores']['VIVID'] = 4
    with pytest.raises(ValueError):
        experience.analyze(TEXT, None, lambda *_: bad)


@pytest.mark.parametrize('level', ['HIGH', 'MEDIUM', 'LOW'])
@pytest.mark.parametrize('kind', experience.TYPES)
def test_24_combinations_are_neutral_single_sentences(level, kind):
    sentence = summary.fallback({'status': 'success', 'level': level}, {'primary_type': kind})
    assert summary.acceptable(sentence, True, level)
    assert '비교한 글' in sentence


@pytest.mark.parametrize('bad', [
 '완성된 글은 평범하고 경험이 부족한 글이에요.',
 '완성된 글은 최고의 글이에요.',
 '완성된 글은 독자에게 유용한 글이에요.',
 '완성된 글은 90점을 받은 글이에요.',
 '완성된 글은 정보가 있는 글이에요. 수정하세요.',
 '완성된 글은 글이에요? 더 써보세요.',
])
def test_summary_rejects_grades_judgments_and_suggestions(bad):
    assert not summary.acceptable(bad, False)


FIRST = '창가에 앉으니 부드러운 햇빛이 테이블 위로 길게 들어왔어요.'


def test_retrieval_failure_still_returns_grounded_experience_strength():
    def failing(*_): raise RuntimeError('index missing')
    calls = []
    def llm(step, *_):
        calls.append(step)
        if step == 'analysis_experience':
            return response(quote=FIRST)
        return {'differentiation_strength': {'quote': '', 'explanation': '비교할 글이 없어요.'},
                'experiential_strength': {'quote': FIRST, 'explanation': '햇빛이 드는 장면을 그대로 그려 현장감이 살아 있어요.'}}
    article = Article(title='카페', blocks=[Block(text=TEXT)])
    result = service.analyze(article, None, llm, failing, None, Settings())
    assert result['status'] == 'ready'
    assert result['differentiation']['status'] == 'failed'
    # 비교 근거가 없으면 차별점은 꾸미지 않고 일반 문장, 경험 장점은 원문 인용으로만
    assert result['differentiation_strength'] == evaluation.GENERAL_STRENGTHS['differentiation_strength']
    assert result['experiential_strength'].startswith(f'“{FIRST}”')
    assert result['classification'] == {'where': '카페', 'what': ['음료']}
    assert calls == ['analysis_experience', 'analysis_summary']


def test_experience_failure_does_not_invent_strengths():
    def failing(*_): raise RuntimeError('llm unavailable')
    result = service.analyze(Article(blocks=[Block(text=TEXT)]), None, failing, lambda *_: [], None, Settings())
    assert result['status'] == 'ready'
    for key in ('differentiation_strength', 'experiential_strength'):
        assert result[key] == evaluation.GENERAL_STRENGTHS[key]
    assert result['improvement'] is None and result['classification'] is None


def test_cache_invalidation_and_public_redaction():
    a = Article(title='제목', blocks=[Block(text=TEXT)])
    settings = Settings()
    key = service.cache_key(a, None, settings)
    assert key == service.cache_key(a.model_copy(), None, settings)
    assert key != service.cache_key(a, 'restaurant', settings)
    assert key != service.cache_key(a, None, replace(settings, high=.5))
    assert key != service.cache_key(a.model_copy(update={'title':'변경'}), None, settings)
    assert key != service.cache_key(a, None, settings, completion_context={'metrics': None, 'must_have': ['주차']})
    record = {'key': key, 'status':'ready', 'differentiation_strength':'장점 1', 'experiential_strength':'장점 2',
              'improvement':'제안', 'classification':{'where':'카페','what':['음료','불명확']},
              'score':.9, 'differentiation':{'level':'HIGH'}}
    assert service.public_result(record,key) == {'status':'ready', 'differentiation_strength':'장점 1',
        'experiential_strength':'장점 2', 'improvement':'제안', 'classification':{'where':'카페','what':['음료']}}
    # 완성 기준을 다 채운 글에는 보완 제안을 보여 주지 않는다
    assert service.public_result({**record, 'completion': {'complete': True}}, key)['improvement'] is None
    other = service.public_result(record,'other')
    assert other['status'] == 'not_analyzed' and other['differentiation_strength'] is None
    state = SessionState(final_analysis=record)
    assert 'final_analysis' not in state.public_view()


def test_settings_reject_invalid_values(monkeypatch):
    monkeypatch.setenv('ANALYSIS_MEDIUM', '.9')
    monkeypatch.setenv('ANALYSIS_HIGH', '.2')
    with pytest.raises(ValueError): Settings.from_env()
