"""임베딩 기반 상대 비교. 미보정 임계값과 휴리스틱의 한계를 결과에 기록한다."""
import re
from .config import Settings


def canonical(text):
    return re.sub(r'\W+', '', text or '').casefold()


def units(text):
    parts = [s.strip() for s in re.split(r'(?<=[.!?。])\s+|\n+', text) if s.strip()]
    return [part[i:i+240] for part in parts for i in range(0, len(part), 240)]


def content_text(text):
    text = re.sub(r'https?://\S+', '', text)
    text = re.sub(r'\d[\d,]*\s*(?:원|만원|천원)', '금액', text)
    return re.sub(r'\d{1,2}\s*[:시]\s*\d{0,2}(?:분)?', '시간', text)


def weight(text):
    if re.search(r'느꼈|느낌|생각|취향|나는|저는|내가|제가|직접|비교|향이|소리|식감|기억|놀랐|좋았|아쉬|보였|들렸', text):
        return 1.0
    if re.search(r'주소|위치|영업시간|운영시간|전화|가격|메뉴|주차|휴무|예약', text) or re.search(r'\d[\d,]*\s*원|\d{1,2}:\d{2}', text):
        return 0.2
    return 0.65


def unavailable(status, count=0):
    return {'status': status, 'score': None, 'level': None, 'reference_count': count, 'evidence': []}


def level_for(score, settings):
    return 'HIGH' if score >= settings.high else 'MEDIUM' if score >= settings.medium else 'LOW'


def analyze(text, title, article_type, search, encode, settings: Settings, source_id=None, source_url=None):
    import numpy as np
    user_units = units(text)
    if len(canonical(text)) < settings.min_chars or len(user_units) < 2:
        return unavailable('insufficient_text')
    candidates = search(title + '\n' + content_text(text), settings.candidates)
    refs, seen_ids, seen_urls, seen_body = [], set(), set(), set()
    self_bodies = {canonical(text), canonical(title + text)}
    for doc in candidates:
        body = doc.get('body', '')
        if not isinstance(body, str) or not body.strip():
            continue
        did, url = doc.get('doc_id'), doc.get('url', '')
        body_hash = canonical(body)
        if (did and (did == source_id or did in seen_ids)) or (url and (url == source_url or url in seen_urls)):
            continue
        if body_hash in seen_body or body_hash in self_bodies or canonical(doc.get('title', '') + body) in self_bodies:
            continue
        if not np.isfinite(doc.get('score', -1)) or doc.get('score', -1) < settings.min_relevance:
            continue
        seen_ids.add(did); seen_urls.add(url); seen_body.add(body_hash); refs.append(doc)
    matching = [d for d in refs if article_type and (d.get('article_type') or d.get('post_type')) == article_type]
    # 동일 유형이 충분할 때만 제한. 그렇지 않으면 검색된 주제 유사 문서로 보완한다.
    selected = matching[:settings.top_k] if len(matching) >= settings.min_references else (matching + [d for d in refs if d not in matching])[:settings.top_k]
    references = [{'doc_id': d.get('doc_id'), 'title': d.get('title', ''), 'body': d['body'][:1800]} for d in selected]
    if len(selected) < settings.min_references:
        return {**unavailable('insufficient_references', len(selected)), 'references': references}
    ref_units = []
    for doc in selected:
        chunks = units(doc['body'])
        if len(chunks) > settings.max_reference_units:
            # 긴 문서의 앞부분에 치우치지 않도록 균등 샘플링.
            indices = np.linspace(0, len(chunks)-1, settings.max_reference_units, dtype=int)
            chunks = [chunks[i] for i in indices]
        ref_units.extend((doc, chunk) for chunk in chunks)
    if not ref_units:
        return unavailable('insufficient_references')
    all_texts = [content_text(x) for x in user_units] + [content_text(x) for _, x in ref_units]
    vectors = np.asarray(encode(all_texts), dtype=float)
    if vectors.ndim != 2 or len(vectors) != len(all_texts) or not np.isfinite(vectors).all():
        raise ValueError('Invalid embeddings')
    norms = np.linalg.norm(vectors, axis=1, keepdims=True)
    if (norms <= 1e-12).any():
        raise ValueError('Empty embeddings')
    vectors = vectors / norms
    own, other = vectors[:len(user_units)], vectors[len(user_units):]
    nearest = np.full(len(own), -1.0); nearest_index = np.zeros(len(own), dtype=int)
    # 문서가 길어져도 전체 유사도 행렬을 한 번에 만들지 않는다.
    for i in range(0, len(own), 64):
        scores = own[i:i+64] @ other.T
        index = scores.argmax(axis=1)
        nearest_index[i:i+64] = index
        nearest[i:i+64] = scores[np.arange(len(index)), index]
    weights = np.array([weight(x) for x in user_units])
    unit_similarity = float(np.average(np.clip(nearest, 0, 1), weights=weights))
    own_doc = np.average(own, axis=0, weights=weights)
    own_doc /= max(np.linalg.norm(own_doc), 1e-12)
    doc_similarities, offset = [], 0
    for doc in selected:
        chunks = [x for d, x in ref_units if d is doc]
        v = np.average(other[offset:offset+len(chunks)], axis=0, weights=[weight(x) for x in chunks])
        offset += len(chunks)
        v /= max(np.linalg.norm(v), 1e-12)
        doc_similarities.append(float(np.clip(v @ own_doc, 0, 1)))
    doc_similarity = float(np.mean(doc_similarities))
    score = float(np.clip(1 - (settings.unit_weight * unit_similarity + (1-settings.unit_weight) * doc_similarity), 0, 1))
    evidence = []
    # 상대적으로 드문 내용과 공통된 내용 모두 근거로 남긴다.
    indices = list(dict.fromkeys([int(np.argmin(nearest)), int(np.argmax(nearest))]))
    for i in indices:
        doc, reference = ref_units[int(nearest_index[i])]
        evidence.append({'quote': user_units[i], 'reference_quote': reference, 'reference_id': doc.get('doc_id'),
                         'similarity': float(nearest[i]), 'weight': float(weights[i])})
    return {'status': 'success', 'score': round(score, 6), 'level': level_for(score, settings),
            'reference_count': len(selected), 'reference_ids': [d.get('doc_id') for d in selected],
            'comparison_scope': 'same_type' if len(matching) >= settings.min_references else 'topic_fallback',
            'article_type': article_type, 'unit_similarity': unit_similarity, 'document_similarity': doc_similarity,
            'thresholds': {'medium': settings.medium, 'high': settings.high, 'calibrated': settings.calibrated},
            'evidence': evidence, 'references': references}
