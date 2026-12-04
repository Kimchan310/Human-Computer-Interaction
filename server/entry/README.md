# 블로그 ID 기반 진입

## 구성과 범위

React/TypeScript/Vite 프론트엔드와 FastAPI/SQLite 백엔드의 기존 사용자별 소유권을 재사용한다. 이메일·비밀번호 가입/로그인, 공유 데모 로그인, 비밀번호 변경·계정 삭제·블로그 변경 API는 제거했다. `/login`은 이제 블로그 ID 진입 화면이고 `/signup`은 그 화면으로 이동한다. 네이버 OAuth는 사용하지 않는다.

블로그 ID는 공개 문체 조회 키이고, **이전 기록은 블로그 ID + 비밀번호 4자리로만 연다**(`entry_credentials`, 아래 "비밀번호 4자리"). 비밀번호 없이 `/start`에 블로그 ID를 넣으면 늘 새 작업 공간이 생기고(문체 캐시는 다시 씀) 이전 기록은 열리지 않는다. 초안·메모·사진 등은 계속 기존 user_id 기반 접근 제어를 따른다. 토큰은 sessionStorage에만 저장되며 새로고침 시 복원되고, 세션 종료 시 폐기된다. 서버 연결 실패 시에는 토큰을 삭제하지 않고 세션 복원을 재시도한다. 기존 계정 데이터는 삭제하지 않지만 이전 로그인 방식으로 접근하는 기능은 제공하지 않는다.

글 생성·질문·경험 추출·평가·차별성 분석·이미지 처리·내보내기 내부 로직은 바꾸지 않았다. 프로필을 기존 `style_profiles`에 세션별 사본으로 적용하여 `storage.latest_profile(user_id, ready_only=True)`를 사용하는 기존 소비자에 그대로 전달한다. 프로필 화면에서 직접 고친 말투는 그 세션에만 적용되며 공개 캐시나 기본 데이터 원본을 바꾸지 않는다. 공개 캐시를 임의로 재분석/덮어쓰는 동작 대신 프로필 화면은 조회·세션별 편집을 제공한다.

## 사용자 진입

1. ID 입력 → 형식 검증/소문자 정규화 → 저장된 공개 문체가 있으면 즉시 적용한다.
2. 캐시가 없으면 로딩 화면에서 최신 공개 글 최대 10개를 수집하고 기존 `style_profile.extract_profile`로 분석한다. 분석 성공 후에만 공개 캐시에 저장한다.
3. 유효한 블로그지만 글이 부족하면 지정된 안내 후 기본 프로필 선택 화면으로 간다.
4. ID 없이 진행하면 지정된 확인 팝업을 띄우고, 확인한 경우 기본 프로필 선택으로 간다.
5. ID가 잘못되었거나 명확한 미존재 응답이면 ID 재입력을 요구한다. 네트워크/차단/알 수 없는 HTML/목록 또는 본문 파싱 오류/LLM 실패는 오류 및 재시도를 제공한다. 이들을 글 부족으로 처리하지 않는다.

최소 분석 기준은 신규 진입 어댑터에만 둔다: 마커를 제외한 텍스트 100자 이상인 글이 2개 이상이며 합계 500자 이상. `crawler.sufficient_posts`에서 정책을 조정할 수 있다. 수집 대상 중 한 글이라도 본문 확인/수집에 실패하면 성공한 일부만으로 글 부족을 판정하지 않고 수집 오류로 처리한다. 기존 수집기와 분석 프롬프트는 수정하지 않았다.

## 비밀번호 4자리 (`pin.py`, `store.register` · `store.login`)

- 저장은 bcrypt 해시만 한다(`server/requirements.txt`에 `bcrypt`). 평문 저장 금지.
- 쉬운 번호는 서버에서도 막는다: 같은 숫자 4개(0000~9999), 연속 숫자(0123~6789, 9876~3210).
- ID 기준 5번 틀리면 10분 잠금(`MAX_FAILS`, `LOCK_SECONDS`). 잠긴 동안에는 맞는 번호여도 열지 않는다. 맞으면 틀린 횟수를 지운다. 잠금이 풀리면 처음부터 센다.
- IP 기준: check · register · login을 합쳐 1분에 30번이 넘으면 429(`pin.limiter`, 서버 메모리 기준이라 서버를 여러 대 띄우면 따로 센다).
- 비밀번호 4자리는 경우의 수가 1만 개뿐이라, DB 파일이 새면 해시를 풀 수 있다. 실제 보호는 잠금과 IP 제한이다.

## DB (APP_DB의 기존 SQLite 파일)

기존 테이블을 삭제하거나 컬럼을 변경하지 않는다. 앱 시작 시 다음 테이블을 추가한다.

| 테이블 | 역할 / 필드 |
|---|---|
| `blog_style_cache` | `blog_id PRIMARY KEY`, `profile` JSON(features/examples/post_count), `created_at`, `updated_at`. 성공한 개인 문체만 영구 저장 |
| `blog_style_jobs` | `blog_id PRIMARY KEY`, 작업 `generation`, `status`, `error`, `started_at`. 분석 중복 방지와 오류·재시도 상태 |
| `entry_sessions` | `user_id PRIMARY KEY`, `request_id UNIQUE`, `blog_id`, `source`(personal/default), `status`. 작업 세션과 선택 문체 연결 |
| `entry_credentials` | `blog_id PRIMARY KEY`, `user_id`, `pin_hash`(bcrypt), `failed`(틀린 횟수), `locked_until`(잠금 해제 시각, 초), `created_at`. 블로그 ID + 비밀번호 4자리 |
| `blog_publish_cycle` | `blog_id PRIMARY KEY`, `data` JSON(내 발행 주기 결과), `fetched_at`. 프로필의 발행 주기를 12시간 저장 (`publish.py`가 처음 쓸 때 만든다) |

기존 `users`에 내부 작업 공간 행을 만들되 사용자에게 이메일/비밀번호를 받지 않는다. 기존 NOT NULL 컬럼 호환용 내부 식별자와 인증 불가능한 `!` 표식을 저장한다. 기존 `auth_tokens`는 비밀 세션 토큰 용도로 재사용한다. 기본 프로필은 세션별 `style_profiles` 사본에만 저장하며 `blog_style_cache`에 쓰지 않는다.

기존 완료 프로필은 실제 해당 블로그 URL의 공개 게시글 근거가 2개 이상 있는 경우만 캐시로 이관한다. 공유 데모, 근거 없는 프로필, 신규 세션의 편집본은 이관하지 않는다. 이관은 `INSERT OR IGNORE`로 반복 실행해도 기존 캐시를 덮어쓰지 않는다.

동시 요청은 SQLite `BEGIN IMMEDIATE`와 blog_id 고유 키로 하나의 작업만 선점한다. 작업 중 30초마다 생존 시간을 갱신하며, 서버 중단 등으로 15분간 갱신이 없으면 오류/재시도를 제공한다. 재시도 generation이 달라지면 이전 작업 결과는 저장하지 않는다. 동일 브라우저 요청의 UUID v4를 재사용해 재전송으로 작업 공간이 늘어나는 것을 막는다. 이 UUID는 세션 토큰처럼 외부에 노출하지 않는다.

## 기본 프로필 담당자 연결 지점

**정확한 파일: `server/entry/default_profiles.py`의 `DEFAULT_PROFILES`**

현재 값은 `[]`이며 실제 이름·설명·말투·예시 데이터는 작성하지 않았다. 담당자는 이 목록에 아래 형식을 만족하는 객체만 추가한다. 프론트엔드에 별도의 데이터 복사본을 만들 필요가 없다.

| 필드 | 형식 / 용도 |
|---|---|
| `id` | 고유한 비어 있지 않은 문자열. 최대 100자. 선택 API의 안정적인 키 |
| `name` | 비어 있지 않은 문자열. 카드 제목 |
| `description` | 문자열. 카드 설명 |
| `profile.features.summary` | 문자열. 문체 요약 |
| `profile.features.voice` | 기존 개인 문체의 말투 객체. `tone`, `sentence_endings`(문자열 배열), `sentence_length`, `expressions`, `habits`(문자열 배열), 선택적 `scores`/`metrics` |
| `profile.features.layout` | 기존 개인 문체의 구조 객체. `paragraphing`, `image_rhythm`, `emoji`, `hashtags`, `self_promotion`, `place_info`, `subheadings`, `flow`, 선택적 `metrics` |
| `profile.examples` | `excerpt` 문자열 및 선택적 `title` 문자열 객체의 배열. 없으면 빈 배열 |

`name`/`description`은 UI 표시용이며 글쓰기 프롬프트에 섞지 않는다. `profile`은 기존 문체 데이터 형태다. 개인 블로그 게시글 수를 기본 프로필의 분석 실적으로 표기하지 않도록 기본 선택 시 post_count는 0으로 저장한다. 실제 프로필 데이터는 서버가 ID로 조회·적용하며 클라이언트가 임의 문체 JSON을 제출하지 않는다.

데이터 추가 후 백엔드를 재시작하면 `GET /api/entry/defaults`가 카드 메타데이터를 제공한다. 화면의 '목록 새로고침' 또는 화면 재진입 시 자동 표시되며 UI 수정은 필요 없다. 빈 데이터/부적합한 항목은 선택 불가로 처리하고, 목록이 비면 안내 및 비활성화된 선택 완료 버튼을 표시한다.

## API

- `POST /api/entry/check`: `{blog_id}` → `{blog_id(정규화), registered}`
- `POST /api/entry/register`: `{request_id, blog_id, pin}` → token/user/profile/entry. 이미 등록된 ID 409, 쉬운 번호·형식 오류 400
- `POST /api/entry/login`: `{blog_id, pin}` → token/user/profile/entry. 틀림 401 `{message, remaining}`, 잠김 423 `{message, locked_until}`, 미등록 404
- 위 셋은 IP 기준 1분 30번 제한(429)
- `POST /api/entry/start`: `{request_id: UUID v4, blog_id: string | null}` → token/user/profile/entry (ID 없이 진행하기. 블로그 ID를 넣어도 이전 기록은 열지 않음)
- `GET /api/entry`: 현재 토큰의 진행 상태 및 적용 프로필
- `POST /api/entry/retry`: 실패한 현재 블로그 분석 재시도
- `GET /api/entry/defaults`: 선택 가능한 기본 프로필 카드 메타데이터
- `POST /api/entry/default`: `{profile_id: string}` → 서버에서 프로필 적용
- `GET /api/entry/publish-cycle`: 내 발행 주기 → `{mine: {posts, first, last, span_days, weekly, monthly} | null, reason: null | 'no_blog' | 'few_posts' | 'error', message?}`. 블로그 RSS의 최근 글 30편 발행 시각으로 계산(표본 `웹팀_전달/publish_pattern_weekly.csv`와 같은 공식)
- `GET /api/me`, `POST /api/auth/logout`: 세션 복원/종료

미선택 상태에서는 글쓰기·메모·사진 등 기존 보호 API에 진입할 수 없다. 오류는 `invalid`, `insufficient`, `network_error`, `crawl_error`, `analysis_error`, `error`로 구분한다. 내부 LLM 예외나 자격 증명은 사용자 응답에 포함하지 않는다.

## 수정 파일

- 신규 서버: `server/entry/__init__.py`, `api.py`, `store.py`, `crawler.py`, `default_profiles.py`, `publish.py`(발행 주기), 이 문서
- 신규 UI: `frontend/src/features/entry/{EntryPage,DefaultProfileSelector,ProfileCard}.tsx`, `service.ts`, `Entry.module.css`
- 기존 연결부: `server/app.py`, `frontend/src/App.tsx`, `frontend/src/api/auth.ts`, `frontend/src/api/profile.ts`, `frontend/src/lib/auth.tsx`
- 기존 진입/프로필 UI: `frontend/src/pages/auth/{LoginPage,SignupPage}.tsx`, `frontend/src/pages/profile/{ProfilePage,AccountSection}.tsx`, `frontend/src/components/TopBar.tsx`
- 신규 문구: `frontend/src/i18n/en.ts` (기존 언어 전환 검사 호환, 기본 한국어)
- 테스트: `tests/test_entry.py`, `tests/test_entry_publish.py`, `tests/entry_helpers.py`, 기존 API/분석/사진 테스트의 로그인 준비 코드만 교체, `frontend/tests/entry.browser.cjs`

## 검증과 실행

- 기존 Python 테스트 및 신규 진입 테스트: `python -m pytest -q`
- 프론트엔드: `cd frontend && npm test && npm run build`
- 브라우저 테스트: 별도 터미널에서 `cd frontend && npm run dev -- --host 127.0.0.1 --port 5188 --strictPort`
- Chrome과 Playwright가 있는 환경에서 저장소 루트 기준 `PLAYWRIGHT_MODULE=/설치경로/playwright node frontend/tests/entry.browser.cjs`. 임시 설치 가능: `npm install --prefix /tmp/goodnavers-ui-check playwright` 후 `PLAYWRIGHT_MODULE=/tmp/goodnavers-ui-check/node_modules/playwright` 사용. 저장소 의존성을 추가하지 않아도 된다.

브라우저 테스트의 카드 데이터는 테스트 fixture이며 실제 기본 데이터 파일에는 넣지 않는다. API는 전부 모의 처리하여 진입 팝업, 빈 목록, 선택 적용, 오류 재시도, 세션 복원을 검사한다. 백엔드 테스트는 실제 SQLite와 기존 문체 추출 함수를 사용하며 네이버/LLM 응답만 대체한다.

실제 수집 확인: 네이버 공식 공개 블로그에서 10개 게시글 수집. 실제 유료 LLM을 통한 문체 분석 품질 검증은 수행하지 않았다. 진입의 개인 문체 생성은 기존 서버 LLM 설정이 필요하며, DEMO_MODE에서 사용하는 가짜 문체를 공유 캐시에 저장하지 않도록 진입 분석은 실제 LLM 래퍼를 사용한다. 기본 프로필 데이터가 없으면 무 ID/글 부족 경로는 선택 화면에서 대기한다. 정상 개인 문체가 캐시된 경우 외부 호출 없이 진입한다.

최종 로컬 검증 결과: Python 179개, 프론트엔드 32개 테스트 및 TypeScript/프로덕션 빌드 통과. Chrome 진입 시나리오 7개 통과. 기존 Starlette/httpx 사용 중단 예정 경고 1개가 남아 있으며 기능 실패는 없다.
