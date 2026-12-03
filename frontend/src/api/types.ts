/** 백엔드 응답 모양. server/state.py의 public_view(), server/storage.py와 같다. 백엔드는 고치지 않는다. */

export type User = {
  id: number;
  email: string;
  blog_name: string;
  blog_url: string;
  is_demo: boolean;
};

export type Profile = {
  id: number;
  status: 'building' | 'ready' | 'failed';
  error: string | null;
  features: Record<string, unknown> | null;
  examples: { post_index: number; excerpt: string; title?: string }[];
  post_count: number;
  created_at: string;
} | null;

export type AuthResponse = { token: string; user: User; profile: Profile };

export type BackendMessage = {
  role: 'user' | 'assistant';
  content: string;
  kind: 'normal' | 'memo' | 'skip' | 'request'; // request: 답이 아니라 글 수정 부탁
  include: boolean;
  empathy: string;
  reason: string | null;
};

export type BackendBlock = { id: string; text: string; locked: boolean };

export type BackendArticle = {
  title: string;
  title_locked: boolean;
  blocks: BackendBlock[];
  deleted_texts: string[];
};

export type BackendMetrics = {
  coverage: number | null;
  distinctiveness: number;
  must_have: string[];
  covered: string[];
  missing: string[];
  sentence_count: number;
  text_hash: string;
  progress: number; // 0~1, 1이면 글 완성 (서버가 질문을 끝냄)
  length_ratio: number;
  length_target: number;
  distinct_count: number;
};

export type AskedQuestion = {
  question: string;
  target: string;
  kind: 'tail' | 'followup' | 'opening';
  reason: string | null;
};

export type SessionState = {
  session_id: string;
  conversation: BackendMessage[];
  current_question: AskedQuestion | null;
  round: number;
  aspect_map: Record<string, Record<string, string[]>>;
  references: { doc_id: string; title: string; url: string }[];
  finished: boolean;
  finish_reason: 'no_more_docs' | 'max_rounds' | 'user_stop' | 'complete' | null;
  article: BackendArticle;
  draft_stale: boolean;
  needs_final: boolean;
  needs_topic: boolean;
  metrics: BackendMetrics | null;
  metrics_stale: boolean;
  progress: number; // 진행도 0~1 (숫자는 보여 주지 않고 칸으로)
  suggest_topic: string | null; // 분량은 충분한데 빠진 '들어가야 할 내용' 하나
};

export type SessionSummary = { id: string; title: string; created_at: string; updated_at: string };

/** 메모. created_at은 처음 쓴 날(화면에 보이는 날짜), updated_at은 고친 날(화면에는 안 보임, 예전 메모는 없음) */
export type Memo = { id: string; text: string; created_at: string; updated_at?: string | null };

/** 메모에서 뽑은 키워드 (memoClassify) */
export type MemoCat = 'place' | 'menu' | 'moment' | 'feel';
export type MemoKeyword = { word: string; cat: MemoCat };
