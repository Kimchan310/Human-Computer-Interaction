/** 글쓰기 첫 화면 "어떻게 시작할까요?" (SPEC 5-0). 모양은 DESIGN.md 6장: 카드 대신 큰 목록 행, 아래 이어 쓰기 바 한 줄 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { listMemos } from '../../api/memos';
import type { Memo } from '../../api/types';
import { Icon } from '../../components/Icon';
import { useAuth } from '../../lib/auth';
import { savedAgo } from '../../lib/date';
import { usedMemoIds } from '../../lib/postMeta';
import { usePosts } from '../../lib/posts';
import ui from '../../components/ui.module.css';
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

  const rows: { to: string | null; title: string; text: string }[] = [
    { to: '/write/new?start=free', title: '쓰고 싶은 곳이 있어요', text: t('생각나는 대로 적으면, blow가 빠진 부분을 물어봐요') },
    {
      to: noMemo ? null : '/write/new?start=memo',
      title: '메모에서 고를래요',
      text: noMemo
        ? t('메모가 아직 없어요')
        : memos === null
          ? t('메모를 불러오는 중…')
          : unused > 0
            ? t('아직 글로 안 쓴 메모 {n}개가 있어요', { n: unused })
            : t('메모를 모두 글로 썼어요. 다시 골라도 돼요'),
    },
    { to: '/write/new?start=idle', title: '아직 못 정했어요', text: t('떠올리기 쉬운 질문부터 같이 시작해요') },
  ];

  return (
    <main className={ui.page}>
      <div aria-hidden="true" className={ui.blobCorner} />
      <div className={ui.column}>
        <h1 className={ui.title}>{t('어떻게 시작할까요?')}</h1>
        <div className={ui.list}>
          {rows.map((r) =>
            r.to ? (
              <Link key={r.title} to={r.to} className={`${ui.row} ${styles.row}`}>
                <span className={styles.rowText}>
                  <b>{t(r.title)}</b>
                  <span>{r.text}</span>
                </span>
                <Icon name="arrow" size={20} />
              </Link>
            ) : (
              <div key={r.title} className={`${ui.row} ${styles.row} ${styles.rowOff}`} aria-disabled="true">
                <span className={styles.rowText}>
                  <b>{t(r.title)}</b>
                  <span>{r.text}</span>
                </span>
                <Icon name="arrow" size={20} />
              </div>
            ),
          )}
        </div>

        {latest && (
          <Link to={`/write/${latest.id}`} className={styles.resume}>
            <span className={styles.resumeCount}>
              {t('작성 중인 글')} <b>{t('{n}개', { n: drafts.length })}</b>
            </span>
            <span className={styles.resumeTitle}>
              {latest.title || t('제목 없는 글')} <span>· {savedAgo(latest.updatedAt)}</span>
            </span>
            <span className={styles.resumeAction}>{t('이어 쓰기')}</span>
          </Link>
        )}
      </div>
    </main>
  );
}
