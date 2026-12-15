---
name: task-map-dev
description: "로컬 Task Map 앱 자체의 설치, 기능 개발, 스킬·MCP 연결, 회귀 테스트, 설치 패키지 제작에 사용합니다. 다른 프로젝트의 일감 관리에는 task-map을 사용합니다."
---

# Task Map 개발

개발 위치를 먼저 확인한다. `apps/api/store.ts`, `apps/mcp/server.ts`, `apps/web`, `package.json`이 있는 소스 폴더에서 작업한다. 설치본에서 개발을 시작해 달라는 요청이면 `task-map init task-map-dev`로 비어 있는 새 경로를 만들고 그 안에서 `npm ci`를 실행한다. 기존 사용자의 데이터와 설정은 그대로 둔다.

## 한 요청을 끝까지 검증하는 방법

1. 실제로 불편했던 동작을 구체적인 합격 조건으로 바꾼다. 예를 들어 “접었다 다시 열면 직속 하위만 보임, 옆 가지와 진행률은 그대로”처럼 보이는 변화와 보존할 상태를 함께 정한다. 같은 화면을 보여주는 목록, 지도, 모바일, 보관된 카드에 미칠 영향도 본다.
2. `packages/shared/model.ts`에서 상태, 계층, 진행률 규칙을 확인한다. 공통 저장 규칙은 `apps/api/store.ts`의 동일 트랜잭션에 둔다. `apps/api/http.ts`의 웹과 `apps/mcp/server.ts`의 두 에이전트가 같은 검증을 거쳐야 한다. 도구 계약이 바뀌면 사용 스킬과 테스트도 함께 갱신한다.
3. `apps/web`에서 UI만 필요한 기능은 표시 상태로 처리한다. 접기, 링크 숨김, 소제목 추론으로 메모 원문이나 다른 사용자의 변경을 덮어쓰지 않는다. `bin`에서 설치, 중지, 연결 해제를 바꾸면 기존 설정, 데이터 보존과 반복 실행을 검증한다.
4. 저장 규칙은 `tests/store.test.ts`, MCP와 웹의 협업은 `tests/integration.test.ts`, 브라우저는 `tests/browser.ts`와 `tests/notes.browser.ts`, 설치 명령은 `tests/cli.test.mjs`의 관련 시나리오에 재현과 회귀 검사를 넣는다. 기존 테스트가 놓치는 조건을 추가한다.
5. `npm run verify`로 빌드, 저장소·MCP, CLI, 데스크톱과 모바일을 검사한다. Mac의 Chrome이 없을 때는 프로젝트에 설치된 Playwright로 `npx playwright install chromium`을 사용할 수 있다. 소스의 `npm run dev`는 빌드 후 기본 43128 포트와 `data/dev.sqlite`를 사용한다. UI를 수정했으면 다시 빌드한다.
6. 설치 파일이 필요하면 `npm run package:local`을 실행한다. `release/task-map.tgz`를 임시 prefix에 오프라인 설치해 새 HOME, 빈 TASK_MAP_HOME, 빈 포트로 실행한 뒤 `task-map status`와 `task-map stop`을 확인한다. 버전을 올릴 땐 package.json과 lockfile의 루트 버전을 함께 맞춘다. 원격 게시와 초대는 별도 요청 범위에서만 진행한다.

테스트용 Claude·Codex는 `tests/helpers.ts`의 `launch()`가 제공하는 메모리 DB와 임시 포트를 우선 사용한다. 설치와 연결 테스트는 별도 `HOME`, `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `TASK_MAP_HOME`을 사용한다. 실사용 MCP에 시험 작업을 쓰지 않는다. 변경 결과, 확인한 명령, 실패나 미확인 항목, 필요한 재시작을 구분해서 보고한다.
