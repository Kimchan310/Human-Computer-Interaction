/**
 * 닉네임: 화면에 부를 이름. 처음에는 블로그 ID(없으면 '게스트'), 프로필에서 바꿀 수 있다.
 * 서버에 닉네임 칸이 없어서 브라우저에 사용자별로 저장한다 (BACKEND_TODO.md).
 */
import { useCallback, useEffect, useState } from 'react';
import { t } from '../i18n';
import { useAuth } from './auth';
import { blogIdOf } from './blog';
import { readJSON, removeKey, writeJSON } from './storage';

const EVENT = 'nickname-change';
export const NICKNAME_MAX = 20;
const keyOf = (userId: number) => `nickname:${userId}`;

export function useNickname(): { nickname: string; fallback: string; save: (name: string) => void } {
  const { user, guest } = useAuth();
  const blogId = user ? blogIdOf(user.blog_url) : '';
  const fallback = guest || !blogId ? t('게스트') : blogId;
  const read = useCallback(() => (user ? readJSON<string>(keyOf(user.id), '') : ''), [user]);
  const [saved, setSaved] = useState(read);

  useEffect(() => {
    setSaved(read());
    const sync = () => setSaved(read());
    window.addEventListener(EVENT, sync);
    return () => window.removeEventListener(EVENT, sync);
  }, [read]);

  const save = useCallback(
    (name: string) => {
      if (!user) return;
      const clean = name.trim().slice(0, NICKNAME_MAX);
      // 비우면 처음 이름(블로그 ID)으로 돌아간다
      if (clean && clean !== fallback) writeJSON(keyOf(user.id), clean);
      else removeKey(keyOf(user.id));
      window.dispatchEvent(new Event(EVENT));
    },
    [user, fallback],
  );

  return { nickname: saved || fallback, fallback, save };
}
