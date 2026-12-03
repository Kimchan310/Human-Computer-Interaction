/** 오른쪽 칸: 맛보 대화창 (SPEC 5-1 "오른쪽 칸") */
import { useEffect, useRef } from 'react';
import { topicNames } from '../../api/convert';
import { Feature } from '../../components/Feature';
import { Icon } from '../../components/Icon';
import { ChatItem, type Handlers } from './ChatItems';
import { Composer, type Quote } from './Composer';
import { PhotoQuestionCard } from './Photos';
import type { WriteSession } from './useWriteSession';
import styles from './Write.module.css';
import { t } from '../../i18n';

type Props = {
  ws: WriteSession;
  width: number;
  sessionKey: string;
  quote: Quote | null;
  onClearQuote: () => void;
  onUnlockQuote: () => void;
  onSend: () => void;
  renderStarter?: Handlers['renderStarter'];
  startPlaceholder?: string;
};

export function ChatPane({ ws, width, sessionKey, quote, onClearQuote, onUnlockQuote, onSend, renderStarter, startPlaceholder }: Props) {
  const state = ws.state!;
  const paused = state.finished;
  const logRef = useRef<HTMLDivElement>(null);

  // 새 메시지가 오면 맨 아래로
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [ws.timeline.length, ws.failure, ws.pending?.slow, ws.pending?.current]);

  return (
    <section aria-label={t('맛보')} className={styles.chat} style={{ flex: `0 0 ${width}px` }}>
      <div className={styles.chatHead}>
        <div className={styles.chatHeadLeft}>
          <span className={styles.chatName}>
            <strong>{t('맛보')}</strong>
            {paused ? (
              <span className={styles.status}>
                {state.finish_reason === 'complete' ? t('글 완성') : t('질문 멈춤 · 부탁만 들어요')}
              </span>
            ) : (
              <span className={styles.status}>
                <span aria-hidden="true" className={styles.statusDot} />
                {t('질문하며 같이 쓰는 중')}
              </span>
            )}
          </span>
          {/* 글 종류는 백엔드가 정하지 않아서 "정해지기 전" 모양으로 둔다 (postType 꺼짐) */}
          <Feature name="postType">
            <span className={styles.typeChip}>{t('글 종류 · 이야기를 들으면 정해져요')}</span>
          </Feature>
        </div>
        <Feature name="pauseQuestions">
          {paused ? (
            <button type="button" className={styles.pill} disabled={ws.busy} onClick={() => void ws.resume()}>
              <Icon name="play" size={14} />
              {t('질문 다시 받기')}
            </button>
          ) : (
            <button
              type="button"
              className={styles.pill}
              title={t('맛보가 먼저 묻지 않아요')}
              disabled={ws.busy}
              onClick={() => void ws.pause()}
            >
              <Icon name="pause" size={14} />
              {t('질문 멈추기')}
            </button>
          )}
        </Feature>
      </div>

      <div role="log" ref={logRef} className={styles.log}>
        {ws.timeline.map((item) => (
          <ChatItem key={item.key} item={item} h={{ onSkip: () => void ws.skip(), onUndo: ws.undo, busy: ws.busy, renderStarter }} />
        ))}
        {paused && (state.photo_questions ?? []).some((q) => q.status === 'open') && (
          <div className={styles.photoQList}>
            <p className={styles.photoQHead}>{t('글에 못 넣은 사진이 있어요. 그때 이야기를 들려주면 사진과 함께 넣을게요.')}</p>
            {(state.photo_questions ?? [])
              .filter((q) => q.status === 'open')
              .map((q) => (
                <PhotoQuestionCard
                  key={q.photo_id}
                  q={q}
                  busy={ws.photoQBusy === q.photo_id}
                  onAnswer={(a) => ws.answerPhoto(q.photo_id, a)}
                  onSkip={() => ws.skipPhoto(q.photo_id)}
                />
              ))}
          </div>
        )}
        {ws.failure && (
          <div className={styles.failure} role="alert">
            <span>{ws.failure.message}</span>
            <button type="button" className={styles.mini} onClick={ws.failure.retry}>
              {t('다시 보내기')}
            </button>
          </div>
        )}
      </div>

      <Composer
        sessionKey={sessionKey}
        value={ws.input}
        onChange={ws.setInput}
        onSend={onSend}
        busy={ws.busy}
        paused={paused}
        quote={quote}
        onClearQuote={onClearQuote}
        onUnlockQuote={onUnlockQuote}
        topics={topicNames(state.aspect_map)}
        startPlaceholder={startPlaceholder}
        onPickPhotos={(files) => void ws.uploadPhotos(files)}
        uploading={ws.uploading}
      />
    </section>
  );
}
