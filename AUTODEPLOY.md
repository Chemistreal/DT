# Apps Script 자동배포 설정 (최초 1회, 컴퓨터 필요)

> **열쇠가 살아 있는지는 매주 월요일 05:47 KST 에 «배포 열쇠 점검» 판이 본다**(2026-12-10 · `.github/workflows/deploy-key.yml`). `clasp deployments` 로 구글에 실제로 묻고, main 의 .gs 가 운영에 올라갔는지도 견준다. 빨간불이면 깃허브가 메일을 보낸다. 열쇠를 다시 넣는 절차는 exam 저장소 [AUTODEPLOY.md](https://github.com/Chemistreal/exam/blob/main/AUTODEPLOY.md) 의 «열쇠가 만료됐을 때» 가 가장 자세하다(시크릿 이름은 이 저장소도 같다).

설정을 마치면 **apps-script.gs가 main에 머지될 때마다 자동으로 Apps Script에 반영되고
같은 URL로 재배포**됩니다. 더 이상 코드를 복붙하거나 "배포 관리 → 새 버전"을 누를 일이 없습니다.

## 1. Apps Script API 켜기 (1분)
1. https://script.google.com/home/usersettings 접속
2. **Google Apps Script API** 를 **사용** 으로 변경

## 2. 컴퓨터에서 clasp 로그인 (5분)
Node.js가 설치된 컴퓨터에서:

```bash
npm i -g @google/clasp@2.4.2
clasp login
```

브라우저가 열리면 **시트를 소유한 구글 계정**으로 로그인 → 허용.
로그인이 끝나면 인증 파일이 생깁니다:

- Mac/리눅스: `~/.clasprc.json`
- Windows: `C:\Users\<사용자>\.clasprc.json`

이 파일을 열어 **내용 전체를 복사**해 둡니다.

## 3. GitHub 시크릿 3개 등록 (3분)
GitHub 저장소 → **Settings → Secrets and variables → Actions → New repository secret**

| 시크릿 이름 | 값 | 어디서 찾나 |
|---|---|---|
| `CLASPRC_JSON` | 2번에서 복사한 파일 내용 전체 | `~/.clasprc.json` |
| `GAS_SCRIPT_ID` | 스크립트 ID | Apps Script 편집기 → ⚙ 프로젝트 설정 → **스크립트 ID** |
| `GAS_DEPLOYMENT_ID` | 배포 ID (`AKfycb...`) | Apps Script 편집기 → 배포 → **배포 관리** → 현재 웹앱 배포의 **배포 ID** |

## 4. 끝. 확인 방법
- 이후 apps-script.gs가 main에 머지되면 **Actions 탭**에 "Apps Script 자동 배포"가 돌고,
  성공하면 시트 쪽 코드가 이미 최신입니다 (URL 변화 없음).
- 수동으로 돌려보려면: Actions 탭 → Apps Script 자동 배포 → **Run workflow**

## 배포 앞의 문 두 개 (2026-12-10)
- **검사**: `node tests/test_gs.js` · `node tests/test_gs_ops.js` 가 통과해야 배포로 넘어갑니다. 검사가 빨간불이면
  배포는 아예 돌지 않습니다(예전에는 검사를 안 보고 바로 나갔습니다).
- **사람 확인(선택)**: GitHub → Settings → Environments → `production` → Required reviewers 에 한 명을 넣으면,
  배포 직전에 그 사람이 눌러야 나갑니다. 안 넣으면 지금처럼 자동으로 나갑니다.

## 서버가 지금 어느 판인지
배포할 때 커밋 번호 앞 7자리가 서버의 `BUILD` 에 들어갑니다. 웹앱 주소 뒤에 `?action=ping` 을 붙여 열면
`{"build":"…", "rows":…, "lastSave":"…", "lastBackup":"…", …}` 가 나옵니다(학생 이름·점수는 없습니다).
배포 워크플로도 끝에서 이것을 읽어 같은 번호인지 봅니다(다르면 경고만 남깁니다).

## 잘못 나간 판을 되돌리기
1. Apps Script 편집기 → **배포 → 배포 관리** → 지금 웹앱 배포의 연필(수정) 단추
2. **버전** 에서 바로 앞 버전(`auto-deploy <커밋>`)을 고르고 **배포**. 웹앱 주소는 그대로입니다.
3. 저장소에서도 그 커밋을 되돌려(revert) main 에 올리면, 다음 자동 배포가 같은 상태를 다시 만듭니다.

## 주의
- `CLASPRC_JSON`은 구글 계정 접근 토큰입니다. **GitHub 시크릿에만** 넣고 다른 곳에 붙여넣지 마세요.
- 시크릿을 등록하기 전까지 워크플로는 아무것도 하지 않고 조용히 건너뜁니다(오류 아님).
- 언젠가 구글이 토큰을 만료시키면 2번(`clasp login`)만 다시 하고 `CLASPRC_JSON`을 갱신하면 됩니다.
