/**
 * 공통 사이드바 (design/blow/DESIGN.md 4장, 시안 Sidebar.dc.html).
 * 기본은 접힘(아이콘만 72px), 맨 위 버튼으로 펼침(240px: 이름 + 쓰다 만 글 3개 + 언어·로그아웃).
 * 펼침 상태는 브라우저에 저장하고, 글쓰기 대화(/write/:id)에서는 늘 접는다. 좁은 화면에서는 하단 탭바.
 */
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { listSessions } from '../api/sessions';
import type { SessionSummary } from '../api/types';
import { t, useLang } from '../i18n';
import { useAuth } from '../lib/auth';
import { doneIds } from '../lib/postMeta';
import { readJSON, writeJSON } from '../lib/storage';
import { Icon } from './Icon';
import styles from './Sidebar.module.css';

type Item = { id: string; label: string; to: string; icon: Parameters<typeof Icon>[0]['name'] };
const ITEMS: Item[] = [
  { id: 'home', label: '홈', to: '/', icon: 'home' },
  { id: 'profile', label: '프로필', to: '/profile', icon: 'person' },
  { id: 'memo', label: '메모', to: '/memo', icon: 'memo' },
  { id: 'write', label: '글쓰기', to: '/write', icon: 'write' },
  { id: 'insight', label: '분석', to: '/#insight', icon: 'insight' },
];

function activeId(pathname: string, hash: string): string {
  if (pathname === '/') return hash === '#insight' ? 'insight' : 'home';
  if (pathname.startsWith('/profile')) return 'profile';
  if (pathname.startsWith('/memo')) return 'memo';
  // 내 글(/posts)도 글쓰기 메뉴로 본다
  if (pathname.startsWith('/write') || pathname.startsWith('/posts')) return 'write';
  return '';
}

export function Sidebar() {
  const { pathname, hash } = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const [lang, setLang] = useLang();
  const inSession = /^\/write\/(?!new$)[^/]+$/.test(pathname);
  const [saved, setSaved] = useState(() => readJSON<boolean>('sidebarOpen', false));
  const [openHere, setOpenHere] = useState(false); // 글쓰기 대화에서 잠깐 펼친 경우 (저장하지 않음)
  const open = inSession ? openHere : saved;
  const active = activeId(pathname, hash);

  useEffect(() => setOpenHere(false), [pathname]);

  const toggle = () => {
    if (inSession) return setOpenHere(!openHere);
    setSaved(!saved);
    writeJSON('sidebarOpen', !saved);
  };

  // 쓰다 만 글 최근 3개 (펼쳤을 때만 불러온다)
  const [drafts, setDrafts] = useState<SessionSummary[]>([]);
  const userKey = String(user?.id ?? '');
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const done = new Set(doneIds(userKey));
    listSessions()
      .then((r) => alive && setDrafts(r.sessions.filter((s) => s.title && !done.has(s.id)).slice(0, 3)))
      .catch(() => alive && setDrafts([]));
    return () => {
      alive = false;
    };
  }, [open, pathname, userKey]);

  return (
    <nav aria-label={t('주요 메뉴')} className={open ? styles.navOpen : styles.nav}>
      <div className={styles.top}>
        {open && (
          <Link to="/" className={styles.logo}>
            blow
          </Link>
        )}
        <button type="button" className={styles.toggle} onClick={toggle} aria-expanded={open} aria-label={open ? t('메뉴 접기') : t('메뉴 펼치기')}>
          <Icon name="panel" size={20} strokeWidth={1.8} />
        </button>
      </div>

      <div className={styles.items}>
        {ITEMS.map((it) => (
          <Link
            key={it.id}
            to={it.to}
            title={t(it.label)}
            aria-label={t(it.label)}
            aria-current={active === it.id ? 'page' : undefined}
            className={active === it.id ? styles.itemOn : styles.item}
          >
            <Icon name={it.icon} size={22} strokeWidth={1.8} />
            <span className={styles.label}>{t(it.label)}</span>
          </Link>
        ))}
      </div>

      {open && (
        <>
          <div className={styles.drafts}>
            <Link to="/posts" className={styles.draftsHead}>
              {t('쓰다 만 글')}
              <span>{t('내 글 전체')}</span>
            </Link>
            {drafts.map((d) => (
              <Link key={d.id} to={`/write/${d.id}`} className={styles.draft}>
                {d.title}
              </Link>
            ))}
          </div>

          <div className={styles.bottom}>
            <button type="button" className={styles.lang} onClick={() => setLang(lang === 'ko' ? 'en' : 'ko')} aria-label={t('언어 바꾸기')}>
              <span className={lang === 'ko' ? styles.langOn : undefined}>한국어</span>
              <span aria-hidden="true">|</span>
              <span className={lang === 'en' ? styles.langOn : undefined}>English</span>
            </button>
            <button
              type="button"
              className={styles.logout}
              onClick={async () => {
                await logout();
                navigate('/login', { replace: true });
              }}
            >
              {t('로그아웃')}
            </button>
          </div>
        </>
      )}
    </nav>
  );
}
