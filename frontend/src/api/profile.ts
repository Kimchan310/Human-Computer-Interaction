import { request } from './client';
import type { Profile } from './types';

export const getProfile = () => request<{ profile: Profile }>('/api/profile');

/** [동기화] 블로그 최신 공개 글로 문체를 다시 분석 (server/entry/api.py). 분석 중이면 profile.status = 'building' */
type RefreshResponse = { profile: Profile; error: string | null };
export const refreshProfile = () => request<RefreshResponse>('/api/entry/refresh', { method: 'POST' });
/** 동기화 진행 상태. 실패하면 error에 이유가 있고, profile은 이전 문체 그대로 */
export const refreshStatus = () => request<RefreshResponse>('/api/entry/refresh');

/** 말투 (server/style_profile.py VOICE_FIELDS) */
export type VoiceFeatures = {
  tone?: string;
  sentence_endings?: string[];
  sentence_length?: string;
  expressions?: string;
  habits?: string[];
  /** LLM이 매긴 1~5점 (formality, emotion, reader_engagement, information_density, humor) */
  scores?: Record<string, { score: number; reason: string }>;
  /** 코드로 센 정량 지표 */
  metrics?: Record<string, unknown>;
};

/** 글 구조 (server/style_profile.py LAYOUT_FIELDS) */
export type LayoutFeatures = {
  paragraphing?: string;
  image_rhythm?: string;
  emoji?: string;
  hashtags?: string;
  self_promotion?: string;
  place_info?: string;
  subheadings?: string;
  flow?: string;
  metrics?: Record<string, unknown>;
};

/** server/style_profile.py SCHEMA_PROFILE의 features */
export type ToneFeatures = {
  summary?: string;
  voice?: VoiceFeatures;
  layout?: LayoutFeatures;
};

/** 예전(갈래 없이 한 층) 프로필도 말투·구조로 나눠 읽는다. server/style_profile.py split_features와 같다. */
export function splitFeatures(raw: Record<string, unknown> | null | undefined): ToneFeatures {
  const f = (raw ?? {}) as Record<string, unknown>;
  if (f.voice || f.layout) return f as ToneFeatures;
  const s = (k: string) => (typeof f[k] === 'string' ? (f[k] as string) : undefined);
  const l = (k: string) => (Array.isArray(f[k]) ? (f[k] as string[]) : undefined);
  return {
    summary: s('summary'),
    voice: { tone: s('tone'), sentence_endings: l('sentence_endings'), sentence_length: s('sentence_length'), expressions: s('emoji_and_symbols'), habits: l('habits') },
    layout: { paragraphing: s('formatting'), flow: s('structure') },
  };
}

/** 말투·구조 직접 고치기. 보낸 항목만 바뀌고, 다음 글 반영부터 고친 말투로 쓴다. */
export const editTone = (changes: { summary?: string; voice?: Partial<VoiceFeatures>; layout?: Partial<LayoutFeatures> }) =>
  request<{ profile: Profile }>('/api/profile/features', { method: 'PUT', body: changes });
