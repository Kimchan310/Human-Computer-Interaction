import { t } from '../../i18n';
import type { DefaultProfileCard } from './service';
import styles from './Entry.module.css';
export function ProfileCard({ profile, selected, onSelect }: {
  profile: DefaultProfileCard; selected: boolean; onSelect: () => void;
}) {
  return <button type="button" className={selected ? styles.selected : styles.option} aria-pressed={selected} onClick={onSelect}>
    <strong>{profile.name}</strong><span>{profile.description}</span>{selected && <small>{t('선택됨')}</small>}
  </button>;
}
