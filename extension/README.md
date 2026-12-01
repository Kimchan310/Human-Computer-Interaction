# Good Navers 네이버 내보내기

## 구현과 데이터 흐름

현재 프로젝트는 React/TypeScript/Vite 프런트, FastAPI 서버, SQLite 작성 세션 저장소를 사용합니다. `server/state.py`의 Article은 제목과 텍스트 blocks를 저장하고, 프런트의 완료 화면은 GET /api/sessions/{id}의 article을 렌더링합니다. 기존 에디터는 리치 HTML 에디터가 아니라 문단 단위 UI이며 굵게/링크 같은 인라인 서식과 이미지 저장 API는 없습니다.

이번 변경은 완료 화면의 최종 article을 직접 이용합니다. 백엔드·DB·인증·AI 프롬프트는 변경하지 않았습니다. 문단, 줄바꿈, 이미지, 캡션과 순서를 내보냅니다. 새 업로드 저장소 대신 내보내기 화면에서 공개 HTTPS 사진 URL과 문단 뒤 위치를 지정하는 최소 연결을 제공합니다. **사진 추가 정보는 현재 완료 화면의 메모리에만 있고 새로고침/이동 시 사라집니다.** 기존에 없던 업로드·사진 추천 기능이 구현된 것은 아닙니다.

자동/수동 경로 모두 `shared/content.js`의 serializeContent를 사용합니다. 글을 임의 HTML로 실행하지 않고 paragraph/image 목록에서 안전한 HTML과 plainText를 생성합니다. 제목은 본문과 분리됩니다. 기존 복사 유틸리티도 이 모듈을 사용합니다.

웹 → runtime.sendMessage(extensionId, {type: EXPORT, id, content}) → onMessageExternal → storage.session 요청 저장 → 네이버 새 탭 → content.js iframe 탐색 → CLAIM으로 한 프레임만 입력 권한 획득 → 기존 PoC 방식의 제목 execCommand와 본문 ClipboardEvent → DOM 텍스트·사진 로딩 및 교차 순서 확인 → RESULT → 웹 STATUS 폴링.

- 하드코딩 콘텐츠나 확장 아이콘 클릭 없음. 다른 글도 매번 동적 전달.
- 브라우저가 기존 로그인 상태로 네이버에 접근하며, 앱/확장은 비밀번호·쿠키를 읽거나 저장하지 않음.
- 발행 버튼을 누르는 코드는 없음. 완료는 '편집기 입력 확인'이며 게시 완료가 아님.
- 원래 `~/Downloads/naver-extension-test`는 수정하지 않음.

## 설치와 로컬 실행

1. 저장소 루트에서 기존 README대로 Python 의존성을 설치하고 서버를 실행합니다. 키 없이 기능을 확인하려면:

   ```sh
   DEMO_MODE=1 python -m uvicorn server.app:app --port 8000
   ```

2. Chrome 주소창에 `chrome://extensions`를 입력합니다. 개발자 모드를 켜고 **압축해제된 확장 프로그램을 로드**로 이 `extension/` 폴더를 선택합니다.
3. 표시된 확장 ID를 복사해 `frontend/.env.local`에 설정합니다. 확장 ID는 비밀이 아닙니다.

   ```dotenv
   VITE_NAVER_EXTENSION_ID=여기에_32자리_확장_ID
   ```

4. 프런트 실행:

   ```sh
   cd frontend
   npm ci
   npm run dev
   ```

5. `http://localhost:5173`에서 글을 완료하고 내보내기 패널을 사용합니다. 기존 3000 포트 정적 UI와 혼동하지 마세요. 로그인은 네이버 탭에서 사용자가 직접 합니다.

확장 프로그램은 사용자별 최초 설치가 필요합니다. 내용 변경 시 새로고침은 필요 없으며, **확장 코드 자체를 개발 중 수정한 경우에만** 확장 관리 화면에서 다시 로드합니다. 환경변수 수정 시 Vite를 재시작합니다. 사용자마다 unpacked 확장 ID가 다를 수 있으므로 배포 시 고정된 배포 확장 ID를 설정해야 합니다. Chrome 웹스토어 등록은 수행하지 않았습니다.

## 배포 환경 설정

실제 주소가 아직 제공되지 않았으므로 현재 허용 주소는 localhost:5173과 127.0.0.1:5173입니다. 배포 시 세 곳을 맞춥니다.

1. `config.js`의 ALLOWED_ORIGINS에 정확한 HTTPS origin을 추가.
2. `manifest.json`의 externally_connectable.matches에 해당 주소의 `https://서비스도메인/*` 추가.
3. 해당 확장 ID를 프런트 빌드 환경의 VITE_NAVER_EXTENSION_ID에 설정 후 재빌드.

개발용 manifest 패턴은 포트 제한이 없으므로 background에서 정확한 origin/포트를 다시 검증합니다. 네이버 권한은 blog.naver.com에만 요청합니다. 외부 페이지 메시지와 프레임 메시지를 별도로 검증합니다.

## 상태·중복·개인정보 처리

- 요청 ID별 owner tab, Naver tab, origin, frame ID를 분리합니다. 같은 요청 ID를 반복 보내도 탭을 추가하지 않습니다.
- 한 웹 탭에서 동시에 한 건, 전체 다섯 건까지만 진행합니다.
- content script의 페이지 플래그와 원자적 CLAIM으로 여러 iframe의 중복 입력을 방지합니다.
- service worker 이벤트는 최상위에서 등록하고 작업은 storage.session에 저장해 워커 재시작 시 유지합니다. 브라우저 종료 후에는 이어가지 않습니다.
- 완료/실패 시 본문을 즉시 제거합니다. 10분 만료 시 실패 처리하며 이후 상태 기록도 정리합니다.
- 이미 내용이 있는 편집기에는 덧붙이지 않습니다. 기존 초안 복원/안내창 때문에 실패하면 네이버에서 정리 후 새 요청을 사용하세요.
- 입력 도중 이동·닫기·응답 유실 시 자동 재입력을 하지 않습니다. 중복 입력보다 실패 안내를 우선합니다.
- 웹 화면을 닫거나 이동하면 진행 표시 폴링은 멈추지만 이미 열린 네이버 탭의 작업은 계속될 수 있습니다. 재시도 전에 해당 탭을 확인하세요.

## 이미지와 수동 복사

HTTPS URL만 지원하며 localhost, 사설 IP 리터럴, blob/data URL, URL 내 아이디/비밀번호를 거부합니다. 유효성 검사는 완전한 DNS 접근성 판정이 아닙니다. 웹에서 최대 4개씩 로딩하고 자동 입력 후에는 네이버 편집기 이미지의 complete/naturalWidth를 확인합니다. URL을 서버에서 fetch하지 않습니다.

브라우저에서 로딩됐다는 사실만으로 인증 불필요·장기 접근 가능이 보장되지는 않습니다. 인증 쿠키가 필요한 이미지, 짧은 만료 URL, 외부 참조 금지 이미지는 사용하지 마세요. **현재 외부 URL을 네이버가 영구 복제하는지 확인하지 않았습니다.** 만료되는 서명 URL을 실제 저장 경로로 도입하려면 네이버가 복제한 이미지로 전환되는지 게시 전후 검증해야 합니다. 따라서 이번에 서명 URL이나 공개 업로드 저장소를 임의로 만들지 않았습니다.

사진 URL과 원본은 네이버 및 해당 이미지 호스트에 전달됩니다. 사용자 원본을 서버에서 자동으로 공개하지 않습니다. URL 추가 시 미리보기로 이미지를 요청합니다.

수동 복사:
- 제목 복사는 제목만, 본문 및 사진 복사는 제목을 제외한 HTML과 plainText를 함께 기록.
- 사진이 있으면 먼저 '사진 접근 확인', 이어서 '본문 및 사진 복사'. Clipboard API의 사용자 동작 조건을 유지하기 위해 검사와 실제 복사 클릭을 분리.
- HTML 복사를 지원하지 않거나 거부되면 텍스트+사진 링크 복사로 전환하고 사진은 별도 추가하라고 안내.
- 텍스트 복사도 실패하면 선택 가능한 textarea 제공.
- Chrome/다른 브라우저에서 동작을 확인해야 하며 HTML 복사 성공이 네이버 이미지 업로드 성공을 의미하지 않음.

## 파일 변경 목록

- 추가: extension/manifest.json, config.js, background.js, content.js, shared/content.js, shared/content.d.ts, package.json, tests/*.test.js, README.md
- 추가: frontend/src/lib/naverExport.ts, naverExport.test.ts, components/export/ExportPanel.tsx
- 수정: frontend/src/pages/done/DonePage.tsx, Done.module.css, lib/copy.ts, i18n/en.ts, frontend/.env.example
- 수정: 루트 README.md에 안내 링크

## 자동 테스트

```sh
npm --prefix frontend test
npm --prefix frontend run build
npm --prefix extension test
python -m pytest tests/test_api.py tests/test_draft_and_metrics.py tests/test_llm.py -q
```

실행 결과: 프런트 28개 통과, 확장 모의/변환 테스트 6개 통과, 서버 기존 회귀 테스트 17개 통과, TypeScript 검사 및 프로덕션 빌드 통과. 서버 테스트는 기존 클론의 가상환경으로 실행했고 AI 호출은 가짜 클라이언트를 사용했습니다. 전체 RAG 테스트와 실제 LLM 호출은 이번 검증 범위가 아닙니다.

자동 테스트는 HTML escaping, 순서·문단 연결, 위험 URL/잘못된 payload 거부, HTML/plain 복사와 fallback, 미설치 판정, 요청 격리, 중복 방지, 워커 재시작, 로그인 대기, 실패·시간 초과를 검증합니다. Chrome API는 모의 구현이며 실제 네이버 조작을 검증한 것이 아닙니다.

## 실제 Chrome 수동 테스트 — 모두 추가 검증 필요

**최종 발행 버튼은 누르지 않습니다.** 기존 PoC의 사용자 검증과 이번 통합 버전 검증은 별개입니다.

1. 확장 설치/ID 설정 후 웹 버튼만으로 네이버 새 탭이 열리는지.
2. 제목과 텍스트 전용 글이 정확히 들어가고 완료 표시되는지.
3. 공개 테스트 이미지 3개를 문단 사이 서로 다른 위치에 배치하고 순서·캡션·실제 이미지 표시 확인.
4. 글을 바꿔 다시 내보내도 확장을 재로드할 필요가 없는지.
5. 두 웹 탭에서 서로 다른 글을 내보내고 데이터가 섞이지 않는지.
6. 확장을 끄고 미설치 안내와 수동 복사 경로 확인.
7. 제목 복사와 HTML 본문 복사 후 Cmd/Ctrl+V로 네이버 편집기에 붙여넣기. 다른 브라우저에서도 확인.
8. 네이버 로그아웃 상태에서 대기 안내, 직접 로그인 후 이어지는지.
9. 이미지 404/만료/외부 참조 차단, 편집기 접근 실패, 이미 열린 초안에서 실패 안내 확인.
10. 개발자도구에서 확장 서비스 워커를 중지한 뒤 상태 조회·입력 메시지로 재기동되는지.
11. 네이버 탭 닫기, 두 번 클릭, 편집 중 새로고침 시 중복 입력되지 않는지.
12. 기존 AI 질문/글 반영/메모/글 저장 기능 사용 후 내보내기 확인.

현재는 실제 네이버 로그인 환경에서 이 통합 버전을 실행하지 않았습니다. 편집기 DOM/iframe, 붙여넣기 수용 여부, 안내창, 외부 이미지 저장 방식이 달라질 수 있습니다. 성공 판정은 DOM 기반으로 보수적으로 처리하며, 숨겨진 편집기 데이터 저장까지 보장하지 않습니다.

## 향후 인증 연동

네이버 OAuth 로그인과 블로그 글쓰기 권한은 별개입니다. OAuth를 붙이더라도 이 확장의 글쓰기 흐름이 공식 게시 API로 바뀌지는 않습니다. 기존 서비스 로그인과 계정 연결은 별도 명세로 추가하고, 쿠키 추출로 대체하지 마세요. 발행 승인/게시 정책 범위도 별도로 확인해야 합니다.
