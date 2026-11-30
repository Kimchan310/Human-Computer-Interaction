/**
 * 경험 메모 (SPEC 6장, 시안 memo.html · memo-keyword-selected.html · memo-editing.html).
 * 메모 저장·목록·수정·삭제는 실제 API. 키워드 뽑기(memoClassify)는 서버 API가 없어서 꺼 두고,
 * 꺼져 있으면 해시태그는 비우고 글감 지도는 빈 모양에 "키워드 정리는 준비 중이에요"를 띄운다.
 */
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { addMemo, classifyMemo, deleteMemo, listMemos, updateMemo } from '../../api/memos';
import { listSessions } from '../../api/sessions';
import type { Memo } from '../../api/types';
import { Feature } from '../../components/Feature';
import { Icon } from '../../components/Icon';
import { isOn } from '../../features';
import { useAuth } from '../../lib/auth';
import { dropKeywords, readKeywords, saveKeywords } from '../../lib/memoKeywords';
import { memoPostIds, usedMemoIds } from '../../lib/postMeta';
import { layoutMap } from './mapLayout';
import { MemoMap } from './MemoMap';
import { MemoNote, type NotePost } from './MemoNote';
import styles from './Memo.module.css';
import { t } from '../../i18n';

const PER_PAGE = 4;

export function MemoPage() {
  const { user } = useAuth();
  const userKey = String(user?.id ?? '');
  const classifyOn = isOn('memoClassify');
  const [memos, setMemos] = useState<Memo[] | null>(null);
  const [keywords, setKeywords] = useState(() => readKeywords(userKey));
  const [pending, setPending] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [editingId, setEditingId] = useState<string | null>(null);

  // "글로 씀 · 글 제목": 메모로 쓴 글이 있을 때만 글 목록(제목)을 불러온다. 지운 글은 제목 없이 "글로 씀"만
  const links = useMemo(() => memoPostIds(userKey), [userKey]);
  const used = useMemo(() => usedMemoIds(userKey), [userKey]);
  const [titles, setTitles] = useState<Record<string, string>>({});

  useEffect(() => {
    listMemos()
      .then((r) => setMemos(r.memos))
      .catch(() => setMemos([]));
  }, []);
  useEffect(() => {
    if (Object.keys(links).length === 0) return;
    listSessions()
      .then((r) => setTitles(Object.fromEntries(r.sessions.map((s) => [s.id, s.title ?? '']))))
      .catch(() => setTitles({}));
  }, [links]);

  const withKeywords = useMemo(() => (memos ?? []).map((m) => ({ memo: m, keywords: classifyOn ? keywords[m.id] ?? [] : [] })), [memos, keywords, classifyOn]);
  const nodes = useMemo(() => layoutMap(withKeywords), [withKeywords]);
  const shown = selected ? withKeywords.filter((x) => x.keywords.some((k) => k.word === selected)) : withKeywords;
  const lastPage = Math.max(0, Math.ceil(shown.length / PER_PAGE) - 1);
  const curPage = Math.min(page, lastPage);
  const pageItems = shown.slice(curPage * PER_PAGE, curPage * PER_PAGE + PER_PAGE);

  /** 키워드 뽑기 (memoClassify가 켜졌을 때만). 실패하면 해시태그 없이 둔다. */
  const classify = async (memo: Memo) => {
    if (!classifyOn) return;
    setPending((p) => [...p, memo.id]);
    try {
      const existing = [...new Set(Object.values(readKeywords(userKey)).flat().map((k) => k.word))];
      const r = await classifyMemo(memo.text, existing);
      setKeywords(saveKeywords(userKey, memo.id, r.keywords.slice(0, 3)));
    } catch {
      /* 해시태그 없이 둔다 */
    } finally {
      setPending((p) => p.filter((id) => id !== memo.id));
    }
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!body || saving) return;
    setSaving(true);
    setError(null);
    try {
      const { memo } = await addMemo(body);
      setMemos((ms) => [memo, ...(ms ?? [])]);
      setText('');
      setSelected(null);
      setPage(0);
      void classify(memo);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('저장하지 못했어요.'));
    } finally {
      setSaving(false);
    }
  };

  const edit = async (id: string, body: string) => {
    setError(null);
    try {
      const { memo } = await updateMemo(id, body);
      setMemos((ms) => (ms ?? []).map((m) => (m.id === id ? memo : m)));
      setEditingId(null);
      void classify(memo);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : t('메모를 고치지 못했어요.'));
      return false;
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm(t('이 메모를 지울까요? 되돌릴 수 없어요.'))) return;
    setError(null);
    try {
      await deleteMemo(id);
      setMemos((ms) => (ms ?? []).filter((m) => m.id !== id));
      setKeywords(dropKeywords(userKey, id));
      setEditingId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('지우지 못했어요.'));
    }
  };

  const select = (word: string | null) => {
    setSelected(word);
    setPage(0);
    setEditingId(null);
  };

  const postOf = (id: string): NotePost => {
    const postId = links[id];
    if (!postId && !used.includes(id)) return { used: false };
    const exists = !!postId && postId in titles;
    return { used: true, postId: exists ? postId : undefined, title: exists ? titles[postId] : undefined };
  };

  const empty = memos !== null && memos.length === 0;
  const emptyText = !classifyOn ? t('키워드 정리는 준비 중이에요') : nodes.length === 0 ? t('메모를 남기면 여기에 키워드가 생겨요') : null;

  return (
    <main className={styles.main}>
      <form className={styles.form} onSubmit={save}>
        <label htmlFor="memo-in" className={styles.formLabel}>
          {t('메모')}
        </label>
        <input
          id="memo-in"
          type="text"
          className={styles.input}
          placeholder={t('메모를 입력하세요')}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <Feature name="memoSave">
          <button type="submit" className={styles.save} disabled={saving || !text.trim()}>
            {t('저장')}
          </button>
        </Feature>
      </form>
      {error && <p className={styles.error}>{error}</p>}

      <section aria-label={t('글감 지도')} className={styles.mapCard}>
        <div className={styles.mapHead}>
          <div>
            <h1>{t('글감 지도')}</h1>
            <p>{t('메모에서 글감을 장소, 메뉴, 순간, 느낌으로 모았어요. 키워드를 누르면 그 메모만 아래에 보여요.')}</p>
          </div>
          <p className={styles.total}>
            {/* 숫자만 크고 굵게 */}
            {t('메모 {n}개').split('{n}')[0]}
            <b>{memos?.length ?? 0}</b>
            {t('메모 {n}개').split('{n}')[1]}
          </p>
        </div>
        <MemoMap nodes={nodes} selected={selected} onSelect={select} emptyText={memos === null ? null : emptyText} />
      </section>

      {memos && !empty && (
        <section aria-label={t('메모')} className={styles.recent}>
          <div className={styles.recentHead}>
            {selected ? (
              <>
                <h2>
                  {t('{word} 메모', { word: selected })} <span>{shown.length}</span>
                </h2>
                <button type="button" className={styles.all} onClick={() => select(null)}>
                  {t('전체 보기')}
                </button>
              </>
            ) : (
              <h2>{t('최근 메모')}</h2>
            )}
          </div>
          <div className={styles.pager}>
            <button
              type="button"
              className={styles.arrow}
              aria-label={t('이전 메모')}
              disabled={curPage === 0}
              onClick={() => {
                setEditingId(null);
                setPage(curPage - 1);
              }}
            >
              <Icon name="chevron" size={16} strokeWidth={2.2} className={styles.arrowLeft} />
            </button>
            <div className={styles.notes}>
              {pageItems.map(({ memo, keywords: kw }, i) => (
                <MemoNote
                  key={memo.id}
                  memo={memo}
                  index={curPage * PER_PAGE + i}
                  keywords={kw}
                  pending={pending.includes(memo.id)}
                  post={postOf(memo.id)}
                  editing={editingId === memo.id}
                  onEdit={() => setEditingId(memo.id)}
                  onCancel={() => setEditingId(null)}
                  onSave={(body) => edit(memo.id, body)}
                  onDelete={() => void remove(memo.id)}
                />
              ))}
            </div>
            <button
              type="button"
              className={styles.arrow}
              aria-label={t('다음 메모')}
              disabled={curPage >= lastPage}
              onClick={() => {
                setEditingId(null);
                setPage(curPage + 1);
              }}
            >
              <Icon name="chevron" size={16} strokeWidth={2.2} className={styles.arrowRight} />
            </button>
          </div>
        </section>
      )}
    </main>
  );
}
