/**
 * 2-2 대화 화면의 상태: 백엔드 세션(대화 + 글) + 프런트에만 있는 것(결과 카드, 진행 표시, 오류).
 *
 * 답을 보낼 때 (DESIGN.md 5-5):
 *   진행 "읽는 중" → POST messages → "글에 반영하는 중" → POST draft → 결과 카드 [되돌리기] → 다음 질문 카드
 *   다음 질문은 POST messages 응답에 이미 있지만, 글 반영이 끝날 때까지 숨겨서 위 순서를 지킨다.
 *   진행도(POST progress)는 LLM을 한 번 더 불러 오래 걸리므로, 글을 보여 준 뒤 뒤에서 받는다.
 *   꽉 차서 질문이 끝나면(needs_final) 그때 글 전체를 다듬는다.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '../../api/client';
import {
  buildTimeline,
  diffBlocks,
  freshSentences,
  revertChanges,
  type Extra,
  type Pending,
  type Starter,
} from '../../api/convert';
import * as photoApi from '../../api/photos';
import * as api from '../../api/sessions';
import { isImageBlock, type BackendBlock, type Photo, type SessionState } from '../../api/types';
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
  /** 이번 답으로 새로 생기거나 바뀐 문장 (문단 id → 문장). 다음 답이 반영될 때까지 왼쪽 글에 은은하게 칠한다. 대화창에는 안 보인다. */
  const [freshMarks, setFreshMarks] = useState<Record<string, string[]>>({});
  const [input, setInput] = useState('');
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [analyzing, setAnalyzing] = useState(false);
  const [placing, setPlacing] = useState(false);
  const photosRef = useRef<Photo[]>([]);
  photosRef.current = photos;
  const [uploading, setUploading] = useState(0);
  const [photoErrors, setPhotoErrors] = useState<string[]>([]);

  const storeKey = `extras:${userKey}:${sessionId}`;
  const [extras, setExtras] = useState<Extra[]>(() => readJSON<Extra[]>(storeKey, []));
  useEffect(() => writeJSON(storeKey, extras), [storeKey, extras]);

  // 비동기 흐름 안에서 최신 값을 보려고
  const stateRef = useRef(state);
  stateRef.current = state;
  const busyRef = useRef(false);
  const retryDraftRef = useRef<() => void>(() => {});
  const finalDraftRef = useRef<() => void>(() => {});
  /** 글을 바꾸는 요청을 시작할 때마다 늘린다. 그 전에 보낸 진행도 응답(옛 글 기준)은 화면에 덮어쓰지 않는다. */
  const seqRef = useRef(0);

  useEffect(() => {
    let alive = true;
    setState(null);
    setLoadError(null);
    api
      .getSession(sessionId)
      .then((r) => alive && setState(r.state))
      .catch((e) => alive && setLoadError(errorText(e)));
    setPhotos([]);
    photoApi
      .listPhotos(sessionId)
      .then((r) => {
        if (!alive) return;
        setPhotos(r.photos);
        setAnalyzing(r.analyzing);
      })
      .catch(() => {}); // 사진 목록이 안 와도 글쓰기는 된다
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

  /**
   * 사진 자동 배치: 아직 글에 없는 사진(설명이 끝난 것)이 있을 때만 서버에 묻는다.
   * 글은 바꾸지 않고 문단 사이에만 넣는다. 넣었으면 대화에 한 줄 알린다.
   */
  const autoPlace = useCallback(
    async (all = false): Promise<void> => {
      const s = stateRef.current;
      if (!s) return;
      const placed = new Set(s.article.blocks.flatMap((b) => b.image_ids ?? []));
      const waiting = photosRef.current.some((p) => p.status === 'active' && p.caption && !placed.has(p.id));
      if (!waiting || !s.article.blocks.some((b) => !isImageBlock(b) && b.text.trim())) return;
      setPlacing(true);
      seqRef.current++;
      try {
        const r = await photoApi.placePhotos(sessionId, all);
        setState(r.state);
        if (r.count > 0) {
          addExtra({ kind: 'note', at: r.state.conversation.length, text: t('사진 {n}장을 글에 넣었어요.', { n: r.count }) });
          flash(r.placed_blocks);
        } else if (all) {
          addExtra({ kind: 'note', at: r.state.conversation.length, text: '글과 이어지는 자리를 찾지 못했어요. 사진을 눌러 직접 넣어 주세요.' });
        }
      } catch {
        // 자동 배치는 실패해도 글쓰기는 그대로. 사진은 사진 칸에 남는다.
      } finally {
        setPlacing(false);
      }
    },
    [sessionId, addExtra, flash],
  );

  /**
   * 진행도: 글 반영이 끝난 뒤 뒤에서 받는다 (기다리지 않음). 그사이 다른 요청이 시작됐으면 버린다
   * (그 요청의 응답이 더 새 상태를 가져오고, 진행도는 다음 반영 때 다시 계산한다).
   */
  const refreshProgress = useCallback(() => {
    const seq = ++seqRef.current;
    api
      .updateProgress(sessionId)
      .then((r) => {
        if (seq !== seqRef.current || busyRef.current) return;
        setState(r.state);
        if (r.state.needs_final) finalDraftRef.current(); // 진행도가 꽉 차 질문이 끝남 → 글 전체 다듬기
      })
      .catch(() => {}); // 진행도는 실패해도 글쓰기는 그대로 (막대만 그대로)
  }, [sessionId]);

  // 진행도를 받기 전에 새로고침했으면, 글을 불러온 뒤 한 번 받는다
  const progressCheckedFor = useRef('');
  useEffect(() => {
    const s = stateRef.current;
    if (!s || progressCheckedFor.current === sessionId) return;
    progressCheckedFor.current = sessionId;
    const hasText = s.article.blocks.some((b) => !isImageBlock(b) && b.text.trim());
    if (hasText && (!s.metrics || s.metrics_stale)) refreshProgress();
  }, [state, sessionId, refreshProgress]);

  /** 글 반영. before = 반영 전 글, at = 결과 카드를 넣을 자리 */
  const runDraft = useCallback(
    async (before: BackendBlock[], at: number): Promise<void> => {
      setPending((p) => ({ steps: p?.steps ?? [STEP_APPLY], current: (p?.steps.length ?? 1) - 1, holdFrom: at, slow: false }));
      seqRef.current++;
      try {
        const r = await api.writeDraft(sessionId, { onSlow: markSlow, onVerySlow: markVerySlow });
        const changes = diffBlocks(before, r.state.article.blocks);
        setState(r.state);
        // 같은 답에서 글 수정 부탁으로 바뀐 문장이 있으면 함께 칠한다
        const fresh = freshSentences(before, r.state.article.blocks);
        setFreshMarks((prev) => {
          const out: Record<string, string[]> = {};
          for (const id of new Set([...Object.keys(prev), ...Object.keys(fresh)])) out[id] = [...(prev[id] ?? []), ...(fresh[id] ?? [])];
          return out;
        });
        flash(changes.filter((c) => c.kind !== 'removed').map((c) => c.id)); // 사진 블록만 반짝인다 (글 문장은 칠하기로)
        await autoPlace(); // 새 문단 뒤에 맞는 사진이 있으면 넣는다
        refreshProgress(); // 기다리지 않는다: 글과 결과 카드를 먼저 보여 준다
      } catch (e) {
        setFailure({ message: errorText(e), retry: () => retryDraftRef.current() });
      }
    },
    [sessionId, addExtra, flash, markSlow, markVerySlow, autoPlace, refreshProgress],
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

  /** 진행도가 꽉 차서 질문이 끝났을 때(“글이 완성됐어요!”) 글 전체를 다듬는다 */
  const finalDraft = useCallback(async () => {
    const s = stateRef.current;
    if (!s || busyRef.current || !s.needs_final) return;
    busyRef.current = true;
    setFailure(null);
    setPending({ steps: [STEP_APPLY], current: 0, slow: false });
    await runDraft(s.article.blocks, s.conversation.length);
    setPending(null);
    busyRef.current = false;
  }, [runDraft]);
  finalDraftRef.current = () => void finalDraft();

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
      if (userText) setFreshMarks({}); // 다음 답을 보내면 지난 답의 칠은 바로 지운다
      seqRef.current++;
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
        // 내 말 다음부터(Bloex의 다음 질문)는 글 반영이 끝날 때까지 숨긴다
        const holdFrom = body.stop ? conv.length : lastUser + 1;
        setPending({ steps, current: steps.length - 1, holdFrom, slow: false });
        setState(next);
        // 글 수정 부탁("○○ 아래로 옮겨줘")은 서버가 이 요청에서 바로 글을 고친다 → 결과 카드 [되돌리기]
        const edited = diffBlocks(before.article.blocks, next.article.blocks);
        setFreshMarks(freshSentences(before.article.blocks, next.article.blocks)); // 새 답: 지난 표시는 지운다
        flash(edited.filter((c) => c.kind !== 'removed').map((c) => c.id)); // 사진 블록만 반짝인다 (글 문장은 칠하기로)
        if (next.draft_stale) await runDraft(next.article.blocks, holdFrom);
        return true;
      } catch (e) {
        // 다시 보내기에 성공하면, 입력창에 남아 있는 같은 말만 지운다 (그사이 새로 쓴 말은 둔다)
        const retry = () =>
          void talk(body, userText).then((ok) => ok && userText !== undefined && setInput((cur) => (cur.trim() === userText.trim() ? '' : cur)));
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
    seqRef.current++;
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
      seqRef.current++;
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

  /** 제목 직접 고치기: 쓴 제목은 잠가서 Bloex가 바꾸지 않는다. 비우면 잠금을 풀어 Bloex가 다시 지어 준다. */
  const setTitle = useCallback(
    async (title: string) => {
      const s = stateRef.current;
      const clean = title.replace(/\s+/g, ' ').trim();
      if (!s || clean === s.article.title) return;
      const article = { ...s.article, title: clean, title_locked: clean !== '' };
      setState({ ...s, article });
      setSavingCount((n) => n + 1);
      try {
        const r = await api.putArticle(sessionId, { title: article.title, title_locked: article.title_locked, blocks: article.blocks });
        if (!busyRef.current) setState(r.state);
      } catch (e) {
        setFailure({ message: errorText(e), retry: () => void setTitle(clean) });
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

  /**
   * 왼쪽 글을 블로그처럼 직접 고친다. 사용자가 고치거나 쓴 문단은 Bloex가 다시 고치지 않도록
   * 서버에 locked로 저장한다 (화면에 잠금 표시는 없다). 새 문단 id는 여기서 만들어 커서가 그대로 따라간다.
   */
  const newBlockId = () => 'b_' + Math.random().toString(16).slice(2, 12).padEnd(10, '0');

  /** 문단 하나를 parts로 바꾼다: [] = 문단 빼기, [a] = 고치기, [a, b, …] = 엔터로 나누기. 새로 생긴 문단 id를 돌려준다. */
  const setParagraph = useCallback(
    (id: string, parts: string[]): string[] => {
      const s = stateRef.current;
      const b = s?.article.blocks.find((x) => x.id === id);
      if (!s || !b) return [];
      if (parts.length === 1 && parts[0] === b.text) return [];
      const added = parts.slice(1).map(() => newBlockId());
      const next = parts.length === 0 ? [] : [{ ...b, text: parts[0], locked: true }, ...parts.slice(1).map((text, k) => ({ id: added[k], text, locked: true }))];
      void saveBlocks(s.article.blocks.flatMap((x) => (x.id === id ? next : [x])));
      return added;
    },
    [saveBlocks],
  );

  /** 문단 맨 앞에서 지우기(Backspace): 앞 문단에 이어 붙인다 */
  const mergeParagraphs = useCallback(
    (prevId: string, id: string, text: string) => {
      const s = stateRef.current;
      if (!s) return;
      void saveBlocks(
        s.article.blocks
          .filter((x) => x.id !== id)
          .map((x) => (x.id === prevId ? { ...x, text: x.text + text, locked: true } : x)),
      );
    },
    [saveBlocks],
  );

  /** 글 끝에 새 문단 (빈 글에 바로 쓰기 시작할 때). 새 문단 id를 돌려준다. */
  const addParagraph = useCallback(
    (text: string): string | null => {
      const s = stateRef.current;
      if (!s) return null;
      const id = newBlockId();
      void saveBlocks([...s.article.blocks, { id, text, locked: true }]);
      return id;
    },
    [saveBlocks],
  );

  // ---------------------------------------------------------------- 사진
  const uploadPhotos = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      setUploading((n) => n + files.length);
      setPhotoErrors([]);
      try {
        const r = await photoApi.uploadPhotos(sessionId, files);
        setPhotos(r.photos);
        setAnalyzing(r.analyzing);
        setPhotoErrors(r.errors.map((e) => `${e.filename}: ${t(e.error)}`));
      } catch (e) {
        setPhotoErrors([e instanceof ApiError ? e.message : t('사진을 올리지 못했어요.')]);
      } finally {
        setUploading((n) => n - files.length);
      }
    },
    [sessionId],
  );

  // 서버가 사진을 정리하는 동안(비슷한 사진 묶기·설명) 3초마다 목록을 다시 받는다. 최대 3분.
  useEffect(() => {
    if (!analyzing) return;
    let tries = 0;
    const timer = window.setInterval(() => {
      if (++tries > 60) return setAnalyzing(false);
      photoApi
        .listPhotos(sessionId)
        .then((r) => {
          setPhotos(r.photos);
          setAnalyzing(r.analyzing);
        })
        .catch(() => {});
    }, 3000);
    return () => window.clearInterval(timer);
  }, [analyzing, sessionId]);

  // 글이 완성되면(질문 끝) 글에 못 들어간 사진으로 경험 질문을 한 번 받아 온다
  const [photoQBusy, setPhotoQBusy] = useState<string | null>(null);
  const askedFor = useRef<string>('');
  const finished = !!state?.finished;
  useEffect(() => {
    const s = stateRef.current;
    if (!finished || !s || placing || analyzing) return;
    const placed = new Set(s.article.blocks.flatMap((b) => b.image_ids ?? []));
    const asked = new Set((s.photo_questions ?? []).map((q) => q.photo_id));
    const leftover = photos.filter((p) => p.status === 'active' && p.caption && !placed.has(p.id) && !asked.has(p.id));
    const key = leftover.map((p) => p.id).join(',');
    if (!key || askedFor.current === key || (s.photo_questions ?? []).some((q) => q.status === 'open')) return;
    askedFor.current = key;
    photoApi
      .askPhotoQuestions(sessionId)
      .then((r) => setState(r.state))
      .catch(() => {});
  }, [finished, photos, placing, analyzing, sessionId]);

  const answerPhoto = useCallback(
    async (photoId: string, answer: string | null) => {
      setPhotoQBusy(photoId);
      seqRef.current++;
      try {
        const r = await photoApi.answerPhotoQuestion(sessionId, photoId, answer === null ? { skip: true } : { answer });
        setState(r.state);
        flash(r.added);
      } catch (e) {
        setFailure({ message: errorText(e), retry: () => void answerPhoto(photoId, answer) });
      } finally {
        setPhotoQBusy(null);
      }
    },
    [sessionId, flash],
  );

  // 사진 정리(설명)가 끝나면, 이미 글이 있을 때 한 번 자동 배치
  const wasAnalyzing = useRef(false);
  useEffect(() => {
    if (wasAnalyzing.current && !analyzing && !busyRef.current) void autoPlace();
    wasAnalyzing.current = analyzing;
  }, [analyzing, autoPlace]);

  const setStatus = useCallback((ids: string[], status: Photo['status']) => {
    setPhotos((ps) => ps.map((p) => (ids.includes(p.id) ? { ...p, status } : p)));
    ids.forEach((id) => void photoApi.setPhotoStatus(id, status).catch(() => {}));
  }, []);

  /** 사진을 글에 넣는다: 고른 블록 뒤(없으면 글 끝)에 사진 한 장씩. 사용자가 넣은 사진은 잠근다. 뺐던 사진이면 다시 쓰기로. */
  const insertPhotos = useCallback(
    (photoIds: string[], afterId: string | null) => {
      const s = stateRef.current;
      if (!s || photoIds.length === 0) return;
      const placed = new Set(s.article.blocks.flatMap((b) => b.image_ids ?? []));
      const ids = photoIds.filter((id) => !placed.has(id));
      if (ids.length === 0) return;
      const add: BackendBlock[] = ids.map((id) => ({ id: '', kind: 'image', text: '', image_ids: [id], locked: true }));
      const blocks = [...s.article.blocks];
      const at = afterId ? blocks.findIndex((b) => b.id === afterId) + 1 : blocks.length;
      blocks.splice(at > 0 ? at : blocks.length, 0, ...add);
      setStatus(ids.filter((id) => photos.find((p) => p.id === id)?.status === 'excluded'), 'active');
      void saveBlocks(blocks);
    },
    [saveBlocks, setStatus, photos],
  );

  /** 사진 블록을 위·아래로 한 칸 옮긴다. 옮긴 블록은 잠근다 (Bloex가 다시 옮기지 않게). */
  const moveBlock = useCallback(
    (blockId: string, dir: -1 | 1) => {
      const s = stateRef.current;
      if (!s) return;
      const blocks = [...s.article.blocks];
      const i = blocks.findIndex((b) => b.id === blockId);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= blocks.length) return;
      [blocks[i], blocks[j]] = [blocks[j], { ...blocks[i], locked: true }];
      void saveBlocks(blocks);
    },
    [saveBlocks],
  );

  /** 끌어 놓기: from번째 블록을 to 자리(원래 배열 기준 끼워 넣을 위치)로 옮긴다. 옮긴 블록은 잠근다. */
  const moveBlockTo = useCallback(
    (from: number, to: number) => {
      const s = stateRef.current;
      if (!s) return;
      const blocks = [...s.article.blocks];
      if (from < 0 || from >= blocks.length || to < 0 || to > blocks.length || to === from || to === from + 1) return;
      const [b] = blocks.splice(from, 1);
      blocks.splice(to > from ? to - 1 : to, 0, { ...b, locked: true });
      void saveBlocks(blocks);
    },
    [saveBlocks],
  );

  /** 끌어 놓기: 사진 칸의 사진을 글의 at 자리에 넣는다. 뺐던 사진이면 다시 쓰기로. */
  const insertPhotoAt = useCallback(
    (photoId: string, at: number) => {
      const s = stateRef.current;
      if (!s || s.article.blocks.some((b) => (b.image_ids ?? []).includes(photoId))) return;
      const blocks = [...s.article.blocks];
      blocks.splice(Math.max(0, Math.min(at, blocks.length)), 0, { id: '', kind: 'image', text: '', image_ids: [photoId], locked: true });
      if (photosRef.current.find((p) => p.id === photoId)?.status === 'excluded') setStatus([photoId], 'active');
      void saveBlocks(blocks);
    },
    [saveBlocks, setStatus],
  );

  /** 글에서 사진 한 장을 뺀다 → '뺀 사진'으로 (자동 배치·질문에 다시 쓰지 않음). 빈 사진 블록은 서버가 없앤다. */
  const removePhoto = useCallback(
    (blockId: string, photoId: string) => {
      const s = stateRef.current;
      if (!s) return;
      const blocks = s.article.blocks
        .map((b) => (b.id === blockId ? { ...b, image_ids: (b.image_ids ?? []).filter((i) => i !== photoId), locked: true } : b))
        .filter((b) => !isImageBlock(b) || (b.image_ids ?? []).length > 0);
      setStatus([photoId], 'excluded');
      void saveBlocks(blocks);
    },
    [saveBlocks, setStatus],
  );

  /** 글에서 사진 한 장을 사진 칸 목록('아직 글에 없는 사진')으로 내린다. 다시 눌러 넣을 수 있다. */
  const unplacePhoto = useCallback(
    (blockId: string, photoId: string) => {
      const s = stateRef.current;
      if (!s) return;
      const blocks = s.article.blocks
        .map((b) => (b.id === blockId ? { ...b, image_ids: (b.image_ids ?? []).filter((i) => i !== photoId), locked: true } : b))
        .filter((b) => !isImageBlock(b) || (b.image_ids ?? []).length > 0);
      if (photosRef.current.find((p) => p.id === photoId)?.status !== 'active') setStatus([photoId], 'active');
      void saveBlocks(blocks);
    },
    [saveBlocks, setStatus],
  );

  /** 글 속 사진을 같은 묶음의 다른 컷으로 바꾼다: 새 컷은 쓸 사진, 원래 사진은 후보로. 바꾼 블록은 잠근다. */
  const swapPhoto = useCallback(
    (blockId: string, fromId: string, toId: string) => {
      const s = stateRef.current;
      if (!s) return;
      const blocks = s.article.blocks.map((b) =>
        b.id === blockId ? { ...b, image_ids: (b.image_ids ?? []).map((i) => (i === fromId ? toId : i)), locked: true } : b,
      );
      setStatus([toId], 'active');
      setStatus([fromId], 'candidate');
      void saveBlocks(blocks);
    },
    [saveBlocks, setStatus],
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
    freshMarks,
    input,
    setInput,
    busy: pending !== null,
    send: (text: string) => talk({ message: text }, text),
    skip: () => talk({ skip: true }),
    pause: () => talk({ stop: true }),
    resume,
    toggleLock,
    setParagraph,
    mergeParagraphs,
    addParagraph,
    setTitle,
    photos,
    uploading: uploading > 0,
    analyzing,
    placing,
    placeAll: () => void autoPlace(true),
    photoQBusy,
    answerPhoto: (photoId: string, answer: string) => void answerPhoto(photoId, answer),
    skipPhoto: (photoId: string) => void answerPhoto(photoId, null),
    swapPhoto,
    photoErrors,
    dismissPhotoErrors: () => setPhotoErrors([]),
    uploadPhotos,
    insertPhotos,
    moveBlock,
    moveBlockTo,
    insertPhotoAt,
    removePhoto,
    unplacePhoto,
    excludePhoto: (id: string) => setStatus([id], 'excluded'),
    restorePhoto: (id: string) => setStatus([id], 'active'),
    undo,
    localReply,
    dismissFailure: () => setFailure(null),
  };
}

export type WriteSession = ReturnType<typeof useWriteSession>;
