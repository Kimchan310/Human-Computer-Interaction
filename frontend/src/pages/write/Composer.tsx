/** 대화창 입력 영역 (DESIGN.md 5-5 "입력 영역"): (멈췄을 때) 칩 줄 → 입력칸 + [사진] [보내기]. 문단 인용은 없앴다. */
import { useRef } from 'react';
import { Feature } from '../../components/Feature';
import { Icon } from '../../components/Icon';
import { isOn } from '../../features';
import styles from './Write.module.css';
import { t } from '../../i18n';

type Props = {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  busy: boolean;
  paused: boolean;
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
    : p.paused
      ? t('고치고 싶은 걸 말해 주세요')
      : (p.startPlaceholder ?? t('답하거나 부탁해도 돼요'));

  return (
    <div className={styles.composer}>
      {p.paused ? (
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
