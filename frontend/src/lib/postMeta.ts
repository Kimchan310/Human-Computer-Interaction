/**
 * 백엔드에 없는 글 정보를 브라우저에 저장한다 (BACKEND_TODO.md "완성 표시", "메모 연결").
 * 사용자마다 따로 저장한다. 다른 기기에서는 보이지 않는다.
 */
import { readJSON, writeJSON } from './storage';

export type StartMode = 'free' | 'memo' | 'idle';
/** first: 홈 입력창에 적은 첫 답 (글쓰기 화면이 열리면 한 번 보낸다) */
export type StartMeta = { mode: StartMode; memoId?: string; first?: string };

const list = (key: string) => readJSON<string[]>(key, []);
const addTo = (key: string, id: string) => {
  const xs = list(key);
  if (!xs.includes(id)) writeJSON(key, [...xs, id]);
};
const removeFrom = (key: string, id: string) => writeJSON(key, list(key).filter((x) => x !== id));

/** [작성 완료]를 누른 글 */
export const doneIds = (user: string) => list(`done:${user}`);
export const markDone = (user: string, id: string) => addTo(`done:${user}`, id);
export const markDraft = (user: string, id: string) => removeFrom(`done:${user}`, id);

/** 글로 쓴 메모 ("글로 씀" 표시) */
export const usedMemoIds = (user: string) => list(`memo-used:${user}`);
/** 메모 id → 그 메모로 쓴 글 id. 예전에 표시한 메모는 글 id가 없다 (그때는 "글로 씀"만 보인다). */
export const memoPostIds = (user: string) => readJSON<Record<string, string>>(`memo-post:${user}`, {});
export const markMemoUsed = (user: string, memoId: string, postId?: string) => {
  addTo(`memo-used:${user}`, memoId);
  if (postId) writeJSON(`memo-post:${user}`, { ...memoPostIds(user), [memoId]: postId });
};

/** 글을 어떻게 시작했는지 (1-1 / 1-2 / 1-3의 첫 메시지) */
export const startMeta = (user: string, id: string) => readJSON<StartMeta | null>(`start:${user}:${id}`, null);
export const saveStartMeta = (user: string, id: string, meta: StartMeta) => writeJSON(`start:${user}:${id}`, meta);
