/**
 * 글 속 사진 블록 + 아래 사진 칸(아직 안 넣은 사진 · 뺀 사진).
 * 사진을 넣거나 옮기면 그 블록은 잠긴다 → 맛보가 다시 옮기지 않는다.
 */
import { useRef, useState } from 'react';
import type { BackendBlock, Photo, PhotoQuestion } from '../../api/types';
import { Icon } from '../../components/Icon';
import { usePhotoUrl } from '../../lib/photoUrl';
import styles from './Write.module.css';
import { t } from '../../i18n';

export function Thumb({ id, size = 'thumb', alt }: { id: string; size?: 'thumb' | 'full'; alt: string }) {
  const url = usePhotoUrl(id, size);
  return url ? <img src={url} alt={alt} title={alt} className={styles.photoImg} /> : <span className={styles.photoLoading} aria-label={alt} />;
}

/** 사진 설명이 있으면 설명, 없으면 파일 이름 */
const altOf = (p: Photo | undefined) => p?.caption?.detail || p?.filename || t('올린 사진');

/** 같은 묶음의 다른 컷 (사용자가 뺀 사진은 빼고) */
export function alternatives(photos: Photo[], id: string): Photo[] {
  const me = photos.find((p) => p.id === id);
  if (!me?.cluster_id) return [];
  return photos.filter((p) => p.cluster_id === me.cluster_id && p.id !== id && p.status !== 'excluded');
}

function Flags({ flags }: { flags?: string[] }) {
  if (!flags || flags.length === 0) return null;
  return (
    <span className={styles.photoFlags}>
      {flags.map((f) => (
        <span key={f}>{t(f)}</span>
      ))}
    </span>
  );
}

type BlockProps = {
  block: BackendBlock;
  photos: Photo[];
  first: boolean;
  last: boolean;
  flash: boolean;
  onMove: (dir: -1 | 1) => void;
  onRemove: (photoId: string) => void;
  onSwap: (fromId: string, toId: string) => void;
};

/** 글 속 사진 묶음: 한 장이면 크게, 여러 장이면 나란히. 비슷한 사진이 있으면 [다른 컷 N]으로 바꿀 수 있다. */
export function PhotoBlock({ block, photos, first, last, flash, onMove, onRemove, onSwap }: BlockProps) {
  const ids = block.image_ids ?? [];
  const [picking, setPicking] = useState<string | null>(null);
  const byId = new Map(photos.map((p) => [p.id, p]));
  return (
    <figure className={[styles.photoBlock, flash ? styles.flash : ''].join(' ')} aria-label={t('사진 {n}장', { n: ids.length })}>
      <div className={ids.length > 1 ? styles.photoRow : undefined}>
        {ids.map((id) => {
          const alts = alternatives(photos, id);
          return (
            <div key={id} className={styles.photoCell}>
              <Thumb id={id} size={ids.length > 1 ? 'thumb' : 'full'} alt={altOf(byId.get(id))} />
              <Flags flags={byId.get(id)?.flags} />
              <button type="button" className={styles.photoRemove} aria-label={t('이 사진 빼기')} title={t('이 사진 빼기')} onClick={() => onRemove(id)}>
                <Icon name="close" size={12} strokeWidth={2.4} />
              </button>
              {alts.length > 0 && (
                <button
                  type="button"
                  className={styles.photoAltBtn}
                  aria-expanded={picking === id}
                  onClick={() => setPicking(picking === id ? null : id)}
                >
                  {t('다른 컷 {n}', { n: alts.length })}
                </button>
              )}
            </div>
          );
        })}
      </div>
      {picking && (
        <div className={styles.photoAlts} role="group" aria-label={t('비슷한 사진 중 고르기')}>
          {alternatives(photos, picking).map((a) => (
            <button
              key={a.id}
              type="button"
              className={styles.trayPick}
              title={t('이 컷으로 바꾸기')}
              onClick={() => {
                onSwap(picking, a.id);
                setPicking(null);
              }}
            >
              <Thumb id={a.id} alt={altOf(a)} />
            </button>
          ))}
        </div>
      )}
      <div className={styles.photoTools}>
        {block.locked ? (
          <span className={styles.photoLocked} title={t('직접 넣거나 옮긴 사진은 맛보가 옮기지 않아요')}>
            <Icon name="lock" size={12} strokeWidth={2.2} />
          </span>
        ) : (
          block.auto && <span className={styles.photoAuto}>{t('맛보가 넣음')}</span>
        )}
        <button type="button" disabled={first} aria-label={t('사진 위로 옮기기')} title={t('위로')} onClick={() => onMove(-1)}>
          ↑
        </button>
        <button type="button" disabled={last} aria-label={t('사진 아래로 옮기기')} title={t('아래로')} onClick={() => onMove(1)}>
          ↓
        </button>
      </div>
    </figure>
  );
}

type TrayProps = {
  photos: Photo[];
  placedIds: Set<string>;
  insertHint: string;
  uploading: boolean;
  analyzing: boolean;
  placing: boolean;
  onPlaceAll: () => void;
  errors: string[];
  onDismissErrors: () => void;
  onUpload: (files: File[]) => void;
  onInsert: (id: string) => void;
  onExclude: (id: string) => void;
};

/** 글 아래 사진 칸: 누르면 글에 넣는다. 뺀 사진은 흐리게, 누르면 다시 넣는다. */
export function PhotoTray(p: TrayProps) {
  const input = useRef<HTMLInputElement>(null);
  // 비슷한 사진 묶음은 대표 사진(active)만 보여 주고, 나머지 컷은 [+N]으로 센다
  const unplaced = p.photos.filter((x) => !p.placedIds.has(x.id) && x.status === 'active');
  const excluded = p.photos.filter((x) => !p.placedIds.has(x.id) && x.status === 'excluded');

  return (
    <section className={styles.tray} aria-label={t('사진')}>
      <div className={styles.trayHead}>
        <span>
          {t('사진')} <b>{p.photos.length}</b>
          {p.photos.length > 0 && <span className={styles.trayHint}> · {p.insertHint}</span>}
          {p.analyzing && <span className={styles.trayHint}> · {t('사진 살펴보는 중…')}</span>}
        </span>
        <button type="button" className={styles.ghost} disabled={p.uploading} onClick={() => input.current?.click()}>
          <Icon name="camera" size={14} /> {p.uploading ? t('올리는 중…') : t('사진 올리기')}
        </button>
        <input
          ref={input}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            p.onUpload(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
      </div>
      {p.errors.length > 0 && (
        <div className={styles.trayError} role="alert">
          {p.errors.map((e) => (
            <div key={e}>{e}</div>
          ))}
          <button type="button" className={styles.linkBtn} onClick={p.onDismissErrors}>
            {t('닫기')}
          </button>
        </div>
      )}
      {unplaced.length > 0 && (
        <>
          <div className={styles.trayLabelRow}>
            <span className={styles.trayLabel}>{t('아직 글에 없는 사진')}</span>
            {unplaced.some((x) => x.caption) && (
              <button type="button" className={styles.linkBtn} disabled={p.placing} onClick={p.onPlaceAll}>
                {p.placing ? t('자리 찾는 중…') : t('맛보가 자리 찾아 넣기')}
              </button>
            )}
          </div>
          <div className={styles.trayGrid}>
            {unplaced.map((x) => (
              <div key={x.id} className={styles.trayItem}>
                <button type="button" className={styles.trayPick} title={t('글에 넣기')} onClick={() => p.onInsert(x.id)}>
                  <Thumb id={x.id} alt={altOf(x)} />
                </button>
                <Flags flags={x.flags} />
                {alternatives(p.photos, x.id).length > 0 && (
                  <span className={styles.trayCount} title={t('비슷한 사진 묶음')}>
                    +{alternatives(p.photos, x.id).length}
                  </span>
                )}
                <button type="button" className={styles.photoRemove} aria-label={t('이 사진 안 쓰기')} title={t('이 사진 안 쓰기')} onClick={() => p.onExclude(x.id)}>
                  <Icon name="close" size={12} strokeWidth={2.4} />
                </button>
              </div>
            ))}
          </div>
        </>
      )}
      {excluded.length > 0 && (
        <>
          <div className={styles.trayLabel}>{t('뺀 사진 · 맛보가 다시 쓰지 않아요')}</div>
          <div className={styles.trayGrid}>
            {excluded.map((x) => (
              <div key={x.id} className={[styles.trayItem, styles.trayExcluded].join(' ')}>
                <button type="button" className={styles.trayPick} title={t('다시 글에 넣기')} onClick={() => p.onInsert(x.id)}>
                  <Thumb id={x.id} alt={altOf(x)} />
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

type QuestionProps = {
  q: PhotoQuestion;
  busy: boolean;
  onAnswer: (answer: string) => void;
  onSkip: () => void;
};

/** 글 완성 뒤 남은 사진 질문 카드: 사진 + 질문 + 버튼 답 + 직접 쓰기 + 건너뛰기 */
export function PhotoQuestionCard({ q, busy, onAnswer, onSkip }: QuestionProps) {
  const [text, setText] = useState('');
  return (
    <div className={styles.photoQ} aria-busy={busy}>
      <div className={styles.photoQThumb}>
        <Thumb id={q.photo_id} alt={t('글에 아직 없는 사진')} />
      </div>
      <div className={styles.photoQBody}>
        <p className={styles.photoQText}>{q.question}</p>
        {q.reason && <p className={styles.photoQReason}>{q.reason}</p>}
        <div className={styles.photoQOptions}>
          {q.options.map((o) => (
            <button key={o} type="button" className={styles.mini} disabled={busy} onClick={() => onAnswer(o)}>
              {o}
            </button>
          ))}
        </div>
        <div className={styles.photoQInput}>
          <input
            value={text}
            disabled={busy}
            placeholder={t('직접 답해도 돼요')}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && text.trim() && !e.nativeEvent.isComposing) onAnswer(text.trim());
            }}
          />
          <button type="button" className={styles.mini} disabled={busy || !text.trim()} onClick={() => onAnswer(text.trim())}>
            {busy ? t('넣는 중…') : t('글에 넣기')}
          </button>
          <button type="button" className={styles.linkBtn} disabled={busy} onClick={onSkip}>
            {t('건너뛰기')}
          </button>
        </div>
      </div>
    </div>
  );
}
