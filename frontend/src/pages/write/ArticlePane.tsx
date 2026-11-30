/** 왼쪽 칸: 실제 네이버 블로그 글처럼 보이는 글 미리보기 + 하단 바 (SPEC 5-1) */
import { useState } from 'react';
import { materialLevel, type Material } from '../../api/convert';
import type { BackendArticle } from '../../api/types';
import { Feature } from '../../components/Feature';
import { Icon } from '../../components/Icon';
import { isOn } from '../../features';
import styles from './Write.module.css';
import { t } from '../../i18n';

const MATERIAL: Record<Material, { label: string; on: number; hint: string }> = {
  none: { label: '아직', on: 0, hint: '이야기를 들려주면 채워져요' },
  low: { label: '부족', on: 1, hint: '몇 가지만 더 들려주면 좋아요' },
  ok: { label: '적당', on: 2, hint: '지금 완료해도 괜찮아요' },
  rich: { label: '넉넉', on: 3, hint: '' },
};

type Props = {
  article: BackendArticle;
  blogName: string;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  flashIds: string[];
  saving: boolean;
  busy: boolean;
  onToggleLock: (id: string) => void;
  onAddParagraph: (text: string) => void;
  onDone: () => void;
};

export function ArticlePane(p: Props) {
  const { article } = p;
  const blocks = article.blocks.filter((b) => b.text.trim());
  const empty = blocks.length === 0;
  const material = materialLevel(blocks);
  const m = MATERIAL[material];
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');

  const saveNew = () => {
    p.onAddParagraph(draft);
    setDraft('');
    setAdding(false);
  };

  return (
    <section aria-label={t('나의 글')} className={styles.left}>
      <div className={styles.paper}>
        <div className={styles.column}>
          <h1 className={article.title ? styles.title : styles.titleEmpty}>{article.title || t('제목은 대화를 시작하면 생겨요')}</h1>
          <div className={styles.byline}>
            <span className={styles.author}>
              <span className={styles.authorDot} />
              <span>
                <b>{p.blogName}</b> · {empty ? t('새 글') : t('작성 중')}
              </span>
            </span>
            {!empty && (
              <Feature name="myStory">
                <button type="button" className={styles.mineBtn} aria-expanded="false">
                  <span aria-hidden="true" className={styles.mineSwatch} />
                  {t('나만의 이야기')}
                  <Icon name="chevron" size={12} strokeWidth={2.4} />
                </button>
              </Feature>
            )}
          </div>
          <div className={styles.rule} />

          {empty ? (
            <div className={styles.emptyBody}>
              <p>
                {t('오른쪽에 이야기를 들려주면')}
                <br />
                {t('여기에 내 말투로 글이 써져요')}
              </p>
            </div>
          ) : (
            <div className={styles.blocks}>
              {article.blocks.map((b, i) => {
                if (!b.text.trim()) return null;
                const selected = p.selectedId === b.id;
                const cls = [selected ? styles.paraSelected : styles.para, p.flashIds.includes(b.id) ? styles.flash : ''].join(' ');
                return (
                  <div
                    key={b.id || `new-${i}`}
                    role="button"
                    tabIndex={0}
                    aria-pressed={selected}
                    className={cls}
                    onClick={() => b.id && p.onSelect(selected ? null : b.id)}
                    onKeyDown={(e) => {
                      if ((e.key === 'Enter' || e.key === ' ') && b.id) {
                        e.preventDefault();
                        p.onSelect(selected ? null : b.id);
                      }
                    }}
                  >
                    {isOn('paragraphLock') && b.id && (
                      <button
                        type="button"
                        className={b.locked ? styles.lockBtnOn : styles.lockBtn}
                        title={b.locked ? t('잠근 문단 · 누르면 풀려요') : t('잠그면 맛보가 이 문단을 바꾸지 않아요')}
                        aria-label={b.locked ? t('잠금 풀기') : t('문단 잠그기')}
                        aria-pressed={b.locked}
                        onClick={(e) => {
                          e.stopPropagation();
                          p.onToggleLock(b.id);
                        }}
                      >
                        <Icon name="lock" size={15} strokeWidth={2.2} />
                      </button>
                    )}
                    {b.text}
                  </div>
                );
              })}
            </div>
          )}

          {adding ? (
            <div className={styles.addBox}>
              <label htmlFor="new-paragraph" className={styles.quoteLabel}>
                {t('직접 쓴 문단은 잠겨서 맛보가 바꾸지 않아요')}
              </label>
              <textarea id="new-paragraph" autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} />
              <div className={styles.addActions}>
                <button type="button" className={styles.ghost} onClick={() => setAdding(false)}>
                  {t('취소')}
                </button>
                <button type="button" className={styles.send} disabled={!draft.trim()} onClick={saveNew}>
                  {t('넣기')}
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className={styles.addBtn} onClick={() => setAdding(true)}>
              {t('＋ 문단 직접 쓰기')}
            </button>
          )}
        </div>
      </div>

      <div className={styles.footer}>
        <div className={styles.footerGroup}>
          <span className={styles.saved}>
            <span aria-hidden="true" className={styles.savedDot} />
            {empty ? t('새 글') : p.saving ? t('저장 중…') : t('자동 저장됨')}
          </span>
        </div>
        <div className={styles.footerGroup}>
          {isOn('materialMeter') && (
            <span className={styles.meter} title={t('글 길이로 어림해요')}>
              {t('글 재료')} <b>{t(m.label)}</b>
              <span aria-hidden="true" className={styles.meterBar}>
                {[0, 1, 2].map((i) => (
                  <span key={i} className={i < m.on ? styles.meterOn : undefined} />
                ))}
              </span>
              {m.hint && <span className={styles.meterHint}>· {t(m.hint)}</span>}
            </span>
          )}
          <button
            type="button"
            className={styles.doneBtn}
            disabled={material === 'none' || material === 'low' || p.busy}
            title={material === 'none' || material === 'low' ? t('글이 조금 더 생기면 누를 수 있어요') : undefined}
            onClick={p.onDone}
          >
            {t('작성 완료')}
          </button>
        </div>
      </div>
    </section>
  );
}
