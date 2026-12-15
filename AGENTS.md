## Task Map 개발

스킬의 정본은 `skills/task-map/SKILL.md`와 `skills/task-map-dev/SKILL.md`입니다. 사용자의 일감을 추적할 때는 첫 번째를, 앱을 개발하거나 검증할 때는 두 번째를 읽으세요. 저장 요청이 없는 제품 개발과 일반 질문으로 일감을 만들지 마세요.

공통 모델과 저장 규칙은 웹과 MCP가 공유합니다. 소스의 `npm run dev`는 기본 43128 포트와 `data/dev.sqlite`를 사용합니다. 회귀 검증은 `npm run verify`로 실행합니다. 실사용 DB와 기본 MCP에 시험 기록을 넣지 마세요.

설치본에 포함할 새 소스 파일은 `scripts/package.mjs`의 허용 목록에 추가하세요. 요구 범위가 확정된 버전만 배포하세요. 자료와 로그, 개인 설정, 인증 정보는 커밋하거나 패키지에 넣지 마세요.
