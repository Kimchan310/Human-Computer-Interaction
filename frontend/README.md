# MATBO 맛보 — 새 화면 (frontend)

`design/matbo-design/SPEC.md`와 시안(`design/matbo-design/screens/`)대로 만드는 화면입니다.
React + Vite + TypeScript, 라우팅은 react-router, 스타일은 CSS Modules입니다.
백엔드(`server/`)는 계정 API 4개(비밀번호 바꾸기, 탈퇴, 블로그 바꾸기, 말투 고치기)와 메모 수정 API만 더했고 나머지는 그대로 씁니다.

## 실행

필요한 것: Node.js 20 이상, 백엔드 실행 환경(저장소 루트 `README.md` 참고).

1. **백엔드** (저장소 루트에서, 실제 AI 모드)
   ```sh
   uvicorn server.app:app --port 8000
   ```
   `DEMO_MODE=1`을 붙이면 가짜 AI로 돌아갑니다. `http://localhost:8000/healthz`에서 `demo_mode`로 확인할 수 있어요.

2. **화면** (이 폴더에서)
   ```sh
   npm install
   npm run dev
   ```
   브라우저에서 http://localhost:5173 을 엽니다. `/api` 요청은 Vite가 백엔드(`http://localhost:8000`)로 넘겨서 CORS 설정이 필요 없어요.
   백엔드 주소가 다르면 `.env.example`을 `.env.local`로 복사해 `VITE_PROXY_TARGET`을 바꿉니다.

| 명령 | 하는 일 |
|---|---|
| `npm run dev` | 개발 서버 (5173) |
| `npm run typecheck` | 타입 검사 |
| `npm test` | 단위 테스트 |
| `npm run build` | 배포용 파일을 `dist/`에 만들기 |

## 폴더

```
src/
├── main.tsx  App.tsx        시작점, 화면 주소
├── features.ts              기능 스위치 (꺼진 기능은 "준비 중이에요")
├── i18n/                    한국어 | English (화면 글자만, en.ts가 영어 사전)
├── styles/global.css        색·글꼴 토큰
├── api/                     백엔드 통신 (client, auth, sessions, types, convert)
├── lib/                     로그인 상태, 브라우저 저장, 하루 사용량, 한국어 서수
├── components/              상단 바, 기능 스위치 부품, 아이콘
└── pages/                   화면별 폴더 (write/ = 글쓰기)
```

## 화면

시안(`design/matbo-design/screens/`)의 모든 화면이 있어요. 시안 속 예시 글·메모는 넣지 않고 실제 데이터만 보여 줘요.

| 화면 | 주소 | 비고 |
|---|---|---|
| 로그인 · 회원가입 | `/login`, `/signup` | 이메일로 로그인. [로그인 없이 체험하기]는 누를 때마다 새 일회용 계정 |
| 홈 | `/` | 최근 글 3개, 최근 메모. 처음 사용자는 안내 |
| 글쓰기 시작 | `/write` | 1-1 / 1-2 / 1-3, 이어 쓰기 바 |
| 2-2 대화 | `/write/:id` | 실제 AI 질문 → 글 반영, 결과 카드·되돌리기, 질문 이유, 건너뛰기, 멈추기/다시 받기, 문단 잠금·직접 쓰기, 주제 칩 |
| 3-1 작성 완료 | `/posts/:id` | 네이버용 복사, 빠진 주제 안내, 더 쓰러 가기 |
| 경험 메모 | `/memo` | 메모 저장·수정·삭제, 메모지 넘기기, 이 메모로 글쓰기. 글감 지도 키워드는 "준비 중" (`memoClassify`) |
| 내 글 | `/posts` | 쓰다 만 글 / 완성한 글 (그리드형) |
| 프로필 | `/profile` | 말투 분석 보기·다시 분석·직접 고치기, 블로그 바꾸기, 비밀번호 바꾸기·탈퇴 |
| 인사이트 | `/insight` | 시안이 없어 "준비 중" |

API가 없는 기능(힌트, 글 종류, 문단 고치기, 제목 추천, 사진, 나만의 이야기, 메모 분류 등)은 화면에 보이되 흐리게 막혀 있고 "준비 중이에요"가 떠요.

## 한국어 | English

오른쪽 위에서 고르면 **버튼과 안내만** 영어로 바뀌어요. AI 질문과 글·메모 내용은 한국어 그대로예요 (블로그 글은 한국어로 쓰기 때문).

화면에 글자를 새로 넣을 때는 `t('한국어 문구')`로 감싸고 `src/i18n/en.ts`에 영어를 적어요. 숫자는 `t('{n}개', { n: 3 })`.
빠뜨리면 `npm test`가 어느 파일 몇째 줄인지 알려 줘요.

백엔드에 없어서 꺼 둔 기능과 필요한 API는 [BACKEND_TODO.md](BACKEND_TODO.md)에 있어요.
