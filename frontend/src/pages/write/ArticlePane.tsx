/** 왼쪽 칸: 글 미리보기 + 하단 바 (SPEC 5-1, 모양은 design/blow/Write.dc.html) */
import { useEffect, useRef, useState } from 'react';
import { materialLevel, PROGRESS_STEPS, progressSteps } from '../../api/convert';
import { isImageBlock, type BackendArticle, type Photo } from '../../api/types';
import { Icon } from '../../components/Icon';
import { isOn } from '../../features';
import ui from '../../components/ui.module.css';
import { PhotoBlock, PhotoTray } from './Photos';
import styles from './Write.module.css';
import { t } from '../../i18n';

type Props = {
  article: BackendArticle;
  progress: number;
  suggestTopic: string | null;
  blogName: string;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  flashIds: string[];
  saving: boolean;
  busy: boolean;
  onToggleLock: (id: string) => void;
  onAddParagraph: (text: string) => void;
  onTitle: (title: string) => void;
  onDone: () => void;
  photos: Photo[];
  uploading: boolean;
  photoErrors: string[];
  onDismissPhotoErrors: () => void;
  onUploadPhotos: (files: File[]) => void;
  onInsertPhoto: (photoId: string, afterId: string | null) => void;
  onMoveBlock: (blockId: string, dir: -1 | 1) => void;
  onRemovePhoto: (blockId: string, photoId: string) => void;
  onExcludePhoto: (photoId: string) => void;
  analyzing: boolean;
  placing: boolean;
  onPlaceAll: () => void;
  onSwapPhoto: (blockId: string, fromId: string, toId: string) => void;
};

export function ArticlePane(p: Props) {
  const { article } = p;
  const blocks = article.blocks.filter((b) => isImageBlock(b) || b.text.trim());
  const empty = blocks.length === 0;
  const placedIds = new Set(article.blocks.flatMap((b) => b.image_ids ?? []));
  const selectedText = article.blocks.find((b) => b.id === p.selectedId && !isImageBlock(b));
  const material = materialLevel(blocks);
  const filled = progressSteps(p.progress);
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
          <TitleField value={article.title} onSave={p.onTitle} />
          <div className={styles.byline}>
            <span className={styles.author}>
              {p.blogName} · {empty ? t('새 글') : t('작성 중')}
            </span>
          </div>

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
                if (isOn('photoUpload') && isImageBlock(b))
                  return (
                    <PhotoBlock
                      key={b.id || `img-${i}`}
                      block={b}
                      photos={p.photos}
                      onSwap={(from, to) => p.onSwapPhoto(b.id, from, to)}
                      first={i === 0}
                      last={i === article.blocks.length - 1}
                      flash={p.flashIds.includes(b.id)}
                      onMove={(dir) => p.onMoveBlock(b.id, dir)}
                      onRemove={(photoId) => p.onRemovePhoto(b.id, photoId)}
                    />
                  );
                if (isImageBlock(b) || !b.text.trim()) return null;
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
                        title={b.locked ? t('잠근 문단 · 누르면 풀려요') : t('잠그면 Bloex가 이 문단을 바꾸지 않아요')}
                        aria-label={b.locked ? t('잠금 풀기') : t('문단 잠그기')}
                        aria-pressed={b.locked}
                        onClick={(e) => {
                          e.stopPropagation();
                          p.onToggleLock(b.id);
                        }}
                      >
                        <Icon name={b.locked ? 'lock' : 'unlock'} size={14} strokeWidth={2} />
                      </button>
                    )}
                    <p className={styles.paraText}>{b.text}</p>
                  </div>
                );
              })}
            </div>
          )}

          {adding ? (
            <div className={styles.addBox}>
              <label htmlFor="new-paragraph" className={styles.quoteLabel}>
                {t('직접 쓴 문단은 잠겨서 Bloex가 바꾸지 않아요')}
              </label>
              <textarea id="new-paragraph" autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} />
              <div className={styles.addActions}>
                <button type="button" className={ui.btnSoft} onClick={() => setAdding(false)}>
                  {t('취소')}
                </button>
                <button type="button" className={ui.btnDark} disabled={!draft.trim()} onClick={saveNew}>
                  {t('넣기')}
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className={styles.addBtn} onClick={() => setAdding(true)}>
              {t('＋ 문단 직접 쓰기')}
            </button>
          )}

          {isOn('photoUpload') && (
            <PhotoTray
              photos={p.photos}
              placedIds={placedIds}
              insertHint={selectedText ? t('누르면 고른 문단 아래에 넣어요') : t('누르면 글 끝에 넣어요')}
              uploading={p.uploading}
              analyzing={p.analyzing}
              placing={p.placing}
              onPlaceAll={p.onPlaceAll}
              errors={p.photoErrors}
              onDismissErrors={p.onDismissPhotoErrors}
              onUpload={p.onUploadPhotos}
              onInsert={(id) => p.onInsertPhoto(id, selectedText ? selectedText.id : null)}
              onExclude={p.onExcludePhoto}
            />
          )}
        </div>
      </div>

      <div className={styles.footer}>
        <span className={styles.saved}>
          <span aria-hidden="true" className={styles.savedDot} />
          {empty ? t('새 글') : p.saving ? t('저장 중…') : t('자동 저장됨')}
        </span>
        <span className={styles.footerSpace} />
        {isOn('materialMeter') && (
          <div className={styles.meterWrap}>
            <span
              className={styles.meter}
              title={t('분량, 들어가야 할 내용, 나만의 이야기로 어림해요')}
              role="meter"
              aria-label={t('글 완성도')}
              aria-valuemin={0}
              aria-valuemax={PROGRESS_STEPS}
              aria-valuenow={filled}
            >
              {t('글 완성도')}
              <span aria-hidden="true" className={styles.meterBar}>
                {Array.from({ length: PROGRESS_STEPS }, (_, i) => (
                  <span key={i} className={i < filled ? styles.meterOn : undefined} />
                ))}
              </span>
            </span>
            {p.suggestTopic && (
              <span className={styles.meterSuggest}>
                {t('‘{item}’, 이 내용을 작성해보시는 건 어떤가요?', { item: p.suggestTopic })}
              </span>
            )}
          </div>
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
    </section>
  );
}

/** 제목: 바로 고칠 수 있는 칸. 엔터나 다른 곳을 누르면 저장한다. 비어 있으면 흐린 '제목'만 보인다. */
function TitleField({ value, onSave }: { value: string; onSave: (title: string) => void }) {
  const [draft, setDraft] = useState(value);
  const [editing, setEditing] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  // 고치는 중이 아니면 Bloex가 지은 제목을 따라간다
  useEffect(() => {
    if (!editing) setDraft(value);
  }, [value, editing]);
  // 제목이 길면 줄이 늘어난다
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [draft]);
  return (
    <h1 className={styles.titleWrap}>
      <textarea
        ref={ref}
        rows={1}
        className={styles.title}
        value={draft}
        placeholder={t('제목')}
        aria-label={t('제목')}
        title={t('눌러서 제목을 고칠 수 있어요')}
        onFocus={() => setEditing(true)}
        onChange={(e) => setDraft(e.target.value.replace(/\n/g, ''))}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.currentTarget.blur();
          }
          if (e.key === 'Escape') {
            setDraft(value);
            setEditing(false);
            requestAnimationFrame(() => ref.current?.blur());
          }
        }}
        onBlur={() => {
          setEditing(false);
          onSave(draft);
        }}
      />
    </h1>
  );
}
