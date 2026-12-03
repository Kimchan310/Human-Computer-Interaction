/**
 * 홈 (DESIGN.md 5-2, 시안 HomeFinal.dc.html).
 * 첫 화면은 인사 두 줄과 알약 입력창만. 보내면 그 내용을 첫 답으로 새 글을 시작한다.
 * 아래 #insight는 분석 대시보드 (사이드바 "분석"으로도 온다).
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { useNickname } from '../../lib/nickname';
import { Insight } from './Insight';
import ui from '../../components/ui.module.css';
import styles from './Home.module.css';
import { t } from '../../i18n';

export function HomePage() {
  const navigate = useNavigate();
  const { hash, key } = useLocation();
  const [text, setText] = useState('');

  const mainRef = useRef<HTMLElement>(null);
  const heroRef = useRef<HTMLElement>(null);
  // 스크롤해서 바뀐 주소(#insight ↔ 없음)는 다시 스크롤하지 않는다 (사이드바 표시만 바꾼다)
  const fromScroll = useRef(false);

  // 휘리릭 도는 중이면 그동안(+ 끝난 뒤 잠깐, 트랙패드 관성) 휠은 먹는다
  const raf = useRef(0);
  const busyUntil = useRef(0);

  /** 휘리릭: 천천히 출발해서 빠르게 움직이다 부드럽게 멈춘다 */
  const glide = useCallback((to: number) => {
    const el = mainRef.current;
    if (!el) return;
    cancelAnimationFrame(raf.current);
    const from = el.scrollTop;
    const dist = to - from;
    if (Math.abs(dist) < 2) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.scrollTop = to;
      return;
    }
    const ms = Math.min(1100, 500 + Math.abs(dist) * 0.5);
    busyUntil.current = performance.now() + ms + 450;
    const t0 = performance.now();
    const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / ms);
      el.scrollTop = from + dist * ease(p);
      if (p < 1) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  }, []);

  /** 대시보드 맨 위 위치 (main 스크롤 기준) */
  const insightTop = useCallback(() => {
    const main = mainRef.current;
    const target = document.getElementById('insight');
    if (!main || !target) return 0;
    return main.scrollTop + target.getBoundingClientRect().top - main.getBoundingClientRect().top;
  }, []);

  /** 대시보드로 휘리릭 (박스는 화면에 들어오면 차례로 떠오른다) */
  const goInsight = useCallback(() => glide(insightTop()), [glide, insightTop]);

  /** 첫 화면으로 휘리릭: 대시보드 박스가 아래로 가라앉으며 사라진다 (다음에 내려오면 다시 떠오른다) */
  const goHome = useCallback(() => {
    const insight = document.getElementById('insight');
    if (insight) {
      // 올라가는 동안 지나치는 박스가 다시 떠오르지 않게 잠깐 막는다
      insight.dataset.leaving = '1';
      window.setTimeout(() => delete insight.dataset.leaving, 1300);
      insight.querySelectorAll<HTMLElement>('[data-reveal]').forEach((el) => (el.dataset.reveal = ''));
    }
    glide(0);
  }, [glide]);

  // 사이드바 "분석"(/#insight) · "홈"(/)을 누르면 그 자리로 휘리릭. 이미 같은 주소여도 누를 때마다 (location.key)
  useEffect(() => {
    if (fromScroll.current) {
      fromScroll.current = false;
      return;
    }
    if (hash === '#insight') goInsight();
    else if (hash === '') goHome();
  }, [hash, key, goInsight, goHome]);

  // 첫 화면 ↔ 대시보드 경계에서는 휠 · 키보드로 조금만 움직여도 항상 휘리릭으로 넘어간다 (대시보드 안에서는 보통 스크롤)
  useEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    const move = (down: boolean): boolean => {
      if (performance.now() < busyUntil.current) return true; // 넘어가는 중: 먹기만
      const top = insightTop();
      const y = main.scrollTop;
      if (down && y < top - 2) return goInsight(), true;
      if (!down && y > 0 && y <= top + 2) return goHome(), true;
      return false;
    };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaY) < Math.abs(e.deltaX) || e.deltaY === 0) return;
      if (move(e.deltaY > 0)) e.preventDefault();
    };
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest('input, textarea, select, [contenteditable="true"]')) return;
      const down = ['ArrowDown', 'PageDown', ' '].includes(e.key) && !(e.key === ' ' && e.shiftKey);
      const up = ['ArrowUp', 'PageUp'].includes(e.key) || (e.key === ' ' && e.shiftKey);
      if ((down || up) && move(down)) e.preventDefault();
    };
    main.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKey);
    return () => {
      main.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKey);
      cancelAnimationFrame(raf.current);
    };
  }, [insightTop, goInsight, goHome]);

  // 스크롤 위치에 맞춰 사이드바 표시(홈 ↔ 분석)를 바꾼다: 첫 화면이 절반 넘게 보이면 홈
  useEffect(() => {
    const hero = heroRef.current;
    if (!hero) return;
    const io = new IntersectionObserver(
      ([e]) => {
        const want = e.intersectionRatio >= 0.5 ? '' : '#insight';
        if (window.location.hash === want) return;
        fromScroll.current = true;
        navigate(`/${want}`, { replace: true, preventScrollReset: true });
      },
      { root: mainRef.current, threshold: [0.5] },
    );
    io.observe(hero);
    return () => io.disconnect();
  }, [navigate]);

  const { nickname: name } = useNickname();

  const start = (e: FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    navigate('/write/new?start=free', { state: { first: body } });
  };

  return (
    <main className={styles.main} ref={mainRef}>
      <section className={styles.hero} ref={heroRef}>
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
          aria-label={t('분석 대시보드로 내려가기')}
          onClick={(e) => {
            e.preventDefault();
            navigate('/#insight');
          }}
        >
          <Icon name="chevron" size={22} strokeWidth={2.2} />
        </a>
      </section>

      <Insight />
    </main>
  );
}
