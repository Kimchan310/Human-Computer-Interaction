# 제목 추천 연결

- DB: `db/processed/where_what_labels.json`. 다운로드의 웹팀 전달 DB(1,967개)를 원본 수정 없이 복사했다. 데이터는 기존 gitignore에 따라 커밋되지 않으므로 다른 환경에도 별도 배치한다. `TITLE_DB_PATH`로 경로 변경 가능.
- 설정: `TITLE_TOP_K=10`(1~50). 새 벡터 DB나 라이브러리를 추가하지 않았다.
- 검색: 장소+음식 전체 → 장소+음식 일부 → 장소 → 음식 일부. 각 단계 내 cosine 순으로 선택하며 중복 제거 후 K개 미만일 때만 다음 단계로 확장한다. 불명확/기타는 매칭에서 제외하고 유효 유형이 전혀 없을 때 전체 후보를 사용한다.
- 기존 `rag.retrieve._embedder()`를 재사용한다. 제목 벡터는 최초 추천 시 배치 사전 계산하여 `APP_DB` 옆 `title_embeddings/`에 저장한다. DB 내용 SHA256·모델명으로 캐시를 구분하므로 원본 변경 시 재생성한다. 첫 요청은 모델 로드/임베딩으로 시간이 걸릴 수 있다. 서버에서 임베딩 모델을 바꾸면 재시작한다.
- `title_recommendations` SQLite 테이블에 세션/사용자/본문 버전별 Top-K와 추천 결과를 저장한다. 재추천은 동일 검색 결과를 재사용하고 LLM 생성만 한 번 수행한다. 본문 변경은 이전 결과를 무효화한다. DB 또는 임베딩 실패 시 빈 참고 목록으로 본문·문체 기반 생성한다.
- 프롬프트: `prompts/title_recommendations.md`. 최종 평가의 classification만 재사용하며 별도 유형 분석을 하지 않는다. 기존 writer 모델로 제목 3개를 생성하고 ID는 서버에서 부여한다. 추천 간/참고 제목과의 과도한 유사성은 거절한다. 사실 보존은 프롬프트로 제한하며 실제 모델 품질은 별도 확인이 필요하다.

API (기존 Bearer 작업 세션 사용):
- GET `/api/sessions/{id}/titles` → body_key, recommended_titles[{id,title}], analysis_status, confirmed_title
- POST 같은 주소 `{regenerate: boolean}` → body_key, recommended_titles[{id,title}]
- PUT `/api/sessions/{id}/title` `{title,body_key}` → 기존 `{state}` 응답. 빈 제목/본문 버전 불일치 거절.

UI는 추천 목록, 선택 ID, 편집 초안, 저장된 제목을 따로 관리한다. 재추천은 입력 중인 제목을 덮어쓰지 않는다. 추천 오류여도 직접 편집/확정 가능하다. 제목 전용 API는 기존 article.title과 title_locked만 갱신하고 본문은 건드리지 않는다. 부모 완료 화면 state에 응답을 적용하므로 기존 복사/네이버 내보내기도 확정된 제목을 사용한다.

평가 유지에 필요한 최소 연결: SessionState.title_analysis_context에 원래 분석 제목과 본문을 보관한다. 평가 캐시 키는 본문이 같을 때 이 제목을 사용하여 제목 변경으로 기존 평가/진행 중 평가가 무효화되지 않게 한다. FinalAnalysis의 화면 갱신 기준도 본문으로 한정한다. 본문이 바뀌면 원래 평가 흐름으로 돌아간다. 평가 산식과 생성 내부 로직은 변경하지 않았다.

신규: server/titles/{__init__,search,service,api}.py, 본 문서, prompts/title_recommendations.md, frontend/src/features/titles/{api.ts,TitleEditor.tsx,Titles.module.css}.
연결 수정: server/app.py, server/state.py, frontend/src/pages/done/DonePage.tsx, frontend/src/components/FinalAnalysis.tsx, frontend/src/i18n/en.ts.
요청에 따라 테스트·빌드·임베딩 계산·실제 LLM 호출은 실행하지 않았다. 유효한 서버 LLM 키와 로컬 임베딩 실행 환경이 필요하다.
