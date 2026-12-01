import { useEffect, useRef, useState } from 'react';
import type { BackendArticle } from '../../api/types';
import { buildExport, checkImages, copyBody, copyText, extensionMessage, imageUrl, WRITE_URL, type PhotoPlacement } from '../../lib/naverExport';
import { t } from '../../i18n';
import styles from '../../pages/done/Done.module.css';

type Props = { article: BackendArticle; photos: PhotoPlacement[]; onPhotos: (photos: PhotoPlacement[]) => void; disabled: boolean };
export function ExportPanel({ article, photos, onPhotos, disabled }: Props) {
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState('');
  const [caption, setCaption] = useState('');
  const [after, setAfter] = useState('');
  const [fallback, setFallback] = useState('');
  const [checked, setChecked] = useState('');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const payload = () => buildExport(article, photos);
  const fingerprint = JSON.stringify({ article, photos });
  const usable = !disabled && !busy;
  function error(e: unknown) {
    const code = e instanceof Error ? e.message : '';
    setStatus(code === 'CONFIG' ? t('확장 프로그램 ID 설정이 필요해요. 설치 안내를 확인해주세요.') :
      code === 'UNAVAILABLE' ? t('확장 프로그램을 찾지 못했어요. Chrome에서 설치 후 다시 시도하거나 직접 복사해주세요.') :
      code === 'IMAGE_LOAD' || code === 'IMAGE_URL' ? t('사진 주소나 접근 권한을 확인해주세요. 공개 HTTPS 이미지가 필요해요.') :
      code === 'BUSY' ? t('다른 내보내기가 진행 중이에요. 네이버 탭을 확인해주세요.') :
      t('내보내기를 확인하지 못했어요. 열린 네이버 탭에서 입력 상태를 확인한 뒤 다시 시도해주세요.'));
  }
  async function autoExport() {
    setBusy(true); setStatus(t('확장 프로그램을 확인하는 중…'));
    try {
      await extensionMessage({ type: 'PING' });
      const content = payload();
      setStatus(t('사진을 확인하는 중…')); await checkImages(content);
      if (!alive.current) return;
      const id = crypto.randomUUID();
      await extensionMessage({ type: 'EXPORT', id, content });
      for (let i = 0; i < 310 && alive.current; i++) {
        const result = await extensionMessage({ type: 'STATUS', id });
        if (!alive.current) return;
        if (result.status === 'done') { setStatus(t('입력이 완료됐어요. 네이버에서 사진과 배치를 확인하고 직접 발행해주세요.')); return; }
        if (result.status === 'failed') throw new Error(result.code);
        setStatus(result.status === 'login_required' ? t('열린 네이버 탭에서 직접 로그인해주세요. 로그인 후 자동 입력을 이어갑니다.') :
          result.status === 'inserting' ? t('제목·본문·사진을 입력하고 확인하는 중…') : t('네이버 편집기가 열리기를 기다리는 중…'));
        await new Promise(resolve => setTimeout(resolve, 2000));
      }
      if (alive.current) throw new Error('TIMEOUT');
    } catch (e) { if (alive.current) error(e); }
    finally { if (alive.current) setBusy(false); }
  }
  async function verify() {
    setBusy(true); setStatus(t('사진을 확인하는 중…'));
    try { await checkImages(payload()); setChecked(fingerprint); setStatus(t('사진을 불러왔어요. 본문 및 사진 복사를 눌러주세요.')); }
    catch (e) { error(e); } finally { setBusy(false); }
  }
  async function manual() {
    try {
      const content = payload();
      const result = await copyBody(content);
      setStatus(result === 'html' ? t('본문과 사진을 복사했어요. 네이버 본문에 붙여넣고 사진을 확인해주세요.') : result === 'plain' ?
        t('이 환경에서는 텍스트와 사진 링크만 복사됐어요. 사진은 네이버에서 별도로 추가해주세요.') : t('복사하지 못했어요. 아래 내용을 선택해 직접 복사해주세요.'));
      setFallback(result === 'failed' ? content.plainText : '');
    } catch (e) { error(e); }
  }
  function addPhoto() {
    try {
      const safe = imageUrl(url.trim());
      if (photos.length >= 100) throw new Error('CONTENT');
      onPhotos([...photos, { id: crypto.randomUUID(), url: safe, caption, after }]);
      setUrl(''); setCaption(''); setStatus('');
    } catch (e) { error(e); }
  }
  return <section className={styles.panel} aria-label={t('네이버 블로그로 내보내기')}>
    <h2 className={styles.panelTitle}>{t('네이버 블로그로 내보내기')}</h2>
    <details>
      <summary>{t('내보낼 사진 추가')}</summary>
      <p className={styles.working}>{t('사진 업로드 저장소는 아직 연결되지 않았어요. 사용 권한이 있는 공개 HTTPS 이미지 URL을 추가할 수 있어요. 이 사진 설정은 현재 화면에서만 유지돼요.')}</p>
      <label>{t('이미지 URL')}<input className={styles.exportInput} value={url} onChange={e => setUrl(e.target.value)} disabled={busy} type="url" /></label>
      <label>{t('사진 설명')}<input className={styles.exportInput} value={caption} onChange={e => setCaption(e.target.value)} disabled={busy} maxLength={2000} /></label>
      <label>{t('사진 위치')}<select className={styles.exportInput} value={after} onChange={e => setAfter(e.target.value)} disabled={busy}>
        <option value="">{t('본문 맨 앞')}</option>
        {article.blocks.map((b, i) => <option key={b.id} value={b.id}>{t('{n}번째 문단 뒤', { n: i + 1 })}</option>)}
      </select></label>
      <button className={styles.ghost} onClick={addPhoto} disabled={!usable || !url.trim()}>{t('사진 추가')}</button>
      {photos.map((p, i) => <div key={p.id} className={styles.photoRow}>
        <span>{p.caption || t('사진 {n}', { n: i + 1 })}</span>
        <button disabled={busy || i === 0} onClick={() => { const next = [...photos]; [next[i - 1], next[i]] = [next[i], next[i - 1]]; onPhotos(next); }}>{t('앞으로')}</button>
        <button disabled={busy} onClick={() => onPhotos(photos.filter(photo => photo.id !== p.id))}>{t('삭제')}</button>
      </div>)}
    </details>
    <p className={styles.working}>{t('자동 내보내기는 Chrome 확장 프로그램이 필요해요. 최종 발행은 네이버에서 직접 진행해요.')}</p>
    <button className={styles.copy} onClick={autoExport} disabled={!usable || (!article.blocks.length && !photos.length)}>{t('자동으로 내보내기')}</button>
    <details><summary>{t('확장 프로그램 설치 안내')}</summary>
      <p className={styles.working}>{t('Chrome의 확장 프로그램 관리에서 개발자 모드를 켜고 프로젝트의 extension 폴더를 압축해제된 확장 프로그램으로 로드하세요. 표시된 ID를 frontend/.env.local의 VITE_NAVER_EXTENSION_ID에 설정하고 개발 서버를 다시 시작하세요. 콘텐츠 변경 시 재설치는 필요 없어요.')}</p>
    </details>
    <h3 className={styles.panelLabel}>{t('직접 복사하기')}</h3>
    <button className={styles.ghost} disabled={!usable} onClick={async () => { const ok = await copyText(article.title); setStatus(ok ? t('제목을 복사했어요.') : t('복사하지 못했어요. 아래 내용을 선택해 직접 복사해주세요.')); setFallback(ok ? '' : article.title); }}>{t('제목 복사')}</button>
    {photos.length > 0 && checked !== fingerprint && <button className={styles.ghost} disabled={!usable} onClick={verify}>{t('사진 접근 확인')}</button>}
    <button className={styles.ghost} disabled={!usable || (photos.length > 0 && checked !== fingerprint)} onClick={manual}>{t('본문 및 사진 복사')}</button>
    <a className={styles.ghost} href={WRITE_URL} target="_blank" rel="noopener noreferrer">{t('네이버 글쓰기 열기')}</a>
    <p className={styles.working} role="status" aria-live="polite">{status}</p>
    {fallback && <textarea className={styles.exportInput} aria-label={t('직접 복사할 내용')} readOnly value={fallback} onFocus={e => e.target.select()} />}
  </section>;
}
