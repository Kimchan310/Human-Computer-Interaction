/**
 * 홈 아래 분석 대시보드 (#insight, 사이드바 "분석"으로도 온다).
 * 데이터는 분석 팀 결과(저장소 루트 zip)를 scripts/build_insight_data.py로 모은 insightData.json (집계 숫자만).
 * 1. 유형 분석: 음식 글이 어디서(장소) · 무엇을(음식) 다뤘는지 도넛 2개
 * 2. 키워드 분석: 트렌드 키워드를 골라 블로그 언급 비율과 검색 지수를 한 그래프에 (각각 최고 = 100으로 맞춰 모양 비교)
 * 3. 생명주기: 쇼핑 관심도가 정점의 20% 이상이던 기간을 키워드마다 막대로
 */
import { useEffect, useMemo, useRef, useState, } from 'react';
import raw from './insightData.json';
import styles from './Insight.module.css';
import { t } from '../../i18n';

type Count = { name: string; count: number };
type Keyword = {
  name: string;
  recommended: boolean;
  blogPosts: number;
  definition: string;
  blog: (number | null)[];
  bloggers: (number | null)[];
  search: (number | null)[];
  partial: boolean[];
};
type Life = { name: string; start: string; peak: string; end: string; weeks: number; ongoing: boolean; leftCut: boolean };
type Data = {
  types: { posts: number; bloggers: number; where: Count[]; what: Count[] };
  periods: { blog: string; search: string };
  months: string[];
  keywords: Keyword[];
  lifecycle: {
    items: Life[];
    range: [string, string];
    finished: { n: number; avg: number; longest: [string, number]; shortest: [string, number] };
    ongoing: number;
    leftCut: number;
  };
};
const data = raw as unknown as Data;

/** '2026-03' → '26.03' */
const ym = (m: string) => `${m.slice(2, 4)}.${m.slice(5, 7)}`;
const fmt = (n: number, d = 1) => (Number.isInteger(n) ? String(n) : n.toFixed(d));

export function Insight() {
  const [keyword, setKeyword] = useState(data.keywords[0]?.name ?? '');
  const pickKeyword = (name: string) => {
    setKeyword(name);
    document.getElementById('insight-keyword')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  // 내려오면 박스가 차례로 떠오른다 (data-reveal → "on"). 홈으로 올라가며 지운 뒤 다시 내려오면 또 떠오르도록 계속 지켜본다
  const rootRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const items = rootRef.current?.querySelectorAll<HTMLElement>('[data-reveal]') ?? [];
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting || rootRef.current?.dataset.leaving) continue;
          (e.target as HTMLElement).dataset.reveal = 'on';
        }
      },
      { threshold: 0.12 },
    );
    items.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
  return (
    <section id="insight" aria-label={t('분석')} className={styles.insight} ref={rootRef}>
      <div className={styles.inner}>
        <header className={styles.head} data-reveal="">
          <h2 className={styles.title}>{t('분석 대시보드')}</h2>
          <p className={styles.sub}>{t('네이버 푸드 블로그 글과 검색·쇼핑 데이터로 본 요즘 음식 글 흐름이에요.')}</p>
        </header>
        <Types />
        <KeywordTrend name={keyword} onPick={setKeyword} />
        <Lifecycle onPick={pickKeyword} />
      </div>
    </section>
  );
}

/* ================================================================ 1. 유형 분석 */
/** 도넛 조각 색: 큰 비율 순서대로 --chart-1 ~ 5, "그 외"는 늘 --chart-other (global.css) */
const CHART_COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)'];
const colorOf = (name: string, i: number) => (name === '그 외' ? 'var(--chart-other)' : CHART_COLORS[i % CHART_COLORS.length]);
const UNCLEAR = '불명확';
const OTHERS = '그 외';

function Types() {
  const { where, what } = data.types;
  return (
    <article className={styles.box} data-reveal="">
      <div className={styles.boxHead}>
        <h3 className={styles.boxTitle}>{t('유형 분석')}</h3>
      </div>
      <div className={styles.typeGrid}>
        <DonutCard title={t('어디서 먹었나')} rows={where} />
        <DonutCard title={t('무엇을 먹었나')} rows={what} />
      </div>
    </article>
  );
}

/** 큰 항목 5개 + 나머지는 '그 외'. '그 외'에 마우스를 올리면 카드 위에 패널이 떠서 안에 든 항목을 같은 도넛으로 보여 준다. '불명확'은 비율에서 뺀다. */
function DonutCard({ title, rows }: { title: string; rows: Count[] }) {
  const known = rows.filter((r) => r.name !== UNCLEAR);
  const total = known.reduce((a, r) => a + r.count, 0) || 1;
  const top = known.slice(0, 5);
  const rest = known.slice(5);
  const restSum = rest.reduce((a, r) => a + r.count, 0);
  const slices = rest.length ? [...top, { name: OTHERS, count: restSum }] : top;
  const [open, setOpen] = useState(false);
  const pct = (n: number) => `${fmt(Math.round((n / total) * 1000) / 10)}%`;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <section className={styles.donutCard} onMouseLeave={() => setOpen(false)}>
      <h4 className={styles.cardTitle}>{title}</h4>
      <Donut
        slices={slices}
        pctOf={pct}
        ariaLabel={t('{title} 비율', { title })}
        isOpenable={(name) => name === OTHERS && rest.length > 0}
        onOpen={() => setOpen(true)}
      />
      {open && (
        // 패널 도넛: '그 외' 안에서의 크기로 그리고, 비율은 전체 기준으로 적는다 (본 도넛과 같은 숫자). 패널 밖으로 나가면 닫힌다
        <div className={styles.othersPanel} role="region" aria-label={t('{title} 그 외 비율', { title })} onMouseLeave={() => setOpen(false)}>
          <Donut slices={rest} pctOf={pct} ariaLabel={t('{title} 그 외 비율', { title })} />
        </div>
      )}
    </section>
  );
}

type DonutProps = {
  slices: Count[];
  pctOf: (count: number) => string;
  ariaLabel: string;
  /** 마우스를 올리면(또는 누르거나 키보드로 고르면) 더 볼 수 있는 조각 ('그 외') */
  isOpenable?: (name: string) => boolean;
  onOpen?: () => void;
};

/** 모서리를 살짝 둥글린 도넛 + 선으로 빼낸 라벨 (이름 · 비율). 조각이나 라벨에 마우스를 올리면 그 조각만 또렷해진다 */
function Donut({ slices, pctOf, ariaLabel, isOpenable = () => false, onOpen }: DonutProps) {
  const [hover, setHover] = useState<string | null>(null);
  const sum = slices.reduce((a, s) => a + s.count, 0) || 1;
  const CX = 250;
  const CY = 150;
  const RI = 50; // 안쪽 반지름
  const RO = 90; // 바깥 반지름
  const at = (rad: number, a: number) => [CX + rad * Math.cos(a), CY + rad * Math.sin(a)] as const;
  const P = (rad: number, a: number) => at(rad, a).map((v) => v.toFixed(2)).join(' ');
  /** 모서리 반지름 cr인 고리 조각 (각 모서리는 원래 꼭짓점을 조절점으로 한 곡선) */
  const sector = (b: number, e: number) => {
    const ang = e - b;
    const cr = Math.max(0, Math.min(7, (ang * RI) / 2 - 0.5, (RO - RI) / 2));
    const big = ang > Math.PI ? 1 : 0;
    const ob = cr / RO;
    const ib = cr / RI;
    return [
      `M${P(RO - cr, b)}`,
      `Q${P(RO, b)} ${P(RO, b + ob)}`,
      `A${RO} ${RO} 0 ${big} 1 ${P(RO, e - ob)}`,
      `Q${P(RO, e)} ${P(RO - cr, e)}`,
      `L${P(RI + cr, e)}`,
      `Q${P(RI, e)} ${P(RI, e - ib)}`,
      `A${RI} ${RI} 0 ${big} 0 ${P(RI, b + ib)}`,
      `Q${P(RI, b)} ${P(RI + cr, b)}`,
      'Z',
    ].join(' ');
  };
  let a0 = -Math.PI / 2;
  const arcs = slices.map((s, i) => {
    const ang = (s.count / sum) * Math.PI * 2;
    const a1 = a0 + ang;
    const mid = (a0 + a1) / 2;
    const d = sector(a0, ang >= Math.PI * 2 - 0.001 ? a1 - 0.001 : a1);
    a0 = a1;
    return { s, d, mid, tone: colorOf(s.name, i) };
  });
  const label = (name: string) => (name === OTHERS ? t(OTHERS) : name);

  // 라벨: 조각 가운데에서 선을 밖으로 빼고, 꺾어서 옆으로 이름 · 비율. 같은 쪽 라벨끼리는 겹치지 않게 민다
  const GAP = 32;
  const placed = arcs.map((a) => {
    const right = Math.cos(a.mid) >= 0;
    const [x1, y1] = at(RO + 3, a.mid);
    const [x2, y2] = at(RO + 16, a.mid);
    return { ...a, right, x1, y1, x2, y: y2 };
  });
  for (const side of [true, false]) {
    const xs = placed.filter((p) => p.right === side).sort((p, q) => p.y - q.y);
    for (let k = 1; k < xs.length; k++) xs[k].y = Math.max(xs[k].y, xs[k - 1].y + GAP);
    const over = xs.length ? xs[xs.length - 1].y - (CY + 130) : 0;
    if (over > 0) xs.forEach((p) => (p.y -= over));
    for (let k = xs.length - 2; k >= 0; k--) xs[k].y = Math.min(xs[k].y, xs[k + 1].y - GAP);
  }
  const press = (name: string) => isOpenable(name) && onOpen?.();

  return (
    <svg viewBox="0 0 500 300" className={styles.donut} role="img" aria-label={ariaLabel} onMouseLeave={() => setHover(null)}>
      {placed.map(({ s, d, tone, mid }) => (
        <path
          key={s.name}
          d={d}
          className={isOpenable(s.name) ? `${styles.arc} ${styles.arcOpen}` : styles.arc}
          style={{
            fill: tone, // CSS 변수는 style로 넣어야 svg에서 읽힌다
            opacity: hover && hover !== s.name ? 0.35 : 1,
            transform: hover === s.name ? `translate(${(5 * Math.cos(mid)).toFixed(1)}px, ${(5 * Math.sin(mid)).toFixed(1)}px)` : 'none',
          }}
          onMouseEnter={() => (setHover(s.name), press(s.name))}
          onClick={() => press(s.name)}
        />
      ))}
      {placed.map((p) => {
        const lx = p.right ? CX + RO + 34 : CX - RO - 34;
        const on = hover === p.s.name;
        const openable = isOpenable(p.s.name);
        return (
          <g
            key={`l-${p.s.name}`}
            className={openable ? `${styles.callout} ${styles.calloutOpen}` : styles.callout}
            style={{ opacity: hover && !on ? 0.4 : 1 }}
            onMouseEnter={() => (setHover(p.s.name), press(p.s.name))}
            onClick={() => press(p.s.name)}
            onFocus={() => press(p.s.name)}
            role={openable ? 'button' : undefined}
            tabIndex={openable ? 0 : undefined}
            aria-label={openable ? t('{name} 자세히 보기', { name: label(p.s.name) }) : undefined}
            onKeyDown={(e) => openable && (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), press(p.s.name))}
          >
            <polyline points={`${p.x1},${p.y1} ${p.x2},${p.y} ${lx + (p.right ? -4 : 4)},${p.y}`} className={styles.leader} />
            <text x={lx} y={p.y - 2} textAnchor={p.right ? 'start' : 'end'} className={on ? styles.calloutNameOn : styles.calloutName}>
              {label(p.s.name)}
            </text>
            <text x={lx} y={p.y + 14} textAnchor={p.right ? 'start' : 'end'} className={styles.calloutPct}>
              {pctOf(p.s.count)}
            </text>
          </g>
        );
      })}
      {hover && (
        <text x={CX} y={CY + 5} textAnchor="middle" className={styles.donutName}>
          {label(hover)}
        </text>
      )}
    </svg>
  );
}

/* ================================================================ 2. 키워드 분석 */
const CW = 720;
const CH = 260;
const L = 36;
const Rr = 16;
const TOP = 16;
const BOT = 222;

function KeywordTrend({ name, onPick }: { name: string; onPick: (name: string) => void }) {
  const k = data.keywords.find((x) => x.name === name) ?? data.keywords[0];
  const months = data.months;
  const [hover, setHover] = useState<number | null>(null);

  const stats = useMemo(() => {
    const best = (xs: (number | null)[]) => {
      let at = -1;
      xs.forEach((v, i) => {
        if (v != null && (at < 0 || v > (xs[at] as number))) at = i;
      });
      return at;
    };
    const b = best(k.blog);
    const p = best(k.bloggers);
    const s = best(k.search);
    return { b, p, s, stage: stageOf(k.search, k.partial) };
  }, [k]);

  if (!k) return null;
  const n = months.length;
  const X = (i: number) => L + (i * (CW - L - Rr)) / (n - 1);
  const norm = (xs: (number | null)[]) => {
    const max = Math.max(...xs.filter((v): v is number => v != null), 0);
    return xs.map((v) => (v == null || max === 0 ? null : (v / max) * 100));
  };
  const blogN = norm(k.blog);
  const searchN = norm(k.search);
  const Y = (v: number) => BOT - (v / 100) * (BOT - TOP);
  const path = (xs: (number | null)[]) => {
    let d = '';
    let pen = false;
    xs.forEach((v, i) => {
      if (v == null) return void (pen = false);
      d += `${pen ? ' L' : ' M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };

  return (
    <article className={styles.box} id="insight-keyword" data-reveal="">
      <div className={styles.boxHead}>
        <h3 className={styles.boxTitle}>{t('키워드 분석')}</h3>
      </div>

      <div role="group" aria-label={t('키워드 선택')} className={styles.chips}>
        {data.keywords.map((x) => (
          <button
            key={x.name}
            type="button"
            aria-pressed={x.name === k.name}
            className={[styles.chip, x.name === k.name ? styles.chipOn : '', x.recommended ? '' : styles.chipThin].join(' ')}
            title={x.recommended ? t('추세를 읽을 만큼 언급이 많아요') : t('언급이 적어서 추세는 참고만 해 주세요')}
            onClick={() => onPick(x.name)}
          >
            {x.name}
          </button>
        ))}
      </div>
      <p className={styles.chipNote}>
        {t('진한 칩은 언급 블로거가 많아 추세를 읽을 만한 키워드, 연한 칩은 데이터가 적은 키워드예요.')}
      </p>

      <div className={styles.stats}>
        <Stat label={t('블로그 언급 비율 최고')} value={stats.b >= 0 ? `${fmt(k.blog[stats.b] as number, 2)}%` : '—'} meta={stats.b >= 0 ? ym(months[stats.b]) : ''} />
        <Stat
          label={t('언급 블로거 최다')}
          value={stats.p >= 0 ? t('{n}명', { n: k.bloggers[stats.p] as number }) : '—'}
          meta={stats.p >= 0 ? `${ym(months[stats.p])} · ${t('전체 언급 글 {n}편', { n: k.blogPosts })}` : ''}
        />
        <Stat label={t('검색 지수 최고 (월평균)')} value={stats.s >= 0 ? fmt(k.search[stats.s] as number) : '—'} meta={stats.s >= 0 ? ym(months[stats.s]) : ''} />
        <Stat label={t('지금 단계')} value={t(stats.stage.label)} meta={t(stats.stage.why)} badge />
      </div>

      <div className={styles.chartWrap} onMouseLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${CW} ${CH}`} className={styles.chart} role="img" aria-label={t('{k} 월별 블로그 언급 비율과 검색 지수', { k: k.name })}>
          {[0, 25, 50, 75, 100].map((v) => (
            <g key={v}>
              <line x1={L} x2={CW - Rr} y1={Y(v)} y2={Y(v)} className={v === 0 ? styles.axis : styles.grid} />
              <text x={L - 8} y={Y(v) + 4} textAnchor="end" className={styles.tick}>
                {v}
              </text>
            </g>
          ))}
          {hover != null && <line x1={X(hover)} x2={X(hover)} y1={TOP} y2={BOT} className={styles.guide} />}
          <path d={path(searchN)} className={styles.searchLine} />
          <path d={path(blogN)} className={styles.blogLine} />
          {searchN.map((v, i) => (v == null ? null : <circle key={`s${i}`} cx={X(i)} cy={Y(v)} r={hover === i ? 5 : 3} className={styles.searchPt} />))}
          {blogN.map((v, i) => (v == null ? null : <circle key={`b${i}`} cx={X(i)} cy={Y(v)} r={hover === i ? 5 : 3.2} className={styles.blogPt} />))}
          {months.map((m, i) => (
            <text key={m} x={X(i)} y={BOT + 22} textAnchor="middle" className={styles.tick}>
              {ym(m)}
              {k.partial[i] ? '*' : ''}
            </text>
          ))}
          {months.map((m, i) => (
            <rect
              key={`h${m}`}
              x={X(i) - (CW - L - Rr) / (n - 1) / 2}
              y={TOP}
              width={(CW - L - Rr) / (n - 1)}
              height={BOT - TOP}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
            />
          ))}
        </svg>
        {hover != null && (
          <div className={styles.tip} style={{ left: `${(X(hover) / CW) * 100}%` }}>
            <b>{ym(months[hover])}</b>
            <span>
              <i className={styles.keyBlog} />
              {t('블로그 언급')} {k.blog[hover] == null ? t('데이터 없음') : `${fmt(k.blog[hover] as number, 2)}% · ${t('{n}명', { n: k.bloggers[hover] ?? 0 })}`}
            </span>
            <span>
              <i className={styles.keySearch} />
              {t('검색 지수')} {k.search[hover] == null ? t('데이터 없음') : fmt(k.search[hover] as number, 2)}
            </span>
          </div>
        )}
      </div>
      <div className={styles.legendLine}>
        <span>
          <i className={styles.keyBlog} />
          {t('블로그 언급 비율')}
        </span>
        <span>
          <i className={styles.keySearch} />
          {t('네이버 검색 지수')}
        </span>
      </div>
      <p className={styles.foot}>
        {t('두 값을 각각 최고 = 100으로 맞춰 모양만 비교해요. 블로그 언급 비율 = 그달 음식 글 중 이 키워드를 쓴 글의 비율.')}
        {k.partial.some(Boolean) && ` ${t('* 표시 달은 아직 다 모으지 못한 달이에요.')}`}
      </p>
    </article>
  );
}

/** 지금 단계: 검색 지수로 단순하게 정한다 (마지막으로 다 모은 달 기준) */
function stageOf(search: (number | null)[], partial: boolean[]): { label: string; why: string } {
  let last = search.length - 1;
  while (last > 0 && (partial[last] || search[last] == null)) last--;
  const vals = search.slice(0, last + 1).filter((v): v is number => v != null);
  const peak = Math.max(...vals, 0);
  const now = search[last] ?? 0;
  const prev = search[last - 1] ?? 0;
  if (peak === 0) return { label: '판단 어려움', why: '검색 데이터가 없어요' };
  const r = now / peak;
  if (r >= 0.8) return { label: '정점', why: '검색이 가장 많을 때와 비슷해요' };
  if (now > prev * 1.2 && r >= 0.2) return { label: '상승', why: '지난달보다 검색이 늘었어요' };
  if (r < 0.1) return { label: '잠잠', why: '검색이 정점의 10%도 안 돼요' };
  return { label: '하락', why: '정점보다 검색이 줄었어요' };
}

function Stat({ label, value, meta, badge }: { label: string; value: string; meta: string; badge?: boolean }) {
  return (
    <div className={styles.stat}>
      <span className={styles.statLabel}>{label}</span>
      <span className={badge ? styles.statBadge : styles.statValue}>{value}</span>
      <span className={styles.statMeta}>{meta}</span>
    </div>
  );
}

/* ================================================================ 3. 생명주기 */
function Lifecycle({ onPick }: { onPick: (name: string) => void }) {
  const { items, range, finished, ongoing, leftCut } = data.lifecycle;
  const t0 = Date.parse(range[0]);
  const t1 = Date.parse(range[1]);
  const at = (d: string) => ((Date.parse(d) - t0) / (t1 - t0)) * 100;
  const known = new Set(data.keywords.map((k) => k.name));
  // 눈금: 두 달마다 1일
  const ticks: string[] = [];
  for (let d = new Date(t0); d.getTime() <= t1; d = new Date(d.getFullYear(), d.getMonth() + 2, 1)) {
    const first = new Date(d.getFullYear(), d.getMonth() + (d.getDate() > 1 ? 1 : 0), 1);
    if (first.getTime() <= t1) ticks.push(`${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, '0')}-01`);
  }

  return (
    <article className={styles.box} data-reveal="">
      <div className={styles.boxHead}>
        <h3 className={styles.boxTitle}>{t('생명주기')}</h3>
        <p className={styles.boxSub}>{t('네이버 쇼핑 관심도가 정점의 20% 이상이던 기간 · 주 단위')}</p>
      </div>

      <div className={styles.stats}>
        <Stat label={t('평균 유행 기간 (끝난 키워드)')} value={t('{n}주', { n: fmt(finished.avg) })} meta={t('끝난 키워드 {n}개 기준', { n: finished.n })} />
        <Stat label={t('가장 길었던 유행')} value={t('{n}주', { n: finished.longest[1] })} meta={finished.longest[0]} />
        <Stat label={t('가장 짧았던 유행')} value={t('{n}주', { n: finished.shortest[1] })} meta={finished.shortest[0]} />
        <Stat label={t('아직 유행 중')} value={t('{n}개', { n: ongoing })} meta={t('데이터 끝까지 이어진 키워드')} />
      </div>

      <div className={styles.timeline}>
        <div className={styles.tlAxis} aria-hidden="true">
          {ticks.map((d) => (
            <span key={d} style={{ left: `${at(d)}%` }}>
              {ym(d)}
            </span>
          ))}
        </div>
        {items.map((x) => {
          const left = Math.max(0, at(x.start));
          const width = Math.max(1.2, at(x.end) - left);
          const tip = `${x.name} · ${t('시작 {a} · 정점 {b} · 끝 {c}', { a: x.start, b: x.peak, c: x.end })}`;
          return (
            <div key={x.name} className={styles.tlRow}>
              {known.has(x.name) ? (
                <button type="button" className={styles.tlNameBtn} onClick={() => onPick(x.name)} title={t('키워드 분석에서 보기')}>
                  {x.name}
                </button>
              ) : (
                <span className={styles.tlName}>{x.name}</span>
              )}
              <div className={styles.tlTrack}>
                {ticks.map((d) => (
                  <span key={d} className={styles.tlGrid} style={{ left: `${at(d)}%` }} aria-hidden="true" />
                ))}
                <span
                  className={[styles.tlBar, x.ongoing ? styles.tlOngoing : '', x.leftCut ? styles.tlCut : ''].join(' ')}
                  style={{ left: `${left}%`, width: `${width}%` }}
                  title={tip}
                >
                  <span className={styles.tlPeak} style={{ left: `${((at(x.peak) - left) / width) * 100}%` }} aria-hidden="true" />
                </span>
                <span className={styles.tlLabel} style={x.ongoing ? { right: 0 } : { left: `calc(${left + width}% + 8px)` }}>
                  {x.ongoing ? t('진행 중 · {n}주 이상', { n: x.weeks }) : t('{n}주', { n: x.weeks })}
                </span>
              </div>
            </div>
          );
        })}
      </div>
      <div className={styles.legendLine}>
        <span>
          <i className={styles.keyDone} />
          {t('끝난 유행')}
        </span>
        <span>
          <i className={styles.keyOngoing} />
          {t('아직 유행 중')}
        </span>
        <span>
          <i className={styles.keyCut} />
          {t('데이터 시작 전부터 있던 유행 ({n}개)', { n: leftCut })}
        </span>
        <span>
          <i className={styles.keyPeak} />
          {t('정점')}
        </span>
      </div>
      <p className={styles.foot}>
        {t('평균·최장·최단은 데이터 안에서 시작과 끝이 모두 보인 키워드만 셌어요. 이름을 누르면 키워드 분석에서 볼 수 있어요.')}
      </p>
    </article>
  );
}
