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
export const getEntry = () => request<EntryResult>('/api/entry');
export const retryEntry = () => request<EntryResult>('/api/entry/retry', { method: 'POST' });
export const getDefaultProfiles = () => request<{ profiles: DefaultProfileCard[] }>('/api/entry/defaults');
export const selectDefaultProfile = (id: string) => request<EntryResult>('/api/entry/default', { method: 'POST', body: { profile_id: id } });
