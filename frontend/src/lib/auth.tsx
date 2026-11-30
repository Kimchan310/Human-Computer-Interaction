/**
 * 로그인 상태. 게스트(로그인 없이 체험하기)는 누를 때마다 새 일회용 계정이고, 토큰은 sessionStorage에 둔다.
 * 그래서 창(탭)을 닫거나 로그아웃하면 그 체험은 끝나고 다시 볼 수 없다.
 * 이메일로 로그인한 계정은 localStorage에 둔다.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import * as authApi from '../api/auth';
import { setToken, setUnauthorizedHandler } from '../api/client';
import type { AuthResponse, User } from '../api/types';
import { readJSON, removeKey, writeJSON } from '../lib/storage';

type Saved = { token: string; guest: boolean };

type AuthValue = {
  user: User | null;
  guest: boolean;
  ready: boolean;
  startGuest: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  signup: (email: string, password: string, blogId: string) => Promise<void>;
  logout: () => Promise<void>;
  /** 블로그를 바꾼 뒤 서버가 돌려준 사용자 정보로 바꾼다 */
  updateUser: (user: User) => void;
  /** 탈퇴한 뒤: 서버에 로그아웃을 보내지 않고 이 브라우저의 로그인만 지운다 */
  forget: () => void;
};

const AuthContext = createContext<AuthValue | null>(null);

function loadSaved(): Saved | null {
  return readJSON<Saved | null>('auth', null, 'session') ?? readJSON<Saved | null>('auth', null, 'local');
}

function save(saved: Saved | null) {
  removeKey('auth', 'session');
  removeKey('auth', 'local');
  if (saved) writeJSON('auth', saved, saved.guest ? 'session' : 'local');
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [guest, setGuest] = useState(false);
  const [ready, setReady] = useState(false);

  const clear = useCallback(() => {
    save(null);
    setToken(null);
    setUser(null);
    setGuest(false);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(clear);
    const saved = loadSaved();
    if (!saved) {
      setReady(true);
      return;
    }
    setToken(saved.token);
    authApi
      .me()
      .then((r) => {
        setUser(r.user);
        setGuest(saved.guest);
      })
      .catch(clear)
      .finally(() => setReady(true));
    return () => setUnauthorizedHandler(null);
  }, [clear]);

  const enter = useCallback((r: AuthResponse, isGuest: boolean) => {
    save({ token: r.token, guest: isGuest });
    setToken(r.token);
    setUser(r.user);
    setGuest(isGuest);
  }, []);

  const value = useMemo<AuthValue>(
    () => ({
      user,
      guest,
      ready,
      startGuest: async () => enter(await authApi.guest(), true),
      login: async (email, password) => enter(await authApi.login(email.trim().toLowerCase(), password), false),
      signup: async (email, password, blogId) => enter(await authApi.signup(email.trim().toLowerCase(), password, blogId), false),
      logout: async () => {
        try {
          await authApi.logout();
        } catch {
          /* 이미 만료됐어도 로그아웃은 된다 */
        }
        clear();
      },
      updateUser: setUser,
      forget: clear,
    }),
    [user, guest, ready, enter, clear],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(AuthContext);
  if (!v) throw new Error('useAuth는 AuthProvider 안에서만 쓸 수 있어요');
  return v;
}
