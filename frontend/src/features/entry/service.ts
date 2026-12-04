import { request } from '../../api/client';
import type { AuthResponse, Profile } from '../../api/types';

export type EntryState = {
  status: 'building' | 'ready' | 'default' | 'insufficient' | 'invalid' | 'network_error' | 'crawl_error' | 'analysis_error' | 'error' | 'legacy';
  source: 'personal' | 'default' | null;
  blog_id?: string | null;
  message?: string | null;
};
export type EntryResult = { entry: EntryState; profile: Profile };
/** UI 메타데이터만 받는다. 실제 문체 데이터는 서버에서 ID로 선택·적용한다. */
export type DefaultProfileCard = { id: string; name: string; description: string; sample_sentences?: string[] };
export const startEntry = (blogId: string | null, requestId: string) =>
  request<AuthResponse & EntryResult>('/api/entry/start', { method: 'POST', body: { blog_id: blogId, request_id: requestId } });
/** 블로그 ID + 비밀번호 4자리 (server/entry/api.py: check · register · login) */
export const checkBlogId = (blogId: string) =>
  request<{ blog_id: string; registered: boolean }>('/api/entry/check', { method: 'POST', body: { blog_id: blogId } });
export const registerBlog = (blogId: string, pin: string, requestId: string) =>
  request<AuthResponse & EntryResult>('/api/entry/register', { method: 'POST', body: { blog_id: blogId, pin, request_id: requestId } });
export const loginBlog = (blogId: string, pin: string) =>
  request<AuthResponse & EntryResult>('/api/entry/login', { method: 'POST', body: { blog_id: blogId, pin } });
/** 쉬운 번호 (서버와 같은 규칙): 같은 숫자 4개, 0123~6789, 9876~3210 */
export function isEasyPin(pin: string): boolean {
  if (!/^\d{4}$/.test(pin)) return false;
  if (new Set(pin).size === 1) return true;
  const steps = new Set([1, 2, 3].map((i) => Number(pin[i]) - Number(pin[i - 1])));
  return steps.size === 1 && (steps.has(1) || steps.has(-1));
}
export const getEntry = () => request<EntryResult>('/api/entry');
export const retryEntry = () => request<EntryResult>('/api/entry/retry', { method: 'POST' });
export const getDefaultProfiles = () => request<{ profiles: DefaultProfileCard[] }>('/api/entry/defaults');
export const selectDefaultProfile = (id: string) => request<EntryResult>('/api/entry/default', { method: 'POST', body: { profile_id: id } });
/** 프로필 > [문체 바꾸기]: 기본 문체를 쓰는 사람만 다른 기본 문체로 바꾼다 (server/entry/api.py) */
export const changeDefaultProfile = (id: string) => request<EntryResult>('/api/entry/default/change', { method: 'POST', body: { profile_id: id } });
/** 프로필 > 발행 주기: 내 블로그 최근 글 30개 기준 (server/entry/publish.py) */
export type PublishCycle = {
  mine: { posts: number; first: string; last: string; span_days: number; weekly: number; monthly: number } | null;
  reason: null | 'no_blog' | 'few_posts' | 'error';
  message?: string;
};
export const getPublishCycle = () => request<PublishCycle>('/api/entry/publish-cycle');
