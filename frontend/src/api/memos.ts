import { request } from './client';
import type { Memo } from './types';

export const listMemos = () => request<{ memos: Memo[] }>('/api/memos');

export const addMemo = (text: string) => request<{ memo: Memo }>('/api/memos', { method: 'POST', body: { text } });

/** 메모 고치기. 처음 쓴 날(created_at)은 서버가 그대로 둔다. */
export const updateMemo = (id: string, text: string) =>
  request<{ memo: Memo }>(`/api/memos/${id}`, { method: 'PUT', body: { text } });

export const deleteMemo = (id: string) => request<{ ok: boolean }>(`/api/memos/${id}`, { method: 'DELETE' });
