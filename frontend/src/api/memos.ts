import { request } from './client';
import type { Memo, MemoKeyword } from './types';

export const listMemos = () => request<{ memos: Memo[] }>('/api/memos');

export const addMemo = (text: string) => request<{ memo: Memo }>('/api/memos', { method: 'POST', body: { text } });

/** 메모 고치기. 처음 쓴 날(created_at)은 서버가 그대로 둔다. */
export const updateMemo = (id: string, text: string) =>
  request<{ memo: Memo }>(`/api/memos/${id}`, { method: 'PUT', body: { text } });

export const deleteMemo = (id: string) => request<{ ok: boolean }>(`/api/memos/${id}`, { method: 'DELETE' });

/**
 * 메모에서 키워드 2~3개와 분류를 뽑는다 (memoClassify, BACKEND_TODO.md).
 * 아직 서버에 없는 API라 기능 스위치가 꺼져 있으면 부르지 않는다.
 */
export const classifyMemo = (text: string, existingKeywords: string[]) =>
  request<{ keywords: MemoKeyword[] }>('/api/memos/keywords', { method: 'POST', body: { text, existingKeywords }, llm: true });
