/**
 * 프로필 (SPEC 9-1, 시안 없음): 맛보가 내 말투를 어떻게 이해하고 있는지.
 * 말투 분석 보기·다시 분석·직접 고치기, 블로그 바꾸기, 비밀번호 바꾸기·탈퇴(맨 아래 계정 박스)는 실제 API. 나만의 이야기 순서는 API가 없어서 꺼 둔다.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { changeBlog } from '../../api/auth';
import { listMemos } from '../../api/memos';
import { editTone, getProfile, refreshProfile, splitFeatures, type LayoutFeatures, type VoiceFeatures } from '../../api/profile';
import type { Profile } from '../../api/types';
import { Feature, FeatureBlock } from '../../components/Feature';
import { useAuth } from '../../lib/auth';
import { shortDate } from '../../lib/date';
import { usePosts } from '../../lib/posts';
import { blogIdFrom } from '../auth/SignupPage';
import { AccountSection } from './AccountSection';
import styles from './Profile.module.css';
import { t } from '../../i18n';

type Group = 'voice' | 'layout';
/** 말투·구조 칸 (server/style_profile.py VOICE_FIELDS, LAYOUT_FIELDS). list는 쉼표로 나눠 여러 개 */
const VOICE_FIELDS: [keyof VoiceFeatures, string, 'text' | 'list'][] = [
  ['tone', '말투', 'text'],
  ['sentence_endings', '자주 쓰는 문장 끝', 'list'],
  ['sentence_length', '문장 길이', 'text'],
  ['expressions', 'ㅋㅋ·느낌표 같은 기호', 'text'],
  ['habits', '말버릇', 'list'],
];
const LAYOUT_FIELDS: [keyof LayoutFeatures, string, 'text' | 'list'][] = [
  ['paragraphing', '문단 나누기', 'text'],
  ['image_rhythm', '사진 넣는 주기', 'text'],
  ['emoji', '이모지·스티커', 'text'],
  ['hashtags', '해시태그', 'text'],
  ['self_promotion', '내 다른 글 추천', 'text'],
  ['place_info', '지도·장소 정보', 'text'],
  ['subheadings', '소제목', 'text'],
  ['flow', '글 전개 방식', 'text'],
];
const GROUPS: [Group, string, [string, string, 'text' | 'list'][]][] = [
  ['voice', '말투', VOICE_FIELDS],
  ['layout', '글 구조', LAYOUT_FIELDS],
];

export function ProfilePage() {
  const { user, guest, updateUser } = useAuth();
  const { posts } = usePosts(String(user?.id ?? ''));
  const [memoCount, setMemoCount] = useState<number | null>(null);
  const [profile, setProfile] = useState<Profile>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blogInput, setBlogInput] = useState<string | null>(null); // null = 블로그 바꾸기 닫힘
  const [blogError, setBlogError] = useState<string | null>(null);
  const [toneDraft, setToneDraft] = useState<Record<string, string> | null>(null); // null = 보기 모드
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setProfile((await getProfile()).profile);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('말투 분석을 불러오지 못했어요.'));
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
    listMemos()
      .then((r) => setMemoCount(r.memos.length))
      .catch(() => setMemoCount(0));
  }, [load]);

  // 분석 중이면 3초마다 다시 본다
  useEffect(() => {
    if (profile?.status !== 'building') return;
    const t = window.setInterval(() => void load(), 3000);
    return () => window.clearInterval(t);
  }, [profile?.status, load]);

  const reanalyze = async () => {
    setError(null);
    try {
      setProfile((await refreshProfile()).profile);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('다시 분석하지 못했어요.'));
    }
  };

  const saveBlog = async (e: FormEvent) => {
    e.preventDefault();
    const id = blogIdFrom(blogInput ?? '');
    if (!id) return setBlogError(t('블로그 ID를 넣어 주세요.'));
    setBusy(true);
    setBlogError(null);
    try {
      const r = await changeBlog(id);
      updateUser(r.user);
      setProfile(r.profile);
      setBlogInput(null);
      setToneDraft(null);
    } catch (err) {
      setBlogError(err instanceof Error ? err.message : t('블로그를 바꾸지 못했어요.'));
    } finally {
      setBusy(false);
    }
  };

  /** 편집 칸 키는 'voice.tone'처럼 갈래.항목 */
  const startToneEdit = () => {
    const cur = splitFeatures(profile?.features);
    const draft: Record<string, string> = { summary: cur.summary ?? '' };
    for (const [group, , fields] of GROUPS) {
      const g = (cur[group] ?? {}) as Record<string, unknown>;
      for (const [key, , kind] of fields) {
        const v = g[key];
        draft[`${group}.${key}`] = kind === 'list' ? ((v as string[] | undefined) ?? []).join(', ') : ((v as string | undefined) ?? '');
      }
    }
    setError(null);
    setToneDraft(draft);
  };

  const saveTone = async (e: FormEvent) => {
    e.preventDefault();
    if (!toneDraft) return;
    const changes: { summary: string; voice: Record<string, string | string[]>; layout: Record<string, string | string[]> } = {
      summary: (toneDraft.summary ?? '').trim(),
      voice: {},
      layout: {},
    };
    for (const [group, , fields] of GROUPS) {
      for (const [key, , kind] of fields) {
        const v = toneDraft[`${group}.${key}`] ?? '';
        changes[group][key] = kind === 'list' ? v.split(',').map((x) => x.trim()).filter(Boolean) : v.trim();
      }
    }
    setBusy(true);
    setError(null);
    try {
      setProfile((await editTone(changes)).profile);
      setToneDraft(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('말투를 저장하지 못했어요.'));
    } finally {
      setBusy(false);
    }
  };

  if (!user) return null;
  const blogId = user.blog_url.replace(/^https?:\/\/(m\.)?blog\.naver\.com\//, '').replace(/\/$/, '');
  const done = posts?.filter((p) => p.status === 'done').length;
  const drafts = posts?.filter((p) => p.status === 'draft').length;
  const f = profile?.features ? splitFeatures(profile.features) : null;
  const v = f?.voice ?? {};
  const voiceLines = (
    [
      ['말투', v.tone ?? ''],
      ['문장 끝', v.sentence_endings?.length ? t('{list}를 자주 써요', { list: v.sentence_endings.map((e) => `"${e}"`).join(', ') }) : ''],
      ['문장 길이', v.sentence_length ?? ''],
      ['ㅋㅋ·느낌표 같은 기호', v.expressions ?? ''],
      ['말버릇', v.habits?.join(', ') ?? ''],
    ] as [string, string][]
  ).filter(([, x]) => x);
  const layoutLines = LAYOUT_FIELDS.map(([key, label]) => [label, f?.layout?.[key] ?? ''] as [string, string]).filter(
    ([, x]) => typeof x === 'string' && x,
  );
  const lines = [...voiceLines, ...layoutLines];

  return (
    <main className={styles.scroll}>
      <div className={styles.wrap}>
        <section className={styles.box}>
          <div className={styles.me}>
            <span className={styles.avatar}>{(guest ? t('게') : user.email[0] ?? '?').toUpperCase()}</span>
            <div className={styles.meText}>
              <b>{guest ? t('게스트') : user.email}</b>
              <span className={styles.blogRow}>
                {guest ? t('연결된 블로그가 없어요') : `blog.naver.com/${blogId}`}
                {!guest && blogInput === null && (
                  <Feature name="blogChange">
                    <button
                      type="button"
                      className={styles.small}
                      disabled={profile?.status === 'building'}
                      title={profile?.status === 'building' ? t('말투 분석이 끝난 뒤에 바꿀 수 있어요') : undefined}
                      onClick={() => {
                        setBlogError(null);
                        setBlogInput('');
                      }}
                    >
                      {t('블로그 바꾸기')}
                    </button>
                  </Feature>
                )}
              </span>
              {blogInput !== null && (
                <form className={styles.inlineForm} onSubmit={saveBlog}>
                  <input
                    className={styles.input}
                    value={blogInput}
                    onChange={(e) => setBlogInput(e.target.value)}
                    placeholder={t('새 네이버 블로그 ID')}
                    aria-label={t('새 네이버 블로그 ID')}
                    autoFocus
                  />
                  <button type="submit" className={styles.smallDark} disabled={busy}>
                    {t('바꾸기')}
                  </button>
                  <button type="button" className={styles.small} onClick={() => setBlogInput(null)}>
                    {t('취소')}
                  </button>
                  <span className={styles.hint}>{t('바꾸면 새 블로그 글로 말투를 다시 분석해요.')}</span>
                  {blogError && <span className={styles.error}>{blogError}</span>}
                </form>
              )}
            </div>
            <div className={styles.counts}>
              <Count label={t('완성한 글')} n={done} />
              <Count label={t('쓰다 만 글')} n={drafts} />
              <Count label={t('경험 메모')} n={memoCount ?? undefined} />
            </div>
          </div>
        </section>

        <section className={styles.boxBig}>
          <div className={styles.toneHead}>
            <h1>{t('맛보가 파악한 내 말투')}</h1>
            {profile?.status === 'ready' && (
              <span>
                {t('블로그 공개 글 {n}개를 읽었어요', { n: profile.post_count })} · {t('{date} 분석', { date: shortDate(profile.created_at) })}
              </span>
            )}
          </div>

          {!loaded ? (
            <p className={styles.muted}>{t('불러오는 중…')}</p>
          ) : guest ? (
            <p className={styles.muted}>{t('게스트는 연결된 블로그가 없어서 기본 말투로 써요. 회원가입하면 내 블로그 글로 말투를 분석해요.')}</p>
          ) : profile?.status === 'building' ? (
            <div className={styles.progress} role="status">
              <span className={styles.spinner} aria-hidden="true" />
              {t('블로그 글 읽는 중 → 말투 정리하는 중')}
            </div>
          ) : profile?.status === 'failed' ? (
            <p className={styles.muted}>{t('블로그 글을 읽지 못했어요. 블로그가 공개 상태인지 확인하고 다시 분석해 주세요.')}</p>
          ) : toneDraft ? (
            <form id="tone-form" className={styles.toneForm} onSubmit={saveTone}>
              <label className={styles.toneField}>
                <b>{t('한 줄 요약')}</b>
                <input
                  className={styles.input}
                  value={toneDraft.summary ?? ''}
                  onChange={(e) => setToneDraft({ ...toneDraft, summary: e.target.value })}
                />
              </label>
              {GROUPS.map(([group, title, fields]) => (
                <fieldset key={group} className={styles.toneGroup}>
                  <legend>{t(title)}</legend>
                  {fields.map(([key, label, kind]) => (
                    <label key={key} className={styles.toneField}>
                      <b>{t(label)}</b>
                      <input
                        className={styles.input}
                        value={toneDraft[`${group}.${key}`] ?? ''}
                        onChange={(e) => setToneDraft({ ...toneDraft, [`${group}.${key}`]: e.target.value })}
                        placeholder={kind === 'list' ? t('쉼표(,)로 나눠 적어요') : undefined}
                      />
                    </label>
                  ))}
                </fieldset>
              ))}
              <p className={styles.hint}>{t('다음에 글에 반영할 때부터 고친 말투로 써요. [다시 분석하기]를 누르면 새 분석으로 바뀌어요.')}</p>
            </form>
          ) : lines.length === 0 ? (
            <p className={styles.muted}>{t('아직 분석한 말투가 없어요.')}</p>
          ) : (
            <>
              {f?.summary && <p className={styles.summary}>{f.summary}</p>}
              {(
                [
                  ['말투', voiceLines],
                  ['글 구조', layoutLines],
                ] as [string, [string, string][]][]
              )
                .filter(([, ls]) => ls.length)
                .map(([title, ls]) => (
                  <div key={title}>
                    <h2 className={styles.groupTitle}>{t(title)}</h2>
                    <ul className={styles.lines}>
                      {ls.map(([k, x]) => (
                        <li key={k}>
                          <b>{t(k)}</b>
                          <span>{x}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              {profile?.examples?.[0] && (
                <div className={styles.example}>
                  <span>{t('내 블로그에서 찾은 이런 문단을 참고해 써요')}</span>
                  <p>{profile.examples[0].excerpt}</p>
                </div>
              )}
            </>
          )}

          {error && <p className={styles.error}>{error}</p>}
          <div className={styles.actions}>
            {toneDraft ? (
              <>
                <button type="submit" form="tone-form" className={styles.dark} disabled={busy}>
                  {t('저장하기')}
                </button>
                <button type="button" className={styles.outline} onClick={() => setToneDraft(null)}>
                  {t('취소')}
                </button>
              </>
            ) : (
              <>
                <button type="button" className={styles.dark} onClick={reanalyze} disabled={guest || profile?.status === 'building'}>
                  {t('다시 분석하기')}
                </button>
                <Feature name="toneEdit">
                  <button
                    type="button"
                    className={styles.outline}
                    onClick={startToneEdit}
                    disabled={guest || profile?.status !== 'ready' || !profile.features}
                    title={guest ? t('게스트는 분석한 말투가 없어요') : undefined}
                  >
                    {t('말투 직접 고치기')}
                  </button>
                </Feature>
              </>
            )}
          </div>
        </section>

        <section className={styles.box}>
          <h2 className={styles.h2}>{t('최근 글에 나만의 이야기가 많았던 순서')}</h2>
          <FeatureBlock name="myStory" />
        </section>

        {!guest && <AccountSection />}
      </div>
    </main>
  );
}

function Count({ label, n }: { label: string; n?: number }) {
  return (
    <span className={styles.count}>
      <b>{n ?? '–'}</b>
      {label}
    </span>
  );
}
