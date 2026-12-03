import { t } from '../../i18n';
import type { DefaultProfileCard } from './service';
import styles from './Entry.module.css';
export function ProfileCard({ profile, selected, onSelect }: {
  profile: DefaultProfileCard; selected: boolean; onSelect: () => void;
}) {
  const samples = profile.sample_sentences ?? [];
  return <button type="button" className={selected ? styles.selected : styles.option} aria-pressed={selected} onClick={onSelect}>
    <strong>{profile.name}</strong><span>{profile.description}</span>
    {samples.length > 0 && <span className={styles.sample} aria-label={t('예시 문장')}>
      {samples.map((s, i) => <span key={i}>{s}</span>)}
    </span>}
    {selected && <small>{t('선택됨')}</small>}
  </button>;
}
