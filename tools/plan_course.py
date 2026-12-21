#!/usr/bin/env python3
"""성적표 「다음 주 예습」 이 읽는 회차 계획표(appdata/plan_<과목>.json)를 화학Ⅰ 심화 말고 다른 과목에도 뽑는다.

화학Ⅰ 심화는 tools/plan_ch1s.py 가 설계서에서 뽑는다(그대로 둔다). 여기서는
  ch2n  courses/ch2n/design.json (설계서 — 회차 제목 · 새 단원 · 개념 first_round · pre)
  ch1 · ch2 · gc  설계서가 없다 → 회차 파일(appdata/round_<과목>_NN.json)의 정시 문항에서
        개념 코드(c)가 그 과목에서 처음 나오는 회차 = first_round,
        이름 m = 그 코드에 가장 많이 붙은 오개념 이름(mis), 선수 개념 pre = report.html ENGINE.
        «새 개념» 은 그 과목 자기 접두(CH1- · CH2- · GC-)만 — 화학Ⅱ에 섞인 화학Ⅰ 복습 개념은 새 개념이 아니다.
        단원 이름표가 없어 units 는 비워 둔다(성적표가 «Ⅱ-3» 같은 코드만 보여 주지 않게).
같은 꼴(rounds · units · concepts)이라 성적표는 한 길로 읽는다.

    python3 tools/plan_course.py            # 무엇이 다른지
    python3 tools/plan_course.py --write    # 뽑아 쓴다
    python3 tools/plan_course.py --check    # 다르면 빨간불(CI)
"""
import collections
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
from plan_ch1s import dumps  # noqa: E402  같은 모양으로 쓴다

ROUNDS = {'ch1': 18, 'ch2': 18, 'gc': 10}
OWN = {'ch1': 'CH1-', 'ch2': 'CH2-', 'gc': 'GC-'}
NAME = {'ch1': '화학1', 'ch2': '화학2', 'gc': '일반화학', 'ch2n': '화학2(2022)'}


def engine():
    s = open(os.path.join(ROOT, 'report.html'), encoding='utf-8').read()
    m = re.search(r'const ENGINE=(\{.*?\});\n', s)
    return json.loads(m.group(1)) if m else {}


def from_design(course):
    d = json.load(open(os.path.join(ROOT, 'courses', course, 'design.json'), encoding='utf-8'))
    units, rounds = {}, {}
    for r in d['rounds']:
        secs = []
        for s in r.get('new_sections') or []:
            code, _, name = s.partition(' ')
            units[code] = name.strip()
            secs.append(code)
        rounds[str(r['round'])] = {'title': r['title'], 'units': secs, 'new': []}
    concepts = {}
    for c in d['concepts']:
        concepts[c['c']] = {'m': c['m'], 'u': c['u'], 'r': c['first_round'], 'pre': list(c.get('pre') or [])}
        rk = str(c['first_round'])
        if rk in rounds:
            rounds[rk]['new'].append(c['c'])
    return {'note': 'tools/plan_course.py 가 courses/%s/design.json 에서 뽑는다. 손으로 고치지 않는다.' % course,
            'course': course, 'name': d.get('name', NAME[course]), 'total': len(d['rounds']),
            'rounds': rounds, 'units': units, 'concepts': concepts}


def from_rounds(course, E):
    total = ROUNDS[course]
    first, names, unit = {}, collections.defaultdict(collections.Counter), {}
    for r in range(1, total + 1):
        p = os.path.join(ROOT, 'appdata', 'round_%s_%02d.json' % (course, r))
        d = json.load(open(p, encoding='utf-8'))
        for it in d['jeongsi']['items']:
            c = it.get('c')
            if not c or not c.startswith(OWN[course]):
                continue
            first.setdefault(c, r)
            if it.get('mis'):
                names[c][it['mis']] += 1
            unit.setdefault(c, it.get('u', ''))
    rounds = {str(r): {'title': '', 'units': [], 'new': []} for r in range(1, total + 1)}
    concepts = {}
    for c in sorted(first, key=lambda x: (first[x], x)):
        m = names[c].most_common(1)[0][0] if names[c] else c
        pre = [p for p in ((E.get(c) or {}).get('pre') or [])]
        concepts[c] = {'m': m, 'u': unit[c], 'r': first[c], 'pre': pre}
        rounds[str(first[c])]['new'].append(c)
    # 선수 개념의 이름도 성적표가 읽게 — 다른 접두(화학Ⅱ의 화학Ⅰ 선수)는 이름만 싣는다.
    extra = set(p for v in concepts.values() for p in v['pre'] if p not in concepts)
    if extra:
        pnames = collections.defaultdict(collections.Counter)
        for f in sorted(os.listdir(os.path.join(ROOT, 'appdata'))):
            if not re.match(r'round_(ch1|ch2|gc)_\d\d\.json$', f):
                continue
            for it in json.load(open(os.path.join(ROOT, 'appdata', f), encoding='utf-8'))['jeongsi']['items']:
                if it.get('c') in extra and it.get('mis'):
                    pnames[it['c']][it['mis']] += 1
        for p in sorted(extra):
            if pnames[p]:
                concepts[p] = {'m': pnames[p].most_common(1)[0][0], 'u': '', 'r': 0, 'pre': []}
    return {'note': 'tools/plan_course.py 가 appdata/round_%s_*.json(정시 문항) · report.html ENGINE 에서 뽑는다. 손으로 고치지 않는다.' % course,
            'course': course, 'name': NAME[course], 'total': total,
            'rounds': rounds, 'units': {}, 'concepts': concepts}


def build_all():
    E = engine()
    out = {'ch2n': from_design('ch2n')}
    for c in ('ch1', 'ch2', 'gc'):
        out[c] = from_rounds(c, E)
    return out


def main():
    bad = 0
    for course, plan in build_all().items():
        path = os.path.join(ROOT, 'appdata', 'plan_%s.json' % course)
        want = dumps(plan)
        have = open(path, encoding='utf-8').read() if os.path.exists(path) else ''
        rel = os.path.relpath(path, ROOT)
        if '--write' in sys.argv[1:]:
            if have != want:
                open(path, 'w', encoding='utf-8').write(want)
                print('%s 을 새로 썼다 · 개념 %d' % (rel, len(plan['concepts'])))
            continue
        if have == want:
            print('PASS · %s' % rel)
        else:
            print('FAIL · %s 이 원본과 다르다 (python3 tools/plan_course.py --write)' % rel)
            bad += 1
    return 1 if (bad and '--check' in sys.argv[1:]) else 0


if __name__ == '__main__':
    sys.exit(main())
