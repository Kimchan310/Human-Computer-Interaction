/**
 * 메모마다 뽑은 키워드 (memoClassify). 서버 메모에는 키워드 칸이 없어서 브라우저에 사용자별로 둔다.
 * 키워드가 없는 메모(예전 메모, 기능이 꺼져 있을 때 쓴 메모)는 빈 목록으로 본다.
 */
import type { MemoKeyword } from '../api/types';
import { readJSON, writeJSON } from './storage';

type Store = Record<string, MemoKeyword[]>;

const key = (user: string) => `memo-keywords:${user}`;

export const readKeywords = (user: string): Store => readJSON<Store>(key(user), {});

export function saveKeywords(user: string, memoId: string, keywords: MemoKeyword[]): Store {
  const next = { ...readKeywords(user), [memoId]: keywords };
  writeJSON(key(user), next);
  return next;
}

export function dropKeywords(user: string, memoId: string): Store {
  const next = { ...readKeywords(user) };
  delete next[memoId];
  writeJSON(key(user), next);
  return next;
}
