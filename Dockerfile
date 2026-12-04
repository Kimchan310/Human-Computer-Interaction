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
    HF_HOME=/opt/hf \
    APP_DB=/app/data/app.db \
    PORT=3000

# CPU 전용 torch 먼저 설치 (sentence-transformers가 GPU용 대용량 torch를 끌어오지 않게)
RUN pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu
COPY server/requirements.txt server/requirements.txt
RUN pip install --no-cache-dir -r server/requirements.txt

# 임베딩 모델을 이미지에 미리 받아 둔다 (기동 시 다운로드 방지)
RUN python -c "import os; from sentence_transformers import SentenceTransformer; SentenceTransformer(os.getenv('EMBED_MODEL', 'jhgan/ko-sroberta-multitask'))"

COPY server/ server/
COPY rag/ rag/
COPY prompts/ prompts/
COPY db/ db/
COPY entrypoint.sh ./
COPY --from=frontend /build/frontend/dist frontend/dist

RUN mkdir -p /app/data /app/uploads /app/logs /app/config \
  && chmod +x ./entrypoint.sh

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD python -c "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/healthz' % os.environ.get('PORT', '3000'), timeout=3).read()" >/dev/null

CMD ["./entrypoint.sh"]
