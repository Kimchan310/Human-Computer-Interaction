/** 현재 작업 세션의 문체 조회·편집. 공유 캐시 및 기본 프로필 원본은 수정하지 않는다. */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { listMemos } from '../../api/memos';
import { editTone, getProfile, splitFeatures, type LayoutFeatures, type VoiceFeatures } from '../../api/profile';
import type { Profile } from '../../api/types';
import { Feature, FeatureBlock } from '../../components/Feature';
import { useAuth } from '../../lib/auth';
import { shortDate } from '../../lib/date';
import { usePosts } from '../../lib/posts';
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
  const { user, entry } = useAuth();
  const { posts } = usePosts(String(user?.id ?? ''));
  const [memoCount, setMemoCount] = useState<number | null>(null);
  const [profile, setProfile] = useState<Profile>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
            <span className={styles.avatar}>{(user.blog_name[0] ?? '?').toUpperCase()}</span>
            <div className={styles.meText}>
              <b>{user.blog_name}</b>
              <span className={styles.blogRow}>
                {user.blog_url ? `blog.naver.com/${blogId}` : t('기본 문체로 작성해요')}
              </span>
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
                {entry?.source === 'default' ? t('선택한 기본 문체') : t('블로그 공개 글 {n}개를 읽었어요', { n: profile.post_count })} · {shortDate(profile.created_at)}
              </span>
            )}
          </div>

          {!loaded ? (
            <p className={styles.muted}>{t('불러오는 중…')}</p>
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

                <Feature name="toneEdit">
                  <button
                    type="button"
                    className={styles.outline}
                    onClick={startToneEdit}
                    disabled={profile?.status !== 'ready' || !profile.features}
                    title={t('변경 내용은 현재 세션에만 적용됩니다')}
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

        <AccountSection />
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
