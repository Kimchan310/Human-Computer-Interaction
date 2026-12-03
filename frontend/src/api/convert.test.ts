import { describe, expect, it } from 'vitest';
import { ordinal, ordinals } from '../lib/korean';
import { buildTimeline, diffBlocks, freshSentences, sentencePieces, materialLevel, progressSteps, resultText, revertChanges, SKIP_LEAD, topicNames, type Extra } from './convert';
import type { BackendMessage, SessionState } from './types';

const msg = (m: Partial<BackendMessage> & Pick<BackendMessage, 'role' | 'content'>): BackendMessage => ({
  kind: 'normal',
  include: true,
  empathy: '',
  reason: null,
  ...m,
});

function session(conversation: BackendMessage[], extra: Partial<SessionState> = {}): SessionState {
  return {
    session_id: 's1',
    conversation,
    current_question: null,
    round: 1,
    aspect_map: {},
    references: [],
    finished: false,
    finish_reason: null,
    article: { title: '', title_locked: false, blocks: [], deleted_texts: [] },
    draft_stale: false,
    needs_final: false,
    needs_topic: false,
    metrics: null,
    metrics_stale: false,
    progress: 0,
    suggest_topic: null,
    ...extra,
  };
}

describe('buildTimeline', () => {
  const conv = [
    msg({ role: 'assistant', content: '최근에 남기고 싶은 경험이 있나요?', reason: '이유1' }),
    msg({ role: 'user', content: '성수동 소금빵' }),
    msg({ role: 'assistant', content: '줄은 길었나요?', empathy: '소금빵이라니 좋네요!', reason: '이유2' }),
  ];

  it('질문은 카드로, 공감은 앞 한 줄로, 마지막 카드만 버튼을 보인다', () => {
    const items = buildTimeline(session(conv), [], null);
    expect(items.map((i) => i.kind)).toEqual(['question', 'user', 'question']);
    const [first, , last] = items;
    expect(first.kind === 'question' && first.last).toBe(false);
    expect(last.kind === 'question' && last.last && last.lead).toBe('소금빵이라니 좋네요!');
  });

  it('넘긴 질문은 숨기고 다음 질문 앞에 "넘어갈게요"를 붙인다', () => {
    const items = buildTimeline(
      session([...conv, msg({ role: 'user', content: '(이 질문은 넘어갈게요)', kind: 'skip' }), msg({ role: 'assistant', content: '누구랑 갔어요?' })]),
      [],
      null,
    );
    const last = items[items.length - 1];
    expect(items.filter((i) => i.kind === 'user')).toHaveLength(1);
    expect(last.kind === 'question' && last.lead).toBe(SKIP_LEAD);
  });

  it('글 반영 중에는 다음 질문을 숨기고, 결과 카드는 대화창에 보이지 않는다', () => {
    const extras: Extra[] = [{ kind: 'result', key: 'r', at: 2, text: '답을 첫째 문단에 반영했어요.', changes: [], undone: false }];
    const holding = buildTimeline(session(conv), [], { steps: ['읽는 중', '글에 반영하는 중'], current: 1, holdFrom: 2, slow: false });
    expect(holding.map((i) => i.kind)).toEqual(['question', 'user', 'progress']);
    const done = buildTimeline(session(conv), extras, null);
    expect(done.map((i) => i.kind)).toEqual(['question', 'user', 'question']);
  });

  it('질문이 끝났으면 마지막 카드에 버튼이 없고, 종료 문구는 안내로 보인다', () => {
    const items = buildTimeline(
      session([...conv, msg({ role: 'assistant', content: '질문은 여기까지예요. 지금까지 들려주신 이야기로 글을 정리해 볼게요.' })], {
        finished: true,
      }),
      [],
      null,
    );
    expect(items[items.length - 1].kind).toBe('note');
    expect(items.some((i) => i.kind === 'question' && i.last)).toBe(false);
  });
});

describe('diffBlocks / revertChanges', () => {
  const before = [
    { id: 'a', text: '첫 문단', locked: false },
    { id: 'b', text: '내가 쓴 문단', locked: true },
    { id: 'c', text: '셋째 문단', locked: false },
  ];
  const after = [
    { id: 'a', text: '첫 문단 고침', locked: false },
    { id: 'b', text: '내가 쓴 문단', locked: true },
    { id: 'd', text: '새 문단', locked: false },
  ];

  it('바뀐·새·지워진 문단을 찾고 잠긴 문단은 보지 않는다', () => {
    const changes = diffBlocks(before, after);
    expect(changes.map((c) => `${c.kind}:${c.id}`).sort()).toEqual(['added:d', 'changed:a', 'removed:c']);
    expect(resultText(changes, false)).toBe('답을 첫째·셋째 문단에 반영했어요.');
  });

  it('되돌리면 반영 전 글로 돌아간다', () => {
    expect(revertChanges(after, diffBlocks(before, after))).toEqual(before);
  });

  it('그사이 사용자가 잠근 문단은 되돌리지 않는다', () => {
    const changes = diffBlocks(before, after);
    const lockedAfter = after.map((b) => (b.id === 'a' ? { ...b, locked: true } : b));
    expect(revertChanges(lockedAfter, changes)[0].text).toBe('첫 문단 고침');
  });
});

describe('작은 도구', () => {
  it('서수', () => {
    expect(ordinal(0)).toBe('첫째');
    expect(ordinal(2)).toBe('셋째');
    expect(ordinal(10)).toBe('11번째');
    expect(ordinals([2, 0])).toBe('첫째·셋째');
  });

  it('글 재료는 글 길이로', () => {
    expect(materialLevel([])).toBe('none');
    expect(materialLevel([{ id: 'a', text: '가'.repeat(50), locked: false }])).toBe('low');
    expect(materialLevel([{ id: 'a', text: '가'.repeat(300), locked: false }])).toBe('ok');
    expect(materialLevel([{ id: 'a', text: '가'.repeat(700), locked: false }])).toBe('rich');
  });

  it('주제 칩은 aspect_map의 하위 요소 이름', () => {
    expect(topicNames({ 분위기: { 조명: ['d1'], 음악: [] }, 가격: {} }).sort()).toEqual(['가격', '음악', '조명']);
  });
});

describe('progressSteps', () => {
  it('마지막 칸은 꽉 찼을 때만 채운다', () => {
    expect(progressSteps(0)).toBe(0);
    expect(progressSteps(0.19)).toBe(0);
    expect(progressSteps(0.2)).toBe(1);
    expect(progressSteps(0.79)).toBe(3);
    expect(progressSteps(0.99)).toBe(4);
    expect(progressSteps(1)).toBe(5);
  });
});

describe('사진 블록', () => {
  const img = (id: string, ...ids: string[]) => ({ id, text: '', locked: true, kind: 'image' as const, image_ids: ids });
  const txt = (id: string, text: string) => ({ id, text, locked: false, kind: 'text' as const });

  it('결과 카드는 사진 블록을 세지 않는다 (몇 번째 글 문단인지)', () => {
    const before = [img('i0', 'p0'), txt('a', '첫'), img('i1', 'p1'), txt('b', '둘')];
    const after = [img('i0', 'p0'), txt('a', '첫'), img('i1', 'p1'), txt('b', '둘 고침')];
    expect(diffBlocks(before, after)).toEqual([{ kind: 'changed', id: 'b', before: '둘', index: 1 }]);
  });

  it('되돌리기로 지워진 문단은 사진을 건너뛰고 원래 글 문단 자리에 돌아온다', () => {
    const current = [img('i0', 'p0'), txt('a', '첫'), img('i1', 'p1'), txt('c', '셋')];
    const back = revertChanges(current, [{ kind: 'removed', id: 'b', before: '둘', index: 1 }]);
    expect(back.map((b) => b.id)).toEqual(['i0', 'a', 'i1', 'b', 'c']);
  });

  it('글 재료는 사진 블록을 세지 않는다', () => {
    expect(materialLevel([img('i', 'p')])).toBe('none');
  });
});

describe('방금 바뀐 문장', () => {
  it('문장 조각을 이으면 원래 글과 같다', () => {
    const text = '성수동 카페에 갔어요. 조명이 따뜻했어요!\n다음엔 친구랑 “또” 올래요…';
    expect(sentencePieces(text).join('')).toBe(text);
  });
  it('반영 전 글에 없던 문장만 문단별로 고른다', () => {
    const before = [{ id: 'a', text: '카페에 갔어요. 커피가 맛있었어요.', locked: false }];
    const after = [
      { id: 'a', text: '카페에 갔어요. 라떼가 고소했어요.', locked: false },
      { id: 'b', text: '다음에 또 갈래요.', locked: false },
    ];
    expect(freshSentences(before, after)).toEqual({ a: ['라떼가 고소했어요.'], b: ['다음에 또 갈래요.'] });
  });
});
