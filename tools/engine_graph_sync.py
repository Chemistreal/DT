#!/usr/bin/env python3
"""채점 앱(index.html)의 개념 그래프 ENGINE 을 성적표(report.html)와 같게 지킨다.

왜 이 자가 있나
---------------
두 화면은 `const ENGINE={개념: {f 가족, pre 선수, rh …}}` 한 줄을 각자 들고 있다.
화학1 심화·화학2(2022) 항목은 각 과목의 build_rounds.py 가 두 화면에 함께 써 넣지만,
화학Ⅰ·화학Ⅱ·일반화학 항목은 아무도 맞춰 주지 않았다. 2026-12-21 에 재어 보니
채점 앱에는 개념 162개(CH1-369 부터 · CH2-4xx)가 빠져 있었고, 모두 실제 회차에
나오는 개념이었다. 채점 앱의 «근본 원인 진단»은 `ENGINE[c]` 가 없는 개념을 말없이
건너뛰므로 그 개념을 틀린 학생은 진단에서 통째로 빠졌다.

원본은 report.html 이다(더 많이 갖고 있고, 학부모가 보는 화면이다). index.html 은
같은 내용을 촘촘한 구분자(',' ':')로 적는다 — 파일 크기 때문이다.

사용:
    python3 tools/engine_graph_sync.py --check   # 다르면 1
    python3 tools/engine_graph_sync.py --write   # index.html 을 report.html 에 맞춘다
"""
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'report.html')
DST = os.path.join(ROOT, 'index.html')
PAT = re.compile(r'^const ENGINE=(\{.*\});$', re.M)


def table(path):
    src = open(path, encoding='utf-8').read()
    m = PAT.search(src)
    if not m:
        raise SystemExit('%s 에서 const ENGINE= 줄을 못 찾았다' % os.path.basename(path))
    return src, m, json.loads(m.group(1))


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else '--check'
    _, _, want = table(SRC)
    src, m, have = table(DST)
    if have == want and list(have) == list(want):
        print('PASS 채점 앱 ENGINE = 성적표 ENGINE (개념 %d개)' % len(want))
        return 0
    missing = [k for k in want if k not in have]
    extra = [k for k in have if k not in want]
    changed = [k for k in want if k in have and have[k] != want[k]]
    if mode == '--write':
        new = json.dumps(want, ensure_ascii=False, separators=(',', ':'))
        open(DST, 'w', encoding='utf-8').write(src[:m.start(1)] + new + src[m.end(1):])
        print('고침 index.html ENGINE — 더함 %d · 뺌 %d · 바뀜 %d' % (len(missing), len(extra), len(changed)))
        return 0
    print('FAIL 채점 앱(index.html) ENGINE 이 성적표(report.html)와 다르다')
    if missing:
        print('  채점 앱에 없는 개념 %d개: %s%s' % (len(missing), ', '.join(missing[:8]), ' …' if len(missing) > 8 else ''))
    if extra:
        print('  성적표에 없는 개념 %d개: %s' % (len(extra), ', '.join(extra[:8])))
    if changed:
        print('  값이 다른 개념 %d개: %s' % (len(changed), ', '.join(changed[:8])))
    print('  그 개념을 틀린 학생은 채점 앱의 근본 원인 진단에서 빠진다.')
    print('  고치기: python3 tools/engine_graph_sync.py --write')
    return 1


if __name__ == '__main__':
    sys.exit(main())
