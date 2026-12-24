# 사용 통계 (Amplitude)

확장 사용자가 어느 단계에서 멈추는지 알기 위한 통계다. 두 경로로 보낸다.

| 경로 | 보내는 것 |
|---|---|
| `src/lib/analytics.ts` (HTTP API) | 아래 표의 단계별 이벤트. 팝업이 닫힌 뒤에도 서비스 워커가 보낸다 |
| `src/popup/recording.ts` (Amplitude SDK) | 팝업의 클릭·화면 보기 자동 수집과 화면 녹화(Session Replay) |

## 보내는 조건

- 빌드에 `VITE_AMPLITUDE_API_KEY`가 있고, 사용자가 약관과 처리방침에 동의한 뒤에만 보낸다. `POLICY_VERSION`이 바뀌면 다시 동의할 때까지 보내지 않는다.
- 켤 때 만든 무작위 식별자로만 구분한다. muma 계정과 연결하지 않으며, 로그아웃하거나 계정을 삭제하면 식별자를 지운다.
- 로그아웃하면 다음에 팝업을 열 때 새 사용자로 집계된다.

## 글자 가림

SDK의 기본값은 화면 글자와 누른 버튼의 글자를 그대로 보낸다. 곡명과 플레이리스트 이름을 보내지 않으려고 아래처럼 바꿨다.

- 화면 녹화는 `defaultMaskLevel: 'conservative'`로 모든 글자를 `*`로 바꾼다. **Amplitude 프로젝트의 Session Replay 설정이 코드보다 우선하므로, 그쪽에서 가림 수준을 낮추지 않는다.**
- 자동 수집은 곡이나 목록이 나올 수 있는 화면에서 글자를 가린다(`App.tsx`의 `data-amp-mask`). 홈과 계정 관리에서만 버튼 이름을 보낸다. 새 화면은 기본으로 가려진다.
- 앨범 표지는 녹화에 그대로 남긴다. 시험한 세션인지 실제 사용자의 세션인지 구분하기 위해서다. 녹화에는 그림이 아니라 표지 주소가 저장되고, 재생할 때 그 주소에서 그림을 받는다. 표지로 곡을 알 수 있으므로 처리방침과 동의 화면에 이 사실을 알린다.
- 링크 주소는 YouTube 재생목록 ID가 들어 있어 보내기 전에 지운다.
- 네트워크 요청 수집은 주소에 작업 ID가 있어 켜지 않는다.
- SDK를 올리면 가짜 곡명으로 팝업을 열어, 보내는 이벤트와 녹화 내용에 곡명이 없는지 다시 확인한다.

SDK에 든 원격 스크립트 로더는 `vite.config.ts`에서 뺀다. `@amplitude/unified`는 원격 코드를 불러오는 기능까지 포함하므로 쓰지 않는다.

## 이벤트

| 이벤트 | 시점 | 속성 |
|---|---|---|
| `popup_opened` | 동의한 사용자가 팝업을 열었을 때 | 없음 |
| `google_connected` | Google 로그인이나 YouTube 연결을 마쳤을 때 | `purpose`(`login`, `youtube`), `youtube`(YouTube 연결 여부), `code`(로그인했지만 YouTube를 연결하지 못한 이유, 그때만) |
| `google_connect_failed` | 연결을 취소했거나 실패했을 때 | `purpose`, `code` |
| `import_started` | 플레이리스트 가져오기를 시작할 때 | `platform` |
| `import_completed` | 목록을 가져왔을 때 | `platform`, `playlists` |
| `import_failed` | 가져오지 못했을 때 | `platform`, `code` |
| `search_started` | 곡 찾기가 접수됐을 때 | `platform`, `playlists`, `tracks` |
| `search_rejected` | 곡 찾기를 접수하지 못했을 때 | `code` |
| `review_viewed` | 끝난 곡 찾기의 결과를 처음 봤을 때 | `status`, `tracks`, `found` |
| `transfer_started` | 이전이 접수됐을 때 | `tracks`, `skipped`, `reviewed`(직접 고른 곡) |
| `transfer_rejected` | 이전을 접수하지 못했을 때 | `code` |
| `transfer_result_viewed` | 끝나거나 멈춘 이전의 결과를 처음 봤을 때 | `status`, `added`, `failed` |

`review_viewed`와 `transfer_result_viewed`는 작업과 상태마다 한 번만 남는다(`trackOnce`). 0.3.0까지는 결과를 다시 열 때마다 남았으므로 횟수를 비교할 때 버전을 나눠 본다. 결과를 보지 않으면 남지 않으므로 실제 완료 수는 `muma-backend`의 작업 통계로 센다.

## 이벤트를 추가할 때

1. `analytics.ts`의 `Events`에 이름과 속성을 먼저 추가한다.
2. 곡명, 플레이리스트 이름, 이메일, 계정·채널·작업 ID, 오류 안내문은 넣지 않는다. 오류는 `errorCode()`로 바꾼다.
3. 처리방침에 없는 종류의 정보라면 `muma-web`의 처리방침과 `POLICY_VERSION`을 함께 고친다.
