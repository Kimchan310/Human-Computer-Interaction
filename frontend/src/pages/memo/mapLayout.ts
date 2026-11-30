/**
 * 글감 지도 배치 (SPEC 6-2). 좌표는 시안 memo.html의 viewBox 1000×420 기준이다.
 * - 분류 4개는 가운데 기준 왼쪽 위 / 오른쪽 위 / 왼쪽 아래 / 오른쪽 아래에 고정
 * - 키워드는 분류 주변 부채꼴 자리 6개 중 하나. 자리는 키워드 이름으로 정해서 다시 들어와도 같은 자리
 * - 한 분류에 메모 수가 많은 키워드 6개까지만 지도에 보인다
 */
import type { MemoCat, MemoKeyword } from '../../api/types';

export const VIEW_W = 1000;
export const VIEW_H = 420;
export const CENTER = { x: 500, y: 210 };

export const CATS: { cat: MemoCat; name: string; x: number; y: number; side: 'left' | 'right'; up: boolean; curve: string }[] = [
  { cat: 'place', name: '장소', x: 331, y: 137, side: 'left', up: true, curve: 'M500 210 Q423 157 331 137' },
  { cat: 'menu', name: '메뉴', x: 669, y: 137, side: 'right', up: true, curve: 'M500 210 Q592 191 669 137' },
  { cat: 'moment', name: '순간', x: 331, y: 283, side: 'left', up: false, curve: 'M500 210 Q408 229 331 283' },
  { cat: 'feel', name: '느낌', x: 669, y: 283, side: 'right', up: false, curve: 'M500 210 Q577 263 669 283' },
];

/** 오른쪽 위 분류 기준 키워드 자리 (시안의 메뉴 키워드 자리). 왼쪽은 x, 아래는 y를 뒤집는다. */
const SLOTS: [number, number][] = [
  [13, -87],
  [87, -77],
  [146, -54],
  [180, -21],
  [183, 16],
  [152, 50],
];
export const MAX_PER_CAT = SLOTS.length;

export type MapNode = { word: string; cat: MemoCat; count: number; x: number; y: number; side: 'left' | 'right'; curve: string };

/** 같은 이름이면 늘 같은 수 (FNV-1a) */
function hash(s: string): number {
  let h = 2166136261;
  for (const ch of s) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619);
  return h >>> 0;
}

/** 키워드를 가진 메모 수 (한 메모에 같은 키워드가 두 번 있어도 1) */
export function countKeywords(memos: { keywords: MemoKeyword[] }[]): Map<string, { word: string; cat: MemoCat; count: number }> {
  const out = new Map<string, { word: string; cat: MemoCat; count: number }>();
  for (const m of memos) {
    const seen = new Set<string>();
    for (const k of m.keywords) {
      const id = `${k.cat}:${k.word}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const cur = out.get(id);
      if (cur) cur.count += 1;
      else out.set(id, { word: k.word, cat: k.cat, count: 1 });
    }
  }
  return out;
}

export function layoutMap(memos: { keywords: MemoKeyword[] }[]): MapNode[] {
  const counts = [...countKeywords(memos).values()];
  const nodes: MapNode[] = [];
  for (const c of CATS) {
    const top = counts
      .filter((k) => k.cat === c.cat)
      .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word))
      .slice(0, MAX_PER_CAT);
    // 원하는 자리 순서로 놓고, 자리가 차 있으면 다음 빈자리로
    const wanted = top.map((k) => ({ k, want: hash(k.word) % SLOTS.length })).sort((a, b) => a.want - b.want || a.k.word.localeCompare(b.k.word));
    const taken = new Set<number>();
    for (const { k, want } of wanted) {
      let slot = want;
      while (taken.has(slot)) slot = (slot + 1) % SLOTS.length;
      taken.add(slot);
      const [dx, dy] = SLOTS[slot];
      const x = c.x + (c.side === 'left' ? -dx : dx);
      const y = c.y + (c.up ? dy : -dy);
      // 분류 → 키워드 곡선: 가운데 점을 조금 위로 (시안 곡선 모양)
      const curve = `M${c.x} ${c.y} Q${Math.round((c.x + x) / 2)} ${Math.round((c.y + y) / 2 - 18)} ${x} ${y}`;
      nodes.push({ word: k.word, cat: k.cat, count: k.count, x, y, side: c.side, curve });
    }
  }
  return nodes;
}

/** 메모 수에 따른 키워드 글자 (시안 값: 1개 14px, 2개 15px 굵게, 3개 이상 16px 굵게) */
export function keywordFont(count: number): { fontSize: number; fontWeight: number } {
  if (count >= 3) return { fontSize: 16, fontWeight: 700 };
  if (count === 2) return { fontSize: 15, fontWeight: 700 };
  return { fontSize: 14, fontWeight: 500 };
}
