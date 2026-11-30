/** 글감 지도 (SPEC 6-2, 시안 memo.html · memo-keyword-selected.html). 흑백, 분류 색 없음. */
import { CATS, VIEW_H, VIEW_W, keywordFont, type MapNode } from './mapLayout';
import styles from './Memo.module.css';
import { t } from '../../i18n';

const pct = (v: number, of: number) => `${((v / of) * 100).toFixed(2)}%`;

type Props = {
  nodes: MapNode[];
  selected: string | null;
  onSelect: (word: string | null) => void;
  /** 키워드가 없을 때 지도 가운데 아래에 보이는 문구 */
  emptyText: string | null;
};

export function MemoMap({ nodes, selected, onSelect, emptyText }: Props) {
  return (
    <div className={styles.map}>
      <svg className={styles.lines} viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} preserveAspectRatio="none" aria-hidden="true">
        {CATS.map((c) => (
          <path key={c.cat} d={c.curve} className={styles.lineCat} vectorEffect="non-scaling-stroke" />
        ))}
        {nodes.map((n) => (
          <path key={`${n.cat}:${n.word}`} d={n.curve} className={styles.lineWord} vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
      <div className={styles.center}>{t('글감')}</div>
      {CATS.map((c) => (
        <div key={c.cat} className={styles.cat} style={{ left: pct(c.x, VIEW_W), top: pct(c.y, VIEW_H) }}>
          {t(c.name)}
        </div>
      ))}
      {nodes.map((n) => {
        const on = selected === n.word;
        return (
          <div key={`${n.cat}:${n.word}`} className={styles.node} style={{ left: pct(n.x, VIEW_W), top: pct(n.y, VIEW_H) }}>
            <button
              type="button"
              className={on ? styles.wordOn : styles.word}
              style={{ ...keywordFont(n.count), ...(n.side === 'left' ? { right: -12 } : { left: -12 }) }}
              aria-pressed={on}
              onClick={() => onSelect(on ? null : n.word)}
            >
              {n.word}
              <span>{n.count}</span>
            </button>
          </div>
        );
      })}
      {emptyText && <p className={styles.mapEmpty}>{emptyText}</p>}
    </div>
  );
}
