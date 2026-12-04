/**
 * 완성 화면의 대표 사진 추천: 글에 들어간 사진 중 썸네일로 쓸 한 장과 이유.
 * 글·사진이 바뀌면 다시 묻는다 (서버가 그대로면 저장된 추천을 돌려준다). 다른 사진을 눌러 직접 고를 수 있다.
 */
import { useEffect, useState } from 'react';
import { chooseCover, recommendCover } from '../../api/photos';
import type { SessionState } from '../../api/types';
import { usePhotoUrl } from '../../lib/photoUrl';
import { t } from '../../i18n';
import styles from './Done.module.css';

type Props = { sessionId: string; state: SessionState; onState: (s: SessionState) => void; disabled?: boolean };

export function CoverPicker({ sessionId, state, onState, disabled }: Props) {
  const placed = [...new Set(state.article.blocks.flatMap((b) => (b.kind === 'image' ? b.image_ids ?? [] : [])))];
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const cover = state.cover && placed.includes(state.cover.photo_id) ? state.cover : null;
  // 글 내용·사진이 바뀔 때만 다시 묻는다
  const revision = JSON.stringify([state.article.title, state.article.blocks.map((b) => b.text), placed]);

  useEffect(() => {
    if (disabled || placed.length === 0) return;
    let alive = true;
    setLoading(true);
    setFailed(false);
    recommendCover(sessionId)
      .then((r) => alive && onState(r.state))
      .catch(() => alive && setFailed(true))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- revision이 글·사진을 대신한다
  }, [sessionId, revision, disabled]);

  if (placed.length === 0) return null;

  const pick = async (photoId: string) => {
    if (photoId === cover?.photo_id || saving) return;
    setSaving(photoId);
    try {
      onState((await chooseCover(sessionId, photoId)).state);
    } catch {
      setFailed(true);
    } finally {
      setSaving(null);
    }
  };

  // 다른 후보(추천 순) 먼저, 그다음 글에 들어간 나머지 사진
  const others = cover ? [...cover.alternatives, ...placed].filter((id, i, xs) => id !== cover.photo_id && placed.includes(id) && xs.indexOf(id) === i) : [];

  return (
    <section className={styles.cover} aria-label={t('대표 사진 추천')}>
      <h3 className={styles.panelLabel}>{t('대표 사진 추천')}</h3>
      {!cover ? (
        <p className={styles.coverNote} role="status">
          {failed && !loading && !disabled ? t('대표 사진을 고르지 못했어요.') : t('썸네일로 쓸 사진을 고르는 중…')}
        </p>
      ) : (
        <>
          <div className={styles.coverMain}>
            <CoverThumb id={cover.photo_id} size="full" />
            <span className={styles.coverBadge}>{cover.chosen_by === 'user' ? t('직접 고름') : t('Bloex 추천')}</span>
          </div>
          {cover.reason && <p className={styles.coverNote}>{cover.reason}</p>}
          {others.length > 0 && (
            <>
              <p className={styles.coverHint}>{t('다른 사진을 대표로 쓰려면 눌러 주세요')}</p>
              <div className={styles.coverRow}>
                {others.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className={styles.coverAlt}
                    onClick={() => void pick(id)}
                    disabled={!!saving}
                    aria-label={t('이 사진을 대표 사진으로')}
                    title={t('이 사진을 대표 사진으로')}
                  >
                    <CoverThumb id={id} size="thumb" />
                    {saving === id && <span className={styles.coverSaving} />}
                  </button>
                ))}
              </div>
            </>
          )}
          <p className={styles.coverHint}>{t('네이버 에디터에서 이 사진을 누르고 [대표]를 켜 주세요.')}</p>
          {failed && <p className={styles.coverHint}>{t('대표 사진을 바꾸지 못했어요. 다시 눌러 주세요.')}</p>}
        </>
      )}
    </section>
  );
}

function CoverThumb({ id, size }: { id: string; size: 'thumb' | 'full' }) {
  const url = usePhotoUrl(id, size);
  return url ? <img src={url} alt={t('올린 사진')} /> : <div className={styles.photoLoading} aria-label={t('올린 사진')} />;
}
