import { t } from '../../i18n';
import { useEffect, useRef, useState } from 'react';
import { getEntry, getDefaultProfiles, selectDefaultProfile, type DefaultProfileCard, type EntryState } from './service';
import { ProfileCard } from './ProfileCard';
import styles from './Entry.module.css';
export function DefaultProfileSelector({ onComplete }: { onComplete: (entry: EntryState) => void }) {
  const [profiles, setProfiles] = useState<DefaultProfileCard[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const guard = useRef(false);
  const load = async () => {
    setLoading(true); setError('');
    try { setProfiles((await getDefaultProfiles()).profiles); }
    catch (e) { setError(e instanceof Error ? e.message : t('기본 문체를 불러오지 못했어요.')); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);
  const submit = async () => {
    if (!selected || guard.current) return;
    guard.current = true; setBusy(true); setError('');
    try {
      const current = await getEntry();
      onComplete(current.entry.status === 'ready' ? current.entry : (await selectDefaultProfile(selected)).entry);
    }
    catch (e) { setError(e instanceof Error ? e.message : t('문체를 적용하지 못했어요.')); }
    finally { guard.current = false; setBusy(false); }
  };
  return <section aria-label={t('기본 문체 선택')}>
    <h2>{t('원하는 기본 문체를 선택해 주세요')}</h2>
    {loading ? <p role="status">{t('기본 문체를 불러오는 중이에요…')}</p> : <>
      {!profiles.length && <p role="status">{t('아직 준비된 기본 문체 프로필이 없습니다. 나중에 다시 확인하거나 블로그 ID를 입력해 주세요.')}</p>}
      <div className={styles.grid}>{profiles.map(profile => <ProfileCard key={profile.id} profile={profile}
        selected={selected === profile.id} onSelect={() => setSelected(profile.id)} />)}</div>
    </>}
    {error && <p role="alert">{error}</p>}
    <button type="button" onClick={() => void load()} disabled={loading || busy}>{t('목록 새로고침')}</button>
    <button type="button" className={styles.primary} disabled={busy || loading || !profiles.some(p => p.id === selected)} onClick={() => void submit()}>
      {busy ? t('적용하는 중…') : t('선택 완료')}
    </button>
  </section>;
}
