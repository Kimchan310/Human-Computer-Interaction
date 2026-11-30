import { describe, expect, it } from 'vitest';
import type { MemoKeyword } from '../../api/types';
import { MAX_PER_CAT, keywordFont, layoutMap } from './mapLayout';

const m = (...kw: [string, MemoKeyword['cat']][]) => ({ keywords: kw.map(([word, cat]) => ({ word, cat })) });

describe('글감 지도 배치', () => {
  it('같은 키워드는 메모 순서가 바뀌어도 같은 자리에 있다', () => {
    const a = [m(['커피', 'menu'], ['성수동', 'place']), m(['국밥', 'menu']), m(['커피', 'menu'])];
    const pos = (ms: typeof a) => Object.fromEntries(layoutMap(ms).map((n) => [n.word, [n.x, n.y]]));
    expect(pos(a)).toEqual(pos([...a].reverse()));
  });

  it('숫자는 그 키워드를 가진 메모 수이고, 한 분류에 6개까지만 보인다', () => {
    const many = Array.from({ length: 9 }, (_, i) => m([`메뉴${i}`, 'menu']));
    const nodes = layoutMap([...many, m(['메뉴0', 'menu'], ['메뉴0', 'menu'])]);
    expect(nodes.filter((n) => n.cat === 'menu')).toHaveLength(MAX_PER_CAT);
    expect(nodes.find((n) => n.word === '메뉴0')?.count).toBe(2);
    expect(new Set(nodes.map((n) => `${n.x},${n.y}`)).size).toBe(nodes.length); // 자리가 겹치지 않는다
  });

  it('왼쪽 분류 키워드는 왼쪽으로, 오른쪽 분류 키워드는 오른쪽으로 펼쳐진다', () => {
    const nodes = layoutMap([m(['을지로', 'place'], ['국밥', 'menu'], ['혼자', 'moment'], ['든든함', 'feel'])]);
    for (const n of nodes) expect(n.side === 'left' ? n.x < 331 : n.x > 669).toBe(true);
  });

  it('키워드 글자는 메모 수에 따라 커진다 (시안 값)', () => {
    expect([1, 2, 3, 5].map((c) => keywordFont(c).fontSize)).toEqual([14, 15, 16, 16]);
  });

  it('키워드가 없는 예전 메모는 지도에 아무것도 놓지 않는다', () => {
    expect(layoutMap([{ keywords: [] }])).toEqual([]);
  });
});
