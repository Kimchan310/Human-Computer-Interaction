"""
임베딩 모델 → ONNX(int8) 변환 (배포용, 최초 1회)

배포 서버는 메모리가 작아서(512MB) torch + sentence-transformers를 올리지 않는다.
같은 모델을 ONNX로 내보내고 int8로 양자화해 onnxruntime으로만 실행한다.
기존 벡터 인덱스(rag/index)는 같은 모델로 만든 것이라 다시 만들 필요 없다.

실행 (저장소 루트, torch·transformers·onnx·onnxruntime 필요):
    python -m rag.export_onnx            # → rag/onnx/{model.onnx, tokenizer.json}

서버는 EMBED_ONNX_DIR=rag/onnx 가 설정되어 있으면 이 파일을 쓴다 (rag/embedder.py).
"""

from __future__ import annotations

import shutil
import tempfile
from pathlib import Path

from .embedder import MODEL_NAME

OUT_DIR = Path(__file__).resolve().parent / "onnx"


def export(model_name: str = MODEL_NAME, out_dir: Path = OUT_DIR) -> Path:
    import torch
    from huggingface_hub import snapshot_download
    from onnxruntime.quantization import QuantType, quantize_dynamic
    from transformers import AutoModel

    src = Path(snapshot_download(model_name))
    model = AutoModel.from_pretrained(src).eval()
    out_dir.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory() as tmp:
        fp32 = Path(tmp) / "model_fp32.onnx"
        ids = torch.ones(1, 8, dtype=torch.long)
        torch.onnx.export(
            model, (ids, torch.ones_like(ids)), str(fp32),
            input_names=["input_ids", "attention_mask"],
            output_names=["last_hidden_state"],
            dynamic_axes={"input_ids": {0: "batch", 1: "seq"},
                          "attention_mask": {0: "batch", 1: "seq"},
                          "last_hidden_state": {0: "batch", 1: "seq"}},
            opset_version=14,
        )
        quantize_dynamic(str(fp32), str(out_dir / "model.onnx"), weight_type=QuantType.QInt8, per_channel=True)

    shutil.copy(src / "tokenizer.json", out_dir / "tokenizer.json")
    (out_dir / "MODEL").write_text(model_name + "\n", encoding="utf-8")
    return out_dir


if __name__ == "__main__":
    out = export()
    for f in sorted(out.iterdir()):
        print(f"{f.name}\t{f.stat().st_size / 1e6:.1f} MB")
