import { request, requestBlob } from './client';
import type { Photo, SessionState } from './types';

/** analyzing: 서버가 비슷한 사진 묶기·설명 중, captioning: 사진 설명 기능이 켜져 있음 */
export type PhotoList = { photos: Photo[]; analyzing: boolean; captioning: boolean };

export const listPhotos = (sessionId: string) => request<PhotoList>(`/api/sessions/${sessionId}/photos`);

export type UploadResult = PhotoList & { added: Photo[]; errors: { filename: string; error: string }[] };

export function uploadPhotos(sessionId: string, files: File[]) {
  const form = new FormData();
  files.forEach((f) => form.append('files', f));
  return request<UploadResult>(`/api/sessions/${sessionId}/photos`, { method: 'POST', body: form });
}

/** excluded = 사용자가 뺀 사진 (자동 배치·질문에 다시 쓰지 않음), active = 다시 쓰기, candidate = 다른 컷으로 바꾼 원래 사진 */
export const setPhotoStatus = (photoId: string, status: Photo['status']) =>
  request<{ photo: Photo }>(`/api/photos/${photoId}`, { method: 'PUT', body: { status } });

export const photoBlob = (photoId: string, size: 'thumb' | 'full') => requestBlob(`/api/photos/${photoId}/${size}`);

/** 사진 자동 배치. all=true: 남은 사진 모두를 모든 빈칸에서 고른다 ([자동으로 넣기]). */
export const placePhotos = (sessionId: string, all = false) =>
  request<{ state: SessionState; placed_blocks: string[]; count: number }>(`/api/sessions/${sessionId}/photos/place`, {
    method: 'POST',
    body: { all },
    llm: true,
  });

/** 글 완성 뒤 남은 사진으로 경험 질문 만들기 (이미 있으면 그대로) */
export const askPhotoQuestions = (sessionId: string) =>
  request<{ state: SessionState }>(`/api/sessions/${sessionId}/photo-questions`, { method: 'POST', llm: true });

/** 답하면 문단 + 사진이 글에 들어간다. skip이면 다시 묻지 않는다. */
export const answerPhotoQuestion = (sessionId: string, photoId: string, body: { answer?: string; skip?: boolean }) =>
  request<{ state: SessionState; added: string[] }>(`/api/sessions/${sessionId}/photo-questions/${photoId}`, {
    method: 'POST',
    body,
    llm: !body.skip,
  });

/** 대표 사진 추천: 글에 들어간 사진 중 한 장 + 이유. 글·사진이 그대로면 저장된 추천을 돌려준다. */
export const recommendCover = (sessionId: string) =>
  request<{ state: SessionState }>(`/api/sessions/${sessionId}/cover`, { method: 'POST', llm: true });

/** 대표 사진 직접 고르기 (글에 들어간 사진만) */
export const chooseCover = (sessionId: string, photoId: string) =>
  request<{ state: SessionState }>(`/api/sessions/${sessionId}/cover`, { method: 'PUT', body: { photo_id: photoId } });
