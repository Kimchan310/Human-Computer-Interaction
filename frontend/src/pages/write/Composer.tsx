/** 대화창 입력 영역 (SPEC 5-1 "입력 영역"): 칩 줄 → 인용 박스 → 입력칸 → [카메라] … [보내기] */
import { useMemo, useRef, useState } from 'react';
import { Feature } from '../../components/Feature';
import { Icon } from '../../components/Icon';
import { isOn } from '../../features';
import { ordinal } from '../../lib/korean';
import { readJSON, writeJSON } from '../../lib/storage';
import styles from './Write.module.css';
import { t } from '../../i18n';

export type Quote = { index: number; text: string; locked: boolean };

type Props = {
  sessionKey: string;
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  busy: boolean;
  paused: boolean;
  quote: Quote | null;
  onClearQuote: () => void;
  onUnlockQuote: () => void;
  topics: string[];
  /** 첫 답을 보내기 전, 시작 방법별 안내 문구 */
  startPlaceholder?: string;
  /** [카메라] 사진 올리기 */
  onPickPhotos?: (files: File[]) => void;
  uploading?: boolean;
};

function shuffle<T>(xs: T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function Composer(p: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const disabled = p.paused && !isOn('pauseRequests');
  const placeholder = disabled
    ? t('질문을 멈춘 동안 부탁하기는 아직 준비 중이에요. [질문 다시 받기]를 눌러 이어서 써 주세요')
    : p.quote
      ? t('이 문단을 어떻게 고칠까요? 예: 더 짧게')
      : p.paused
        ? t('고치고 싶은 걸 말해 주세요. 문단을 누르면 인용돼요')
        : (p.startPlaceholder ?? t('답하거나 부탁해도 돼요. 문단을 누르면 인용해서 부탁할 수 있어요'));

  const insert = (text: string) => p.onChange(p.value.trim() ? `${p.value.replace(/\s+$/, '')}\n${text}` : text);

  return (
    <div className={styles.composer}>
      {p.quote ? (
        <div className={styles.chips}>
          {['더 짧게', '말투 담백하게', '이 문단 다시 쓰기'].map((c) => (
            <Feature key={c} name="paragraphEdit">
              <button type="button" className={styles.chip} onClick={() => p.onChange(c)}>
                {t(c)}
              </button>
            </Feature>
          ))}
        </div>
      ) : p.paused ? (
        <div className={styles.chips}>
          <Feature name="titleSuggest">
            <button type="button" className={styles.chip} onClick={() => p.onChange(t('제목 추천해 줘'))}>
              {t('제목 추천')}
            </button>
          </Feature>
          {['전체 다듬기', '빠진 얘기 있어?'].map((c) => (
            <Feature key={c} name="pauseRequests">
              <button type="button" className={styles.chip} onClick={() => p.onChange(c)}>
                {t(c)}
              </button>
            </Feature>
          ))}
        </div>
      ) : (
        <Feature name="extraTopics">
          <TopicChips sessionKey={p.sessionKey} topics={p.topics} onPick={(t) => insert(`${t} — `)} />
        </Feature>
      )}

      {p.quote && (
        <div className={styles.quote}>
          <div className={styles.quoteBody}>
            <span className={styles.quoteLabel}>{t('{p} 문단 인용', { p: ordinal(p.quote.index) })}</span>
            {p.quote.locked ? (
              <span className={styles.lockNote}>
                {t('잠근 문단이에요. 맛보가 바꾸지 않아요.')}
                <button type="button" className={styles.linkBtn} onClick={p.onUnlockQuote}>
                  {t('잠금 풀기')}
                </button>
              </span>
            ) : (
              <span className={styles.quoteText}>{p.quote.text.split('\n')[0]}</span>
            )}
          </div>
          <button type="button" className={styles.iconBtn} aria-label={t('인용 닫기')} onClick={p.onClearQuote}>
            <Icon name="close" size={16} />
          </button>
        </div>
      )}

      <label htmlFor="answer" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
        {t('맛보에게 보낼 말')}
      </label>
      <textarea
        id="answer"
        rows={3}
        className={styles.textarea}
        placeholder={placeholder}
        value={p.value}
        disabled={disabled}
        onChange={(e) => p.onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (!p.busy && p.value.trim()) p.onSend();
          }
        }}
      />
      <div className={styles.actions}>
        <Feature name="photoUpload">
          <button
            type="button"
            className={styles.camera}
            aria-label={t('사진 추가')}
            title={p.uploading ? t('올리는 중…') : t('사진 추가')}
            disabled={p.uploading}
            onClick={() => fileInput.current?.click()}
          >
            <Icon name="camera" size={18} />
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              p.onPickPhotos?.(Array.from(e.target.files ?? []));
              e.target.value = '';
            }}
          />
        </Feature>
        <button type="button" className={styles.send} disabled={p.busy || disabled || !p.value.trim()} onClick={p.onSend}>
          {t('보내기')}
        </button>
      </div>
    </div>
  );
}

/** [+ 다른 이야기도 담기]: 비슷한 글에 나온 주제 중 무작위 3개. 제외한 주제는 이 글에서 다시 안 보인다. */
function TopicChips({ sessionKey, topics, onPick }: { sessionKey: string; topics: string[]; onPick: (t: string) => void }) {
  const storeKey = `topics-excluded:${sessionKey}`;
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [seed, setSeed] = useState(0);
  const [used, setUsed] = useState<string[]>([]);
  const [excluded, setExcluded] = useState<string[]>(() => readJSON<string[]>(storeKey, []));

  const saveExcluded = (xs: string[]) => {
    setExcluded(xs);
    writeJSON(storeKey, xs);
  };

  const shown = useMemo(
    () => shuffle(topics.filter((topic) => !excluded.includes(topic))).slice(0, 3),
    // seed가 바뀔 때(다시 펼칠 때)마다 새로 고른다
    [topics, seed, excluded],
  );

  if (topics.length === 0) return null;
  if (!open) {
    return (
      <button
        type="button"
        className={styles.textBtn}
        onClick={() => {
          setSeed(seed + 1);
          setOpen(true);
        }}
      >
        {t('＋ 다른 이야기도 담기')}
      </button>
    );
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <button type="button" className={styles.textBtn} onClick={() => setOpen(false)}>
        {t('－ 다른 이야기도 담기')}
      </button>
      <div className={styles.chipRow}>
        <div className={styles.chips}>
          {shown.map((topic) => (
            <span key={topic} className={styles.chips}>
              <button
                type="button"
                className={used.includes(topic) ? styles.chipUsed : styles.chip}
                onClick={() => {
                  onPick(topic);
                  setUsed([...used, topic]);
                }}
              >
                {used.includes(topic) ? `✓ ${topic}` : topic}
              </button>
              {editing && (
                <button type="button" className={styles.chipX} aria-label={t('{topic} 제외', { topic })} onClick={() => saveExcluded([...excluded, topic])}>
                  {t('제외')}
                </button>
              )}
            </span>
          ))}
        </div>
        <button type="button" className={styles.linkBtn} onClick={() => setEditing(!editing)}>
          {editing ? t('완료') : t('주제 편집')}
        </button>
      </div>
      {excluded.length > 0 && (
        <div className={styles.excluded}>
          {t('제외한 주제 {n}개', { n: excluded.length })}
          {excluded.map((topic) => (
            <button key={topic} type="button" className={styles.linkBtn} onClick={() => saveExcluded(excluded.filter((x) => x !== topic))}>
              {t('{topic} 복원', { topic })}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
