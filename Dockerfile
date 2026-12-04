# VibeHub 배포 이미지 (linux/amd64, PORT 기본 3000, GET /healthz)
# 1) React 프론트엔드 빌드 → 2) FastAPI 서버가 API와 frontend/dist를 함께 제공

FROM node:22-slim AS frontend
WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
# 프론트엔드가 ../../../extension/shared/content.js 를 import 하므로 같은 상대 위치에 둔다
COPY extension/shared/ /build/extension/shared/
COPY frontend/ ./
RUN npx vite build

FROM python:3.12-slim
WORKDIR /app
ENV PYTHONUNBUFFERED=1 \
    APP_DB=/app/data/app.db \
    EMBED_ONNX_DIR=/app/rag/onnx \
    TITLE_EMBED_PREBUILT_DIR=/app/prebuilt/title_embeddings \
    PORT=3000

# 서버 메모리가 512MB라 torch·sentence-transformers는 넣지 않는다.
# 임베딩은 rag/onnx (python -m rag.export_onnx 로 만든 int8 ONNX)를 onnxruntime으로 실행한다.
COPY server/requirements.txt server/requirements.txt
RUN grep -v -i '^sentence-transformers' server/requirements.txt > /tmp/requirements.txt \
  && pip install --no-cache-dir -r /tmp/requirements.txt onnxruntime tokenizers

COPY server/ server/
COPY rag/ rag/
COPY prompts/ prompts/
COPY db/ db/
COPY entrypoint.sh ./
COPY --from=frontend /build/frontend/dist frontend/dist

RUN mkdir -p /app/data /app/uploads /app/logs /app/config \
  && chmod +x ./entrypoint.sh

# 제목 추천용 벡터(약 2천 개)를 빌드 때 미리 계산 → 서버에서 첫 요청 때 몇 분씩 계산하지 않게
RUN APP_DB=/app/prebuilt/app.db python -c "from server.titles import search; print('title vectors', search.index()[1][1].shape)" \
  && mv /app/prebuilt/title_embeddings /tmp/te && rm -rf /app/prebuilt && mkdir -p /app/prebuilt && mv /tmp/te /app/prebuilt/title_embeddings

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD python -c "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/healthz' % os.environ.get('PORT', '3000'), timeout=3).read()" >/dev/null

CMD ["./entrypoint.sh"]
