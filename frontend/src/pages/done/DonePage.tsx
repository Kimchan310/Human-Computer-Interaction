/**
 * 3-1 작성 완료 (/posts/:id, DESIGN.md 5-6): 글쓰기 화면과 같은 좌우 구조.
 * 완성 글의 한 문장 분석을 저장/내보내기와 독립적으로 표시한다.
 */
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { getSession, putArticle, writeDraft } from '../../api/sessions';
import { isImageBlock, type SessionState } from '../../api/types';
import { Feature } from '../../components/Feature';
import { LoadingPanel } from '../../components/Panel';
import { isOn } from '../../features';
import { usePhotoUrl } from '../../lib/photoUrl';
import { FinalAnalysis } from '../../components/FinalAnalysis';
import { useAuth } from '../../lib/auth';
import { blogIdOf } from '../../lib/blog';
import { copyForNaver } from '../../lib/copy';
import { ExportPanel } from '../../components/export/ExportPanel';
import { CoverPicker } from './CoverPicker';
import { imageUrl, type PhotoPlacement } from '../../lib/naverExport';
import ui from '../../components/ui.module.css';
import styles from './Done.module.css';
import { t } from '../../i18n';

export function DonePage() {
  const { id = '' } = useParams();
  const { user, guest } = useAuth();
  // 글쓰기 화면에서 [작성 완료]로 왔으면 글을 불러오는 동안에도 "마무리하는 중" 패널을 띄운다
  const finishing = !!(useLocation().state as { finishing?: boolean } | null)?.finishing;
  const [state, setState] = useState<SessionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  // [작성 완료]로 왔으면 글 분석(한 문장 요약)이 끝날 때까지 "마무리하는 중" 패널을 띄워 둔다
  const [analysisDone, setAnalysisDone] = useState(false);
  const settleAnalysis = useCallback(() => setAnalysisDone(true), []);
  const [photos, setPhotos] = useState<PhotoPlacement[]>([]);
  const [copied, setCopied] = useState(false);
  useEffect(() => { setPhotos([]); }, [id]);
  // [수정하러 가기]: 완성 글을 이 화면에서 바로 고친다. 문단 id → 고친 글
  const [edit, setEdit] = useState<{ title: string; texts: Record<string, string> } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  useEffect(() => { setEdit(null); }, [id]);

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

  const startEdit = () => {
    if (!state) return;
    const texts: Record<string, string> = {};
    for (const b of state.article.blocks) if (!isImageBlock(b)) texts[b.id] = b.text;
    setSaveError(null);
    setEdit({ title: state.article.title, texts });
  };

  /** 고친 글 저장: 바뀐 문단은 잠가서 Bloex가 다시 쓰지 않게, 비운 문단은 지운다 */
  const saveEdit = async () => {
    if (!state || !edit) return;
    const a = state.article;
    const title = edit.title.replace(/\s+/g, ' ').trim();
    const blocks = a.blocks.flatMap((b) => {
      if (isImageBlock(b)) return [b];
      const text = (edit.texts[b.id] ?? b.text).trim();
      if (!text) return [];
      return [text === b.text.trim() ? b : { ...b, text, locked: true }];
    });
    const titleChanged = title !== a.title;
    const changed = titleChanged || blocks.length !== a.blocks.length || blocks.some((b, i) => b !== a.blocks[i]);
    if (!changed) {
      setEdit(null);
      return;
    }
    setWorking(t('고친 글을 저장하는 중…'));
    setSaveError(null);
    try {
      const r = await putArticle(id, { title, title_locked: titleChanged ? title !== '' : a.title_locked, blocks });
      setState(r.state);
      setEdit(null);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : t('저장하지 못했어요.'));
    } finally {
      setWorking(null);
    }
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
          {edit ? (
            <AutoTextarea
              className={`${styles.title} ${styles.editTitle}`}
              value={edit.title}
              placeholder={t('제목 없는 글')}
              aria-label={t('제목')}
              onChange={(v) => setEdit({ ...edit, title: v.replace(/\n/g, ' ') })}
            />
          ) : (
            <h1 className={styles.title}>{a.title || t('제목 없는 글')}</h1>
          )}
          <div className={styles.byline}>
            {guest ? t('게스트') : user ? `blog.naver.com/${blogIdOf(user.blog_url)}` : ''} · {t('완성')}
          </div>
          <div className={styles.blocks}>
            {/* 글 속 사진(올린 사진)은 글 자리 그대로, 내보내기 패널에서 넣은 사진(주소)은 그 문단 뒤에 */}
            {[{ id: '' }, ...a.blocks].map((block, i) => (
              <Fragment key={block.id || `b${i}`}>
                {'text' in block &&
                  (isImageBlock(block)
                    ? isOn('photoUpload') && (block.image_ids ?? []).map((pid) => <UploadedPhoto key={pid} id={pid} />)
                    : edit
                      ? (
                          <AutoTextarea
                            className={styles.editPara}
                            value={edit.texts[block.id] ?? block.text}
                            placeholder={t('비워 두면 이 문단을 지워요')}
                            aria-label={t('문단')}
                            onChange={(v) => setEdit({ ...edit, texts: { ...edit.texts, [block.id]: v } })}
                          />
                        )
                      : block.text.trim() && <p>{block.text}</p>)}
                {photos
                  .filter((ph) => ph.after === block.id)
                  .map((ph, j) => (
                    <figure key={`x${j}`} className={styles.figure}>
                      <img src={imageUrl(ph.url)} alt={ph.caption} referrerPolicy="no-referrer" />
                      {ph.caption && <figcaption>{ph.caption}</figcaption>}
                    </figure>
                  ))}
              </Fragment>
            ))}
            {a.blocks.length === 0 && <p className={ui.muted}>{t('아직 글이 없어요.')}</p>}
          </div>
        </div>
      </section>

      <aside className={styles.side}>
        <h2 className={styles.panelTitle}>{t('글이 완성됐어요')}</h2>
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

        {isOn('photoUpload') && isOn('coverSuggest') && (
          <CoverPicker sessionId={id} state={state} onState={setState} disabled={!!working || state.needs_final} />
        )}

        {edit ? (
          <div className={styles.actions}>
            <p className={styles.editNote}>{t('왼쪽 글을 눌러 바로 고쳐 보세요. 고친 문단은 Bloex가 다시 바꾸지 않아요.')}</p>
            {saveError && <p className={styles.editError} role="alert">{saveError}</p>}
            <div className={styles.twoBtns}>
              <button type="button" className={`${ui.btnDark} ${ui.btnBig}`} onClick={() => void saveEdit()} disabled={!!working}>
                {t('저장하기')}
              </button>
              <button type="button" className={`${ui.btnSoft} ${ui.btnBig}`} onClick={() => setEdit(null)} disabled={!!working}>
                {t('취소')}
              </button>
            </div>
          </div>
        ) : (
        <div className={styles.actions}>
          <Feature name="copyForNaver">
            <button type="button" className={`${ui.btnDark} ${ui.btnBig} ${styles.wide}`} onClick={copy} disabled={!!working || a.blocks.length === 0}>
              {copied ? t('복사했어요') : t('네이버 블로그용으로 복사')}
            </button>
          </Feature>
          <div className={styles.twoBtns}>
            <button type="button" className={`${ui.btnSoft} ${ui.btnBig}`} onClick={startEdit} disabled={!!working || state.needs_final || a.blocks.length === 0}>
              {t('수정하러 가기')}
            </button>
            <Link to="/" className={`${ui.btnSoft} ${ui.btnBig}`}>
              {t('홈으로')}
            </Link>
          </div>
        </div>
        )}

        <ExportPanel key={id} article={a} photos={photos} onPhotos={setPhotos} disabled={!!working || !!edit} />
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

/** 내용만큼 늘어나는 입력칸 (완성 글 고치기) */
function AutoTextarea({ value, onChange, ...rest }: { value: string; onChange: (v: string) => void; className?: string; placeholder?: string; 'aria-label'?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return <textarea ref={ref} rows={1} value={value} onChange={(e) => onChange(e.target.value)} {...rest} />;
}
