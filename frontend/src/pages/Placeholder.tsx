import type { ReactNode } from 'react';
import styles from './Placeholder.module.css';
import { t } from '../i18n';

/**
 * 아직 만들지 않은 화면과, 시안이 없는 인사이트("준비 중이에요")에 쓴다.
 * 만든 화면은 하나씩 이 자리를 대신한다.
 */
export function Placeholder({ title, text, children }: { title: string; text?: string; children?: ReactNode }) {
  return (
    <main className={styles.wrap}>
      <section className={styles.box}>
        <h1 className={styles.title}>{title}</h1>
        <p className={styles.text}>{text ?? t('준비 중이에요')}</p>
        {children}
      </section>
    </main>
  );
}
