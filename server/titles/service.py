import hashlib
import json
import os
import uuid
from pathlib import Path
from .. import storage
from ..llm import schema_errors
from . import search


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def body_key(article):
    return digest([b.model_dump() for b in article.blocks])


def init_db():
    with storage.connect() as c:
        c.execute('CREATE TABLE IF NOT EXISTS title_recommendations (session_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, body_key TEXT NOT NULL, payload TEXT NOT NULL)')


def cached(user_id, sid, body):
    with storage.connect() as c:
        row = c.execute('SELECT body_key,payload FROM title_recommendations WHERE session_id=? AND user_id=?', (sid, user_id)).fetchone()
    return json.loads(row['payload']) if row and row['body_key'] == body else {}


def save(user_id, sid, body, data):
    with storage.connect() as c:
        c.execute('INSERT OR REPLACE INTO title_recommendations VALUES (?,?,?,?)', (sid, user_id, body, json.dumps(data, ensure_ascii=False)))


def recommend(article, classification, profile, previous, regenerate, complete_json, persist=None):
    k = max(1, min(50, int(os.getenv('TITLE_TOP_K', '10'))))
    try: stamp, _ = search.signature()
    except (OSError, ValueError): stamp = 'unavailable'
    retrieval_key = digest([body_key(article), classification, stamp, k])
    refs = previous.get('references', []) if previous.get('retrieval_key') == retrieval_key else None
    if refs is None:
        try: refs = search.top_k(article.plain_text(), classification, k)
        except Exception: refs = []
    generation_key = digest([retrieval_key, profile, 'v1'])
    if not regenerate and previous.get('generation_key') == generation_key and previous.get('recommended_titles'):
        return previous
    if persist:
        persist({**previous, 'retrieval_key': retrieval_key, 'references': refs})
    data = {'article': article.plain_text(), 'classification': classification,
            'reference_titles': refs, 'style_profile': profile,
            'previous_titles': previous.get('recommended_titles', []) if regenerate else []}
    schema = {'type': 'object', 'additionalProperties': False, 'required': ['recommended_titles'],
              'properties': {'recommended_titles': {'type': 'array', 'minItems': 3, 'maxItems': 3,
                  'items': {'type': 'object', 'additionalProperties': False, 'required': ['title'],
                            'properties': {'title': {'type': 'string'}}}}}}
    prompt = (Path(__file__).resolve().parents[2] / 'prompts/title_recommendations.md').read_text()
    # 기존 writer 라우팅을 그대로 활용하고 별도 유형 분석은 호출하지 않는다.
    result = complete_json('title_recommendations', prompt, json.dumps(data, ensure_ascii=False), schema)
    if schema_errors(result, schema) or len(result['recommended_titles']) != 3:
        raise ValueError('Invalid titles')
    titles = []
    for row in result['recommended_titles']:
        title = row['title'].strip()
        if (not title or len(title) > 120 or '\n' in title
                or any(search.similar(title, r['title']) for r in refs + titles)):
            raise ValueError('Invalid or duplicate title')
        titles.append({'id': uuid.uuid4().hex, 'title': title})
    return {'recommended_titles': titles, 'references': refs, 'retrieval_key': retrieval_key,
            'generation_key': generation_key}
