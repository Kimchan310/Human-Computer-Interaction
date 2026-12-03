/**
 * 3-1 작성 완료 (/posts/:id, SPEC 5-6). 모양은 DESIGN.md 6장: 글쓰기 화면과 같은 좌우 구조.
 * 나만의 이야기 목록은 API가 없어서 꺼 두고(myStory), 비슷한 글에 많던 주제 중 빠진 것만 한 줄로 보여 준다.
 */
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { computeMetrics, continueSession, getSession, writeDraft } from '../../api/sessions';
import type { SessionState } from '../../api/types';
import { Feature, FeatureBlock } from '../../components/Feature';
import { isOn } from '../../features';
import { useAuth } from '../../lib/auth';
import { blogIdOf } from '../../lib/blog';
import { copyForNaver } from '../../lib/copy';
import { ExportPanel } from '../../components/export/ExportPanel';
import { buildExport, type PhotoPlacement } from '../../lib/naverExport';
import { markDraft } from '../../lib/postMeta';
import ui from '../../components/ui.module.css';
import styles from './Done.module.css';
import { t } from '../../i18n';

export function DonePage() {
  const { id = '' } = useParams();
  const { user, guest } = useAuth();
  const userKey = String(user?.id ?? '');
  const navigate = useNavigate();
  const [state, setState] = useState<SessionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [photos, setPhotos] = useState<PhotoPlacement[]>([]);
  const [copied, setCopied] = useState(false);
  useEffect(() => { setPhotos([]); }, [id]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        let s = (await getSession(id)).state;
        if (!alive) return;
        setState(s);
        // 질문이 끝났는데 최종 다듬기를 안 했으면 한 번 다듬는다
        if (s.needs_final) {
          setWorking(t('글 전체를 다듬는 중…'));
          s = (await writeDraft(id)).state;
          if (alive) setState(s);
        }
        if (isOn('doneMissingTopics') && s.article.blocks.length > 0 && (!s.metrics || s.metrics_stale)) {
          setWorking(t('비슷한 글과 비교하는 중…'));
          s = (await computeMetrics(id)).state;
          if (alive) setState(s);
        }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : t('글을 불러오지 못했어요.'));
      } finally {
        if (alive) setWorking(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [id]);

  const writeMore = async () => {
    if (!state) return;
    markDraft(userKey, id);
    if (state.finished) {
      setWorking(t('이어서 물어볼 준비 중…'));
      try {
        await continueSession(id);
      } catch {
        /* 다시 열지 못해도 글 화면으로는 간다 */
      }
    }
    navigate(`/write/${id}`);
  };


  const copy = async () => {
    if (!state || !(await copyForNaver(state.article))) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  if (error) {
    return (
      <main className={styles.center}>
        {error}
        <Link to="/posts" className={ui.btnSoft}>
          {t('내 글로 가기')}
        </Link>
      </main>
    );
  }
  if (!state) return <main className={styles.center}>{t('글을 불러오는 중…')}</main>;

  const a = state.article;
  const missing = state.metrics?.missing.map((m) => m.split('/').pop()).filter(Boolean) ?? [];

  return (
    <main className={styles.main}>
      <section aria-label={t('완성된 글')} className={styles.left}>
        <div className={styles.column}>
          <h1 className={styles.title}>{a.title || t('제목 없는 글')}</h1>
          <div className={styles.byline}>
            {guest ? t('게스트') : user ? `blog.naver.com/${blogIdOf(user.blog_url)}` : ''} · {t('완성')}
          </div>
          <div className={styles.blocks}>
            {buildExport(a, photos).blocks.map((block, i) =>
              block.type === 'paragraph' ? (
                <p key={i}>{block.text}</p>
              ) : (
                <figure key={i} className={styles.figure}>
                  <img src={block.url} alt={block.caption} referrerPolicy="no-referrer" />
                  {block.caption && <figcaption>{block.caption}</figcaption>}
                </figure>
              ),
            )}
            {a.blocks.length === 0 && <p className={ui.muted}>{t('아직 글이 없어요. [더 쓰러 가기]로 이야기를 들려주세요.')}</p>}
          </div>
        </div>
      </section>

      <aside className={styles.side}>
        <h2 className={styles.panelTitle}>{t('글이 완성됐어요')}</h2>
        {working && (
          <p className={styles.working}>
            <span className={ui.spinner} aria-hidden="true" />
            {working}
          </p>
        )}

        {/* 나만의 이야기 목록: 문장별 판정이 응답에 없어서 꺼 둔다 (myStory) */}
        <div className={styles.section}>
          <h3 className={styles.panelLabel}>{t('나만의 이야기')}</h3>
          <FeatureBlock name="myStory" className={styles.off} />
        </div>

        {isOn('doneMissingTopics') && missing.length > 0 && (
          <p className={styles.missing}>
            {t('비슷한 글에 많던')} <b>{missing.slice(0, 3).join(', ')}</b>
            {t('은(는) 이 글에 없어요.')}
          </p>
        )}

        <div className={styles.actions}>
          <Feature name="copyForNaver">
            <button type="button" className={`${ui.btnDark} ${ui.btnBig} ${styles.wide}`} onClick={copy} disabled={!!working || a.blocks.length === 0}>
              {copied ? t('복사했어요') : t('네이버 블로그용으로 복사')}
            </button>
          </Feature>
          <div className={styles.twoBtns}>
            <button type="button" className={`${ui.btnSoft} ${ui.btnBig}`} onClick={writeMore} disabled={!!working}>
              {t('더 쓰러 가기')}
            </button>
            <Link to="/" className={`${ui.btnSoft} ${ui.btnBig}`}>
              {t('홈으로')}
            </Link>
          </div>
        </div>

        <ExportPanel key={id} article={a} photos={photos} onPhotos={setPhotos} disabled={!!working} />
      </aside>
    </main>
  );
}
