/**
 * 백엔드 응답 → 화면 모양 변환 (DESIGN.md 7-1: 백엔드 응답이 화면과 다르면 여기서 맞춘다).
 */
import { ordinals } from '../lib/korean';
import { isImageBlock, type BackendBlock, type SessionState } from './types';
import { t } from '../i18n';

// ---------------------------------------------------------------- 대화
/** 프런트가 대화 사이에 끼워 넣는 항목 (결과 카드, 안내, 서버에 보내지 않은 내 말). at = 이 번호의 메시지 앞에 둔다. */
export type Change = { kind: 'added' | 'changed' | 'removed'; id: string; before: string; index: number };

export type Extra =
  | { kind: 'result'; key: string; at: number; text: string; changes: Change[]; undone: boolean; final?: boolean }
  | { kind: 'note'; key: string; at: number; text: string }
  | { kind: 'user'; key: string; at: number; text: string; target?: string };

export type Pending = {
  steps: string[];
  current: number;
  /** 보내는 중인 내 말 (아직 대화에 없음) */
  userText?: string;
  /** 이 번호부터의 메시지는 글 반영이 끝날 때까지 숨긴다 (결과 카드 → 다음 질문 순서를 지키려고) */
  holdFrom?: number;
  slow: boolean;
  verySlow?: boolean;
};

export type ViewItem =
  | { kind: 'user'; key: string; text: string; target?: string; tag?: string }
  | { kind: 'question'; key: string; lead?: string; text: string; sub?: string; reason?: string; last: boolean; starter?: Starter }
  | { kind: 'note'; key: string; text: string }
  | { kind: 'result'; key: string; text: string; undone: boolean; canUndo: boolean }
  | { kind: 'progress'; key: string; steps: string[]; current: number; slow: boolean; verySlow: boolean };

export const SKIP_LEAD = '알겠어요, 그 질문은 넘어갈게요.';

/** 시작 방법별 첫 메시지 (DESIGN.md 5-4). 백엔드의 고정 첫 질문 대신 화면에 보여 준다. */
export type Starter = 'free' | 'memo' | 'idle';
export const STARTER_TEXT: Record<Starter, { text: string; sub?: string }> = {
  free: { text: '안녕하세요! 어디였는지, 뭘 먹었는지, 생각나는 대로 한 번에 적어 주세요.', sub: '문장이 아니어도, 단어만 적어도 괜찮아요. 사진이 있으면 먼저 올려도 돼요.' },
  memo: { text: '어떤 메모로 써 볼까요?', sub: '고르면 입력창에 들어가요. 더 생각나는 게 있으면 덧붙여 주세요.' },
  idle: { text: '괜찮아요, 그럴 때 많죠! 이 중에 떠오르는 게 있으면 하나만 골라 주세요.' },
};

/** 질문이 아니라 안내인 백엔드 문구 (server/question_loop.py CLOSING_MESSAGE, REOPEN_MESSAGE) */
const NOTE_PREFIXES = ['질문은 여기까지예요', '좋아요, 조금 더 이야기해 볼게요', '글이 완성됐어요'];

export function buildTimeline(state: SessionState, extras: Extra[], pending: Pending | null, starter?: Starter | null): ViewItem[] {
  const conv = state.conversation;
  const limit = Math.min(pending?.holdFrom ?? conv.length, conv.length);
  const items: ViewItem[] = [];

  const pushExtras = (at: number) => {
    for (const e of extras) {
      if (e.at !== at) continue;
      // 결과 카드("답을 둘째 문단에 반영했어요 · 되돌리기")는 대화창에 보이지 않는다. 바뀐 문장은 왼쪽 글에 칠해서 보여 준다 (예전 기록도 숨김)
      if (e.kind === 'result') continue;
      if (e.kind === 'note') items.push({ kind: 'note', key: e.key, text: t(e.text) });
      else items.push({ kind: 'user', key: e.key, text: t(e.text), target: e.target });
    }
  };

  let lead: string | undefined;
  for (let i = 0; i < limit; i++) {
    pushExtras(i);
    const m = conv[i];
    if (m.role === 'user') {
      if (m.kind === 'skip') {
        lead = t(SKIP_LEAD);
        continue;
      }
      items.push({
        kind: 'user',
        key: `m${i}`,
        text: m.content,
        tag: m.kind === 'memo' ? t('메모') : m.kind === 'request' ? t('글 수정 부탁') : m.include ? undefined : t('글에 반영 안 함'),
      });
      lead = undefined;
    } else if (NOTE_PREFIXES.some((p) => m.content.startsWith(p))) {
      const text = m.content.startsWith('글이 완성됐어요')
        ? '포스팅이 완성됐어요! 작성완료 버튼을 눌러주세요.'
        : m.content;
      items.push({ kind: 'note', key: `m${i}`, text: t(text) });
    } else if (i === 0 && starter) {
      const st = STARTER_TEXT[starter];
      items.push({ kind: 'question', key: 'm0', text: t(st.text), sub: st.sub && t(st.sub), starter, last: false });
    } else {
      items.push({
        kind: 'question',
        key: `m${i}`,
        lead: lead ?? (m.empathy || undefined),
        text: m.content,
        reason: m.reason ?? undefined,
        last: false,
      });
      lead = undefined;
    }
  }
  for (const at of new Set(extras.map((e) => e.at).filter((at) => at >= limit).sort((a, b) => a - b))) pushExtras(at);

  if (pending) {
    if (pending.userText) items.push({ kind: 'user', key: 'pending-user', text: pending.userText });
    items.push({
      kind: 'progress',
      key: 'pending',
      steps: pending.steps,
      current: pending.current,
      slow: pending.slow,
      verySlow: !!pending.verySlow,
    });
  }

  // 힌트·질문 이유·건너뛰기는 가장 마지막 질문 카드에만 (그 뒤에 내 말이 없을 때)
  if (!pending && !state.finished) {
    const lastIndex = items.length - 1;
    const last = items[lastIndex];
    if (last && last.kind === 'question') items[lastIndex] = { ...last, last: true };
  }
  return items;
}

// ---------------------------------------------------------------- 글 비교 (결과 카드, 되돌리기)
/** 글 반영 전후를 비교한다. 잠긴 문단은 서버가 바꾸지 않으므로 보지 않는다. 사진 블록도 보지 않는다 (index = 몇 번째 글 문단). */
export function diffBlocks(beforeAll: BackendBlock[], afterAll: BackendBlock[]): Change[] {
  const before = beforeAll.filter((b) => !isImageBlock(b));
  const after = afterAll.filter((b) => !isImageBlock(b));
  const prev = new Map(before.map((b, i) => [b.id, { block: b, index: i }]));
  const afterIds = new Set(after.map((b) => b.id));
  const changes: Change[] = [];
  after.forEach((b, index) => {
    if (b.locked) return;
    const p = prev.get(b.id);
    if (!p) changes.push({ kind: 'added', id: b.id, before: '', index });
    else if (p.block.text !== b.text) changes.push({ kind: 'changed', id: b.id, before: p.block.text, index });
  });
  before.forEach((b, index) => {
    if (!b.locked && !afterIds.has(b.id)) changes.push({ kind: 'removed', id: b.id, before: b.text, index });
  });
  return changes;
}

// ---------------------------------------------------------------- 방금 바뀐 문장 (왼쪽 글에 은은하게 칠하기)
/**
 * 문단 글을 문장 조각으로 나눈다. 조각을 이으면 원래 글과 똑같다 (칠할 자리를 글자 그대로 맞추기 위해).
 * 문장 끝 = . ! ? … 와 뒤따르는 따옴표·괄호. 줄바꿈은 따로 한 조각.
 */
export function sentencePieces(text: string): string[] {
  return text.match(/[^.!?…\n]+(?:[.!?…]+["'”’)\]]*)?|\n|[.!?…]+["'”’)\]]*/g) ?? [];
}

/** 이번 답으로 새로 생기거나 바뀐 문장: 문단 id → 문장 목록 (반영 전 글 어디에도 없던 문장만) */
export function freshSentences(beforeAll: BackendBlock[], afterAll: BackendBlock[]): Record<string, string[]> {
  const old = new Set(
    beforeAll.filter((b) => !isImageBlock(b)).flatMap((b) => sentencePieces(b.text).map((x) => x.trim())),
  );
  const out: Record<string, string[]> = {};
  for (const b of afterAll) {
    if (isImageBlock(b) || !b.id) continue;
    const fresh = sentencePieces(b.text)
      .map((x) => x.trim())
      .filter((x) => x.length > 1 && !old.has(x));
    if (fresh.length > 0) out[b.id] = fresh;
  }
  return out;
}

export function resultText(changes: Change[], final: boolean): string {
  const touched = changes.filter((c) => c.kind !== 'removed').map((c) => c.index);
  if (final) return t('지금까지 들려준 이야기로 글 전체를 다듬었어요.');
  if (touched.length === 0) return t('글을 정리했어요.');
  return t('답을 {p} 문단에 반영했어요.', { p: ordinals(touched) });
}

/** 되돌리기: 바뀐 문단은 이전 글로, 새 문단은 빼고, 지워진 문단은 제자리에 다시 넣는다. 그사이 잠근 문단은 건드리지 않는다. */
export function revertChanges(current: BackendBlock[], changes: Change[]): BackendBlock[] {
  let blocks = current.map((b) => ({ ...b }));
  for (const c of changes) {
    if (c.kind === 'added') blocks = blocks.filter((b) => b.id !== c.id || b.locked);
    else if (c.kind === 'changed') blocks = blocks.map((b) => (b.id === c.id && !b.locked ? { ...b, text: c.before } : b));
  }
  for (const c of [...changes].filter((c) => c.kind === 'removed').sort((a, b) => a.index - b.index)) {
    if (blocks.some((b) => b.id === c.id)) continue;
    // index는 글 문단 기준 → 지금 c.index번째 글 문단 앞에 넣는다 (사진 블록은 건너뜀)
    const textPositions = blocks.flatMap((b, i) => (isImageBlock(b) ? [] : [i]));
    const at = c.index < textPositions.length ? textPositions[c.index] : blocks.length;
    blocks.splice(at, 0, { id: c.id, text: c.before, locked: false });
  }
  return blocks;
}

// ---------------------------------------------------------------- 글 재료 (DESIGN.md 5-5: 글 길이로 계산)
export type Material = 'none' | 'low' | 'ok' | 'rich';

export function materialLevel(blocks: BackendBlock[]): Material {
  const chars = blocks.reduce((n, b) => n + (isImageBlock(b) ? 0 : b.text.replace(/\s/g, '').length), 0);
  if (chars === 0) return 'none';
  if (chars < 200) return 'low';
  if (chars < 600) return 'ok';
  return 'rich';
}

/** 진행도 칸 수. 마지막 칸은 정확히 꽉 찼을 때(= 서버가 “글이 완성됐어요!”로 끝낼 때)만 채운다. */
export const PROGRESS_STEPS = 5;
export function progressSteps(progress: number): number {
  if (progress >= 1) return PROGRESS_STEPS;
  return Math.max(0, Math.min(Math.floor(progress * PROGRESS_STEPS), PROGRESS_STEPS - 1));
}

// ---------------------------------------------------------------- 다른 이야기도 담기
/** aspect_map → 주제 이름 목록 ("측면" 아래 하위 요소들). 하위 요소가 없으면 측면 이름. */
export function topicNames(aspectMap: SessionState['aspect_map']): string[] {
  const names = new Set<string>();
  for (const [aspect, elements] of Object.entries(aspectMap)) {
    const keys = Object.keys(elements);
    if (keys.length === 0) names.add(aspect);
    keys.forEach((k) => names.add(k));
  }
  return [...names];
}
