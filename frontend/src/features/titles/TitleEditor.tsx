import { useEffect, useRef, useState } from 'react';
import type { BackendArticle, SessionState } from '../../api/types';
import { t } from '../../i18n';
import { Icon } from '../../components/Icon';
import ui from '../../components/ui.module.css';
import { confirmTitle, getTitles, recommendTitles, type TitleOption } from './api';
import styles from './Titles.module.css';

export function TitleEditor({ id, article, onSaved }: { id: string; article: BackendArticle; onSaved: (state: SessionState) => void }) {
  const [options, setOptions] = useState<TitleOption[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState(article.title);
  const [confirmed, setConfirmed] = useState(article.title);
  const [bodyKey, setBodyKey] = useState('');
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const revision = JSON.stringify(article.blocks);
  const epoch = useRef(0);
  const guard = useRef(false);
  const saveGuard = useRef(false);
  useEffect(() => {
    const run = ++epoch.current;
    let timer: ReturnType<typeof setTimeout>;
    let polls = 0;
    setDraft(article.title); setConfirmed(article.title); setSelected(null); setOptions([]);
    setBodyKey(''); setAvailable(false); setError(''); setBusy(false); setSaving(false); guard.current = false; saveGuard.current = false;
    const load = async () => {
      try {
        const result = await getTitles(id);
        if (epoch.current !== run) return;
        setBodyKey(result.body_key); setOptions(result.recommended_titles);
        const ready = ['ready', 'unavailable'].includes(result.analysis_status ?? '');
        setAvailable(ready);
        if (ready && !result.recommended_titles.length) {
          setBusy(true); guard.current = true;
          try {
            const titles = await recommendTitles(id, false);
            if (epoch.current === run) { setOptions(titles.recommended_titles); setBodyKey(titles.body_key); }
          } finally { if (epoch.current === run) { setBusy(false); guard.current = false; } }
        } else if (!ready && polls++ < 150) timer = setTimeout(() => void load(), 1500);
      } catch (e) { if (epoch.current === run) setError(e instanceof Error ? e.message : t('제목을 추천하지 못했어요. 직접 작성할 수 있어요.')); }
    };
    void load();
    return () => { epoch.current++; clearTimeout(timer); };
  }, [id, revision]);
  const refresh = async () => {
    if (guard.current) return;
    const run = epoch.current; guard.current = true; setBusy(true); setError('');
    try {
      const result = await recommendTitles(id, true);
      if (run === epoch.current) { setOptions(result.recommended_titles); setSelected(null); setBodyKey(result.body_key); }
    } catch (e) { if (run === epoch.current) setError(e instanceof Error ? e.message : t('제목을 추천하지 못했어요. 직접 작성할 수 있어요.')); }
    finally { if (run === epoch.current) { guard.current = false; setBusy(false); } }
  };
  const save = async () => {
    if (saveGuard.current || !draft.trim() || !bodyKey) return;
    saveGuard.current = true;
    const run = epoch.current; const submitted = draft.trim(); setSaving(true); setError('');
    try {
      const result = await confirmTitle(id, submitted, bodyKey);
      if (run === epoch.current) { setConfirmed(result.state.article.title); onSaved(result.state); }
    } catch (e) { if (run === epoch.current) setError(e instanceof Error ? e.message : t('제목을 저장하지 못했어요.')); }
    finally { if (run === epoch.current) { setSaving(false); saveGuard.current = false; } }
  };
  return <section className={styles.panel} aria-label={t('제목 추천 및 편집')}>
    <div className={styles.heading}>
      <p className={styles.hint}>{t('마음에 드는 제목을 고르거나 직접 다듬어보세요.')}</p>
      <button type="button" className={`${ui.btnLine} ${styles.refresh}`} disabled={busy || !available} onClick={() => void refresh()}><Icon name="sync" size={14} />{t('제목 다시 추천')}</button>
    </div>
    {busy && <p className={styles.status} role="status">{t('본문에 어울리는 제목을 만들고 있어요…')}</p>}
    {!available && !error && <p className={styles.hint}>{t('평가가 끝나면 제목을 추천해요. 직접 작성도 가능해요.')}</p>}
    <div className={styles.options}>{options.map((option, index) => <button key={option.id} type="button" aria-pressed={selected === option.id}
      className={selected === option.id ? styles.selected : styles.option} onClick={() => { setSelected(option.id); setDraft(option.title); }}>
      <span className={styles.optionMark} aria-hidden="true">{selected === option.id ? <Icon name="check" size={14} /> : index + 1}</span>
      <span>{option.title}</span>
    </button>)}</div>
    <div className={styles.fieldGroup}>
    <label className={styles.label} htmlFor={`title-${id}`}>{t('최종 제목')}</label>
    <input className={`${ui.field} ${styles.input}`} id={`title-${id}`} value={draft} maxLength={120} onChange={e => { setDraft(e.target.value); setSelected(null); }} />
    </div>
    <div className={styles.actions}>
      <button type="button" className={ui.btnText} onClick={() => { setDraft(''); setSelected(null); }}>{t('제목 지우기')}</button>
      <button type="button" className={ui.btnDark} disabled={saving || !draft.trim() || !bodyKey} onClick={() => void save()}>{saving ? t('저장하는 중…') : t('제목 확정')}</button>
    </div>
    {confirmed && <div className={styles.confirmed}><span className={styles.confirmedLabel}><Icon name="check" size={14} />{t('현재 저장된 제목')}</span><p>{confirmed}</p></div>}
    {error && <div className={styles.error}><p className={ui.error} role="alert">{error}</p><button type="button" className={ui.btnLine} onClick={async () => {
      const run = epoch.current;
      try {
        const result = await getTitles(id);
        if (run === epoch.current) { setBodyKey(result.body_key); setAvailable(['ready', 'unavailable'].includes(result.analysis_status ?? '')); setError(''); }
      } catch (e) { if (run === epoch.current) setError(e instanceof Error ? e.message : t('제목을 저장하지 못했어요.')); }
    }}>{t('다시 시도')}</button></div>}
  </section>;
}
