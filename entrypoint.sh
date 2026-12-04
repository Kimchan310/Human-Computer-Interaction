#!/bin/sh
# VibeHub 진입점: PORT(기본 3000)로 FastAPI 서버를 띄운다.
# 로컬: ./entrypoint.sh  /  다른 포트: PORT=4000 ./entrypoint.sh
set -eu
: "${PORT:=3000}"
export PORT
mkdir -p "$(dirname "${APP_DB:-server/data/app.db}")"
if [ -n "${MINIAPP_RUN_CMD:-}" ]; then
  exec sh -c "$MINIAPP_RUN_CMD"
fi
echo "[miniapp] :$PORT — uvicorn server.app:app"
exec python -m uvicorn server.app:app --host 0.0.0.0 --port "$PORT"
