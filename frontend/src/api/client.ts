/**
 * 백엔드 요청 공통 처리: 토큰, 시간 제한(60초), 느린 응답 알림(10초), 오류 문구.
 * 백엔드 주소는 VITE_API_URL로만 받는다. 비어 있으면 같은 주소의 /api (개발 중에는 Vite 프록시).
 */
import { consumeCall } from '../lib/usage';
import { t } from '../i18n';

const BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');

export const SLOW_MS = 10_000;
/** 일반 요청은 60초에 오류로 처리하지만 (DESIGN.md 7-3), 새 글의 첫 답은 서버에서 50~70초 걸린다(비슷한 글 검색·분석).
 *  60초에 끊으면 서버는 답을 저장했는데 화면은 실패로 보여서, AI 요청은 150초까지 기다리고 60초에 안내만 한다. */
export const VERY_SLOW_MS = 60_000;
export const TIMEOUT_MS = 60_000;
export const LLM_TIMEOUT_MS = 150_000;

export class ApiError extends Error {
  readonly status: number;
  /** 서버가 detail을 객체로 보낸 경우 (예: 로그인 {message, remaining, locked_until}) */
  readonly detail: Record<string, unknown> | null;
  constructor(message: string, status: number, detail: Record<string, unknown> | null = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
  }
}

let token: string | null = null;
let onUnauthorized: (() => void) | null = null;

export function setToken(value: string | null): void {
  token = value;
}

export function setUnauthorizedHandler(fn: (() => void) | null): void {
  onUnauthorized = fn;
}

export type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  /** LLM을 부르는 요청이면 true. 하루 사용량에 센다. */
  llm?: boolean;
  /** 10초가 넘으면 한 번 불린다. */
  onSlow?: () => void;
  /** 60초가 넘으면 한 번 불린다 (AI 요청만). */
  onVerySlow?: () => void;
};

export async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  if (opts.llm) consumeCall();

  const controller = new AbortController();
  const slowTimer = opts.onSlow ? setTimeout(opts.onSlow, SLOW_MS) : undefined;
  const verySlowTimer = opts.onVerySlow ? setTimeout(opts.onVerySlow, VERY_SLOW_MS) : undefined;
  const abortTimer = setTimeout(() => controller.abort(), opts.llm ? LLM_TIMEOUT_MS : TIMEOUT_MS);

  const form = opts.body instanceof FormData; // 파일 올리기: Content-Type은 브라우저가 정한다
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method: opts.method ?? 'GET',
      headers: {
        ...(opts.body !== undefined && !form ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: form ? (opts.body as FormData) : opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: controller.signal,
    });
  } catch (e) {
    const timedOut = e instanceof DOMException && e.name === 'AbortError';
    throw new ApiError(t(timedOut ? '응답이 너무 오래 걸려요.' : '서버에 연결하지 못했어요.'), 0);
  } finally {
    clearTimeout(slowTimer);
    clearTimeout(verySlowTimer);
    clearTimeout(abortTimer);
  }

  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && token) onUnauthorized?.();
    const detail = data && typeof data === 'object' && 'detail' in data ? (data as { detail: unknown }).detail : null;
    if (detail && typeof detail === 'object' && !Array.isArray(detail)) {
      const d = detail as Record<string, unknown>;
      const msg = typeof d.message === 'string' ? t(d.message, { n: String(d.remaining ?? '') }) : t('요청이 실패했어요 ({n})', { n: res.status });
      throw new ApiError(msg, res.status, d);
    }
    throw new ApiError(typeof detail === 'string' ? t(detail) : t('요청이 실패했어요 ({n})', { n: res.status }), res.status);
  }
  return data as T;
}

/** 로그인이 필요한 이미지 파일. <img src>는 토큰을 못 보내서 blob으로 받아 object URL을 만든다. */
export async function requestBlob(path: string): Promise<Blob> {
  const res = await fetch(BASE + path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new ApiError(t('사진을 불러오지 못했어요.'), res.status);
  return res.blob();
}
