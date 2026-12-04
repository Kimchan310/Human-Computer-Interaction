/**
 * 화면 가운데 뜨는 패널 (뒤는 흐리게).
 * - LoadingPanel: 글을 마무리하는 동안 "잠깐만요" 패널 (닫을 수 없다)
 * - ConfirmPanel: 임시저장 안 하고 나갈 때 묻는 패널
 */
import { useEffect, type ReactNode } from 'react';
import styles from './Panel.module.css';

export function LoadingPanel({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className={styles.backdrop}>
      <div role="status" aria-live="polite" className={styles.panel}>
        <span className={styles.bigSpinner} aria-hidden="true" />
        <p className={styles.title}>{title}</p>
        {sub && <p className={styles.sub}>{sub}</p>}
        <span className={styles.dots} aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
      </div>
    </div>
  );
}

export function ConfirmPanel({ title, sub, onCancel, children }: { title: string; sub?: string; onCancel: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);
  return (
    <div className={styles.backdrop} onClick={onCancel}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="panel-title" className={styles.panel} onClick={(e) => e.stopPropagation()}>
        <p id="panel-title" className={styles.title}>
          {title}
        </p>
        {sub && <p className={styles.sub}>{sub}</p>}
        <div className={styles.actions}>{children}</div>
      </div>
    </div>
  );
}

