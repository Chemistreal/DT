#!/usr/bin/env python3
"""원본을 고친 뒤 «다시 만들 것» 을 한 명령으로 — 2026-12-21 점검.

여태 회차 파일 하나를 고치면 build_rounds → engine_graph_sync → gen_round_mis → split_banks →
deep_notes → challenge_bank → munje/haeseol_sync … 을 사람이 순서대로 기억해서 돌려야 했다. 하나를 빠뜨리면
CI 가 빨간불을 켜고 나서야 알았다. 이 도구는 그 순서를 한곳에 적어 두고 차례로 돌린 뒤, CI 가 보는
파이썬 검사(--check)를 regression-tests 에서 그대로 읽어 다 돌린다(목록을 두 군데 적지 않는다).

    python3 tools/regen.py            # 다시 만들고 → 검사
    python3 tools/regen.py --check    # 다시 만들지 않고 검사만
    python3 tools/regen.py --dry      # 무엇을 돌릴지 보여 주기만

순서가 중요한 까닭
  · 과목 원본(courses/<과목>/)  → appdata 회차 파일    (build_rounds)
  · 회차 파일 → 채점 앱 개념 그래프 · 서버 ROUND_MIS · 과목별 은행 · 성적표 계획표
  · 오개념 글(deep_notes) · 심화 도전 표 · 인쇄본 칸(munje/haeseol) 은 그 뒤
브라우저 검사(tests/run.js)와 인쇄 검사(check_print)는 오래 걸려 여기서 돌리지 않는다 — 끝에 명령을 알려 준다.
"""
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# (이름, 명령) — 위에서 아래로. ROUND_MIS(chemengine.js) 를 먼저 쓰고 나서 엔진 사본을 맞춘다. 앞이 실패하면 멈춘다(뒤는 앞의 결과를 읽는다).
WRITERS = [
    ('화학Ⅰ 심화 회차 파일', ['courses/ch1s/build_rounds.py', '--write']),
    ('화학Ⅱ(2022) 회차 파일', ['courses/ch2n/build_rounds.py', '--write']),
    ('서버 ROUND_MIS', ['tools/gen_round_mis.py', '--write']),
    ('채점 엔진 사본 · 서버 표', ['tools/engine_sync.py', '--write']),
    ('채점 앱 개념 그래프', ['tools/engine_graph_sync.py', '--write']),
    ('과목별 문장 은행', ['tools/split_banks.py', '--write']),
    ('성적표 계획표(심화)', ['tools/plan_ch1s.py', '--write']),
    ('성적표 계획표(나머지 과목)', ['tools/plan_course.py', '--write']),
    ('기초 10문항 자료', ['tools/base_drill.py', '--write']),
    ('오개념 글 · 성적표 노트', ['tools/deep_notes.py', '--write']),
    ('심화 도전 범위 표', ['tools/challenge_scope.py']),
    ('심화 도전 은행', ['tools/challenge_bank.py', '--write']),
    ('문제지 칸', ['tools/munje_sync.py', '--write']),
    ('해설지 칸', ['tools/haeseol_sync.py', '--write']),
    ('강의 빈틈 표', ['tools/gen_lecture_gap.py', '--write']),
    ('재출제 후보', ['tools/repeat_pick.py', '--write']),
    ('자료 목록', ['tools/gen_materials.py']),
]

# 검사 목록에서 뺄 것 — 저장소 밖(백업 신선도)을 보거나 매번 달라지는 것
SKIP_CHECK = {'tools/backup_guard.py'}


def ci_checks():
    """regression-tests 의 «python3 … --check» 걸음을 차례대로."""
    s = open(os.path.join(ROOT, '.github', 'workflows', 'tests.yml'), encoding='utf-8').read()
    out, seen = [], set()
    for m in re.finditer(r'run: (python3 (\S+\.py)[^\n]*--check[^\n]*)', s):
        line, script = m.group(1).strip(), m.group(2)
        if script in SKIP_CHECK or line in seen:
            continue
        seen.add(line)
        out.append(line)
    return out


def run(cmd, dry):
    print('  $ ' + cmd, flush=True)
    if dry:
        return 0
    r = subprocess.run(cmd, shell=True, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    tail = [x for x in r.stdout.strip().splitlines() if x.strip()][-3:]
    for x in tail:
        print('    ' + x)
    return r.returncode


def main(argv):
    dry = '--dry' in argv
    gone = [c[0] for _, c in WRITERS if not os.path.exists(os.path.join(ROOT, c[0]))]
    if gone or not ci_checks():
        print('✗ 순서표가 낡았다 — 없는 도구: %s' % (', '.join(gone) or '(검사 목록이 비었다)'))
        return 1
    if '--check' not in argv:
        print('── 다시 만들기')
        for name, cmd in WRITERS:
            print('· ' + name)
            if run(' '.join(['python3'] + cmd), dry):
                print('\n✗ «%s» 에서 멈췄다 — 위 출력을 보고 고친 뒤 다시 돌린다.' % name)
                return 1
    print('\n── 검사 (regression-tests 의 파이썬 검사)')
    bad = []
    for cmd in ci_checks():
        if run(cmd, dry):
            bad.append(cmd)
    print()
    if bad:
        print('✗ 검사 %d개 실패:' % len(bad))
        for b in bad:
            print('   ' + b)
        return 1
    print('✓ 파이썬 검사 모두 통과. 남은 것(오래 걸림):')
    print('   node tests/test_gs.js && node tests/test_gs_ops.js')
    print('   NODE_PATH=… CHROMIUM_PATH=… node tests/run.js')
    print('   python3 courses/ch1s/print/check_print.py · courses/ch2n/print/check_print.py · courses/gc/truthbook/check.py --pdf (인쇄본을 다시 뽑았을 때)')
    print('   python3 tools/pdf_store.py push  (PDF 를 다시 찍었으면 — 그다음 pdf_manifest.json 을 커밋)')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
