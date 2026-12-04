import json
from pathlib import Path
from ..llm import schema_errors
from . import classification

TYPES = ('REVIEW', 'VIVID', 'PERSONAL', 'NARRATIVE', 'EMOTIONAL', 'PRACTICAL', 'COMPARATIVE', 'INFORMATIONAL')
SCORE = {'type': 'integer', 'enum': [0, 1, 2, 3]}
SCHEMA = {
    'type': 'object', 'additionalProperties': False,
    'properties': {
        'classification': classification.SCHEMA,
        'primary_type': {'type': 'string', 'enum': list(TYPES)},
        'type_scores': {'type': 'object', 'additionalProperties': False, 'required': list(TYPES), 'properties': {t: SCORE for t in TYPES}},
        'evidence': {'type': 'object', 'additionalProperties': False, 'required': list(TYPES),
                     'properties': {t: {'type': 'array', 'items': {'type': 'string'}} for t in TYPES}},
    }, 'required': ['primary_type', 'type_scores', 'evidence', 'classification'],
}


def analyze(text, article_type, complete_json, title=""):
    prompt = (Path(__file__).resolve().parents[2] / 'prompts' / 'analysis_experience.md').read_text()
    result = complete_json('analysis_experience', prompt, json.dumps({'article_type': article_type, 'title': title, 'article': text}, ensure_ascii=False), SCHEMA)
    if schema_errors(result, SCHEMA):
        raise ValueError('Invalid experience response')
    scores, evidence = {}, {}
    for t in TYPES:
        evidence[t] = list(dict.fromkeys(q for q in result['evidence'][t] if q.strip() and q in text))[:3]
        # 원문에 없는 근거로 높은 점수나 유형을 만들어내지 않는다.
        scores[t] = result['type_scores'][t] if evidence[t] else 0
    maximum = max(scores.values())
    if maximum == 0:
        raise ValueError('No grounded experience evidence')
    winners = [t for t in TYPES if scores[t] == maximum]
    primary = result['primary_type'] if result['primary_type'] in winners else winners[0]
    others = sorted((t for t in TYPES if t != primary and scores[t] > 0), key=lambda t: -scores[t])
    return {'status': 'success', 'primary_type': primary, 'secondary_type': others[0] if others else None,
            'type_scores': scores, 'evidence': evidence,
            'classification': classification.public_value(result['classification'])}
