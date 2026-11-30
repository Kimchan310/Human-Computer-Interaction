/**
 * 내 글 (SPEC 7장). 시안에 카드 그리드형(posts.html)과 목록형(posts-list.html)이 있는데,
 * 팀이 정하지 않아 SPEC대로 그리드형을 기본으로 만든다. 처음 사용자는 posts-empty.html.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Feature } from '../../components/Feature';
import { useAuth } from '../../lib/auth';
import { copyForNaver } from '../../lib/copy';
import { savedAgo, shortDate } from '../../lib/date';
import { usePosts, type PostSummary } from '../../lib/posts';
import styles from './Posts.module.css';
import { t } from '../../i18n';

export function PostsPage() {
  const { user } = useAuth();
  const { posts, error } = usePosts(String(user?.id ?? ''));

  if (posts === null) return <main className={styles.main}><p className={styles.muted}>{t('글을 불러오는 중…')}</p></main>;

  const drafts = posts.filter((p) => p.status === 'draft');
  const done = posts.filter((p) => p.status === 'done');

  return (
    <main className={styles.scroll}>
      <div className={styles.main}>
        <div className={styles.head}>
          <h1>{t('내 글')}</h1>
          {posts.length > 0 && <Link to="/write">{t('새 글 쓰기 →')}</Link>}
        </div>
        {error && <p className={styles.error}>{error}</p>}

        {posts.length === 0 ? (
          <FirstTime />
        ) : (
          <>
            {drafts.length > 0 && (
              <section aria-label={t('쓰다 만 글')} className={styles.section}>
                <h2>
                  {t('쓰다 만 글')} <span>{drafts.length}</span>
                </h2>
                <div className={styles.draftGrid}>
                  {drafts.map((p) => (
                    <Link key={p.id} to={`/write/${p.id}`} className={styles.draft}>
                      <span className={styles.draftTitle}>{p.title || t('제목 없는 글')}</span>
                      <span className={styles.draftLast}>{p.last || t('아직 글이 없어요. 이어서 이야기해 주세요.')}</span>
                      <span className={styles.draftFoot}>
                        <span>{savedAgo(p.updatedAt)}</span>
                        <b>{t('이어 쓰기 →')}</b>
                      </span>
                    </Link>
                  ))}
                </div>
              </section>
            )}
            <section aria-label={t('완성한 글')} className={styles.section}>
              <h2>
                {t('완성한 글')} <span>{done.length}</span>
              </h2>
              {done.length === 0 ? (
                <p className={styles.muted}>{t('[작성 완료]를 누른 글이 여기에 모여요.')}</p>
              ) : (
                <div className={styles.doneGrid}>
                  {done.map((p) => (
                    <DoneCard key={p.id} post={p} />
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}

function DoneCard({ post }: { post: PostSummary }) {
  const [copied, setCopied] = useState(false);
  return (
    <article className={styles.post}>
      {/* 대표 사진 자리 (사진 기능은 준비 중) */}
      <div className={styles.photo}>
        <span className={styles.acts}>
          <Feature name="copyForNaver">
            <button
              type="button"
              className={styles.copy}
              onClick={async () => {
                if (await copyForNaver(post.article)) {
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 2000);
                }
              }}
            >
              {copied ? t('복사했어요') : t('블로그용 복사')}
            </button>
          </Feature>
        </span>
      </div>
      <Link to={`/posts/${post.id}`} className={styles.postBody}>
        <span className={styles.postTitle}>{post.title || t('제목 없는 글')}</span>
        <span className={styles.postFirst}>{post.first}</span>
        {/* 글 종류는 백엔드가 정하지 않아서 날짜만 (postType 꺼짐) */}
        <span className={styles.postMeta}>{shortDate(post.updatedAt)}</span>
      </Link>
    </article>
  );
}

function FirstTime() {
  return (
    <>
      <section aria-label={t('아직 쓴 글이 없어요')} className={styles.first}>
        <div className={styles.firstText}>
          <h2>{t('첫 글을 써 볼까요?')}</h2>
          <p>{t('맛보와 쓴 글이 여기에 차곡차곡 모여요. 쓰다 멈춘 글도 저장돼서 언제든 이어 쓸 수 있어요.')}</p>
        </div>
        <div className={styles.firstBtns}>
          <Feature name="sampleTour">
            <button type="button" className={styles.outline}>
              {t('예시로 체험하기')}
            </button>
          </Feature>
          <Link to="/write" className={styles.dark}>
            {t('글쓰기 시작 →')}
          </Link>
        </div>
      </section>
      <section aria-label={t('이렇게 모여요')} className={styles.section}>
        <h2 className={styles.faint}>{t('완성한 글은 이렇게 모여요')}</h2>
        <div className={styles.doneGrid}>
          {[0, 1, 2].map((i) => (
            <div key={i} aria-hidden="true" className={styles.ghostCard}>
              <div className={styles.ghostPhoto} />
              <div className={styles.ghostLines}>
                <span style={{ width: '70%' }} />
                <span style={{ width: '90%' }} />
                <span style={{ width: '40%' }} />
              </div>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
