/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// 개발할 때는 /api 요청을 백엔드로 넘긴다. 브라우저 입장에서는 같은 주소라 CORS 문제가 없다.
// 백엔드 주소를 바꾸려면 frontend/.env.local에 VITE_PROXY_TARGET=http://localhost:8000 처럼 적는다.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const target = env.VITE_PROXY_TARGET || 'http://localhost:8000';
  return {
    plugins: [react()],
    server: {
      port: 5173,
      proxy: {
        '/api': { target, changeOrigin: true },
        '/healthz': { target, changeOrigin: true },
      },
    },
    test: { environment: 'node' },
  };
});
