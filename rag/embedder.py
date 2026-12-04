"""
텍스트 → 임베딩 벡터 (로컬 sentence-transformers 모델)

- 모델은 환경변수 EMBED_MODEL로 바꿀 수 있다. (기본: 한국어 특화 jhgan/ko-sroberta-multitask)
- 이 모델은 한 번에 짧은 텍스트(약 128토큰)만 보므로, 긴 블로그 글은 문단 단위로 나눠
  각각 임베딩한 뒤 평균을 내서 글 하나의 벡터로 만든다.
- 모든 벡터는 길이 1로 정규화한다 → 내적 = 코사인 유사도.
"""

from __future__ import annotations

import os
import re

import numpy as np

MODEL_NAME = os.getenv("EMBED_MODEL", "jhgan/ko-sroberta-multitask")
CHUNK_CHARS = 300          # 문서를 나눌 때 청크 하나의 최대 글자 수


def split_chunks(text: str, max_chars: int = CHUNK_CHARS) -> list[str]:
    """문장 경계에서 끊어 max_chars 이하의 청크로 나눈다."""
    sentences = [s.strip() for s in re.split(r"(?<=[.!?。])\s+|\n+", text) if s.strip()]
    chunks, cur = [], ""
    for s in sentences:
        if cur and len(cur) + len(s) + 1 > max_chars:
            chunks.append(cur)
            cur = s
        else:
            cur = f"{cur} {s}".strip()
    if cur:
        chunks.append(cur)
    return chunks or [text[:max_chars]]


def _normalize(v: np.ndarray) -> np.ndarray:
    n = np.linalg.norm(v)
    return v / n if n else v


class OnnxEncoder:
    """sentence-transformers 없이 같은 모델을 onnxruntime으로 실행 (배포 서버용, rag/export_onnx.py로 생성).

    SentenceTransformer.encode와 같은 방식: 128토큰에서 자르고, attention mask 기준 평균 풀링.
    """

    MAX_SEQ_LENGTH = 128

    def __init__(self, onnx_dir: str | os.PathLike):
        import onnxruntime as ort
        from tokenizers import Tokenizer

        onnx_dir = os.fspath(onnx_dir)
        self.tokenizer = Tokenizer.from_file(os.path.join(onnx_dir, "tokenizer.json"))
        self.tokenizer.enable_truncation(self.MAX_SEQ_LENGTH)
        self.tokenizer.enable_padding()
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = int(os.getenv("EMBED_THREADS", "2"))
        opts.enable_cpu_mem_arena = os.getenv("EMBED_MEM_ARENA") == "1"   # 기본 끔: 입력 길이가 매번 달라 arena가 커진다
        opts.enable_mem_pattern = False
        self.session = ort.InferenceSession(os.path.join(onnx_dir, "model.onnx"), opts,
                                            providers=["CPUExecutionProvider"])

    def encode(self, texts, batch_size: int = 32, normalize_embeddings: bool = False, **_) -> np.ndarray:
        if isinstance(texts, str):
            texts = [texts]
        out = []
        for i in range(0, len(texts), batch_size):
            enc = self.tokenizer.encode_batch(list(texts[i:i + batch_size]))
            ids = np.array([e.ids for e in enc], dtype=np.int64)
            mask = np.array([e.attention_mask for e in enc], dtype=np.int64)
            hidden = self.session.run(None, {"input_ids": ids, "attention_mask": mask})[0]
            m = mask[..., None].astype(np.float32)
            vecs = (hidden * m).sum(axis=1) / np.clip(m.sum(axis=1), 1e-9, None)
            if normalize_embeddings:
                vecs = vecs / np.clip(np.linalg.norm(vecs, axis=1, keepdims=True), 1e-12, None)
            out.append(vecs.astype(np.float32))
        return np.concatenate(out) if out else np.zeros((0, 768), dtype=np.float32)


class Embedder:
    def __init__(self, model_name: str = MODEL_NAME):
        onnx_dir = os.getenv("EMBED_ONNX_DIR", "").strip()
        if onnx_dir:                                             # 배포: torch 없이 ONNX(int8)
            self.model = OnnxEncoder(onnx_dir)
            return
        from sentence_transformers import SentenceTransformer   # 무거워서 필요할 때만 import
        self.model = SentenceTransformer(model_name)

    def embed_query(self, text: str) -> np.ndarray:
        return self.model.encode([text], normalize_embeddings=True)[0].astype(np.float32)

    def embed_document(self, text: str) -> np.ndarray:
        vecs = self.model.encode(split_chunks(text), normalize_embeddings=True)
        return _normalize(vecs.mean(axis=0)).astype(np.float32)
