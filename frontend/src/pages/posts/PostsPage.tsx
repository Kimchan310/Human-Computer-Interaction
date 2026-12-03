/**
 * 내 글 (SPEC 7장). 모양은 DESIGN.md 6장: 메모 화면과 같은 구조.
 * 세그먼트 탭(쓰다 만 글 / 완성한 글) + 한 줄 목록(제목, 마지막 문단 또는 첫 문장, 날짜) + 오른쪽 [이어 쓰기] / [보기].
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Feature } from '../../components/Feature';
import { useAuth } from '../../lib/auth';
import { copyForNaver } from '../../lib/copy';
import { savedAgo, shortDate } from '../../lib/date';
import { usePosts, type PostSummary } from '../../lib/posts';
import ui from '../../components/ui.module.css';
import styles from './Posts.module.css';
import { t } from '../../i18n';

type Tab = 'draft' | 'done';

export function PostsPage() {
  const { user } = useAuth();
  const { posts, error } = usePosts(String(user?.id ?? ''));
  const [picked, setPicked] = useState<Tab | null>(null);

  const drafts = (posts ?? []).filter((p) => p.status === 'draft');
  const done = (posts ?? []).filter((p) => p.status === 'done');
  // 처음에는 쓰다 만 글, 쓰다 만 글이 없으면 완성한 글
  const tab: Tab = picked ?? (drafts.length === 0 && done.length > 0 ? 'done' : 'draft');
  const shown = tab === 'draft' ? drafts : done;
  const tabs: [Tab, string, number][] = [
    ['draft', t('쓰다 만 글'), drafts.length],
    ['done', t('완성한 글'), done.length],
  ];

  return (
    <main className={ui.page}>
      <div aria-hidden="true" className={ui.blobCorner} />
      <div className={ui.column}>
        <div className={ui.head}>
          <h1 className={ui.title}>{t('내 글')}</h1>
          {posts && <span className={ui.count}>{t('{n}개', { n: posts.length })}</span>}
        </div>
        {error && <p className={ui.error}>{error}</p>}

        {posts === null ? (
          <p className={ui.empty}>{t('글을 불러오는 중…')}</p>
        ) : posts.length === 0 ? (
          <div className={styles.first}>
            <p className={ui.muted}>{t('blow와 쓴 글이 여기에 모여요. 쓰다 멈춘 글도 저장돼요.')}</p>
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
        ) : (
          <>
            <div role="group" aria-label={t('글 필터')} className={ui.seg}>
              {tabs.map(([id, label, n]) => (
                <button key={id} type="button" aria-pressed={tab === id} className={tab === id ? ui.segOn : ui.segBtn} onClick={() => setPicked(id)}>
                  {label} {n}
                </button>
              ))}
            </div>
            {shown.length === 0 ? (
              <p className={ui.empty}>{tab === 'done' ? t('[작성 완료]를 누른 글이 여기에 모여요.') : t('쓰다 만 글이 없어요')}</p>
            ) : (
              <div className={ui.list}>
                {shown.map((p) => (
                  <PostRow key={p.id} post={p} />
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}

function PostRow({ post }: { post: PostSummary }) {
  const [copied, setCopied] = useState(false);
  const draft = post.status === 'draft';
  const to = draft ? `/write/${post.id}` : `/posts/${post.id}`;
  // 쓰다 만 글은 마지막 문단(어디까지 썼는지), 완성한 글은 첫 문장
  const line = draft ? post.last : post.first.split(/(?<=[.!?~])\s/)[0];
  return (
    <div className={`${ui.row} ${styles.row}`}>
      <Link to={to} className={styles.main}>
        <span className={styles.title}>{post.title || t('제목 없는 글')}</span>
        <span className={styles.line}>{line || t('아직 글이 없어요. 이어서 이야기해 주세요.')}</span>
        <span className={styles.date}>{draft ? savedAgo(post.updatedAt) : shortDate(post.updatedAt)}</span>
      </Link>
      <div className={styles.acts}>
        {!draft && (
          <Feature name="copyForNaver">
            <button
              type="button"
              className={`${ui.btnText} ${ui.act}`}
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
        )}
        <Link to={to} className={ui.btnDark}>
          {draft ? t('이어 쓰기') : t('보기')}
        </Link>
      </div>
    </div>
  );
}
