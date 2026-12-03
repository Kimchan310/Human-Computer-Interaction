import { request } from './client';
import type { Profile, User } from './types';
import type { EntryState } from '../features/entry/service';
export const logout = () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
export const me = () => request<{ user: User; profile: Profile; demo_mode: boolean; entry: EntryState }>('/api/me');
