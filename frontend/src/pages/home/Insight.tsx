/**
 * 홈 아래 분석 대시보드 (#insight, DESIGN.md 5장, 시안 HomeFinal.dc.html). 박스 3개뿐이다.
 * 1. 트렌드 생명주기: 키워드 탭 + 그래프 (검은 선 = 블로그 언급 비율, 회색 면 = 검색 지수, 초록 세로선 = 내가 쓴 달)
 * 2. 트렌드 키워드: 파이 2개 (전체 블로그 / 나)
 * 3. 글 유형: 파이 2개 (다른 블로거 / 나)
 * 분석 API가 아직 없어서(insight 꺼짐) 박스 안은 "준비 중이에요"로 둔다. API가 생기면 InsightData로 넘기면 된다.
 */
import { useState } from 'react';
import { FeatureBlock } from '../../components/Feature';
import { isOn } from '../../features';
import ui from '../../components/ui.module.css';
import styles from './Home.module.css';
import { t } from '../../i18n';

export type TrendKeyword = {
  name: string;
  /** 달마다 블로그 언급 비율(%). 아직 모은 데이터가 없는 달은 null */
  blog: (number | null)[];
  /** 달마다 네이버 검색 지수 */
  search: number[];
  /** 내가 이 키워드로 글을 쓴 달 (months의 위치) */
  mine: number[];
};
export type Slice = { name: string; value: number };
/** 내 블로그 분석: 완료 / 분석 중(진행 n/m) / 공개 글이 적음 */
export type MyStatus = { state: 'done' } | { state: 'loading'; done: number; total: number } | { state: 'few' };
export type InsightData = {
  months: string[]; // 예: '2025.11'
  keywords: TrendKeyword[];
  keywordShare: { all: Slice[]; mine: Slice[] };
  postTypes: { all: Slice[]; mine: Slice[] };
  my: MyStatus;
};

export function Insight({ data }: { data: InsightData | null }) {
  const ready = isOn('insight') && data;
  const showMine = !!data && data.my.state === 'done';
  return (
    <section id="insight" aria-label={t('분석')} className={styles.insight}>
      <div className={styles.insightInner}>
        {ready && data.my.state === 'loading' && (
          <p className={ui.muted}>{t('내 블로그 글을 분석하는 중이에요 ({n}/{m})', { n: data.my.done, m: data.my.total })}</p>
        )}
        {ready && data.my.state === 'few' && <p className={ui.muted}>{t('공개 글이 적어서 내 데이터는 아직 표시하지 않았어요')}</p>}

        <article className={ui.box}>
          {ready ? (
            <Trend data={data} showMine={showMine} />
          ) : (
            <>
              <h2 className={`${ui.boxTitle} ${styles.boxGap}`}>{t('트렌드 생명주기')}</h2>
              <FeatureBlock name="insight" className={styles.off} />
            </>
          )}
        </article>

        <div className={styles.pieGrid}>
          <PieBox title={t('트렌드 키워드')} allLabel={t('전체 블로그')} share={ready ? data.keywordShare : null} showMine={showMine} />
          <PieBox title={t('글 유형')} allLabel={t('다른 블로거')} share={ready ? data.postTypes : null} showMine={showMine} />
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- 트렌드 생명주기 */
const W = 640;
const BASE = 200;
const X0 = 40;
const X1 = 620;
const H = 165;

function Trend({ data, showMine }: { data: InsightData; showMine: boolean }) {
  const [ki, setKi] = useState(0);
  const k = data.keywords[ki];
  if (!k) return <h2 className={ui.boxTitle}>{t('트렌드 생명주기')}</h2>;
  const n = data.months.length;
  const X = (i: number) => X0 + (n > 1 ? (i * (X1 - X0)) / (n - 1) : 0);
  const bMax = Math.max(...k.blog.filter((v): v is number => v != null), 0.01);
  const sMax = Math.max(...k.search, 0.01);
  const Yb = (v: number) => BASE - (v / bMax) * H;
  const Ys = (v: number) => BASE - (v / sMax) * H;
  const area = `${k.search.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Ys(v).toFixed(1)}`).join(' ')} L${X(n - 1)} ${BASE} L${X(0)} ${BASE} Z`;
  let line = '';
  let pen = false;
  k.blog.forEach((v, i) => {
    if (v == null) return void (pen = false);
    line += `${pen ? ' L' : ' M'}${X(i).toFixed(1)} ${Yb(v).toFixed(1)}`;
    pen = true;
  });
  // 축 글자는 짧게: 해가 바뀌는 달만 "25.11", 나머지는 "12"
  const short = (m: string, i: number) => {
    const [y, mo] = m.split('.');
    return i === 0 || mo === '1' ? `${y.slice(2)}.${mo}` : mo;
  };

  return (
    <>
      <div className={styles.trendHead}>
        <h2 className={ui.boxTitle}>{t('트렌드 생명주기')}</h2>
        <div role="group" aria-label={t('키워드 선택')} className={ui.seg}>
          {data.keywords.map((kw, i) => (
            <button key={kw.name} type="button" aria-pressed={i === ki} className={i === ki ? ui.segOn : ui.segBtn} onClick={() => setKi(i)}>
              {kw.name}
            </button>
          ))}
        </div>
      </div>
      <svg className={styles.chart} viewBox={`0 0 ${W} 222`} role="img" aria-label={t('{k} 월별 블로그 언급 비율과 검색 지수', { k: k.name })}>
        <line x1={X0} y1={BASE} x2={X1} y2={BASE} className={styles.axis} />
        <path d={area} className={styles.area} />
        {showMine &&
          k.mine.map((i) => (
            <line key={i} x1={X(i)} y1={30} x2={X(i)} y2={BASE} className={styles.mineLine}>
              <title>{t('내 글')}</title>
            </line>
          ))}
        <path d={line} className={styles.blogLine} />
        {k.blog.map((v, i) =>
          v == null ? null : (
            <circle key={i} cx={X(i)} cy={Yb(v)} r={3.5} className={styles.pt}>
              <title>{t('{m} · 블로그 언급 {b}% · 검색 지수 {s}', { m: data.months[i], b: v, s: k.search[i] })}</title>
            </circle>
          ),
        )}
        {data.months.map((m, i) => (
          <text key={m} x={X(i)} y={217} textAnchor="middle" className={styles.tick}>
            {short(m, i)}
          </text>
        ))}
      </svg>
    </>
  );
}

/* ---------------------------------------------------------------- 파이 2개 */
// 조각 색: 흑백 단계 + 초록 두 단계 (Home.module.css의 .c0~.c6)
const SHADES = [styles.c0, styles.c1, styles.c2, styles.c3, styles.c4, styles.c5, styles.c6];

function PieBox({ title, allLabel, share, showMine }: { title: string; allLabel: string; share: { all: Slice[]; mine: Slice[] } | null; showMine: boolean }) {
  const [hover, setHover] = useState<string | null>(null);
  if (!share) {
    return (
      <article className={ui.box}>
        <h2 className={`${ui.boxTitle} ${styles.boxGap}`}>{title}</h2>
        <FeatureBlock name="insight" className={styles.off} />
      </article>
    );
  }
  // 같은 항목은 두 파이에서 같은 색
  const names = [...new Set([...share.all, ...share.mine].map((s) => s.name))];
  const color = (name: string) => SHADES[names.indexOf(name) % SHADES.length];
  const pct = (items: Slice[], name: string) => {
    const total = items.reduce((a, s) => a + s.value, 0) || 1;
    return Math.round(((items.find((s) => s.name === name)?.value ?? 0) / total) * 100);
  };
  return (
    <article className={ui.box} onMouseLeave={() => setHover(null)}>
      <h2 className={`${ui.boxTitle} ${styles.boxGap}`}>{title}</h2>
      <div className={styles.pies}>
        <Pie items={share.all} label={allLabel} mine={false} hover={hover} onHover={setHover} color={color} />
        {showMine && <Pie items={share.mine} label={t('나')} mine hover={hover} onHover={setHover} color={color} />}
      </div>
      <p className={styles.readout}>
        {hover ? `${hover} · ${t('전체 {n}%', { n: pct(share.all, hover) })}${showMine ? ` · ${t('나 {n}%', { n: pct(share.mine, hover) })}` : ''}` : ''}
      </p>
    </article>
  );
}

type PieProps = { items: Slice[]; label: string; mine: boolean; hover: string | null; onHover: (n: string) => void; color: (n: string) => string };

function Pie({ items, label, mine, hover, onHover, color }: PieProps) {
  const total = items.reduce((a, s) => a + s.value, 0) || 1;
  const p = (a: number) => `${(100 + 80 * Math.cos(a)).toFixed(2)} ${(100 + 80 * Math.sin(a)).toFixed(2)}`;
  let a0 = -Math.PI / 2;
  const slices = items.map((s) => {
    const ang = (s.value / total) * Math.PI * 2;
    const a1 = a0 + ang;
    const mid = a0 + ang / 2;
    const d = ang >= Math.PI * 2 - 0.001 ? 'M100 20 A80 80 0 1 1 99.99 20 Z' : `M100 100 L${p(a0)} A80 80 0 ${ang > Math.PI ? 1 : 0} 1 ${p(a1)} Z`;
    a0 = a1;
    return { s, d, mid };
  });
  return (
    <figure className={styles.pie}>
      <svg viewBox="0 0 200 200" width={170} height={170} role="img" aria-label={t('{label} 비율 파이 차트', { label })}>
        {slices.map(({ s, d, mid }) => {
          const on = hover === s.name;
          return (
            <path
              key={s.name}
              d={d}
              className={`${styles.slice} ${color(s.name)}`}
              style={{
                transform: on ? `translate(${(8 * Math.cos(mid)).toFixed(1)}px, ${(8 * Math.sin(mid)).toFixed(1)}px) scale(1.04)` : 'none',
                opacity: hover && !on ? 0.35 : 1,
              }}
              onMouseEnter={() => onHover(s.name)}
            >
              <title>{`${s.name} ${Math.round((s.value / total) * 100)}%`}</title>
            </path>
          );
        })}
      </svg>
      <figcaption className={mine ? styles.capMine : styles.cap}>{label}</figcaption>
    </figure>
  );
}
