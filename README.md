# muma

멜론과 지니의 플레이리스트를 **YouTube Music**으로 옮기는 Chrome 확장 프로그램입니다.

- 설치: [Chrome 웹 스토어](https://chromewebstore.google.com/detail/muma/lblmmllonhfbpejecbmfkbpbffjmdgod?hl=ko)
- 소개와 이용 안내: [muma.page](https://muma.page)
- [개인정보처리방침](https://muma.page/privacy) · [이용약관](https://muma.page/terms)

## 주요 기능

- 로그인한 멜론·지니 계정의 플레이리스트와 곡을 가져옵니다.
- 옮길 플레이리스트와 곡을 고르고, YouTube Music에서 찾은 곡을 확인하거나 바꿀 수 있습니다.
- YouTube Music에 비공개 플레이리스트를 만들어 곡을 추가합니다.
- 이전 진행 상황과 최근 내역을 보여줍니다. 팝업을 닫아도 이전은 계속됩니다.

곡 검색과 이전은 muma 서버가 처리합니다. 멜론·지니 로그인 정보는 브라우저에서만 사용합니다.

## 개발 환경

Node.js 20과 pnpm 10이 필요합니다.

```bash
pnpm install
```

프로젝트 루트에 `.env` 파일을 만들고 API 주소를 적습니다. 이 값은 API 호출과 확장의 호스트 권한에 함께 쓰이며, 없으면 빌드가 실패합니다.

```dotenv
VITE_API_BASE_URL=http://localhost:8080
# 없으면 사용 통계를 보내지 않습니다
VITE_AMPLITUDE_API_KEY=
```

사용 통계와 화면 기록은 사용자가 약관에 동의한 뒤 Amplitude로 보냅니다. 이벤트 목록과 추가 규칙은 [docs/analytics.md](docs/analytics.md)에 있습니다.

| 명령 | 설명 |
|---|---|
| `pnpm dev` | 개발 서버 실행 |
| `pnpm typecheck` | 타입 검사 |
| `pnpm test` | 전체 테스트 실행 |
| `pnpm build` | 타입 검사 후 `dist/` 빌드 |
| `pnpm zip` | 빌드 후 스토어 업로드용 `muma-client.zip` 생성 |

### Chrome에서 실행하기

1. `pnpm dev` 또는 `pnpm build`를 실행합니다.
2. `chrome://extensions`에서 **개발자 모드**를 켭니다.
3. **압축해제된 확장 프로그램을 로드합니다**를 누르고 `dist/` 폴더를 선택합니다.

Google 로그인은 확장 ID가 서버의 `MUMA_EXTENSION_ID`와 같을 때만 완료됩니다. `pnpm dev`로 불러온 확장의 ID는 `igloofanfognbpellhefnbbaemkpnema`입니다.

## 구조

```
src/
├── popup/          # 팝업 화면. screens/에 화면별 컴포넌트가 있습니다
├── background/     # 서비스 워커. 로그인, 플레이리스트 가져오기, 이전 접수
├── content/        # 멜론·지니 페이지에서 플레이리스트를 읽는 스크립트
├── options/        # 설정 페이지
├── lib/            # 멜론·지니 요청과 파싱, 약관 동의, 공용 타입
├── service/        # muma 서버 API 클라이언트
├── components/ui/  # 공용 UI 컴포넌트
└── legacy/         # 보존용 Spotify 코드. 현재 확장에서는 쓰지 않습니다
manifest.config.ts  # 확장 권한과 진입점 설정
```

React 18, TypeScript, Vite 6, [CRXJS](https://crxjs.dev), Tailwind CSS 4, Vitest를 사용합니다.

## 기여와 배포

`feat/<작업 이름>` → `develop` → `main` 순서로 병합합니다. `develop`에서 브랜치를 만들고 `develop`으로 PR을 보내 주세요. PR마다 타입 검사, 테스트, 빌드가 실행됩니다. 커밋 형식과 작업 규칙은 [AGENTS.md](AGENTS.md)에 있습니다.

`package.json`의 `version`을 올려 `main`에 병합하면 Chrome 웹 스토어 심사가 자동으로 신청되고, 통과하면 바로 공개됩니다. 설정은 [docs/webstore-release.md](docs/webstore-release.md)에 있습니다.

자동 신청을 쓸 수 없을 때는 다음 순서로 직접 올립니다.

1. `package.json`의 `version`을 올립니다.
2. `VITE_API_BASE_URL=https://api.muma.page VITE_AMPLITUDE_API_KEY=<운영 프로젝트 키> pnpm zip`을 실행합니다. 키를 빼면 통계를 보내지 않는 빌드가 됩니다.
3. `dist/manifest.json`의 `host_permissions`에 `https://api.muma.page/*`가 있는지 확인합니다.
4. `muma-client.zip`을 [Chrome 웹 스토어 개발자 대시보드](https://chrome.google.com/webstore/devconsole)에 올려 심사를 받습니다.
