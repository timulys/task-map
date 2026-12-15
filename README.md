# Task Map

Claude Code와 Codex를 오가며 작업할 때 한 컴퓨터에서 같은 에픽, 할 일, 결정 사항을 이어 보는 로컬 앱입니다. 브라우저에서 마인드맵과 목록을 전환할 수 있습니다. 한 사람이 설치하면 그 사람의 컴퓨터에 빈 작업 공간이 생깁니다.

[최신 버전 다운로드](https://github.com/timulys/task-map/releases/latest/download/task-map.tgz) · [버전별 변경 사항](https://github.com/timulys/task-map/releases) · [일감 관리 스킬](skills/task-map/SKILL.md) · [개발 스킬](skills/task-map-dev/SKILL.md)

## 빠른 설치

Node.js 22.13 이상과 npm이 필요합니다. macOS에서 검증했습니다. 연동할 Claude Code 또는 Codex CLI가 설치되어 있으면 다음 두 줄로 시작할 수 있습니다. 누구나 로그인 없이 설치 파일이나 소스를 내려받아 로컬에서 사용할 수 있습니다.

```sh
npm install -g --no-audit --no-fund https://github.com/timulys/task-map/releases/latest/download/task-map.tgz
task-map setup
```

`setup`은 로컬 서버를 시작하고 브라우저를 엽니다. 설치되어 있는 Claude Code와 Codex에 각각 사용자 범위로 MCP와 두 스킬을 등록합니다. 다른 프로젝트에서도 새 세션을 열면 사용할 수 있습니다. 같은 이름으로 만든 다른 설정과 사용자가 수정한 스킬은 보존합니다. 기존 스킬 충돌이 있다면 이전 연결의 용도를 먼저 확인하세요.

![도서 검색 개선 에픽에서 개발과 검증을 진행하는 Task Map 화면](docs/preview.png)

위 그림은 가상 데이터를 사용한 예시입니다. 첫 실행 시에는 빈 화면에서 새 프로젝트를 만들 수 있습니다.

### 파일을 받아 설치하기

[최신 Release](https://github.com/timulys/task-map/releases/latest)에서 `task-map.tgz`와 `SHA256SUMS`를 같은 폴더에 받습니다. 압축을 풀지 않고 해당 폴더에서 실행합니다. 첫 줄의 체크섬 검증이 성공하면 나머지 명령을 실행하세요.

```sh
shasum -a 256 -c SHA256SUMS
npm install -g --offline --no-audit --no-fund ./task-map.tgz
task-map setup
```

### 실행과 연결

| 용도 | 실행 명령 |
| --- | --- |
| 웹만 사용하기 | `task-map setup --web-only` |
| Codex만 등록하기 | `task-map setup --codex` |
| Claude Code만 등록하기 | `task-map setup --claude` |
| 브라우저 자동 열기 생략 | `task-map setup --no-open` |
| 기본 포트가 이미 사용 중인 경우 | `task-map setup --port 43227` |
| 상태와 데이터 경로 확인 | `task-map status` |
| 재부팅 후 서버만 시작 | `task-map start` |
| 서버를 시작하고 브라우저 열기 | `task-map open` |
| 서버 종료 | `task-map stop` |

기본 주소는 [127.0.0.1 포트 43127](http://127.0.0.1:43127)입니다. 선택한 포트는 다음 실행에도 유지됩니다. 기존 연결의 포트를 바꾸려면 `task-map disconnect`, `task-map stop`, `task-map setup --port 43227` 순서로 실행하세요. 로그인 자동 실행은 등록하지 않습니다.

## 첫 프로젝트부터 인수인계까지

웹에서 **새 프로젝트**를 누르거나 새 세션의 AI에 아래 문장을 보냅니다. 프로젝트 이름과 실제 작업은 상황에 맞춰 바꾸세요. 예시를 실행하면 로컬에 해당 기록이 만들어집니다.

**Codex에서 등록하기**

```text
$task-map 이번 세션에서 ‘검색’ 프로젝트 아래 ‘결과 중복 개선’ 에픽을 만들어 주세요.
‘개발’ 그룹에 ‘중복 제거 구현’을 할 일로 확정해 주세요.
‘느린 네트워크 확인’은 후보로만 남겨 주세요. 이미 있으면 재사용해 주세요.
```

**Claude Code에서 이어받기**

```text
/task-map 검색 프로젝트의 결과 중복 개선 에픽을 이어받아 주세요.
진행률, 확정 작업, 보류 사유와 후보를 나눠서 보여 주세요. 아직 변경하지 마세요.
```

**작업하면서 기록하기**

```text
현재 에픽에서 이번 대화로 확인된 진행 내용, 결정과 이유, 실제 검증 결과,
남은 작업을 정리해 주세요. 새 후속 일감은 관련 카드의 후보로만 등록하고
다른 세션이 남긴 메모와 선행 작업은 보존해 주세요. 저장한 ID와 상태를 다시 확인해 주세요.
```

스킬은 요청한 작업을 기록합니다. 다른 세션이나 과거 대화를 백그라운드에서 수집하지 않습니다. CLI에 연결된 도구가 보이지 않으면 `task-map status`를 확인하고 새 세션을 여세요. 필요하면 `codex mcp get task-map` 또는 `claude mcp get task-map`으로 연결을 확인합니다.

## 대시보드 사용법

- **프로젝트 → 에픽 → 그룹 → 작업** 순서로 정리합니다. 그룹은 선택 사항입니다. 에픽 아래의 그룹과 확정 작업에는 하위 항목을 만들 수 있습니다. 상위 카드를 접었다 펼치면 바로 아래 단계만 보입니다. 선행 작업은 소속과 별개로 관리합니다.
- 후보함에서 확정하거나 폐기할 수 있습니다. 담당자는 나, Claude, Codex 중에서 선택합니다. 진행률은 확정한 최하위 작업 수로 계산합니다. 현재 단계가 끝나 외부 확인만 기다릴 때는 **검증 대기**, 중단된 작업은 **보류**로 표시합니다.
- **에픽 완료**를 누르면 하위 항목의 상태를 보존해 활동 기록으로 이동합니다. 확정 작업이 하나 이상이고 전부 완료된 상태에서 마지막 작업을 끝내거나 마지막 후보를 폐기하면 자동으로 이동합니다. **활동 기록 → 완료한 에픽**에서 다시 열 수 있습니다.
- **메모 및 결정 사항**을 열면 ‘진행 내용’에서 무엇이 왜 필요했고 어떻게 바뀌었는지 먼저 읽을 수 있습니다. AI가 메모를 작성할 때는 보통 2~4문장으로 상황과 현재 범위를 설명하고, 결정 근거와 검증 결과, 다음 할 일을 구분합니다. 기존 메모는 그대로 유지되며 새로 작성하거나 수정할 때부터 적용됩니다.
- 일반 메모에서는 `###` 또는 **소제목**으로 제목과 본문을 구별합니다. 짧은 제목을 자동으로 구분해도 원문은 유지됩니다.
- **관련 링크**는 기본으로 접혀 있습니다. 메모에 `[웹 작업계획서](https://example.org/plan#t42)`처럼 실제 URL을 넣으면 **웹 작업계획서 열기**가 따로 표시됩니다. 문서 자체를 업로드하거나 다른 사람에게 권한을 주는 기능은 없습니다.

## 데이터와 업데이트

- 데이터와 이력은 `~/.task-map/tasks.sqlite`에 남습니다. 포트와 연결 기록도 이 폴더에서 관리합니다. 백업할 때는 `task-map stop` 후 폴더를 복사하세요. `TASK_MAP_HOME`으로 별도 폴더를 지정할 수 있습니다.
- 서버는 `127.0.0.1`에서만 수신하며 로컬 프로세스가 접근할 수 있습니다. 외부에 포트를 열지 마세요. AI가 읽은 기록은 모델의 입력에 들어갈 수 있으므로 민감한 정보는 기록하지 마세요.
- 새 버전으로 바꿀 때는 `task-map stop` 후 새 설치 파일의 체크섬을 확인하고 위 설치 명령과 `task-map setup`을 다시 실행하세요. npm 패키지 폴더와 DB 폴더가 분리되어 있습니다.
- 연결을 지우려면 `task-map disconnect`를 실행하세요. 이 설치본이 등록한 MCP와 원본 그대로인 스킬 파일만 해제합니다. 앱을 제거하려면 이어서 `task-map stop`과 `npm uninstall -g task-map-local`을 실행하세요. 기존 DB는 남습니다.

## 개발

설치본에는 동일한 버전의 소스와 회귀 테스트가 들어 있습니다. 설치 파일에서 새 개발 폴더를 만들려면 다음과 같이 실행합니다. 이미 저장소를 복제했다면 그 폴더에서 `npm ci`부터 시작하세요.

```sh
task-map init task-map-dev
cd task-map-dev
npm ci
npm run verify
npm run dev
```

개발 환경은 기본 `http://127.0.0.1:43128`와 `data/dev.sqlite`를 사용합니다. `npm run build`로 프런트엔드 변경을 반영합니다. 설치본과 개발 서버의 DB는 분리되어 있으므로 개발 중에는 실사용 MCP에 테스트 데이터를 넣지 마세요. Mac에 Chrome이 없으면 `npx playwright install chromium` 후 브라우저 검증을 진행하세요. 새 소스 폴더에서 `$task-map-dev` 또는 `/task-map-dev`로 앱 개발을 요청할 수 있습니다.

```text
$task-map-dev 메모 표시를 바꾸기 전에 현재 동작을 재현하고, 메모 원문이 유지되는지
확인하는 테스트부터 추가해 주세요. 데스크톱, 모바일과 MCP 호환성을 확인해 주세요.
개인 데이터와 실사용 설정은 건드리지 말고 설치 패키지까지 만들어 주세요.
```

`apps/web`은 화면, `packages/shared/model.ts`는 계층과 진행률, `apps/api/store.ts`는 SQLite 트랜잭션, `apps/mcp/server.ts`는 MCP 도구, `bin`은 설치와 실행을 담당합니다. 웹과 MCP는 같은 저장 규칙과 버전 충돌 검사를 사용합니다. `npm run package:local`은 `release/task-map.tgz`와 `release/SHA256SUMS`를 만듭니다. 의존성 라이선스는 설치본의 `THIRD_PARTY_NOTICES.txt`에 포함됩니다.
