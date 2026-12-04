/**
 * 3-1 작성 완료 (/posts/:id, DESIGN.md 5-6): 글쓰기 화면과 같은 좌우 구조.
 * 완성 글의 최종 평가을 저장/내보내기와 독립적으로 표시한다.
 */
import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { continueSession, getSession, writeDraft } from '../../api/sessions';
import { isImageBlock, type SessionState } from '../../api/types';
import { LoadingPanel } from '../../components/Panel';
import { isOn } from '../../features';
import { usePhotoUrl } from '../../lib/photoUrl';
import { TitleEditor } from '../../features/titles/TitleEditor';
import { FinalAnalysis } from '../../components/FinalAnalysis';
import { useAuth } from '../../lib/auth';
import { blogIdOf } from '../../lib/blog';
import { ExportPanel } from '../../components/export/ExportPanel';
import { markDraft } from '../../lib/postMeta';
import ui from '../../components/ui.module.css';
import styles from './Done.module.css';
import { t } from '../../i18n';

export function DonePage() {
  const { id = '' } = useParams();
  const { user, guest } = useAuth();
  const userKey = String(user?.id ?? '');
  const navigate = useNavigate();
  // 글쓰기 화면에서 [작성 완료]로 왔으면 글을 불러오는 동안에도 "마무리하는 중" 패널을 띄운다
  const finishing = !!(useLocation().state as { finishing?: boolean } | null)?.finishing;
  const [state, setState] = useState<SessionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  // [작성 완료]로 왔으면 최종 평가가 끝날 때까지 "마무리하는 중" 패널을 띄워 둔다
  const [analysisDone, setAnalysisDone] = useState(false);
  const settleAnalysis = useCallback(() => setAnalysisDone(true), []);

  useEffect(() => { setAnalysisDone(false); }, [id]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        let s = (await getSession(id)).state;
        if (!alive) return;
        setState(s);
        // 질문이 끝났는데 최종 다듬기를 안 했으면 한 번 다듬는다
        if (s.needs_final) {
          setWorking(t('글을 마무리하는 중…'));
          s = (await writeDraft(id)).state;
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
  if (!state)
    return (
      <main className={styles.center}>
        {finishing ? <LoadingPanel title={t('글을 마무리하는 중…')} sub={t('나눈 이야기를 모아 글을 완성하고 있어요. 잠시만 기다려 주세요.')} /> : t('글을 불러오는 중…')}
      </main>
    );

  const a = state.article;

  return (
    <main className={styles.main}>
      <section aria-label={t('완성된 글')} className={styles.left}>
        <div className={styles.column}>
          <h1 className={styles.title}>{a.title || t('제목 없는 글')}</h1>
          <div className={styles.byline}>
            {guest ? t('게스트') : user ? `blog.naver.com/${blogIdOf(user.blog_url)}` : ''} · {t('완성')}
          </div>
          <div className={styles.blocks}>
            {a.blocks.map(block => isImageBlock(block)
              ? isOn('photoUpload') && (block.image_ids ?? []).map(pid => <UploadedPhoto key={`${block.id}-${pid}`} id={pid} />)
              : block.text.trim() && <p key={block.id}>{block.text}</p>)}
            {a.blocks.length === 0 && <p className={ui.muted}>{t('아직 글이 없어요. [더 쓰러 가기]로 이야기를 들려주세요.')}</p>}
          </div>
        </div>
      </section>

      <aside className={styles.side}>
        <h2 className={styles.panelTitle}>{t('글에 대한 최종 평가')}</h2>
        {working ? (
          <LoadingPanel
            title={working}
            sub={working === t('글을 마무리하는 중…') ? t('나눈 이야기를 모아 글을 완성하고 있어요. 잠시만 기다려 주세요.') : undefined}
          />
        ) : (
          finishing &&
          !analysisDone &&
          !state.needs_final && <LoadingPanel title={t('글을 마무리하는 중…')} sub={t('완성된 글의 특성을 살펴보고 있어요. 잠시만 기다려 주세요.')} />
        )}

        {!working && !state.needs_final && (
          <div className={styles.analysis}>
            <FinalAnalysis id={id} article={a} onSettled={settleAnalysis} />
          </div>
        )}

        {!working && !state.needs_final && <details className={styles.titleOptions}>
          <summary>{t('제목 추천 및 편집')}</summary>
          <TitleEditor id={id} article={a} onSaved={setState} />
        </details>}

        <ExportPanel key={id} article={a} disabled={!!working || !!state.needs_final} />

        <div className={styles.actions}>
          <div className={styles.twoBtns}>
            <button type="button" className={`${ui.btnSoft}`} onClick={writeMore} disabled={!!working}>
              {t('더 쓰러 가기')}
            </button>
            <Link to="/" className={`${ui.btnSoft}`}>
              {t('홈으로')}
            </Link>
          </div>
        </div>

      </aside>
    </main>
  );
}

/** 글에 넣은 사진 한 장 (로그인이 필요한 파일이라 blob 주소로 받는다) */
function UploadedPhoto({ id }: { id: string }) {
  const url = usePhotoUrl(id, 'full');
  return (
    <figure className={styles.figure}>
      {url ? <img src={url} alt={t('올린 사진')} /> : <div className={styles.photoLoading} aria-label={t('올린 사진')} />}
    </figure>
  );
}
