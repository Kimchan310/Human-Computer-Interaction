from dataclasses import asdict, dataclass
import hashlib
import json
import os
from pathlib import Path

VERSION = 'final-analysis-v4-positive-strengths'

@dataclass(frozen=True)
class Settings:
    top_k: int = 10
    candidates: int = 50
    min_references: int = 3
    min_relevance: float = 0.35
    medium: float = 0.25
    high: float = 0.45
    unit_weight: float = 0.8
    min_chars: int = 40
    max_chars: int = 50000
    max_reference_units: int = 100
    calibrated: bool = False

    @classmethod
    def from_env(cls):
        values = {}
        for key, default in asdict(cls()).items():
            raw = os.getenv('ANALYSIS_' + key.upper())
            if raw is not None:
                values[key] = raw == '1' if isinstance(default, bool) else type(default)(raw)
        value = cls(**values)
        if not (0 <= value.medium < value.high <= 1 and 0 <= value.unit_weight <= 1 and 0 <= value.min_relevance <= 1):
            raise ValueError('Invalid analysis thresholds')
        if not (1 <= value.min_references <= value.top_k <= value.candidates <= 200):
            raise ValueError('Invalid analysis reference limits')
        if not (1 <= value.min_chars <= value.max_chars <= 200000 and 1 <= value.max_reference_units <= 200):
            raise ValueError('Invalid analysis input limits')
        return value

    def fingerprint(self):
        prompts = Path(__file__).resolve().parents[2] / 'prompts'
        data = {'version': VERSION, 'settings': asdict(self),
                'prompts': [(prompts / name).read_text() for name in ('analysis_experience.md', 'analysis_evaluation.md')],
                'models': {key: os.getenv(key, '') for key in ('EMBED_MODEL', 'WRITER_MODEL', 'FAST_MODEL',
                            'LLM_ROUTE_ANALYSIS_EXPERIENCE', 'LLM_ROUTE_ANALYSIS_SUMMARY', 'ANALYSIS_TEMPERATURE')},
                'corpus_revision': os.getenv('ANALYSIS_CORPUS_REVISION', '')}
        # 원문 데이터 변경 시 인덱스를 재생성하고 서버를 재시작한다.
        index = prompts.parent / 'rag' / 'index'
        data['index'] = [(p.name, p.stat().st_mtime_ns, p.stat().st_size) for p in (index / 'docs.json', index / 'embeddings.npy') if p.exists()]
        return hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
