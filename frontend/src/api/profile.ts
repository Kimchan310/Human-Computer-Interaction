import { request } from './client';
import type { Profile } from './types';

export const getProfile = () => request<{ profile: Profile }>('/api/profile');

/** 블로그 최신 글로 말투를 다시 분석한다. 서버가 뒤에서 처리하고 status가 building → ready/failed로 바뀐다. */
export const refreshProfile = () => request<{ profile: Profile }>('/api/profile/refresh', { method: 'POST', llm: true });

/** server/style_profile.py SCHEMA_PROFILE의 features */
export type ToneFeatures = {
  summary?: string;
  tone?: string;
  sentence_endings?: string[];
  sentence_length?: string;
  emoji_and_symbols?: string;
  formatting?: string;
  structure?: string;
  habits?: string[];
};

/** 말투 직접 고치기. 보낸 항목만 바뀌고, 다음 글 반영부터 고친 말투로 쓴다. */
export const editTone = (changes: ToneFeatures) =>
  request<{ profile: Profile }>('/api/profile/features', { method: 'PUT', body: changes });
