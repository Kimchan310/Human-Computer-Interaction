import { t } from '../../i18n';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { DefaultProfileSelector } from './DefaultProfileSelector';
import { getEntry, retryEntry, startEntry } from './service';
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
  if (!ready) return <p role="status">{t('불러오는 중…')}</p>;
  if (restoreError) return <main className={styles.page}><p role="alert">{restoreError}</p><button onClick={() => void restore()}>{t('세션 다시 불러오기')}</button></main>;
  if (entry?.status === 'ready') return <Navigate to="/" replace />;
  const choosing = entry?.status === 'default' || entry?.status === 'insufficient';
  return <main className={styles.page}>
    <p className={styles.brand}>MATBO 맛보</p><h1>{t('내 경험을, 내 말투로')}</h1>
    <p>{t('네이버 블로그의 공개 글로 문체를 준비해요.')}</p>
    <div className={styles.panel}>
      {entry?.status === 'building' ? <section aria-live="polite" aria-busy="true">
        <h2>{t('블로그 글을 읽고 문체를 분석하고 있어요')}</h2><p>{t('완료되면 자동으로 시작합니다. 잠시 기다려 주세요.')}</p>
        {error && <button onClick={() => { setError(''); setPoll(p => p + 1); }}>{t('진행 상태 다시 확인')}</button>}
      </section> : choosing ? <>
        {entry.status === 'insufficient' && <p role="status">{t('문체를 분석할 수 있는 블로그 글이 부족합니다. 원하는 기본 문체 프로필을 선택해 주세요.')}</p>}
        <DefaultProfileSelector onComplete={updateEntry} />
        <button className={styles.secondary} disabled={busy} onClick={() => void reset()}>{t('블로그 ID 입력하기')}</button>
      </> : user && entry?.status !== 'legacy' ? <section>
        <p role="alert">{entry?.message || t('문체를 준비하지 못했어요. 다시 시도해 주세요.')}</p>
        {entry?.status !== 'invalid' && <button className={styles.primary} disabled={busy} onClick={() => void retry()}>{t('다시 시도')}</button>}
        <button className={styles.secondary} disabled={busy} onClick={() => void reset()}>{t('블로그 ID 다시 입력하기')}</button>
      </section> : <form onSubmit={submit}>
        <label htmlFor="blog-id">{t('네이버 블로그 ID')}</label>
        <input id="blog-id" autoComplete="off" maxLength={50} placeholder={t('블로그 ID를 입력해 주세요')} value={blogId} onChange={e => setBlogId(e.target.value)} disabled={busy} />
        <button className={styles.primary} disabled={busy} type="submit">{busy ? t('문체를 확인하는 중…') : t('내 문체로 시작하기')}</button>
        <button className={styles.secondary} disabled={busy} type="button" onClick={() => setConfirm(true)}>{t('ID 없이 진행하기')}</button>
        <p className={styles.note}>{t('블로그 ID는 문체를 찾는 데만 사용해요. 작업 기록은 현재 탭의 세션에 연결되며, 같은 ID를 입력해도 이전 기록은 열리지 않아요.')}</p>
      </form>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
    </div>
    <dialog ref={dialog} className={styles.dialog} onCancel={() => setConfirm(false)} aria-labelledby="confirm-title">
      <h2 id="confirm-title">{t('ID 없이 진행할까요?')}</h2>
      <p>{t('블로그 ID를 입력하지 않으시면 자신만의 말투로 글 작성하기가 어렵습니다. 그대로 진행하시겠습니까?')}</p>
      <button className={styles.secondary} onClick={() => setConfirm(false)}>{t('블로그 ID 입력하기')}</button>
      <button className={styles.primary} disabled={busy} onClick={() => void start(null)}>{t('그대로 진행하기')}</button>
    </dialog>
  </main>;
}
