"""완료 시점 지표와 기존 비교 근거만 사용하는 최종 피드백."""
import json
import re
from pathlib import Path
from ..metrics import DISTINCT_GOAL
from ..llm import schema_errors


def completion(metrics):
    if not metrics:
        return {'known': False, 'complete': False, 'unmet': []}
    if metrics.progress >= 1:
        return {'known': True, 'complete': True, 'unmet': []}
    unmet = []
    if metrics.length_ratio < 1:
        unmet.append('length')
    if metrics.must_have and (metrics.missing or (metrics.coverage or 0) < 100):
        unmet.append('coverage')
    if metrics.distinct_count < DISTINCT_GOAL:
        unmet.append('distinctiveness')
    return {'known': True, 'complete': metrics.progress >= 1, 'unmet': unmet,
            'missing': metrics.missing, 'must_have': metrics.must_have}



GENERAL_STRENGTHS = {
    'differentiation_strength': '전하고 싶은 내용을 한 편의 글로 정리해 독자와 나눌 수 있는 바탕을 만들었어요.',
    'experiential_strength': '글로 남긴 내용은 나중에 다시 돌아보며 기억과 생각을 정리하는 데 도움이 될 수 있어요.',
}


def fallback(metrics):
    """분석 근거를 꾸미지 않는 격려와, 실제 미충족 지표에 한정한 제안."""
    result = {**GENERAL_STRENGTHS, 'improvement': None}
    state = completion(metrics)
    if not state['known'] or state['complete']:
        return result
    if 'coverage' in state['unmet'] and state.get('missing'):
        topic = str(state['missing'][0]).replace('/', ' · ')[:100]
        result['improvement'] = f'{topic}에 관해 실제로 겪거나 확인한 내용이 있다면 글의 주제에 맞게 덧붙여 보세요. 독자가 글의 내용을 이해하는 데 도움이 될 수 있어요.'
    elif 'length' in state['unmet']:
        result['improvement'] = '이미 적어 둔 내용 중 직접 경험한 부분이 있다면, 그때의 상황이나 그렇게 느낀 이유를 조금 더 풀어 써 보세요. 새로운 경험을 더하지 않아도 기존 내용을 구체적으로 전달할 수 있어요.'
    elif 'distinctiveness' in state['unmet']:
        result['improvement'] = '직접 경험한 내용이 있다면 당시의 상황과 본인이 그렇게 판단한 이유를 함께 적어 보세요. 자신의 관점이 독자에게 더 구체적으로 전달될 수 있어요.'
    return result

def _obj(fields):
    return {'type': 'object', 'additionalProperties': False, 'properties': fields, 'required': list(fields)}


def _clean(value):
    if not isinstance(value, str):
        return None
    value = value.strip()
    if not value or len(value) > 450 or re.search(r'점수|가중치|검색 점수|코사인|[0-9]+\s*%|HIGH|MEDIUM|LOW', value):
        return None
    if len(re.findall(r'[.!?。](?:\s|$)', value)) > 2:
        return None
    return value


def _quotes_grounded(text, article):
    # 생성 문장 속 직접 인용도 사용자 원문에 실제로 있어야 한다.
    quotes = re.findall(r'“([^”]+)”|"([^"\n]+)"|‘([^’]+)’', text)
    return all(next(q for q in group if q) in article for group in quotes)


def generate(article, title, diff, exp, metrics, complete_json):
    state = completion(metrics)
    diff_quotes = list(dict.fromkeys(e['quote'] for e in diff.get('evidence', [])
        if diff.get('status') == 'success' and e.get('quote') in article
        and e.get('weight', 0) >= .65))
    exp_quotes = list(dict.fromkeys(q for kind, quotes in exp.get('evidence', {}).items()
                                 if kind != 'INFORMATIONAL' for q in quotes if q and q in article))
    text_field = {'type': 'string'}
    strength = _obj({'quote': text_field, 'explanation': text_field})
    fields = {'differentiation_strength': strength, 'experiential_strength': strength}
    improve = state['known'] and not state['complete'] and bool(state['unmet'])
    if improve:
        fields['improvement'] = _obj({'criterion': {'type': 'string', 'enum': state['unmet']},
                                     'quote': text_field, 'reference_id': text_field, 'explanation': text_field})
    prompt = (Path(__file__).resolve().parents[2] / 'prompts' / 'analysis_evaluation.md').read_text()
    if improve:
        prompt += '\n미충족 항목 중 핵심 한 가지에 대해서만 improvement를 생성한다. 실제 겪은 경우에만 보완하도록 제안한다.'
    else:
        prompt = prompt.split('improvement 필드가 스키마에 있는 경우에만:')[0]
        prompt += '\n보완점은 분석하거나 생성하지 않는다. 장점 두 항목만 반환한다.'
    payload = {'article': article, 'title': title,
               'differentiation_quotes': diff_quotes, 'experience_quotes': exp_quotes,
               'comparison_evidence': diff.get('evidence', []),
               'comparison_scope': diff.get('comparison_scope'),
               'references': diff.get('references', []),
               'general_strengths': GENERAL_STRENGTHS}
    if improve:
        payload['unmet_completion'] = state
    result = complete_json('analysis_summary', prompt, json.dumps(payload, ensure_ascii=False), _obj(fields))
    if schema_errors(result, _obj(fields)):
        raise ValueError('Invalid final evaluation')
    output = fallback(metrics)
    selected = set()
    for key, candidates in [('differentiation_strength', diff_quotes), ('experiential_strength', exp_quotes)]:
        item = result[key]
        quote, explanation = item['quote'], _clean(item['explanation'])
        if (quote and quote in candidates and quote not in selected and explanation
                and _quotes_grounded(explanation, article)
                and not re.search(r'부족|보완|아쉽|추가해|개선|해보세요|해 보세요', explanation)):
            rendered = f'“{quote}” {explanation}'
            if len(re.findall(r'[.!?。](?=[”’\"\s]|$)', rendered)) <= 2:
                output[key] = rendered
                selected.add(quote)
    if improve:
        item = result['improvement']
        explanation = _clean(item['explanation'])
        quote, ref = item['quote'], item['reference_id']
        valid_refs = {str(r['doc_id']) for r in diff.get('references', []) if r.get('doc_id') is not None}
        if (explanation and _quotes_grounded(explanation, article)
                and (not quote or quote in article) and (not ref or ref in valid_refs)
                and (item['criterion'] != 'length' or bool(quote))
                and (item['criterion'] != 'distinctiveness' or diff.get('status') == 'success')
                and (not re.search(r'유사한 글|비슷한 글|다른 글', explanation) or bool(ref))):
            output['improvement'] = explanation
    return output
