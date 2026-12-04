# 백엔드에 있으면 좋을 API

프런트는 백엔드(`server/`, `prompts/`, `rag/`, `db/`)를 고치지 않는다 (아래 '이미 추가한 API'만 예외). 아래 API가 생기면 `src/features.ts`에서 해당 스위치를 켜면 된다.
수정 크기가 작은 것부터 정렬했다 (`design/DESIGN.md` 7-4).

| 기능 스위치 | 수정 크기 | 고칠 곳 | 필요한 요청 / 응답 | 비고 |
|---|---|---|---|---|
| `questionHints` | 작음 | `prompts/question_loop/step4_tail_question.md`, `step5_followup.md`, `server/question_loop.py` 스키마, `Message`에 `hints` | 질문마다 `hints: string[]` (2~3개) | 지금은 힌트 줄을 숨김 |
| `myStory` | 작음 | `server/metrics.py` `compute_metrics` | `metrics.sentences: [{index, text, label}]` 또는 `distinct_sentences: string[]` | 서버는 문장별 판정을 이미 하고 버림. 돌려주기만 하면 형광펜·"N곳"이 됨 |
| 완성 표시 · 글 삭제 | 작음 | `server/app.py`, `server/storage.py` | `POST /api/sessions/{id}/done`, `DELETE /api/sessions/{id}`, 목록에 `status`, 첫 문단 | 지금 완성 여부는 브라우저에만 저장 (다른 기기에서는 모름) |
| `memoToPost` (메모 연결) | 작음 | `server/app.py` | 세션 목록·상태에 `memo_id` | 지금은 메모를 첫 답으로 보내서 "글 씀" 표시는 브라우저에만 |
| `memoClassify` | 작음 | 새 API + 프롬프트 (`server/app.py`, `prompts/`) | 메모 저장/수정 시 키워드 2~3개와 분류(place / menu / moment / feel) 추출, 기존 키워드 목록과 맞추기 · 요청: `{ text, existingKeywords[] }` 응답: `{ keywords: [{ word, cat }] }` | 글감 지도·해시태그. 메모 화면(`design/DESIGN.md` 5-7)에는 지도가 없어서 지금 프런트에서는 쓰지 않음 |
| CORS | 작음 | `server/app.py` | 배포 주소를 `allow_origins`에 | 지금은 `localhost:3000`만 허용. 개발 중엔 Vite 프록시, 배포 땐 같은 주소에서 내보내거나 프록시로 해결 |
| (성능) 첫 답 시간 | 작음~중간 | `server/question_loop.py` Step 3 | — | 새 글의 첫 답이 50~70초 걸림 (참고 글 10편 측면 추출). 글 길이를 줄이거나 문서 수를 줄이면 빨라짐. 프런트는 150초까지 기다림 |
| `postType` | 작음~중간 | `prompts/question_loop/step1_query.md`, `SessionState` | Step 1 출력에 `post_type: 'single' \| 'course' \| 'product'`, 바꾸는 `PUT /api/sessions/{id}/post_type` | 고르면 질문 방향이 바뀌어야 함 |
| `titleSuggest` | 중간 | 새 API + 프롬프트 | `POST /api/sessions/{id}/titles` → `{titles: string[3]}` | 제목은 글 반영 때 자동으로만 생김 |
| `paragraphEdit` | 중간 | 새 API + 프롬프트 (`draft.md` 재사용) | `POST /api/sessions/{id}/blocks/{block_id}/rewrite {instruction}` → `state` | 더 짧게 / 담백하게 / 다시 쓰기 |
| `pauseRequests` | 중간 | `server/question_loop.py`, `server/app.py` | 질문이 끝난 뒤에도 부탁 메시지를 받아 글에 반영 (`POST messages`가 지금은 종료 문구만 돌려줌) | "전체 다듬기", "빠진 얘기 있어?" |
| `pauseQuestions` (다시 받기) | 중간 | `server/question_loop.py` | 멈춘 질문부터 다시 묻기 | 지금은 `continue`라 지표 계산 후 빠진 주제부터 새로 물음 |
| 게스트 정리 | 중간 | `server/storage.py` | 오래된 게스트 계정 지우기, 또는 게스트 전용 `POST /api/auth/guest` | 체험할 때마다 계정이 하나씩 쌓임 |
| `guestMigrate` | 중간 | `server/app.py` | 게스트 글·메모를 새 계정으로 옮기기 | |
| 사용량 제한 | 중간 | `server/app.py` | 사용자·IP당 하루 호출 수 제한 | 지금은 프런트가 브라우저당 하루 50회만 셈 (우회 가능). 공개 전 LLM 비용 확인 필요 |
| `progressStream` (SSE) | 큼 | `server/app.py`, `server/question_loop.py` | 단계별 진행 상태 스트리밍 | 지금은 실제 두 요청(질문 → 글 반영) 순서로 2단계만 보여 줌 |
| `photoUpload` · `photoOrganize` · `photoPanel` | 큼 | 새 모듈 + 저장소 | 사진 올리기, 묶기, 읽기, 넣을 자리 찾기 | |
| `doneSummary` | 큼 | `myStory` + 사진 | 대표 사진 추천, 사진에서 찾은 이야기 | `doneMissingTopics`(빠진 주제 안내)만 지표로 가능 |
| `insight` | — | 시안 없음 | | |

## 이미 추가한 API

허락을 받고 `server/app.py`, `server/storage.py`에 직접 넣었다.
비밀번호 바꾸기·탈퇴는 프로필 맨 아래 "계정" 박스에 있다 (게스트에게는 안 보임).

| 기능 스위치 | 요청 | 하는 일 |
|---|---|---|
| 프로필 > 계정 | `POST /api/me/password {current_password, new_password}` | 현재 비밀번호 확인 후 바꿈. 지금 토큰만 남기고 다른 로그인은 끊음 |
| 프로필 > 계정 | `DELETE /api/me {password}` | 비밀번호 확인 후 계정과 글·메모·말투 분석·토큰을 모두 지움 |
| 경험 메모 > [수정] | `PUT /api/memos/{id} {text}` | 메모 내용만 바꿈. 처음 쓴 날(`created_at`)은 그대로, `updated_at`만 남김. 예전 DB에는 `updated_at` 칸만 더함 (기존 메모 그대로) |
| `blogChange` | `PUT /api/me/blog {blog_url, blog_name?}` | 주소를 바꾸고 예전 블로그 글은 지운 뒤 말투를 다시 분석 (분석 중이면 409) |
| `toneEdit` | `PUT /api/profile/features {tone, habits, …}` | 가장 최근 분석에서 보낸 항목만 바꿈. '다시 분석'하면 새 분석으로 바뀜 |

- 비밀번호가 틀리면 401이 아니라 400으로 답한다. 401은 화면에서 '로그인 풀림'으로 처리하기 때문이다.
- 함께 쓰는 데모 계정(`/api/auth/demo`)은 계정 API 네 개 모두 403이다.

## 닉네임

서버에 닉네임 칸이 없어서 지금은 브라우저(localStorage `nickname:{user_id}`)에 저장한다 (`src/lib/nickname.ts`). 다른 기기·브라우저에서는 블로그 ID로 보인다. 서버에 `users.nickname`과 수정 API가 생기면 `useNickname`만 바꾸면 된다.
