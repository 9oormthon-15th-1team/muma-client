# Chrome 웹 스토어 출시 자동화

`package.json`의 `version`을 올려 `main`에 병합하면 Build 워크플로(`.github/workflows/build.yml`)의 `publish` 작업이 운영 빌드를 올리고 심사를 신청한다. **심사를 통과하면 바로 모든 사용자에게 공개된다.** 서버를 먼저 배포해야 하는 변경이면 서버 배포를 마친 뒤 병합한다.

## 상황별 동작

| 상황 | 동작 |
|---|---|
| 버전이 공개된 버전과 같거나 낮음 | 건너뛰고 성공 |
| 같은 버전이 이미 심사 중 | 건너뛰고 성공 |
| 다른 버전이 심사 중 | 실패. 심사가 끝난 뒤 작업을 다시 실행하거나, 대시보드에서 심사를 취소하고 다시 실행한다 |
| 테스트, 업로드, 신청 실패 | 실패. 로그에 스토어의 응답이 남는다 |

권한 설명, 개인정보 보호 항목, 스토어 소개 글은 API로 바꾸지 않는다. 바뀌었으면 병합하기 전에 [개발자 대시보드](https://chrome.google.com/webstore/devconsole)에서 고친다. 대시보드에서 공개 범위를 바꿨으면 한 번은 직접 게시해야 API로 다시 게시할 수 있다.

## 처음 한 번 하는 설정

키 파일을 만들지 않고, 이 저장소의 `main`에서 `production` 환경으로 실행한 작업만 서비스 계정을 쓰게 한다.

### 1. Google Cloud

```bash
PROJECT_ID=<프로젝트 ID>
REPO_ID=1257863626   # gh api repos/9oormthon-15th-1team/muma-client --jq .id
SA=webstore-publisher@$PROJECT_ID.iam.gserviceaccount.com
PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')

gcloud services enable chromewebstore.googleapis.com iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com --project="$PROJECT_ID"

gcloud iam service-accounts create webstore-publisher --project="$PROJECT_ID" --display-name="Chrome Web Store 출시"

gcloud iam workload-identity-pools create github --project="$PROJECT_ID" --location=global --display-name="GitHub Actions"

gcloud iam workload-identity-pools providers create-oidc muma-client \
  --project="$PROJECT_ID" --location=global --workload-identity-pool=github \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository_id=assertion.repository_id" \
  --attribute-condition="assertion.repository_id == '$REPO_ID' && assertion.ref == 'refs/heads/main' && assertion.environment == 'production'"

gcloud iam service-accounts add-iam-policy-binding "$SA" --project="$PROJECT_ID" \
  --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/attribute.repository_id/$REPO_ID"
```

서비스 계정에 프로젝트 역할은 주지 않는다. 스토어 권한은 다음 단계에서 준다.

### 2. 개발자 대시보드

1. 확장을 소유한 게시자로 전환했는지 확인한다.
2. **Account**에서 서비스 계정 이메일(`webstore-publisher@<프로젝트 ID>.iam.gserviceaccount.com`)을 추가한다. 게시자마다 하나만 등록할 수 있다.
3. **Publisher > Settings**에서 게시자 ID를 확인한다.

### 3. GitHub `production` 환경 변수

| 이름 | 값 |
|---|---|
| `CWS_PUBLISHER_ID` | 게시자 ID |
| `GCP_SERVICE_ACCOUNT` | 서비스 계정 이메일 |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | `projects/<프로젝트 번호>/locations/global/workloadIdentityPools/github/providers/muma-client` |

비밀값이 아니므로 Secret이 아닌 변수로 둔다.
