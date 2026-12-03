import { request } from './client';
import type { Profile } from './types';

export const getProfile = () => request<{ profile: Profile }>('/api/profile');

/** 블로그 최신 글로 말투를 다시 분석한다. 서버가 뒤에서 처리하고 status가 building → ready/failed로 바뀐다. */
export const refreshProfile = () => request<{ profile: Profile }>('/api/profile/refresh', { method: 'POST', llm: true });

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
