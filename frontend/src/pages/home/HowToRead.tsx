/** 분석 박스 제목 옆 ⓘ: 마우스를 올리거나 누르면 그래프 읽는 법이 작은 말풍선으로 뜬다 (키워드 분석 · 생명주기 · 계절 트렌드) */
import { useEffect, useRef, useState } from 'react';
import styles from './Insight.module.css';
import { t } from '../../i18n';

export function HowToRead({ lines }: { lines: string[] }) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!pinned) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) {
        setPinned(false);
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [pinned]);
  return (
    <span className={styles.infoWrap} ref={ref} onMouseEnter={() => setOpen(true)} onMouseLeave={() => !pinned && setOpen(false)}>
      <button
        type="button"
        className={styles.infoBtn}
        aria-label={t('이 그래프 읽는 법')}
        aria-expanded={open}
        onClick={() => {
          setPinned(!pinned);
          setOpen(!pinned);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => !pinned && setOpen(false)}
      >
        i
      </button>
      {open && (
        <span className={styles.infoTip} role="tooltip">
          <b>{t('이 그래프 읽는 법')}</b>
          {lines.map((l) => (
            <span key={l}>{l}</span>
          ))}
        </span>
      )}
    </span>
  );
}
