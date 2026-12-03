/** 2-2 대화하며 쓰는 중 (/write/:id). 왼쪽 글 + 손잡이 + 오른쪽 대화창 (SPEC 5-1, 5-5) */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { Starter } from '../../api/convert';
import { listMemos } from '../../api/memos';
import type { Memo } from '../../api/types';
import { Feature } from '../../components/Feature';
import { Icon } from '../../components/Icon';
import { useAuth } from '../../lib/auth';
import { shortDate } from '../../lib/date';
import { ordinal } from '../../lib/korean';
import { markDone, markMemoUsed, startMeta } from '../../lib/postMeta';
import { readJSON, writeJSON } from '../../lib/storage';
import { ArticlePane } from './ArticlePane';
import { ChatPane } from './ChatPane';
import type { Quote } from './Composer';
import { useWriteSession } from './useWriteSession';
import styles from './Write.module.css';
import { t } from '../../i18n';

const CHAT_MIN = 440;
const CHAT_MAX = 760; // 1280px 화면에서도 왼쪽 글 칸이 450px 남짓 남는다
const clamp = (w: number) => Math.min(CHAT_MAX, Math.max(CHAT_MIN, Math.round(w)));

/** 1-1 힌트 단어, 1-3 떠올리기 질문 (SPEC 5-2) */
const FREE_HINTS = ['어디서', '누구랑', '뭘 먹었는지', '기억나는 순간'];
const IDLE_PROMPTS: { q: string; follow: string }[] = [
  { q: '최근에 줄 서서 먹은 곳이 있나요?', follow: '좋아요! 줄 서서 먹은 그곳 이야기를 들려주세요. 어디였는지, 뭘 먹었는지부터 편하게요.' },
  { q: '누군가에게 추천하고 싶은 가게가 있나요?', follow: '좋아요! 추천하고 싶은 그 가게는 어디예요? 무엇을 추천하고 싶은지도 같이 들려주세요.' },
  { q: '이번 주에 사진 찍어 둔 음식이 있나요?', follow: '좋아요! 사진 속 음식은 무엇이었고, 어디서 먹었는지 들려주세요.' },
];
const START_PLACEHOLDER: Record<Starter, string> = {
  free: '예: 성수동 소금빵 맛집, 친구랑, 줄 30분, 버터 향이 진했음',
  memo: '메모를 고르거나, 덧붙일 얘기를 적어 주세요',
  idle: '떠오르는 걸 적어 주세요',
};

/** 꺼진 기능을 말로 부탁한 경우 (SPEC 12-3: 프런트에서 "준비 중"이라고 답한다). 짧은 부탁만 본다. */
const TITLE_REQUEST = /제목.{0,8}(추천|바꿔|바꾸|지어|골라)/;

export function WritePage() {
  const { id = '' } = useParams();
  const { user, guest } = useAuth();
  const navigate = useNavigate();
  const userKey = String(user?.id ?? 'anon');
  const meta = useMemo(() => startMeta(userKey, id), [userKey, id]);
  const ws = useWriteSession(id, userKey, meta?.mode ?? null);

  // ---- 1-2 메모에서 고를래요: 메모 목록, 홈·경험 메모에서 고른 메모는 입력칸에 미리 넣는다
  const [memos, setMemos] = useState<Memo[]>([]);
  const [pickedMemo, setPickedMemo] = useState<string | null>(null);
  const [usedHints, setUsedHints] = useState<string[]>([]);
  const prefilled = useRef(false);
  useEffect(() => {
    if (meta?.mode !== 'memo') return;
    listMemos()
      .then((r) => setMemos(r.memos))
      .catch(() => setMemos([]));
  }, [meta?.mode]);
  const talked = !!ws.state?.conversation.some((m) => m.role === 'user' && m.kind !== 'skip');
  useEffect(() => {
    if (prefilled.current || !meta?.memoId || talked || memos.length === 0) return;
    const m = memos.find((x) => x.id === meta.memoId);
    if (m) {
      prefilled.current = true;
      ws.setInput(m.text);
      setPickedMemo(m.id);
    }
  }, [meta?.memoId, memos, talked, ws]);

  const [selectedId, setSelectedId] = useState<string | null>(null);

  // ---- 손잡이로 대화창 너비 조절 (기본 42%, 440~760px)
  const mainRef = useRef<HTMLElement>(null);
  const [chatWidth, setChatWidth] = useState<number>(() => readJSON<number>('chatWidth', 0));
  useEffect(() => {
    if (chatWidth === 0 && mainRef.current) setChatWidth(clamp(mainRef.current.clientWidth * 0.42));
  }, [chatWidth, ws.state]);
  useEffect(() => {
    if (chatWidth) writeJSON('chatWidth', chatWidth);
  }, [chatWidth]);
  const dragging = useRef(false);
  const onPointerMove = useCallback((e: React.PointerEvent) => {
    if (!dragging.current || !mainRef.current) return;
    const rect = mainRef.current.getBoundingClientRect();
    setChatWidth(clamp(rect.right - 20 - e.clientX - 12)); // 20 = 오른쪽 여백, 12 = 손잡이 절반
  }, []);

  if (ws.loadError) {
    return (
      <main className={styles.main}>
        <div className={styles.center}>
          {ws.loadError}
          <Link to="/write" className={styles.ghost} style={{ display: 'inline-flex', alignItems: 'center' }}>
            {t('글쓰기로 돌아가기')}
          </Link>
        </div>
      </main>
    );
  }
  if (!ws.state) {
    return (
      <main className={styles.main} ref={mainRef}>
        <div className={styles.center}>
          <span className={styles.spinner} aria-hidden="true" />
          {t('글을 불러오는 중…')}
        </div>
      </main>
    );
  }

  const blocks = ws.state.article.blocks;
  const selectedIndex = blocks.findIndex((b) => b.id === selectedId);
  const selected = selectedIndex >= 0 ? blocks[selectedIndex] : null;
  const visibleIndex = selected ? blocks.slice(0, selectedIndex).filter((b) => b.text.trim()).length : 0;
  const quote: Quote | null = selected ? { index: visibleIndex, text: selected.text, locked: selected.locked } : null;

  const onSend = () => {
    const text = ws.input.trim();
    if (!text || ws.busy) return;
    if (quote) {
      // 문단을 고쳐 달라는 부탁: 잠긴 문단은 바꾸지 않고, 문단 고치기는 아직 API가 없다 (paragraphEdit 꺼짐)
      ws.localReply(
        text,
        quote.locked ? '잠겨 있어서 바꾸지 않았어요.' : '문단 고치기는 아직 준비 중이에요.',
        t('{p} 문단에', { p: ordinal(quote.index) }),
      );
      ws.setInput('');
      setSelectedId(null);
      return;
    }
    if (text.length <= 40 && TITLE_REQUEST.test(text)) {
      ws.localReply(text, '제목 추천은 아직 준비 중이에요.');
      ws.setInput('');
      return;
    }
    // 보내자마자 입력창을 비운다 (보낸 말은 대화에 바로 보인다). 실패하면 다시 고쳐 보낼 수 있게 되돌린다
    ws.setInput('');
    void ws.send(text).then((ok) => {
      if (!ok) {
        ws.setInput((cur) => (cur.trim() ? cur : text)); // 그사이 새로 쓴 말이 있으면 그대로 둔다
        return;
      }
      if (pickedMemo) markMemoUsed(userKey, pickedMemo, id);
      setPickedMemo(null);
    });
  };

  const insert = (word: string) => ws.setInput(ws.input.trim() ? `${ws.input.replace(/\s+$/, '')}\n${word} — ` : `${word} — `);

  const renderStarter = (s: Starter) => {
    if (s === 'free') {
      return (
        <div className={styles.hints}>
          {FREE_HINTS.map((h, i) => (
            <span key={h} className={styles.hints}>
              {i > 0 && (
                <span aria-hidden="true" className={styles.hintDot}>
                  ·
                </span>
              )}
              <button
                type="button"
                title={t('누르면 입력창에 들어가요')}
                className={usedHints.includes(h) ? styles.hintUsed : styles.hint}
                onClick={() => {
                  insert(t(h));
                  setUsedHints([...usedHints, h]);
                }}
              >
                {usedHints.includes(h) ? `✓ ${t(h)}` : t(h)}
              </button>
            </span>
          ))}
        </div>
      );
    }
    if (s === 'memo') {
      if (memos.length === 0) return <p className={styles.cardSub}>{t('메모가 아직 없어요. 생각나는 대로 적어 주세요.')}</p>;
      return (
        <div className={styles.memoList}>
          {memos.map((m) => (
            <button
              key={m.id}
              type="button"
              className={pickedMemo === m.id ? styles.memoItemOn : styles.memoItem}
              onClick={() => {
                ws.setInput(m.text);
                setPickedMemo(m.id);
              }}
            >
              <span>{m.text}</span>
              <small>{shortDate(m.created_at)}</small>
            </button>
          ))}
        </div>
      );
    }
    return (
      <div>
        <div className={styles.idleList}>
          {IDLE_PROMPTS.map((p) => (
            <button key={p.q} type="button" className={styles.idleBtn} onClick={() => ws.localReply(p.q, p.follow)}>
              {t(p.q)}
              <span aria-hidden="true">→</span>
            </button>
          ))}
        </div>
        <Feature name="photoPanel">
          <button type="button" className={styles.photoIdea}>
            <Icon name="camera" size={15} />
            {t('사진에서 떠올리기')}
          </button>
        </Feature>
      </div>
    );
  };

  const onDone = () => {
    markDone(userKey, id);
    navigate(`/posts/${id}`);
  };

  return (
    <main className={styles.main} ref={mainRef}>
      <ArticlePane
        article={ws.state.article}
        progress={ws.state.progress}
        suggestTopic={ws.state.suggest_topic}
        blogName={guest ? t('게스트') : user?.blog_name || t('내 블로그')}
        selectedId={selectedId}
        onSelect={setSelectedId}
        flashIds={ws.flashIds}
        saving={ws.saving}
        busy={ws.busy}
        onToggleLock={ws.toggleLock}
        onAddParagraph={ws.addParagraph}
        onDone={onDone}
        photos={ws.photos}
        uploading={ws.uploading}
        photoErrors={ws.photoErrors}
        onDismissPhotoErrors={ws.dismissPhotoErrors}
        onUploadPhotos={(files) => void ws.uploadPhotos(files)}
        onInsertPhoto={(id, afterId) => ws.insertPhotos([id], afterId)}
        onMoveBlock={ws.moveBlock}
        onRemovePhoto={ws.removePhoto}
        onExcludePhoto={ws.excludePhoto}
        analyzing={ws.analyzing}
        placing={ws.placing}
        onPlaceAll={ws.placeAll}
        onSwapPhoto={ws.swapPhoto}
      />

      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t('글과 대화 창 크기 조절')}
        aria-valuemin={CHAT_MIN}
        aria-valuemax={CHAT_MAX}
        aria-valuenow={chatWidth}
        tabIndex={0}
        className={styles.splitter}
        onPointerDown={(e) => {
          dragging.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={onPointerMove}
        onPointerUp={() => (dragging.current = false)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') setChatWidth((w) => clamp(w + 16));
          if (e.key === 'ArrowRight') setChatWidth((w) => clamp(w - 16));
        }}
      >
        <span aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      </div>

      <ChatPane
        ws={ws}
        width={chatWidth || CHAT_MIN}
        sessionKey={`${userKey}:${id}`}
        quote={quote}
        onClearQuote={() => setSelectedId(null)}
        onUnlockQuote={() => selected && ws.toggleLock(selected.id)}
        onSend={onSend}
        renderStarter={renderStarter}
        startPlaceholder={!talked && meta ? t(START_PLACEHOLDER[meta.mode]) : undefined}
      />
    </main>
  );
}
