/**
 * 내 글 (DESIGN.md 5-8). 연한 세이지 판 하나 안에 두 묶음.
 * 쓰다 만 글 = 흰 둥근 줄(제목 · 저장 시점 · [이어 쓰기 →])
 * 완성한 글 = 흰 판 하나에 구분선으로 나눈 줄(제목 · 첫 두 줄 · 날짜, 오른쪽 사진). 사진이 없으면 파스텔 빈 칸.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { isImageBlock } from '../../api/types';
import { Feature } from '../../components/Feature';
import { Icon } from '../../components/Icon';
import { useAuth } from '../../lib/auth';
import { copyForNaver } from '../../lib/copy';
import { savedAgo, shortDate } from '../../lib/date';
import { usePhotoUrl } from '../../lib/photoUrl';
import { usePosts, type PostSummary } from '../../lib/posts';
import ui from '../../components/ui.module.css';
import styles from './Posts.module.css';
import { t } from '../../i18n';

const TONES = [styles.tone0, styles.tone1, styles.tone2, styles.tone3];

export function PostsPage() {
  const { user } = useAuth();
  const { posts, error } = usePosts(String(user?.id ?? ''));
  const drafts = (posts ?? []).filter((p) => p.status === 'draft');
  const done = (posts ?? []).filter((p) => p.status === 'done');

  return (
    <main className={ui.page}>
      <div aria-hidden="true" className={ui.blobCorner} />
      <div className={`${ui.columnWide} ${styles.column}`}>
        <div className={ui.head}>
          <h1 className={ui.title}>{t('내 글')}</h1>
          <Link to="/write" className={styles.newLink}>
            {t('새 글 쓰기')} <Icon name="arrow" size={14} strokeWidth={2} />
          </Link>
        </div>
        {error && <p className={ui.error}>{error}</p>}

        <div className={styles.panel}>
          {posts === null ? (
            <p className={styles.none}>{t('글을 불러오는 중…')}</p>
          ) : posts.length === 0 ? (
            <>
              <div className={styles.first}>
                <p>{t('Bloex와 쓴 글이 여기에 차곡차곡 모여요. 쓰다 멈춘 글도 저장돼서 언제든 이어 쓸 수 있어요.')}</p>
                <div className={styles.firstBtns}>
                  <Feature name="sampleTour">
                    <button type="button" className={ui.btnSoft}>
                      {t('예시로 체험하기')}
                    </button>
                  </Feature>
                  <Link to="/write" className={ui.btnDark}>
                    {t('글쓰기 시작')}
                  </Link>
                </div>
              </div>
              {/* 완성한 글이 어떻게 보일지 빈 줄로 미리 보여 준다 */}
              <section className={styles.section} aria-label={t('완성한 글은 이렇게 모여요')}>
                <h2 className={styles.sectionTitle}>{t('완성한 글은 이렇게 모여요')}</h2>
                <div className={styles.doneList} aria-hidden="true">
                  {[0, 1].map((i) => (
                    <div key={i} className={styles.doneRow}>
                      <span className={styles.doneText}>
                        <span className={styles.ghostLine} />
                        <span className={styles.ghostLineLong} />
                        <span className={styles.ghostLineShort} />
                      </span>
                      <span className={`${styles.thumb} ${TONES[i]}`}>
                        <Icon name="image" size={18} />
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            </>
          ) : (
            <>
              <section className={styles.section} aria-label={t('쓰다 만 글')}>
                <h2 className={styles.sectionTitle}>
                  {t('쓰다 만 글')} {drafts.length}
                </h2>
                {drafts.length === 0 ? (
                  <p className={styles.none}>{t('쓰다 만 글이 없어요')}</p>
                ) : (
                  <div className={styles.draftList}>
                    {drafts.map((p) => (
                      <DraftRow key={p.id} post={p} />
                    ))}
                  </div>
                )}
              </section>

              <section className={styles.section} aria-label={t('완성한 글')}>
                <h2 className={styles.sectionTitle}>
                  {t('완성한 글')} {done.length}
                </h2>
                {done.length === 0 ? (
                  <p className={styles.none}>{t('[작성 완료]를 누른 글이 여기에 모여요.')}</p>
                ) : (
                  <div className={styles.doneList}>
                    {done.map((p, i) => (
                      <DoneRow key={p.id} post={p} tone={TONES[i % TONES.length]} />
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </main>
  );
}

/** 쓰다 만 글: 흰 둥근 줄 한 칸 */
function DraftRow({ post }: { post: PostSummary }) {
  return (
    <Link to={`/write/${post.id}`} className={styles.draftRow}>
      <span className={styles.draftTitle}>{post.title || t('제목 없는 글')}</span>
      <span className={styles.meta}>{savedAgo(post.updatedAt)}</span>
      <span className={styles.go}>
        {t('이어 쓰기')} <Icon name="arrow" size={14} strokeWidth={2} />
      </span>
    </Link>
  );
}

/** 완성한 글: 제목 · 첫 두 줄 · 날짜, 오른쪽 사진 */
function DoneRow({ post, tone }: { post: PostSummary; tone: string }) {
  const [copied, setCopied] = useState(false);
  const photoId = post.article.blocks.filter(isImageBlock).flatMap((b) => b.image_ids ?? [])[0];
  return (
    <div className={styles.doneRow}>
      <Link to={`/posts/${post.id}`} className={styles.doneText}>
        <span className={styles.doneTitle}>{post.title || t('제목 없는 글')}</span>
        {post.first && <span className={styles.excerpt}>{post.first}</span>}
        <span className={styles.meta}>{shortDate(post.updatedAt)}</span>
      </Link>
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
      <Link to={`/posts/${post.id}`} tabIndex={-1} aria-hidden="true" className={`${styles.thumb} ${tone}`}>
        {photoId ? <Thumb id={photoId} /> : <Icon name="image" size={18} />}
      </Link>
    </div>
  );
}

function Thumb({ id }: { id: string }) {
  const url = usePhotoUrl(id, 'thumb');
  return url ? <img src={url} alt="" /> : <Icon name="image" size={18} />;
}
