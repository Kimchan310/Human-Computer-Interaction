/** 글쓰기 메인 첫 화면 "어떻게 시작할까요?" (SPEC 5-0, 시안 write-start.html) */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { listMemos } from '../../api/memos';
import type { Memo } from '../../api/types';
import { useAuth } from '../../lib/auth';
import { savedAgo } from '../../lib/date';
import { usedMemoIds } from '../../lib/postMeta';
import { usePosts } from '../../lib/posts';
import styles from './Start.module.css';
import { t } from '../../i18n';

export function StartPage() {
  const { user } = useAuth();
  const userKey = String(user?.id ?? '');
  const { posts } = usePosts(userKey);
  const [memos, setMemos] = useState<Memo[] | null>(null);
  useEffect(() => {
    listMemos()
      .then((r) => setMemos(r.memos))
      .catch(() => setMemos([]));
  }, []);

  const used = usedMemoIds(userKey);
  const unused = (memos ?? []).filter((m) => !used.includes(m.id)).length;
  const noMemo = memos !== null && memos.length === 0;
  const drafts = (posts ?? []).filter((p) => p.status === 'draft');
  const latest = drafts[0];

  return (
    <main className={styles.main}>
      <div className={styles.head}>
        <h1>{t('어떻게 시작할까요?')}</h1>
        <p>{t('어떤 방법이든 맛보가 이어서 물어봐요.')}</p>
      </div>
      <div className={styles.cards}>
        <Link to="/write/new?start=free" className={styles.card}>
          <span className={styles.cardTitle}>{t('쓰고 싶은 곳이 있어요')}</span>
          <span className={styles.cardText}>{t('생각나는 대로 적으면, 맛보가 빠진 부분을 물어봐요')}</span>
          <span aria-hidden="true" className={styles.arrow}>
            →
          </span>
        </Link>
        {noMemo ? (
          <div className={styles.cardOff} aria-disabled="true">
            <span className={styles.cardTitle}>{t('메모에서 고를래요')}</span>
            <span className={styles.cardText}>{t('메모가 아직 없어요')}</span>
            <span aria-hidden="true" className={styles.arrow}>
              →
            </span>
          </div>
        ) : (
          <Link to="/write/new?start=memo" className={styles.card}>
            <span className={styles.cardTitle}>{t('메모에서 고를래요')}</span>
            <span className={styles.cardText}>
              {memos === null ? t('메모를 불러오는 중…') : unused > 0 ? t('아직 글로 안 쓴 메모 {n}개가 있어요', { n: unused }) : t('메모를 모두 글로 썼어요. 다시 골라도 돼요')}
            </span>
            <span aria-hidden="true" className={styles.arrow}>
              →
            </span>
          </Link>
        )}
        <Link to="/write/new?start=idle" className={styles.card}>
          <span className={styles.cardTitle}>{t('아직 못 정했어요')}</span>
          <span className={styles.cardText}>{t('떠올리기 쉬운 질문부터 같이 시작해요')}</span>
          <span aria-hidden="true" className={styles.arrow}>
            →
          </span>
        </Link>
      </div>

      {latest && (
        <Link to={`/write/${latest.id}`} className={styles.resume}>
          <span className={styles.resumeCount}>
            {t('작성 중인 글')} <b>{t('{n}개', { n: drafts.length })}</b>
          </span>
          <span aria-hidden="true" className={styles.sep} />
          <span className={styles.resumeTitle}>
            {latest.title} <span>· {savedAgo(latest.updatedAt)}</span>
          </span>
          <span className={styles.resumeAction}>{t('이어 쓰기 →')}</span>
        </Link>
      )}
    </main>
  );
}
