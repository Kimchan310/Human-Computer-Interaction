/**
 * 프로필 > 발행 주기 분석 (DESIGN.md 5-9).
 * 왼쪽 '다른 블로거': 표본 블로거 78명의 중앙값 (주별 · 월별 막대, publishSample.json)
 * 오른쪽 '나': 내 발행 주기를 중앙값과 비교한 도넛 2개 (GET /api/entry/publish-cycle, 최근 글 30개 기준).
 * 도넛은 화면에 보이면 0%에서 값까지 게이지가 차오르고, 가운데 숫자도 함께 올라간다.
 */
import { useEffect, useRef, useState } from 'react';
import { getPublishCycle, type PublishCycle as Cycle } from '../../features/entry/service';
import sample from './publishSample.json';
import styles from './PublishCycle.module.css';
import { t } from '../../i18n';

const fmt = (n: number) => n.toFixed(1);
const DURATION = 1100;
const easeOut = (x: number) => 1 - (1 - x) ** 3;

/** 화면에 처음 보일 때 0 → 1로 올라가는 진행값 (동작 줄이기 설정이면 바로 1) */
function useRiseOnView<T extends Element>(ready: boolean) {
  const ref = useRef<T>(null);
  const [p, setP] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!ready || !el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setP(1);
      return;
    }
    let raf = 0;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        io.disconnect();
        const start = performance.now();
        const tick = (now: number) => {
          const x = Math.min(1, (now - start) / DURATION);
          setP(easeOut(x));
          if (x < 1) raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      },
      { threshold: 0.4 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [ready]);
  return [ref, p] as const;
}

/** 'YYYY-MM-DD' → '5월 2일' (두 날짜의 해가 다르면 연도까지) */
function day(iso: string, withYear: boolean) {
  const [y, m, d] = iso.split('-').map(Number);
  return withYear ? t('{y}년 {m}월 {d}일', { y, m, d }) : t('{m}월 {d}일', { m, d });
}

export function PublishCycle() {
  const [data, setData] = useState<Cycle | null>(null);
  const [failed, setFailed] = useState(false);
  const load = () => {
    setFailed(false);
    setData(null);
    getPublishCycle()
      .then(setData)
      .catch(() => setFailed(true));
  };
  useEffect(load, []);

  const mine = data?.mine ?? null;
  const [ringsRef, p] = useRiseOnView<HTMLDivElement>(!!mine);
  const weekly = sample.medianWeekly;
  const monthly = sample.medianMonthly;
  const withYear = !!mine && mine.first.slice(0, 4) !== mine.last.slice(0, 4);

  return (
    <section className={styles.wrap} aria-labelledby="publish-title">
      <div className={styles.head}>
        <h2 id="publish-title" className={styles.title}>{t('발행 주기 분석')}</h2>
      </div>

      <div className={styles.grid}>
        <article className={styles.card}>
          <h3 className={styles.cardTitle}>{t('다른 블로거')}</h3>
          <p className={styles.cardSub}>{t('블로거 {n}명의 최근 글 {p}편씩을 모아 중간값을 냈어요.', { n: sample.bloggers, p: sample.postsPerBlogger })}</p>
          <div className={styles.panel}>
            <div className={styles.bars}>
              <Bar label={t('주별')} unit={t('편/주')} value={weekly} max={monthly} tone="soft" />
              <Bar label={t('월별')} unit={t('편/월')} value={monthly} max={monthly} tone="deep" />
            </div>
          </div>
        </article>

        <article className={styles.card}>
          <h3 className={styles.cardTitle}>{t('나')}</h3>
          <p className={styles.cardSub}>
            {mine
              ? t(mine.posts < sample.postsPerBlogger ? '아직 글이 {n}편이라 전부 넣었어요. {a}부터 {b}까지예요.' : '최근 글 {n}편을 넣었어요. {a}부터 {b}까지예요.', {
                  n: mine.posts,
                  a: day(mine.first, withYear),
                  b: day(mine.last, withYear),
                })
              : t('내 블로그의 최근 글 30편으로 계산해요.')}
          </p>
          <div className={styles.panel}>
            {mine ? (
              <div className={styles.rings} ref={ringsRef}>
                <Ring label={t('주별')} detail={t('주 {a}편 / {b}편', { a: fmt(mine.weekly), b: fmt(weekly) })} mine={mine.weekly} median={weekly} p={p} tone="soft" />
                <Ring label={t('월별')} detail={t('월 {a}편 / {b}편', { a: fmt(mine.monthly), b: fmt(monthly) })} mine={mine.monthly} median={monthly} p={p} tone="deep" />
              </div>
            ) : (
              <p className={styles.empty}>
                {failed || data?.reason === 'error'
                  ? t('블로그 글 목록을 읽지 못했어요. 잠시 후 다시 시도해 주세요.')
                  : data?.reason === 'no_blog'
                    ? t('블로그 ID로 들어오면 내 발행 주기를 볼 수 있어요.')
                    : data?.reason === 'few_posts'
                      ? t('공개 글이 2편보다 적어서 발행 주기를 계산하지 못했어요.')
                      : t('불러오는 중…')}
                {(failed || data?.reason === 'error') && (
                  <button type="button" className={styles.retry} onClick={load}>
                    {t('다시 시도')}
                  </button>
                )}
              </p>
            )}
          </div>
        </article>
      </div>
    </section>
  );
}

function Bar({ label, unit, value, max, tone }: { label: string; unit: string; value: number; max: number; tone: 'soft' | 'deep' }) {
  const h = Math.max(6, (value / max) * 100);
  return (
    <div className={styles.bar}>
      <div className={styles.barTrack}>
        <div className={tone === 'deep' ? styles.fillDeep : styles.fillSoft} style={{ height: `${h}%` }} />
        <span className={styles.barValue} style={{ bottom: `calc(${h}% + 6px)` }}>
          <small>{unit}</small>
          {fmt(value)}
        </span>
      </div>
      <span className={styles.barLabel}>{label}</span>
    </div>
  );
}

const R = 64;
const C = 2 * Math.PI * R;

/** 중앙값 대비 비율 도넛. 100%가 넘으면 원은 꽉 차고 숫자만 그대로 (예: 150%) */
function Ring({ label, detail, mine, median, p, tone }: { label: string; detail: string; mine: number; median: number; p: number; tone: 'soft' | 'deep' }) {
  const ratio = mine / median;
  const pct = Math.round(ratio * 100 * p);
  const filled = Math.min(1, ratio) * p;
  return (
    <figure className={styles.ring}>
      <svg viewBox="0 0 160 160" role="img" aria-label={t('{label}: 중앙값의 {pct}%', { label, pct: Math.round(ratio * 100) })}>
        <circle cx="80" cy="80" r={R} className={styles.ringTrack} />
        <circle
          cx="80"
          cy="80"
          r={R}
          className={tone === 'deep' ? styles.ringDeep : styles.ringSoft}
          strokeDasharray={C}
          strokeDashoffset={C * (1 - filled)}
          transform="rotate(-90 80 80)"
          style={{ opacity: filled > 0 ? 1 : 0 }}
        />
        <text x="80" y="80" textAnchor="middle" dominantBaseline="central" className={styles.ringText}>
          {pct}%
        </text>
      </svg>
      <figcaption>
        <b>{label}</b>
        <span>{detail}</span>
      </figcaption>
    </figure>
  );
}
