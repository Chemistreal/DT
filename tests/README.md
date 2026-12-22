# DT 회귀 테스트 스위트

앱을 수정한 뒤 한 명령으로 핵심 흐름이 전부 살아 있는지 확인합니다.
구글 시트 호출은 전부 모킹되어 **시트에 어떤 기록도 남지 않고**, 네트워크 없이 동작합니다.

## 실행

```bash
cd tests
npm install          # 최초 1회 (playwright 설치)
npx playwright install chromium   # 최초 1회 (브라우저 설치)
node run.js
```

이미 playwright가 설치된 환경(예: Claude Code 원격 컨테이너)에서는:

```bash
NODE_PATH=/opt/node22/lib/node_modules CHROMIUM_PATH=/opt/pw-browsers/chromium-1194/chrome-linux/chrome node tests/run.js
```

나눠 돌리기: `SHARD=1/3` · `2/3` · `3/3` 을 동시에 돌리면 전체와 같다. CI 도 이렇게 셋으로 나눠 돈다(`.github/workflows/tests.yml` 의 suite 작업 · 2026-12-22). 하나만 볼 때는 `ONLY=이름조각`.

## 검사 항목

| # | 테스트 | 확인 내용 |
|---|---|---|
| 1 | OG × 5 페이지 | home·exam·report·challenge·index의 og:title/og:image + 이미지 파일 존재 + JS 에러 0 + 가로 오버플로 0 |
| 2 | exam 회차 렌더 | `?c=ch2&r=3` 회차 제목 표시 |
| 3 | 채점 전체 흐름 | 학생 정보 → 회차 선택 → 60문항 → 채점 → 결과 산출 (테스트 모드, POST 모킹) |
| 4 | pending 문자 복사 | 1·2·3단계 + 반 공지 복사, 3단계에 오늘/내일/전날 표현 금지 |
| 5 | pending 숨김/복원 | 안내 완료 숨김 → 새로고침 유지 → 복원 |
| 5b | pending 재시 미시작 | 미달 뒤 3일 · 재시 0번 학생이 맨 위에 · 재시를 봤거나 다른 열쇠로 통과했거나 명단에 없으면 빠짐 · 여러 회차는 한 통 |
| 6 | letters 템플릿 | 탭 회차 수 = app_manifest.json, 복사=미리보기 일치, 미입력 회차는 새 개념 초안 + 자리표시·경고 · 고친 글을 저장하면 다시 열 때 그 글(열쇠 · 되돌리기 · 서버가 죽었을 때) |
| 7 | report 빈 데이터 | 기록 없음 상태가 에러 없이 렌더 |
| 8 | home 링크 무결성 | 모든 타일이 실제 존재하는 파일을 가리킴 |

실패하면 종료 코드 1과 함께 `tests/fail-<테스트명>.png` 스크린샷이 남습니다.

GitHub Actions(`.github/workflows/tests.yml`)가 push·PR마다 자동 실행합니다.
