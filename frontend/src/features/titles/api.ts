import { request } from '../../api/client';
import type { SessionState } from '../../api/types';
export type TitleOption = { id: string; title: string };
export type Titles = { body_key: string; recommended_titles: TitleOption[]; analysis_status?: string; confirmed_title?: string };
export const getTitles = (id: string) => request<Titles>(`/api/sessions/${id}/titles`);
export const recommendTitles = (id: string, regenerate: boolean) => request<Titles>(`/api/sessions/${id}/titles`, { method: 'POST', body: { regenerate }, llm: true });
export const confirmTitle = (id: string, title: string, bodyKey: string) => request<{state: SessionState}>(`/api/sessions/${id}/title`, { method: 'PUT', body: { title, body_key: bodyKey } });
