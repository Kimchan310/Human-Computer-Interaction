import { request } from './client';
import type { AuthResponse, Profile, User } from './types';

export const login = (email: string, password: string) =>
  request<AuthResponse>('/api/auth/login', { method: 'POST', body: { email, password } });

export const signup = (email: string, password: string, blogId: string) =>
  request<AuthResponse>('/api/auth/signup', {
    method: 'POST',
    body: { email, password, blog_name: blogId, blog_url: `https://blog.naver.com/${blogId}` },
  });

export const logout = () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });

export const me = () => request<{ user: User; profile: Profile; demo_mode: boolean }>('/api/me');

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * 게스트: 누를 때마다 새 일회용 계정을 만든다 (공유 데모 계정은 모든 게스트가 섞여서 쓰지 않는다).
 * 블로그 아이디는 대문자가 들어가고 20자가 넘어 실제 네이버 아이디가 될 수 없다.
 * 그래서 서버의 말투 분석은 남의 블로그를 읽지 않고 실패하며, 글은 기본 말투로 쓰인다.
 */
export function guest() {
  const id = randomHex(8);
  return request<AuthResponse>('/api/auth/signup', {
    method: 'POST',
    body: {
      email: `guest-${id}@guest.matbo`,
      password: randomHex(16),
      blog_name: '게스트',
      blog_url: `https://blog.naver.com/MATBO-GUEST-${id.toUpperCase()}`,
    },
  });
}

/** 비밀번호 바꾸기. 다른 기기의 로그인은 풀리고 지금 창은 그대로다. 현재 비밀번호가 틀리면 400. */
export const changePassword = (currentPassword: string, newPassword: string) =>
  request<{ ok: boolean }>('/api/me/password', {
    method: 'POST',
    body: { current_password: currentPassword, new_password: newPassword },
  });

/** 탈퇴. 계정과 글·메모·말투 분석을 모두 지운다. */
export const deleteAccount = (password: string) =>
  request<{ ok: boolean }>('/api/me', { method: 'DELETE', body: { password } });

/** 블로그 바꾸기. 서버가 새 블로그로 말투를 다시 분석하기 시작한다 (profile.status = building). */
export const changeBlog = (blogId: string) =>
  request<{ user: User; profile: Profile }>('/api/me/blog', {
    method: 'PUT',
    body: { blog_url: `https://blog.naver.com/${blogId}`, blog_name: blogId },
  });
