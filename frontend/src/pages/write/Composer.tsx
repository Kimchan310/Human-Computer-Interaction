/** 대화창 입력 영역 (SPEC 5-1 "입력 영역"): 인용 박스 → 칩 줄 → 입력칸 + [사진] [보내기] (모양은 design/blow/Write.dc.html) */
import { useRef } from 'react';
import { Feature } from '../../components/Feature';
import { Icon } from '../../components/Icon';
import { isOn } from '../../features';
import { ordinal } from '../../lib/korean';
import styles from './Write.module.css';
import { t } from '../../i18n';

export type Quote = { index: number; text: string; locked: boolean };

type Props = {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  busy: boolean;
  paused: boolean;
  quote: Quote | null;
  onClearQuote: () => void;
  onUnlockQuote: () => void;
  /** 첫 답을 보내기 전, 시작 방법별 안내 문구 */
  startPlaceholder?: string;
  /** [카메라] 사진 올리기 */
  onPickPhotos?: (files: File[]) => void;
  uploading?: boolean;
};

export function Composer(p: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const disabled = p.paused && !isOn('pauseRequests');
  const placeholder = disabled
    ? t('질문을 멈춘 동안 부탁하기는 아직 준비 중이에요. [질문 다시 받기]를 눌러 이어서 써 주세요')
    : p.quote
      ? t('이 문단을 어떻게 고칠까요?')
      : p.paused
        ? t('고치고 싶은 걸 말해 주세요. 문단을 누르면 인용돼요')
        : (p.startPlaceholder ?? t('답하거나 부탁해도 돼요. 문단을 누르면 인용해서 부탁할 수 있어요'));

  return (
    <div className={styles.composer}>
      {p.quote && (
        <div className={styles.quote}>
          <div className={styles.quoteBody}>
            <span className={styles.quoteLabel}>{t('{p} 문단 인용', { p: ordinal(p.quote.index) })}</span>
            {p.quote.locked ? (
              <span className={styles.lockNote}>
                {t('잠근 문단이에요. Bloex가 바꾸지 않아요.')}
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
      ) : null}

      <div className={styles.inputBox}>
        <label htmlFor="answer" className="sr-only">
          {t('Bloex에게 답하기')}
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
        <Feature name="photoUpload">
          <button
            type="button"
            className={styles.camera}
            aria-label={t('사진 올리기')}
            title={p.uploading ? t('올리는 중…') : t('사진 올리기')}
            disabled={p.uploading}
            onClick={() => fileInput.current?.click()}
          >
            <Icon name="camera" size={18} strokeWidth={1.8} />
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
        <button type="button" className={styles.send} aria-label={t('보내기')} title={t('보내기')} disabled={p.busy || disabled || !p.value.trim()} onClick={p.onSend}>
          <Icon name="send" size={18} />
        </button>
      </div>
    </div>
  );
}
