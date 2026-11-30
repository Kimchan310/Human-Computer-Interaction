/** 홈 (SPEC 4장, 시안 home.html). 처음 사용자는 빈 카드 대신 안내와 [글쓰기 시작]. */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { listMemos } from '../../api/memos';
import type { Memo } from '../../api/types';
import { FeatureBlock } from '../../components/Feature';
import { useAuth } from '../../lib/auth';
import { savedAgo, shortDate } from '../../lib/date';
import { usedMemoIds } from '../../lib/postMeta';
import { MATERIAL_LABEL, usePosts } from '../../lib/posts';
import styles from './Home.module.css';
import { t } from '../../i18n';

export function HomePage() {
  const { user, guest } = useAuth();
  const userKey = String(user?.id ?? '');
  const { posts } = usePosts(userKey);
  const [memos, setMemos] = useState<Memo[] | null>(null);
  useEffect(() => {
    listMemos()
      .then((r) => setMemos(r.memos))
      .catch(() => setMemos([]));
  }, []);

  const recent = (posts ?? []).slice(0, 3);
  const latestMemo = memos?.[0];
  const used = usedMemoIds(userKey);

  return (
    <main className={styles.main}>
      <section className={styles.hero}>
        <div className={styles.heroText}>
          {guest && (
            <span className={styles.badge}>
              <b>{t('게스트')}</b> · {t('기본 말투로 작성해요')}
            </span>
          )}
          <h1>{t('맛있었던 순간을, 내 말투의 글로.')}</h1>
          <p>{t('짧게 들려주면, 맛보가 물어보면서 글을 완성해요.')}</p>
        </div>
        <Link to="/write" className={styles.heroBtn}>
          {t('글쓰기 시작 →')}
        </Link>
      </section>

      <div className={styles.grid}>
        <section className={styles.card}>
          <div className={styles.cardHead}>
            <h2>{t('내 글')}</h2>
            {recent.length > 0 && <Link to="/posts">{t('전체 보기 →')}</Link>}
          </div>
          {posts === null ? (
            <p className={styles.muted}>{t('불러오는 중…')}</p>
          ) : recent.length === 0 ? (
            <Empty text={t('아직 쓴 글이 없어요')} />
          ) : (
            <div className={styles.list}>
              {recent.map((p) => (
                <Link key={p.id} to={p.status === 'done' ? `/posts/${p.id}` : `/write/${p.id}`} className={styles.row}>
                  <span className={styles.rowText}>
                    <span className={styles.rowTitle}>{p.title || t('제목 없는 글')}</span>
                    <span className={styles.rowMeta}>
                      {p.status === 'done' ? t('완성') : `${t('작성 중')} · ${savedAgo(p.updatedAt)} · ${t('글 재료 {m}', { m: t(MATERIAL_LABEL[p.material]) })}`}
                    </span>
                  </span>
                  <span className={styles.rowAction}>{p.status === 'done' ? t('보기 →') : t('이어 쓰기 →')}</span>
                </Link>
              ))}
            </div>
          )}
        </section>

        <section className={styles.card}>
          <div className={styles.cardHead}>
            <h2>{t('경험 메모')}</h2>
            <Link to="/memo">{t('글감 지도 보기 →')}</Link>
          </div>
          {/* 글감 지도는 메모 키워드 API가 없어서 꺼 둔다 (memoClassify) */}
          <FeatureBlock name="memoClassify" className={styles.mapOff}>
            <div />
          </FeatureBlock>
          {memos === null ? null : latestMemo ? (
            <div className={styles.memoRow}>
              <span className={styles.rowText}>
                <span className={styles.memoText}>{latestMemo.text}</span>
                <span className={styles.rowMeta}>
                  {shortDate(latestMemo.created_at)} · {used.includes(latestMemo.id) ? t('글 씀') : t('아직 글로 안 씀')}
                </span>
              </span>
              <Link to={`/write/new?start=memo&memo=${latestMemo.id}`} className={styles.rowAction}>
                {t('이 메모로 글쓰기 →')}
              </Link>
            </div>
          ) : (
            <p className={styles.muted}>{t('먹고 마신 순간을 한 줄로 남기면 여기에 보여요.')}</p>
          )}
        </section>
      </div>

      <Link to="/insight" className={styles.insight}>
        <span className={styles.insightText}>
          <b>{t('인사이트')}</b>
          <span>{t('푸드 블로거들이 요즘 많이 쓰는 이야기를 볼 수 있어요.')}</span>
        </span>
        <span className={styles.rowAction}>{t('인사이트 보기 →')}</span>
      </Link>
    </main>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className={styles.empty}>
      <p>{text}</p>
      <Link to="/write" className={styles.emptyBtn}>
        {t('글쓰기 시작')}
      </Link>
    </div>
  );
}
