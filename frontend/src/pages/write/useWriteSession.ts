/**
 * 2-2 대화 화면의 상태: 백엔드 세션(대화 + 글) + 프런트에만 있는 것(결과 카드, 진행 표시, 오류).
 *
 * 답을 보낼 때 (SPEC 5-5):
 *   진행 "읽는 중" → POST messages → "글에 반영하는 중" → POST draft → 결과 카드 [되돌리기] → 다음 질문 카드
 *   다음 질문은 POST messages 응답에 이미 있지만, 글 반영이 끝날 때까지 숨겨서 위 순서를 지킨다.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '../../api/client';
import {
  buildTimeline,
  diffBlocks,
  resultText,
  revertChanges,
  type Extra,
  type Pending,
  type Starter,
} from '../../api/convert';
import * as api from '../../api/sessions';
import type { BackendBlock, SessionState } from '../../api/types';
import { readJSON, writeJSON } from '../../lib/storage';
import { UsageLimitError } from '../../lib/usage';
import { t } from '../../i18n';

export type Failure = { message: string; retry: () => void };

/** Extra에서 key만 뺀 모양 (종류별로) */
type ExtraInput = Extra extends infer E ? (E extends Extra ? Omit<E, 'key'> : never) : never;

const STEP_READ = '읽는 중';
const STEP_APPLY = '글에 반영하는 중';

function errorText(e: unknown): string {
  if (e instanceof UsageLimitError) return e.message;
  if (e instanceof ApiError && e.status === 404) return t('글을 찾을 수 없어요.');
  return t('잠깐 문제가 생겼어요. 다시 보내 주세요.');
}

let keySeq = 0;
const newKey = () => `x${Date.now().toString(36)}${(keySeq++).toString(36)}`;

/** 쓰는 중인 글의 상태 */
export function useWriteSession(sessionId: string, userKey: string, starter: Starter | null = null) {
  const [state, setState] = useState<SessionState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [savingCount, setSavingCount] = useState(0);
  const [flashIds, setFlashIds] = useState<string[]>([]);
  const [input, setInput] = useState('');

  const storeKey = `extras:${userKey}:${sessionId}`;
  const [extras, setExtras] = useState<Extra[]>(() => readJSON<Extra[]>(storeKey, []));
  useEffect(() => writeJSON(storeKey, extras), [storeKey, extras]);

  // 비동기 흐름 안에서 최신 값을 보려고
  const stateRef = useRef(state);
  stateRef.current = state;
  const busyRef = useRef(false);
  const retryDraftRef = useRef<() => void>(() => {});

  useEffect(() => {
    let alive = true;
    setState(null);
    setLoadError(null);
    api
      .getSession(sessionId)
      .then((r) => alive && setState(r.state))
      .catch((e) => alive && setLoadError(errorText(e)));
    return () => {
      alive = false;
    };
  }, [sessionId]);

  const addExtra = useCallback((e: ExtraInput) => {
    setExtras((xs) => [...xs, { ...e, key: newKey() } as Extra]);
  }, []);

  const flash = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    setFlashIds(ids);
    window.setTimeout(() => setFlashIds([]), 1600);
  }, []);

  const markSlow = useCallback(() => setPending((p) => (p ? { ...p, slow: true } : p)), []);
  const markVerySlow = useCallback(() => setPending((p) => (p ? { ...p, slow: true, verySlow: true } : p)), []);

  /** 글 반영. before = 반영 전 글, at = 결과 카드를 넣을 자리 */
  const runDraft = useCallback(
    async (before: BackendBlock[], at: number): Promise<void> => {
      setPending((p) => ({ steps: p?.steps ?? [STEP_APPLY], current: (p?.steps.length ?? 1) - 1, holdFrom: at, slow: false }));
      try {
        let r = await api.writeDraft(sessionId, { onSlow: markSlow, onVerySlow: markVerySlow });
        // 진행도가 꽉 차서 서버가 방금 질문을 끝냈으면(“글이 완성됐어요!”) 이어서 최종 완성
        if (r.state.needs_final) r = await api.writeDraft(sessionId, { onSlow: markSlow, onVerySlow: markVerySlow });
        const changes = diffBlocks(before, r.state.article.blocks);
        setState(r.state);
        const final = r.state.finished;
        if (changes.length > 0) {
          addExtra({ kind: 'result', at, text: resultText(changes, final), changes, undone: false, final });
          flash(changes.filter((c) => c.kind !== 'removed').map((c) => c.id));
        }
      } catch (e) {
        setFailure({ message: errorText(e), retry: () => retryDraftRef.current() });
      }
    },
    [sessionId, addExtra, flash, markSlow, markVerySlow],
  );

  const retryDraft = useCallback(async () => {
    const s = stateRef.current;
    if (!s || busyRef.current) return;
    busyRef.current = true;
    setFailure(null);
    setPending({ steps: [STEP_APPLY], current: 0, slow: false });
    await runDraft(s.article.blocks, s.conversation.length);
    setPending(null);
    busyRef.current = false;
  }, [runDraft]);
  retryDraftRef.current = () => void retryDraft();

  /**
   * 응답이 끊겼을 때(시간 초과, 연결 오류) 서버는 이미 처리했을 수 있다.
   * 다시 보내면 같은 답이 두 번 들어가므로, 먼저 세션을 다시 읽어 반영됐는지 본다.
   */
  const recover = useCallback(
    async (body: api.MessageBody, beforeLen: number): Promise<SessionState | null> => {
      try {
        const { state: fresh } = await api.getSession(sessionId);
        const added = fresh.conversation.slice(beforeLen);
        if (body.stop) return fresh.finished ? fresh : null;
        if (body.skip) return added.some((m) => m.kind === 'skip') ? fresh : null;
        return added.some((m) => m.role === 'user' && m.content === (body.message ?? '').trim()) ? fresh : null;
      } catch {
        return null;
      }
    },
    [sessionId],
  );

  /** 백엔드에 메시지를 보내고, 글에 쓸 재료가 늘었으면 글에 반영한다. */
  const talk = useCallback(
    async (body: api.MessageBody, userText?: string): Promise<boolean> => {
      const before = stateRef.current;
      if (!before || busyRef.current) return false;
      busyRef.current = true;
      setFailure(null);
      const willApply = (!!userText && body.include !== false) || !!body.stop;
      const steps = willApply ? [STEP_READ, STEP_APPLY] : [STEP_READ];
      setPending({ steps, current: 0, userText, slow: false });
      try {
        let next: SessionState;
        try {
          next = (await api.sendMessage(sessionId, body, { onSlow: markSlow, onVerySlow: markVerySlow })).state;
        } catch (e) {
          const recovered = e instanceof ApiError && e.status === 0 ? await recover(body, before.conversation.length) : null;
          if (!recovered) throw e;
          next = recovered;
        }
        const conv = next.conversation;
        const lastUser = conv.map((m) => m.role).lastIndexOf('user');
        // 내 말 다음부터(맛보의 다음 질문)는 글 반영이 끝날 때까지 숨긴다
        const holdFrom = body.stop ? conv.length : lastUser + 1;
        setPending({ steps, current: steps.length - 1, holdFrom, slow: false });
        setState(next);
        // 글 수정 부탁("○○ 아래로 옮겨줘")은 서버가 이 요청에서 바로 글을 고친다 → 결과 카드 [되돌리기]
        const edited = diffBlocks(before.article.blocks, next.article.blocks);
        if (edited.length > 0) {
          addExtra({ kind: 'result', at: holdFrom, text: resultText(edited, false), changes: edited, undone: false });
          flash(edited.filter((c) => c.kind !== 'removed').map((c) => c.id));
        }
        if (next.draft_stale) await runDraft(next.article.blocks, holdFrom);
        return true;
      } catch (e) {
        const retry = () => void talk(body, userText).then((ok) => ok && userText !== undefined && setInput(''));
        setFailure({ message: errorText(e), retry });
        return false;
      } finally {
        setPending(null);
        busyRef.current = false;
      }
    },
    [sessionId, markSlow, markVerySlow, runDraft, recover, addExtra, flash],
  );

  /** 질문 멈춘 뒤 다시 받기: "더 쓰러 가기"(POST continue). 글에 빠진 주제부터 다시 묻는다. */
  const resume = useCallback(async () => {
    const s = stateRef.current;
    if (!s || busyRef.current) return;
    busyRef.current = true;
    setFailure(null);
    addExtra({ kind: 'note', at: s.conversation.length, text: '다시 물어볼게요.' });
    setPending({ steps: ['다음 질문 고르는 중'], current: 0, slow: false });
    try {
      const r = await api.continueSession(sessionId, { onSlow: markSlow, onVerySlow: markVerySlow });
      setState(r.state);
    } catch (e) {
      setFailure({ message: errorText(e), retry: () => void resume() });
    } finally {
      setPending(null);
      busyRef.current = false;
    }
  }, [sessionId, addExtra, markSlow, markVerySlow]);

  // ---------------------------------------------------------------- 글 직접 고치기 (잠금, 직접 쓰기, 되돌리기)
  const saveBlocks = useCallback(
    async (blocks: BackendBlock[]) => {
      const s = stateRef.current;
      if (!s) return;
      setState({ ...s, article: { ...s.article, blocks } }); // 화면에 먼저 반영
      setSavingCount((n) => n + 1);
      try {
        const r = await api.putArticle(sessionId, { title: s.article.title, title_locked: s.article.title_locked, blocks });
        // 그사이 글 반영(draft)이 진행 중이면 그 응답이 최신 글을 가져온다
        if (!busyRef.current) setState(r.state);
      } catch (e) {
        setFailure({ message: errorText(e), retry: () => void saveBlocks(blocks) });
      } finally {
        setSavingCount((n) => n - 1);
      }
    },
    [sessionId],
  );

  const toggleLock = useCallback(
    (id: string) => {
      const s = stateRef.current;
      if (!s) return;
      void saveBlocks(s.article.blocks.map((b) => (b.id === id ? { ...b, locked: !b.locked } : b)));
    },
    [saveBlocks],
  );

  /** [+ 문단 직접 쓰기]: 사용자가 쓴 문단은 잠가서 맛보가 고치지 않게 한다 (서버의 locked = 사용자가 쓴 문단). */
  const addParagraph = useCallback(
    (text: string) => {
      const s = stateRef.current;
      const t = text.trim();
      if (!s || !t) return;
      void saveBlocks([...s.article.blocks, { id: '', text: t, locked: true }]);
    },
    [saveBlocks],
  );

  const undo = useCallback(
    (key: string) => {
      const s = stateRef.current;
      const e = extras.find((x) => x.key === key);
      if (!s || !e || e.kind !== 'result' || e.undone) return;
      const blocks = revertChanges(s.article.blocks, e.changes);
      setExtras((xs) => xs.map((x) => (x.key === key && x.kind === 'result' ? { ...x, undone: true, text: '되돌렸어요.' } : x)));
      flash(e.changes.filter((c) => c.kind !== 'added').map((c) => c.id));
      void saveBlocks(blocks);
    },
    [extras, saveBlocks, flash],
  );

  /** 서버로 보내지 않고 프런트에서 답하는 경우 (꺼진 기능 부탁, 잠긴 문단 고치기) */
  const localReply = useCallback(
    (userText: string, reply: string, target?: string) => {
      const s = stateRef.current;
      if (!s) return;
      const at = s.conversation.length;
      addExtra({ kind: 'user', at, text: userText, target });
      addExtra({ kind: 'note', at, text: reply });
    },
    [addExtra],
  );

  const timeline = useMemo(() => (state ? buildTimeline(state, extras, pending, starter) : []), [state, extras, pending, starter]);

  return {
    state,
    loadError,
    timeline,
    pending,
    failure,
    saving: savingCount > 0,
    flashIds,
    input,
    setInput,
    busy: pending !== null,
    send: (text: string) => talk({ message: text }, text),
    skip: () => talk({ skip: true }),
    pause: () => talk({ stop: true }),
    resume,
    toggleLock,
    addParagraph,
    undo,
    localReply,
    dismissFailure: () => setFailure(null),
  };
}

export type WriteSession = ReturnType<typeof useWriteSession>;
