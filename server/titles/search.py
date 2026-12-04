import hashlib
import json
import os
import re
import threading
from difflib import SequenceMatcher
from pathlib import Path
import numpy as np
from .. import storage
from ..analysis.classification import WHERE, WHAT

_lock = threading.Lock()
_memory = {}


def normalized(text):
    return re.sub(r'\W+', '', text).casefold()


def similar(a, b):
    return SequenceMatcher(None, normalized(a), normalized(b)).ratio() >= .88


def source():
    return Path(os.getenv('TITLE_DB_PATH', str(Path(__file__).resolve().parents[2] / 'db/processed/where_what_labels.json')))


def signature():
    from rag.embedder import MODEL_NAME
    raw = source().read_bytes()
    return hashlib.sha256(raw + MODEL_NAME.encode() + b'titles-v1').hexdigest(), raw


def index():
    from rag.retrieve import _embedder
    stamp, raw = signature()
    with _lock:
        if stamp in _memory:
            return stamp, _memory[stamp]
        rows, seen = [], set()
        for row in json.loads(raw):
            title = row.get('title')
            if not isinstance(title, str) or not normalized(title) or normalized(title) in seen:
                continue
            seen.add(normalized(title)); rows.append(row)
        if not rows:
            raise ValueError('Empty title DB')
        folder = storage.DB_PATH.parent / 'title_embeddings'
        folder.mkdir(parents=True, exist_ok=True)
        file = folder / (stamp + '.npy')
        # 배포 이미지는 빌드 때 미리 계산한 벡터를 TITLE_EMBED_PREBUILT_DIR에 넣어 둔다 (서버에서 다시 계산하지 않게)
        prebuilt = Path(os.getenv('TITLE_EMBED_PREBUILT_DIR', '')) / (stamp + '.npy')
        if os.getenv('TITLE_EMBED_PREBUILT_DIR') and prebuilt.is_file() and not file.is_file():
            file = prebuilt
        try:
            vectors = np.load(file, allow_pickle=False)
            if vectors.ndim != 2 or len(vectors) != len(rows) or not np.isfinite(vectors).all():
                raise ValueError('Invalid cache')
        except (OSError, ValueError):
            vectors = np.asarray(_embedder().model.encode([r['title'] for r in rows], batch_size=32, normalize_embeddings=True))
            file = folder / (stamp + '.npy')
            temp = folder / (stamp + f'.{os.getpid()}.tmp')
            with temp.open('wb') as f: np.save(f, vectors)
            temp.replace(file)
        _memory.clear(); _memory[stamp] = (rows, vectors)
        return stamp, (rows, vectors)


def top_k(body, classification, k=10):
    from rag.retrieve import _embedder
    _, (rows, vectors) = index()
    query = _embedder().embed_document(body)
    scores = vectors @ query / np.maximum(np.linalg.norm(vectors, axis=1) * np.linalg.norm(query), 1e-12)
    place = (classification or {}).get('where')
    place = place if place in WHERE and place not in ('불명확', '기타') else None
    food = set((classification or {}).get('what', [])) & (set(WHAT) - {'불명확', '기타'})
    groups = [[], [], [], []] if place or food else [[]]
    for i, row in enumerate(rows):
        items = set(row.get('what') or []) & (set(WHAT) - {'불명확', '기타'})
        same = bool(place and row.get('where') == place)
        overlap = bool(food & items)
        tier = (0 if same and food and food <= items else 1 if same and overlap else 2 if same else 3 if overlap else None) if place or food else 0
        if tier is not None: groups[tier].append(i)
    chosen = []
    for group in groups:
        for i in sorted(group, key=lambda i: -float(scores[i])):
            if any(similar(rows[i]['title'], row['title']) for row in chosen): continue
            chosen.append({'title': rows[i]['title'], 'url': rows[i].get('url', '')})
            if len(chosen) == k: return chosen
    return chosen
