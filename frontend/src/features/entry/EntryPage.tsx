/**
 * 시작 화면 (/login): 네이버 블로그 ID로 문체를 준비하거나, ID 없이 기본 문체를 고른다.
 * 모양은 DESIGN.md 5-1: 사이드바 없이 가운데, 홈 첫 화면과 같은 세이지 번짐, 알약 입력칸.
 */
import { t, useLang } from '../../i18n';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { DefaultProfileSelector } from './DefaultProfileSelector';
import { getEntry, retryEntry, startEntry } from './service';
import ui from '../../components/ui.module.css';
import styles from './Entry.module.css';

export function EntryPage() {
  const { user, entry, ready, accept, updateEntry, logout, restoreError, restore } = useAuth();
  const [blogId, setBlogId] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [poll, setPoll] = useState(0);
  const guard = useRef(false);
  const request = useRef<{ id: string; blog: string | null } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (confirm) dialog.current?.showModal(); else dialog.current?.close(); }, [confirm]);
  useEffect(() => {
    if (!user || entry?.status !== 'building') return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      try {
        const result = await getEntry();
        if (!disposed) { updateEntry(result.entry); if (result.entry.status === 'building') timer = setTimeout(check, 1500); }
      } catch (e) { if (!disposed) setError(e instanceof Error ? e.message : t('진행 상태를 확인하지 못했어요.')); }
    };
    void check();
    return () => { disposed = true; clearTimeout(timer); };
  }, [user, entry?.status, updateEntry, poll]);

  const start = async (blog: string | null) => {
    if (guard.current) return;
    guard.current = true; setBusy(true); setError(''); setConfirm(false);
    if (!request.current || request.current.blog !== blog) request.current = { id: crypto.randomUUID(), blog };
    try { accept(await startEntry(blog, request.current.id)); }
    catch (e) { setError(e instanceof Error ? e.message : t('시작하지 못했어요. 다시 시도해 주세요.')); }
    finally { guard.current = false; setBusy(false); }
  };
  const retry = async () => {
    if (guard.current) return;
    guard.current = true; setBusy(true); setError('');
    try { updateEntry((await retryEntry()).entry); setPoll(p => p + 1); }
    catch (e) { setError(e instanceof Error ? e.message : t('다시 시도하지 못했어요.')); }
    finally { guard.current = false; setBusy(false); }
  };
  const reset = async () => { await logout().catch(() => {}); request.current = null; setError(''); };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!/^[a-z0-9][a-z0-9_-]{1,49}$/i.test(blogId.trim())) {
      setError(t('존재하지 않는 블로그 ID입니다. 블로그 ID를 확인한 후 다시 입력해 주세요.')); return;
    }
    void start(blogId.trim().toLowerCase());
  };
  if (!ready) return <main className={styles.page}><p role="status" className={styles.status}>{t('불러오는 중…')}</p></main>;
  if (restoreError) return (
    <main className={styles.page}>
      <Backdrop />
      <div className={styles.card}>
        <p role="alert" className={styles.error}>{restoreError}</p>
        <button type="button" className={`${ui.btnDark} ${ui.btnBig}`} onClick={() => void restore()}>{t('세션 다시 불러오기')}</button>
      </div>
    </main>
  );
  if (entry?.status === 'ready') return <Navigate to="/" replace />;
  const choosing = entry?.status === 'default' || entry?.status === 'insufficient';
  return <main className={styles.page}>
    <Backdrop />
    <LangSwitch />
    <div className={choosing ? styles.cardWide : styles.card}>
      <p className={styles.logo}>Bloex</p>
      <h1 className={styles.sub}>{t('내 경험을, 내 말투로')}</h1>
      {/* 기본 문체 고르기 화면에서는 블로그 분석 안내를 숨긴다 (분석은 로딩 중에 안내함) */}
      {!choosing && <p className={styles.lead}>{t('네이버 블로그의 공개 글로 문체를 준비해요.')}</p>}
      {entry?.status === 'building' ? <section aria-live="polite" aria-busy="true" className={styles.state}>
        <span className={ui.spinner} aria-hidden="true" />
        <h2>{t('블로그 글을 읽고 문체를 분석하고 있어요')}</h2><p>{t('완료되면 자동으로 시작합니다. 잠시 기다려 주세요.')}</p>
        {error && <button type="button" className={ui.btnSoft} onClick={() => { setError(''); setPoll(p => p + 1); }}>{t('진행 상태 다시 확인')}</button>}
      </section> : choosing ? <>
        {entry.status === 'insufficient' && <p role="status" className={styles.notice}>{t('문체를 분석할 수 있는 블로그 글이 부족합니다.')}<br />{t('원하는 기본 문체 프로필을 선택해 주세요.')}</p>}
        <DefaultProfileSelector onComplete={updateEntry} heading={entry.status !== 'insufficient'} />
        <button type="button" className={`${ui.btnText} ${styles.back}`} disabled={busy} onClick={() => void reset()}>{t('블로그 ID 입력하기')}</button>
      </> : user && entry?.status !== 'legacy' ? <section className={styles.state}>
        <p role="alert" className={styles.error}>{entry?.message || t('문체를 준비하지 못했어요. 다시 시도해 주세요.')}</p>
        {entry?.status !== 'invalid' && <button type="button" className={`${ui.btnDark} ${ui.btnBig} ${styles.wide}`} disabled={busy} onClick={() => void retry()}>{t('다시 시도')}</button>}
        <button type="button" className={`${ui.btnSoft} ${ui.btnBig} ${styles.wide}`} disabled={busy} onClick={() => void reset()}>{t('블로그 ID 다시 입력하기')}</button>
      </section> : <form onSubmit={submit} className={styles.form} noValidate>
        <label htmlFor="blog-id" className="sr-only">{t('네이버 블로그 ID')}</label>
        <div className={styles.blog}>
          <span aria-hidden="true">blog.naver.com/</span>
          <input id="blog-id" autoComplete="off" maxLength={50} placeholder={t('블로그 ID를 입력해 주세요')} value={blogId} onChange={e => setBlogId(e.target.value)} disabled={busy} />
        </div>
        <button className={`${ui.btnDark} ${ui.btnBig} ${styles.wide}`} disabled={busy} type="submit">{busy ? t('문체를 확인하는 중…') : t('내 문체로 시작하기')}</button>
        <button className={`${ui.btnSoft} ${ui.btnBig} ${styles.wide}`} disabled={busy} type="button" onClick={() => setConfirm(true)}>{t('ID 없이 진행하기')}</button>
        <p className={styles.note}>{t('같은 블로그 ID로 들어오면 쓰던 글을 이어서 볼 수 있어요. ID를 아는 사람도 볼 수 있으니 공용 기기에서는 주의해 주세요.')}</p>
      </form>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
    </div>
    <dialog ref={dialog} className={styles.dialog} onCancel={() => setConfirm(false)} aria-labelledby="confirm-title">
      <h2 id="confirm-title">{t('ID 없이 진행할까요?')}</h2>
      <p>{t('블로그 ID를 입력하지 않으시면 자신만의 말투로 글 작성하기가 어렵습니다. 그대로 진행하시겠습니까?')}</p>
      <div className={styles.dialogBtns}>
        <button type="button" className={ui.btnSoft} onClick={() => setConfirm(false)}>{t('블로그 ID 입력하기')}</button>
        <button type="button" className={ui.btnDark} disabled={busy} onClick={() => void start(null)}>{t('그대로 진행하기')}</button>
      </div>
    </dialog>
  </main>;
}

/** 홈 첫 화면과 같은 세이지 번짐 (움직이지 않음) */
function Backdrop() {
  return <>
    <div aria-hidden="true" className={styles.blobA} />
    <div aria-hidden="true" className={styles.blobB} />
  </>;
}

function LangSwitch() {
  const [lang, setLang] = useLang();
  return <div className={styles.lang}>
    <button type="button" className={lang === 'ko' ? styles.langOn : undefined} onClick={() => setLang('ko')}>한국어</button>
    <i>|</i>
    <button type="button" className={lang === 'en' ? styles.langOn : undefined} onClick={() => setLang('en')}>English</button>
  </div>;
}
