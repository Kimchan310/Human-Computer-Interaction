import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { t, useLang } from '../i18n';
import { Icon } from './Icon';
import styles from './TopBar.module.css';

const TABS = [
  { to: '/', label: '홈', match: (p: string) => p === '/' },
  { to: '/write', label: '글쓰기', match: (p: string) => p.startsWith('/write') },
  { to: '/memo', label: '경험 메모', match: (p: string) => p.startsWith('/memo') },
  // 3-1 완성 화면(/posts/:id)에서도 "내 글"로 표시한다 (SPEC 5-6)
  { to: '/posts', label: '내 글', match: (p: string) => p.startsWith('/posts') },
  { to: '/insight', label: '인사이트', match: (p: string) => p.startsWith('/insight') },
];

export function TopBar() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { logout } = useAuth();
  const [lang, setLang] = useLang();
  const toggleLang = () => setLang(lang === 'ko' ? 'en' : 'ko');

  return (
    <header className={styles.bar}>
      <Link to="/" className={styles.logo}>
        <span className={styles.logoMark}>
          <Icon name="logo" size={22} strokeWidth={1.44} />
        </span>
        <span className={styles.logoEn}>MATBO</span>
        <span className={styles.logoKo}>맛보</span>
      </Link>

      <nav aria-label={t('주 메뉴')} className={styles.nav}>
        {TABS.map((tab) => {
          const active = tab.match(pathname);
          return (
            <NavLink key={tab.to} to={tab.to} aria-current={active ? 'page' : undefined} className={active ? styles.tabOn : styles.tab}>
              {t(tab.label)}
            </NavLink>
          );
        })}
      </nav>

      <div className={styles.right}>
        <Link to="/profile" className={styles.profile}>
          <span className={styles.avatar}>
            <Icon name="person" size={15} />
          </span>
          {t('프로필')}
        </Link>
        <span aria-hidden="true" className={styles.sep} />
        <button type="button" className={styles.lang} onClick={toggleLang} aria-label={t('언어 바꾸기')}>
          <span className={lang === 'ko' ? styles.langOn : undefined}>한국어</span> |{' '}
          <span className={lang === 'en' ? styles.langOn : undefined}>English</span>
        </button>
        <button
          type="button"
          className={styles.logout}
          onClick={async () => {
            await logout().catch(() => {});
            navigate('/login', { replace: true });
          }}
        >
          {t('세션 종료')}
        </button>
      </div>
    </header>
  );
}
