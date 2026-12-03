import { t } from '../../i18n';
import { useEffect, useRef, useState } from 'react';
import { getEntry, getDefaultProfiles, selectDefaultProfile, type DefaultProfileCard, type EntryState } from './service';
import { ProfileCard } from './ProfileCard';
import ui from '../../components/ui.module.css';
import styles from './Entry.module.css';
/**
 * heading=false면 제목을 숨긴다 (글 부족 안내가 이미 같은 말을 할 때).
 * onChange가 있으면 프로필의 [문체 바꾸기]: 고른 문체로 바꾸고 [취소]가 보인다.
 */
export function DefaultProfileSelector({ onComplete, heading = true, onChange, onCancel }: {
  onComplete?: (entry: EntryState) => void; heading?: boolean;
  onChange?: (id: string) => Promise<void>; onCancel?: () => void;
}) {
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
      if (onChange) { await onChange(selected); return; }
      const current = await getEntry();
      onComplete?.(current.entry.status === 'ready' ? current.entry : (await selectDefaultProfile(selected)).entry);
    }
    catch (e) { setError(e instanceof Error ? e.message : t('문체를 적용하지 못했어요.')); }
    finally { guard.current = false; setBusy(false); }
  };
  return <section aria-label={t('기본 문체 선택')} className={styles.selector}>
    {heading && <h2>{t('원하는 기본 문체를 선택해 주세요')}</h2>}
    {loading ? <p role="status" className={styles.selectorMsg}>{t('기본 문체를 불러오는 중이에요…')}</p> : <>
      {!profiles.length && <p role="status" className={styles.selectorMsg}>{t('아직 준비된 기본 문체 프로필이 없습니다. 나중에 다시 확인하거나 블로그 ID를 입력해 주세요.')}</p>}
      <div className={styles.grid}>{profiles.map(profile => <ProfileCard key={profile.id} profile={profile}
        selected={selected === profile.id} onSelect={() => setSelected(profile.id)} />)}</div>
    </>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
    <div className={styles.selectorBtns}>
    {onCancel && <button type="button" className={ui.btnDark} disabled={busy} onClick={onCancel}>{t('취소')}</button>}
    <button type="button" className={ui.btnDark} disabled={busy || loading || !profiles.some(p => p.id === selected)} onClick={() => void submit()}>
      {busy ? t('적용하는 중…') : onChange ? t('이 문체로 바꾸기') : t('선택 완료')}
    </button>
    </div>
  </section>;
}
