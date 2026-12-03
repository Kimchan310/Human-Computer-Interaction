/** 프로필 맨 아래 세션 안내. 계정·비밀번호 대신 현재 탭의 작업 세션으로 쓴다. */
import { t } from '../../i18n';
import styles from './Profile.module.css';

export function AccountSection() {
  return (
    <section aria-label={t('세션')} className={styles.account}>
      <p className={styles.accountNote}>
        {t('작업 기록은 블로그 ID에 연결됩니다. 세션을 종료해도 같은 블로그 ID로 다시 들어오면 이어서 볼 수 있습니다.')}
      </p>
    </section>
  );
}
