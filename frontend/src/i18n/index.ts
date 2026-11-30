/**
 * 한국어 | English. 화면 글자(버튼·안내)만 바꾸고, AI 대화와 글·메모 내용은 한국어 그대로 둔다.
 *
 * 쓰는 법: 화면에 보이는 한국어를 t('한국어 문구')로 감싸고, 영어는 en.ts에 같은 한국어를 키로 적는다.
 * 숫자 등은 t('{n}개', { n: 3 })처럼 넣는다. en.ts에 없으면 한국어가 그대로 나온다.
 * 언어를 바꾸면 main.tsx가 화면 전체를 다시 그린다 (입력 중인 내용은 그대로).
 */
import { useSyncExternalStore } from 'react';
import { readJSON, writeJSON } from '../lib/storage';
import { en } from './en';

export type Lang = 'ko' | 'en';

let current: Lang = readJSON<Lang>('lang', 'ko') === 'en' ? 'en' : 'ko';
const listeners = new Set<() => void>();
if (typeof document !== 'undefined') document.documentElement.lang = current;

export function getLang(): Lang {
  return current;
}

export function setLang(lang: Lang) {
  if (lang === current) return;
  current = lang;
  writeJSON('lang', lang);
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
  listeners.forEach((f) => f());
}

function subscribe(f: () => void) {
  listeners.add(f);
  return () => listeners.delete(f);
}

export function useLang(): [Lang, (l: Lang) => void] {
  return [useSyncExternalStore(subscribe, getLang, getLang), setLang];
}

const warned = new Set<string>();

export function t(ko: string, vars?: Record<string, string | number>): string {
  let s = ko;
  if (current === 'en') {
    const hit = en[ko];
    if (hit !== undefined) s = hit;
    else if (import.meta.env.DEV && !warned.has(ko)) {
      warned.add(ko);
      console.warn(`[i18n] 영어 번역 없음: ${ko}`);
    }
  }
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}
