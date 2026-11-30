/** 메모지 한 장 (SPEC 6-3, 시안 memo.html · memo-editing.html) */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Memo, MemoKeyword } from '../../api/types';
import { Feature } from '../../components/Feature';
import { shortDate } from '../../lib/date';
import styles from './Memo.module.css';
import { t } from '../../i18n';

/** 종이 색, 메모지 기울기, 테이프 기울기는 순서대로 돌려 쓴다 (시안 값) */
const PAPERS = ['#FFFDF4', '#FBF7E6', '#F6F7EE', '#FFFDF4', '#F9F4E8'];
const TILTS = [-1.6, 1.2, -0.8, 1.8, -1.3, 0.7, -2, 1];
const TAPES = [3.6, -2.6, 1.4, -4];

export type NotePost = { used: boolean; postId?: string; title?: string };

type Props = {
  memo: Memo;
  index: number;
  keywords: MemoKeyword[];
  /** 키워드를 뽑는 중 */
  pending: boolean;
  post: NotePost;
  editing: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onSave: (text: string) => Promise<boolean>;
  onDelete: () => void;
};

export function MemoNote({ memo, index, keywords, pending, post, editing, onEdit, onCancel, onSave, onDelete }: Props) {
  const [draft, setDraft] = useState(memo.text);
  const [busy, setBusy] = useState(false);
  const tags = keywords.slice(0, 3).map((k) => `#${k.word}`).join(' ');

  const save = async () => {
    if (!draft.trim() || busy) return;
    setBusy(true);
    await onSave(draft.trim()); // 성공하면 부모가 수정 모드를 닫는다
    setBusy(false);
  };

  return (
    <div className={styles.note} style={{ background: PAPERS[index % PAPERS.length], transform: `rotate(${TILTS[index % TILTS.length]}deg)` }}>
      <span aria-hidden="true" className={styles.tape} style={{ transform: `rotate(${TAPES[index % TAPES.length]}deg)` }} />
      <span className={styles.noteTop}>
        <span>{shortDate(memo.created_at)}</span>
        {!editing && (
          <button
            type="button"
            className={styles.noteEdit}
            onClick={() => {
              setDraft(memo.text);
              onEdit();
            }}
          >
            {t('수정')}
          </button>
        )}
      </span>

      {editing ? (
        <>
          <textarea
            className={styles.noteInput}
            aria-label={t('메모 수정')}
            rows={3}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            autoFocus
          />
          <span className={styles.noteButtons}>
            <button type="button" className={styles.noteDelete} onClick={onDelete} disabled={busy}>
              {t('지우기')}
            </button>
            <button type="button" className={styles.noteCancel} onClick={onCancel}>
              {t('취소')}
            </button>
            <button type="button" className={styles.noteSave} onClick={save} disabled={busy || !draft.trim()}>
              {t('저장')}
            </button>
          </span>
        </>
      ) : (
        <>
          <span className={styles.noteText}>{memo.text}</span>
          {pending ? <span className={styles.noteTags}>{t('정리 중…')}</span> : tags && <span className={styles.noteTags}>{tags}</span>}
          {post.used ? (
            post.postId ? (
              <Link to={`/posts/${post.postId}`} className={styles.noteUsed}>
                {t('글로 씀')} · {post.title || t('제목 없는 글')}
              </Link>
            ) : (
              <span className={styles.noteUsed}>{t('글로 씀')}</span>
            )
          ) : (
            <Feature name="memoToPost" className={styles.noteLinkWrap}>
              <Link to={`/write/new?start=memo&memoId=${memo.id}`} className={styles.noteLink}>
                {t('이 메모로 글쓰기 →')}
              </Link>
            </Feature>
          )}
        </>
      )}
    </div>
  );
}
