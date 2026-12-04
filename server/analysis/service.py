import hashlib
import json
import logging
from concurrent.futures import ThreadPoolExecutor
from . import differentiation, experience, evaluation, classification
from .config import Settings

log = logging.getLogger(__name__)


def cache_key(article, article_type, settings, demo=False, source_id=None, source_url=None, completion_context=None):
    data = [article.title, article.plain_text(), article_type, settings.fingerprint(), demo, source_id, source_url, completion_context]
    return hashlib.sha256(json.dumps(data, ensure_ascii=False).encode()).hexdigest()


def public_result(record, key):
    result = {'status': 'not_analyzed', 'differentiation_strength': None,
              'experiential_strength': None, 'improvement': None, 'classification': None}
    if not record or record.get('key') != key:
        return result
    result['status'] = record['status']
    if record['status'] == 'ready':
        for field in ('differentiation_strength', 'experiential_strength', 'improvement'):
            result[field] = record.get(field)
        if record.get('completion', {}).get('complete'):
            result['improvement'] = None
        result['classification'] = classification.public_value(record.get('classification'))
    return result


def analyze(article, article_type, complete_json, search, encode, settings, source_id=None, source_url=None, metrics=None):
    text = article.plain_text()
    if not text.strip() or len(text) > settings.max_chars:
        return {'status': 'unavailable', 'summary': None, 'reason': 'empty_or_input_limit'}

    def compare():
        try:
            return differentiation.analyze(text, article.title, article_type, search, encode, settings, source_id, source_url)
        except Exception as e:
            log.info('Differentiation unavailable: %s', type(e).__name__)
            return differentiation.unavailable('failed')

    with ThreadPoolExecutor(max_workers=2) as executor:
        diff_future = executor.submit(compare)
        exp_future = executor.submit(experience.analyze, text, article_type, complete_json, article.title)
        diff = diff_future.result()
        try:
            exp = exp_future.result()
        except Exception as e:
            log.info('Experience analysis unavailable: %s', type(e).__name__)
            exp = {'status': 'failed', 'evidence': {}}
    try:
        feedback = evaluation.generate(text, article.title, diff, exp, metrics, complete_json)
    except Exception as e:
        log.info('Final evaluation unavailable: %s', type(e).__name__)
        feedback = evaluation.fallback(metrics)
    return {'status': 'ready', **feedback, 'article_type': article_type,
            'differentiation': diff, 'experiential_analysis': exp,
            'completion': evaluation.completion(metrics), 'classification': exp.get('classification')}


def real_search(query, k):
    from rag.retrieve import _db, _embedder
    # 긴 글의 첫 부분만 검색 쿼리가 되지 않도록 기존 문서 임베딩 경로 사용.
    db = _db()
    return db.search(_embedder().embed_document(query), k=k)


def real_encode(texts):
    from rag.retrieve import _embedder
    return _embedder().model.encode(texts, batch_size=16, normalize_embeddings=True)
