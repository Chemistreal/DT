#!/usr/bin/env python3
"""백업이 늘고 있나 — 저장 공백을 백업 파일만 읽어 잰다 (읽기 전용).

왜 이 자가 있나
---------------
2026-10-26~30 닷새 동안 DT 결과 탭에 **한 줄도 저장되지 않았다.** 읽기 창구는 멀쩡해서
매일 점검도 초록이었고 아무도 몰랐다. 그런데 기록은 있었다 — 매일 새벽 올라오는 백업
파일의 줄 수(n)가 10/26 부터 539 에 멈춰 있었다. **그 숫자를 읽는 자가 없었을 뿐이다.**
11/16 부터는 605 로 25일 넘게 멈춰 있다(휴강인지 고장인지 기록만으로는 가를 수 없다).

그래서 백업 파일(backup/YYYY-MM-DD.json)의 n 만 읽어 두 가지를 본다.

  ① 같은 줄 수가 **4파일 연속**이면 빨간불.
     3파일 연속은 10~11월에 거의 매주 있었다(주중에는 시험이 없다) — 문턱이 4 인 까닭이다.
     10/26 고장이었다면 10/29 아침에 빨간불이 됐다.
  ② 가장 새 백업이 **이틀 넘게 묵었으면** 빨간불 — 백업 자체가 멈춘 것이다
     (백업은 매일 03시 KST, 이 검사는 06:23 KST 에 돈다).

쉬는 기간(방학 · 내신 기간 · 휴강)이면 tools/backup_guard.json 의 «쉬는기간» 에 적는다.
멈춘 날들이 전부 적어 둔 기간 안이면 초록이다. **적는 것은 사람이다** — 기계가 «아마 방학» 이라고
짐작해 넘기면 이 자가 생긴 까닭이 없어진다.

⚠ 이 자는 백업 파일을 **읽기만** 한다. 백업에 무엇을 싣는지는 건드리지 않는다.
⚠ 줄 수가 **준** 날은 보지 않는다 — 새벽 정리(cleanupPassedRetakes)가 설계대로 지운 날까지 걸려 거짓 경보가 된다.

    python3 tools/backup_guard.py           # 지금 상태와 지난 공백들
    python3 tools/backup_guard.py --check   # ①② 가 걸리면 종료 코드 1
"""
import datetime as dt
import glob
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BACKUP = os.path.join(ROOT, 'backup')
CONF = os.path.join(ROOT, 'tools', 'backup_guard.json')
STREAK = 4          # 같은 n 이 이만큼 이어지면 빨간불
STALE_DAYS = 2      # 가장 새 백업이 오늘(KST)보다 이만큼 넘게 묵으면 빨간불

N_RE = re.compile(r'"n"\s*:\s*(\d+)')


def read_n(path):
    """파일 머리에서 n 만 읽는다(605줄 파일을 통째로 풀 필요가 없다). 못 찾으면 통째로 푼다."""
    with open(path, encoding='utf-8') as f:
        head = f.read(400)
    m = N_RE.search(head)
    if m:
        return int(m.group(1))
    with open(path, encoding='utf-8') as f:
        d = json.load(f)
    return int(d.get('n', len(d.get('rows') or [])))


def load():
    out = []
    for p in sorted(glob.glob(os.path.join(BACKUP, '*.json'))):
        name = os.path.basename(p)
        m = re.match(r'^(\d{4}-\d{2}-\d{2})\.json$', name)     # roster-*.json 은 명단 스냅숏 — 안 본다
        if not m:
            continue
        try:
            out.append((m.group(1), read_n(p)))
        except Exception as e:                                  # 깨진 파일도 공백만큼 중요하다
            out.append((m.group(1), None))
            print('  ⚠ 읽지 못함: %s (%s)' % (name, e))
    return out


def rests():
    try:
        with open(CONF, encoding='utf-8') as f:
            c = json.load(f)
    except FileNotFoundError:
        return []
    return [(r['from'], r['to'], r.get('note', '')) for r in c.get('쉬는기간', [])]


def covered(days, rest):
    """멈춘 날들(첫 파일 다음 날부터)이 전부 쉬는 기간 안인가."""
    return all(any(a <= d <= b for a, b, _ in rest) for d in days)


def streaks(rows):
    """같은 n 이 이어진 덩어리 [(첫 날, 끝 날, n, 파일 수, 날짜들)]."""
    out, i = [], 0
    while i < len(rows):
        j = i
        while j + 1 < len(rows) and rows[j + 1][1] is not None and rows[j + 1][1] == rows[i][1]:
            j += 1
        out.append((rows[i][0], rows[j][0], rows[i][1], j - i + 1, [r[0] for r in rows[i:j + 1]]))
        i = j + 1
    return out


def today_kst():
    return (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=9)).date()


def verdict(rows, rest, today):
    """[(날짜, n)] · 쉬는 기간 · 오늘 → 빨간불 까닭 목록(없으면 []). lie_check 가 참·거짓 예시로 부른다."""
    bad = []
    if not rows:
        return ['백업 파일이 없습니다 (backup/YYYY-MM-DD.json)']
    a, b, n, k, days = streaks(rows)[-1]
    if k >= STREAK and not covered(days[1:], rest):
        bad.append('줄 수가 %s 부터 %s 까지 %d파일 연속 %s 그대로입니다. 쉬는 기간이 아니면 저장이 멈춘 것일 수 있습니다 — '
                   'Apps Script 실행 기록과 시트의 «_오류» 탭을 보세요. 쉬는 기간이면 tools/backup_guard.json 의 «쉬는기간» 에 '
                   '{"from":"%s","to":"YYYY-MM-DD","note":"…"} 를 적으세요.' % (a, b, k, n, days[1] if len(days) > 1 else a))
    lag = (today - dt.date.fromisoformat(rows[-1][0])).days
    if lag > STALE_DAYS:
        bad.append('가장 새 백업이 %s 입니다(%d일 전). 매일 03시 백업(dailyBackup)이 멈췄습니다 — GITHUB_TOKEN 과 트리거를 보세요.' % (rows[-1][0], lag))
    return bad


def main():
    check = '--check' in sys.argv
    rows = load()
    rest = rests()
    if rows:
        print('── 지난 공백(같은 줄 수 %d파일 이상) ──' % STREAK)
        for a, b, n, k, days in streaks(rows):
            if k >= STREAK:
                print('  %s ~ %s · n=%s · %d파일%s' % (a, b, n, k, ' · 쉬는 기간' if covered(days[1:], rest) else ''))
    bad = verdict(rows, rest, today_kst())
    print('\n── 지금 ──')
    if rows:
        print('  가장 새 백업 %s (n=%s) · 같은 줄 수 %d파일째' % (rows[-1][0], rows[-1][1], streaks(rows)[-1][3]))
    for x in bad:
        print('  ✗ ' + x)
    if not bad:
        print('  ✓ 백업이 늘고 있습니다(또는 적어 둔 쉬는 기간입니다)')
    return 1 if (check and bad) else 0


if __name__ == '__main__':
    sys.exit(main())
