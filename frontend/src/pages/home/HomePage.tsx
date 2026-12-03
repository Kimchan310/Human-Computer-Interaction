/**
 * 홈 (DESIGN.md 5장, 시안 HomeFinal.dc.html).
 * 첫 화면은 인사 두 줄과 알약 입력창만. 보내면 그 내용을 첫 답으로 새 글을 시작한다.
 * 아래 #insight는 분석 대시보드 (사이드바 "분석"으로도 온다).
 */
import { useEffect, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { useAuth } from '../../lib/auth';
import { Insight } from './Insight';
import ui from '../../components/ui.module.css';
import styles from './Home.module.css';
import { t } from '../../i18n';

export function HomePage() {
  const { user, guest } = useAuth();
  const navigate = useNavigate();
  const { hash } = useLocation();
  const [text, setText] = useState('');

  // 사이드바 "분석"(/#insight)을 누르면 대시보드로 스크롤
  useEffect(() => {
    if (hash !== '#insight') return;
    document.getElementById('insight')?.scrollIntoView({ behavior: 'smooth' });
  }, [hash]);

  const name = guest ? t('게스트') : user?.blog_name || user?.email.split('@')[0] || '';

  const start = (e: FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    navigate('/write/new?start=free', { state: { first: body } });
  };

  return (
    <main className={styles.main}>
      <section className={styles.hero}>
        <div aria-hidden="true" className={styles.blobA} />
        <div aria-hidden="true" className={styles.blobB} />
        <div className={styles.heroInner}>
          <h1 className={styles.h1}>
            {t('안녕하세요, {name}님', { name })}
            <br />
            {t('오늘은 무엇을 남길까요?')}
          </h1>
          <form className={`${ui.pillForm} ${styles.ask}`} onSubmit={start}>
            <label htmlFor="ask" className="sr-only">
              {t('경험 입력')}
            </label>
            <input
              id="ask"
              type="text"
              className={ui.pillInput}
              placeholder={t('다녀온 곳, 먹은 것, 느낀 점을 편하게 적어 주세요')}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <button type="submit" className={ui.pillSubmit} disabled={!text.trim()}>
              {t('쓰기 시작')}
            </button>
          </form>
        </div>
        <a
          href="#insight"
          className={styles.down}
          onClick={(e) => {
            e.preventDefault();
            navigate('/#insight');
            document.getElementById('insight')?.scrollIntoView({ behavior: 'smooth' });
          }}
        >
          {t('요즘 맛집 블로그 흐름 보기')}
          <Icon name="chevron" size={18} />
        </a>
      </section>

      <Insight data={null} />
    </main>
  );
}
