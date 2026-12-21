# AGENTS.md

멜론·지니 플레이리스트를 YouTube Music으로 옮기는 Chrome 확장 프로그램(Manifest V3)이다. 곡 검색과 이전은 `muma-backend` API가 처리한다.

이 저장소는 공개되어 있다. 비밀값, 내부 서버 주소, 개인 플레이리스트 자료를 커밋하지 않는다.

## 빌드와 테스트

Node.js 20(`.nvmrc`)과 pnpm 10을 쓴다. `VITE_API_BASE_URL`이 없으면 개발 서버와 빌드가 실패하므로 `.env`에 먼저 설정한다.

```bash
pnpm install --frozen-lockfile
pnpm dev                 # 개발 서버
pnpm typecheck           # 타입 검사
pnpm test                # 전체 테스트
pnpm vitest run <파일>   # 파일 하나만 테스트
VITE_API_BASE_URL=https://api.muma.page pnpm build   # 운영 API로 빌드
```

작업을 마치기 전에 CI와 같은 순서로 `pnpm typecheck`, `pnpm test`, `pnpm build`를 실행한다.

## 코드 구조

| 위치 | 역할 |
|---|---|
| `manifest.config.ts` | 권한, 콘텐츠 스크립트, API 호스트 설정. 버전은 `package.json`에서 읽는다 |
| `src/popup/` | 팝업 화면. `App.tsx`가 화면 전환과 작업 상태를 관리하고 화면별 컴포넌트는 `screens/`에 있다 |
| `src/background/` | 서비스 워커. Google 로그인, 플레이리스트 가져오기(`playlistImport.ts`), 팝업이 닫힌 뒤의 이전 접수(`move.ts`)를 처리한다 |
| `src/content/` | 멜론·지니 페이지에서 플레이리스트를 읽는 콘텐츠 스크립트 |
| `src/lib/` | 멜론·지니 요청과 파싱, 약관 동의, 공용 타입 |
| `src/service/client.ts` | 현재 `muma-backend` API 클라이언트 |
| `src/components/ui/` | 공용 UI 컴포넌트 |
| `src/legacy/` | 보존용 Spotify·YouTube 인증 코드. 현재 실행 경로에서 쓰지 않으며 삭제하지 않는다 |

테스트는 대상 파일 옆에 `*.test.ts(x)`로 둔다.

## 브랜치와 배포

```
feat/<작업 이름> → develop → main
```

1. `develop`에서 `feat/<작업 이름>` 브랜치를 만든다. 성격에 따라 `fix/`, `docs/`, `refactor/`, `chore/`도 쓴다.
2. `develop`을 대상으로 PR을 만들고 CI가 통과하면 병합한다. `develop`과 `main`에 직접 푸시하지 않는다.
3. 출시할 변경이 모이면 `develop` → `main` PR을 만든다. `main` 병합은 사용자가 요청할 때만 한다.

**확장은 `main`에 병합해도 자동 배포되지 않는다.** `package.json`의 `version`을 올리고 `VITE_API_BASE_URL=https://api.muma.page VITE_AMPLITUDE_API_KEY=<운영 프로젝트 키> pnpm zip`으로 만든 `muma-client.zip`을 Chrome 웹 스토어에 직접 올려 심사를 받는다. `main`의 Build 워크플로가 올린 `muma-client-production`을 내려받아 써도 된다. 반면 `muma-backend`와 `muma-web`은 `main`에 병합하면 운영에 자동 배포된다.

### 브랜치별 빌드

`.github/workflows/build.yml`이 푸시마다 확장을 빌드해 Actions에 올린다. 값은 GitHub Environment의 변수로 관리한다.

| 브랜치 | Environment | API | Amplitude | 확장 ID |
|---|---|---|---|---|
| `main` | `production` | `https://api.muma.page` | `muma-prod` | 스토어 ID |
| `develop` | `development` | `http://localhost:8080` | `muma-dev` | 개발용 ID |

개발용 빌드는 로컬 `muma-backend`에 연결한다. 직접 만들 때는 `.env`에 개발 값을 넣고 `pnpm build --mode development`를 실행한다.

## 커밋 컨벤션 (Conventional Commits)

**사용자가 커밋을 요청하면, 반드시 아래 Conventional Commits 형식으로 메시지를 작성한다.**

### 형식

```
<type>: <subject>

<body>
```

- **type** — 소문자 영어. 변경 성격에 맞는 것을 고른다:
  | type | 용도 |
  |---|---|
  | `feat` | 새 기능 추가 |
  | `fix` | 버그 수정 |
  | `docs` | 문서만 변경 (README, AGENTS.md, docs/ 등) |
  | `chore` | 빌드/설정/스캐폴딩/의존성 등 기능과 무관한 잡무 |
  | `refactor` | 동작 변화 없는 코드 구조 개선 |
  | `test` | 테스트 추가/수정 |
  | `perf` | 성능 개선 |
  | `style` | 포맷·세미콜론 등 비기능적 변경 |
  | `build` / `ci` | 빌드 시스템 / CI 설정 |

- **subject** — 한 줄 요약. 한국어 사용 가능, 마침표 없이 간결하게.
- **body** — 빈 줄 뒤에 **왜(why)** 와 맥락을 한국어로 설명 (사소한 변경은 생략 가능).

### 규칙

- 서로 다른 성격의 변경은 **type별로 커밋을 분리**한다 (예: 기능 + 문서 → `feat` 1개 + `docs` 1개).
- 커밋 전 `git status`/`git diff`로 staged 범위를 확인하고, **요청한 변경만** 담는다. 내가 만들지 않았거나 무관한 파일은 임의로 포함하지 않고 먼저 확인한다.
- 커밋 후 `git log --oneline`으로 결과를 보여준다.
- **push는 사용자가 명시적으로 요청할 때만** 한다.

### 예시 (이 레포의 기존 커밋)

```
feat: dev 서버 포트를 5175로 변경 (5173/5174 충돌 회피)
docs: CRXJS 내부 아키텍처 분석 문서 추가
chore: CRXJS + React + Vite + TypeScript 크롬 익스텐션 스타터 구성
```

## 문서 작성 규칙

- 프로젝트 전반의 문서 구조와 기록 규칙은 `muma-backend/docs/RULES.md`를 따른다.
- 매칭·검증 규칙(추출 필드 포함)을 변경할 때는 `muma-backend/docs/specs/matching-verification-spec.md`를 함께 확인·갱신하고, 작업 결과는 `muma-backend/docs/worklog.md`에 기록한다.
