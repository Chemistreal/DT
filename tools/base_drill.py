#!/usr/bin/env python3
"""«기초 10문항» 자료(appdata/basic_<과목>.json)를 문장 은행과 회차 파일에서 뽑는다 — 2026-12-22 점검 pedagogy-7.

왜 이 자가 있나
---------------
성적표 「선행 개념 점검」 은 «먼저 다질 단원» 을 짚고 강의 문까지 달았지만, 그 단원의 쉬운 문제를 풀어 볼 데가
없었다. challenge.html 의 기초 모드(mode=base)가 그 단원의 lvl 1 문장 10개를 낸다. 은행(forms_<과목>.json)은
단원을 모르고(개념 코드만 안다) 1~3 MB 라, 단원별 lvl 1 문장만 따로 뽑아 둔다(과목당 0.2~0.4 MB · 압축 40~70 KB).

무엇을 담나
-----------
  units: { 단원: [ {c 개념코드, m 개념 이름, r 처음 배우는 회차, x: [ {a, s, f, w, n} … ]} … ] }
      f  옳은 문장 — X 문장에만(O 문장은 s 와 같다)
      n  그 문장이 정규 회차에 나오면 그 회차들. 없으면 정규 회차에 안 나온 문장이다
  names: { 단원: 이름 } — 계획표(plan_<과목>.json)에 이름이 있는 과목만

  · 개념의 단원·처음 배우는 회차는 회차 파일(그 과목이 실제로 묻는 자리)이 정한다. 회차에 안 나오는 개념은 뺀다.
  · 무엇을 낼지(아직 안 배운 것 · 안 본 회차의 시험 문장 · 재시에 나올 수 있는 문장을 거르는 일)는 화면이
    basic.js 로 고른다 — 학생마다 다르다. 그래서 n 과 r 을 담는다.
  · 문장·정답은 은행 글자 그대로다. 여기서 고치지 않는다.

    python3 tools/base_drill.py            # 단원마다 몇 문장인지
    python3 tools/base_drill.py --write    # 뽑아 쓴다
    python3 tools/base_drill.py --check    # 원본과 다르면 빨간불(CI)
"""
import collections
import glob
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AD = os.path.join(ROOT, 'appdata')
COURSES = ('ch1', 'ch1s', 'ch2', 'ch2n', 'gc')
NEED = 10


def norm(s):
    """chemengine.js 의 norm 과 같은 규칙(띄어쓰기·괄호 모양만 다른 문장은 같은 문장)."""
    return re.sub(r'\s+', '', s or '').replace('（', '(').replace('）', ')')


def load(name):
    return json.load(open(os.path.join(AD, name), encoding='utf-8'))


def build(course):
    first, unit, rounds = {}, collections.defaultdict(collections.Counter), collections.defaultdict(set)
    for f in sorted(glob.glob(os.path.join(AD, 'round_%s_*.json' % course))):
        r = int(re.search(r'_(\d+)\.json$', f).group(1))
        for it in ((json.load(open(f, encoding='utf-8')).get('jeongsi') or {}).get('items') or []):
            if it.get('s'):
                rounds[norm(it['s'])].add(r)
            if it.get('c') and it.get('u'):
                first.setdefault(it['c'], r)
                unit[it['c']][it['u']] += 1
    bank = load('forms_%s.json' % course)
    units = collections.OrderedDict()
    for c in sorted(first, key=lambda k: (first[k], k)):
        xs, seen = [], set()
        for fm in (bank.get(c) or {}).get('forms') or []:
            k = norm(fm.get('s'))
            if fm.get('lvl') != 1 or fm.get('a') not in ('O', 'X') or not k or k in seen:
                continue
            if fm['a'] == 'X' and not fm.get('f'):      # 옳은 문장이 없는 X 문장은 풀고 나서 알려 줄 것이 없다
                continue
            seen.add(k)
            x = {'a': fm['a'], 's': fm['s']}
            if fm['a'] == 'X':
                x['f'] = fm['f']
            if fm.get('w'):
                x['w'] = fm['w']
            if k in rounds:
                x['n'] = sorted(rounds[k])
            xs.append(x)
        if xs:
            u = unit[c].most_common(1)[0][0]
            units.setdefault(u, []).append({'c': c, 'm': bank[c].get('m') or c, 'r': first[c], 'x': xs})
    plan = 'plan_%s.json' % course
    names = load(plan).get('units') if os.path.exists(os.path.join(AD, plan)) else None
    return {'note': 'tools/base_drill.py 가 문장 은행·회차 파일에서 뽑는다. 손으로 고치지 않는다.',
            'course': course,
            'names': {u: names[u] for u in units if isinstance(names, dict) and isinstance(names.get(u), str) and names[u]},
            'units': units}


def main():
    write, bad, wrote = '--write' in sys.argv, [], []
    for course in COURSES:
        d = build(course)
        want = json.dumps(d, ensure_ascii=False, separators=(',', ':'))
        path = os.path.join(AD, 'basic_%s.json' % course)
        have = open(path, encoding='utf-8').read() if os.path.exists(path) else None
        if have != want:
            if write:
                open(path, 'w', encoding='utf-8').write(want)
                wrote.append(os.path.basename(path))
            else:
                bad.append(os.path.basename(path))
        n = {u: sum(len(q['x']) for q in v) for u, v in d['units'].items()}
        few = [u for u in n if n[u] < NEED]
        print('%-5s 단원 %2d · 문장 %4d · 가장 적은 단원 %s %d%s · %d KB'
              % (course, len(n), sum(n.values()), min(n, key=n.get), min(n.values()),
                 (' · 10개가 안 되는 단원 ' + ', '.join(few)) if few else '', len(want.encode()) // 1024))
    if write:
        print('썼다: ' + (', '.join(wrote) if wrote else '바뀐 것 없음'))
        return 0
    if bad:
        print('FAIL 기초 10문항 자료가 원본과 다르다: %s — python3 tools/base_drill.py --write' % ', '.join(bad))
        return 1
    print('PASS')
    return 0


if __name__ == '__main__':
    sys.exit(main())
