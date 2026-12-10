#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""핵심 정리 범위 자 — 성적표가 학부모에게 «이렇게 설명해 주세요» 로 싣는 글이 **그 회차보다 뒤의 낱말**로 설명하는가.

왜 이 자가 있나 (2026-12-10 점검 dt-report-10)
------------------------------------------------
「이번 주 확인할 개념」 카드는 «잘 대답하지 못하면, 이렇게 설명해 주세요» 라며 그 개념의 핵심 정리(CORE)를,
그 아래 «한 줄 정리» 로 ONELINE 을 싣는다(같은 글이 «오개념 정리» · 구간 보고서 클리닉에도 나온다).
그런데 일부 글이 그 개념이 처음 나오는 회차보다 뒤에야(또는 그 과목에서는 아예) 배우는 낱말로 설명한다.

    화학Ⅰ 12회 «평형 상수와 온도»  … K=e^(−ΔG°/RT)라 …      (화학Ⅰ 회차 파일에 ΔG·깁스가 없다)
    화학Ⅰ 12회 «반응 지수 방향»    … ΔG = RT ln(Q/K)라 …
    화학Ⅰ 1회  «결합 기초»          … 전기음성도 차이로 …       (전기음성도는 7회부터)
    화학Ⅱ 9회  «ΔH 부호»           … ΔG=ΔH−TΔS의 한 항 …      (ΔG 는 10회부터)

처방 코멘트 축 문단에서 고친 것(2026-11-09 · 12-10)과 같은 종류의 문제다. 다만 **수업에서 미리 다룬 낱말일 수 있어**
고칠지는 선생님이 정한다 — 이 자는 **목록만 낸다**(«둔다 / 고친다» 는 tools/core_scope.json 에 적는다).

어떻게 재나
-----------
과목마다 회차 파일(appdata/round_<과목>_NN.json)의 문항(개념 이름 · 단원 · 문장 · 고친 문장 · 해설)을 훑어
  ① 개념(오개념 이름)이 처음 나오는 회차
  ② 아래 TERMS 의 낱말이 처음 나오는 회차
를 센다. 그 과목의 개념 글(ONELINE · CORE — 화학Ⅰ 심화는 CH1S_NOTE 의 o · c)에 ② 가 ① 보다 뒤인 낱말
(또는 그 과목 회차 파일에 한 번도 안 나오는 낱말)이 있으면 한 줄로 낸다.
⚠ 낱말 목록(TERMS)은 손으로 고른 것이라 전부는 아니다 — 못 잰 낱말은 못 잰다고 적는다.

    python3 tools/core_scope.py              # 과목·회차별 목록
    python3 tools/core_scope.py --check      # 목록을 내고, «고친다» 로 표시했는데 아직 남은 것이 있으면 빨간불
    python3 tools/core_scope.py --json       # 목록을 JSON 으로(다른 도구가 읽게)

표시(tools/core_scope.json): {"<과목>|<개념>|<낱말>": "둔다" | "고친다"}
  · «둔다»   — 수업에서 다룬 낱말이라 그대로 둔다. 목록에서 빠진다.
  · «고친다» — 글을 고칠 것. 고칠 때까지 --check 가 빨간불이다(글에서 그 낱말이 빠지면 저절로 풀린다).
  · 표시 없음 — 목록에 «확인 필요» 로 남는다(빨간불 아님 · 선생님 결정: 목록만 낸다).
"""
import argparse
import glob
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAGE = os.path.join(ROOT, 'report.html')
MARKS = os.path.join(ROOT, 'tools', 'core_scope.json')
COURSES = ['ch1', 'ch1s', 'ch2', 'gc']
COURSE_KO = {'ch1': '화학Ⅰ', 'ch1s': '화학Ⅰ 심화', 'ch2': '화학Ⅱ', 'gc': '일반화학'}

# 회차를 가르는 낱말(이름 → 정규식). 개념을 **새로 들여오는** 낱말만 — 흔한 말(물질·원자 등)은 안 넣는다.
TERMS = [
    ('ΔG·깁스 에너지', r'ΔG|깁스'),
    ('ΔS·엔트로피', r'ΔS|엔트로피'),
    ('ln·지수 함수', r'\bln\b|e\^'),
    ('활성화 에너지', r'활성화 ?에너지'),
    ('촉매', r'촉매'),
    ('반응 속도', r'반응 ?속도|속도식|속도 ?상수'),
    ('반감기', r'반감기'),
    ('아레니우스', r'아레니우스'),
    ('전기음성도', r'전기 ?음성도'),
    ('산화수', r'산화수'),
    ('오비탈', r'오비탈'),
    ('양자수', r'양자수'),
    ('핵전하', r'핵전하'),
    ('가리움', r'가리움|가려막'),
    ('이온화 에너지', r'이온화 ?에너지'),
    ('전자 친화도', r'전자 ?친화도'),
    ('혼성', r'혼성'),
    ('결합 차수', r'결합 ?차수'),
    ('VSEPR·전자쌍 반발', r'VSEPR|전자쌍 ?반발'),
    ('쌍극자', r'쌍극자'),
    ('분산력', r'분산력'),
    ('수소 결합', r'수소 ?결합'),
    ('격자 에너지', r'격자 ?에너지'),
    ('헤스 법칙', r'헤스'),
    ('엔탈피', r'엔탈피|ΔH'),
    ('평형 상수', r'평형 ?상수'),
    ('반응 지수', r'반응 ?지수'),
    ('르샤틀리에', r'르 ?샤틀리에'),
    ('증기압', r'증기 ?압'),
    ('용해도', r'용해도'),
    ('섞임 엔트로피', r'섞임 ?엔트로피'),
    ('삼투', r'삼투'),
    ('몰랄 농도', r'몰랄'),
    ('라울 법칙', r'라울'),
    ('pH', r'\bpH\b'),
    ('완충', r'완충'),
    ('적정', r'적정'),
    ('Ka·Kb', r'\bK[ab]\b'),
    ('Ksp·용해도곱', r'Ksp|용해도 ?곱'),
    ('환원 전위', r'환원 ?전위'),
    ('질소 고정', r'질소 ?고정'),
]


def const_json(src, name):
    """report.html 의 `const NAME={…};` 한 줄(이 파일의 표는 모두 한 줄 JSON 이다)."""
    m = re.search(r'\nconst ' + name + r'=(\{.*?\});\n', src)
    return json.loads(m.group(1)) if m else {}


def plain(t):
    return re.sub(r'\*\*', '', str(t or ''))


def round_files(course):
    out = []
    for p in sorted(glob.glob(os.path.join(ROOT, 'appdata', 'round_%s_*.json' % course))):
        m = re.search(r'_(\d+)\.json$', p)
        if not m:
            continue
        try:
            items = (json.load(open(p, encoding='utf-8')).get('jeongsi') or {}).get('items') or []
        except (OSError, ValueError):
            continue
        out.append((int(m.group(1)), items))
    return out


def scan(course):
    """(개념 → 처음 나온 회차, 낱말 → 처음 나온 회차, 개념 → 개념 코드 목록)"""
    first, term, codes = {}, {}, {}
    pats = [(n, re.compile(p)) for n, p in TERMS]
    for r, items in round_files(course):
        for it in items:
            mis = str(it.get('mis') or '').strip()
            if mis:
                if mis not in first or r < first[mis]:
                    first[mis] = r
                if it.get('c'):
                    codes.setdefault(mis, set()).add(it['c'])
            hay = ' '.join(str(it.get(k) or '') for k in ('mis', 'u', 's', 'f', 'w'))
            for n, p in pats:
                if p.search(hay) and (n not in term or r < term[n]):
                    term[n] = r
    return first, term, codes


def texts_for(course, mis, codes, ONE, CORE, CH1S):
    """그 과목 학생이 받는 글 — 화학Ⅰ 심화는 개념 코드의 o · c, 나머지는 이름 키 ONELINE · CORE."""
    if course == 'ch1s':
        for c in sorted(codes.get(mis, [])):
            v = CH1S.get(c)
            if v:
                return [('한 줄 정리', v.get('o') or ONE.get(mis, '')), ('핵심 정리', v.get('c') or CORE.get(mis, ''))]
    return [('한 줄 정리', ONE.get(mis, '')), ('핵심 정리', CORE.get(mis, ''))]


_PATS = [(n, re.compile(p)) for n, p in TERMS]


def flags(text, at_round, term_first):
    """글(text)에서 at_round 회차 개념이 아직 못 배운 낱말 — [(낱말 이름, 그 낱말이 처음 나오는 회차|None, 일치)].
    term_first 에 없는 낱말은 그 과목 회차 파일에 한 번도 안 나온 것이다(None). tools/lie_check.py 가 참·거짓 예시로 본다."""
    out = []
    for n, p in _PATS:
        m = p.search(plain(text))
        if not m:
            continue
        tf = term_first.get(n)
        if tf is not None and tf <= at_round:
            continue
        out.append((n, tf, m))
    return out


def findings():
    src = open(PAGE, encoding='utf-8').read()
    ONE, CORE, CH1S = const_json(src, 'ONELINE'), const_json(src, 'CORE'), const_json(src, 'CH1S_NOTE')
    out = []
    for course in COURSES:
        first, term, codes = scan(course)
        for mis, r in sorted(first.items(), key=lambda x: (x[1], x[0])):
            for field, t in texts_for(course, mis, codes, ONE, CORE, CH1S):
                t = plain(t)
                if not t:
                    continue
                for n, tf, m in flags(t, r, term):
                    a = max(0, m.start() - 24)
                    out.append({'course': course, 'round': r, 'mis': mis, 'field': field, 'term': n, 'termRound': tf,
                                'quote': ('…' if a else '') + t[a:m.end() + 24].replace('\n', ' ') + '…',
                                'key': '%s|%s|%s' % (course, mis, n)})
    # 같은 (과목·개념·낱말)이 두 칸(한 줄 · 핵심)에 다 있으면 한 줄로
    seen, uniq = {}, []
    for f in out:
        if f['key'] in seen:
            seen[f['key']]['field'] += ' · ' + f['field']
            continue
        seen[f['key']] = f
        uniq.append(f)
    return uniq


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--check', action='store_true')
    ap.add_argument('--json', action='store_true')
    a = ap.parse_args()
    marks = json.load(open(MARKS, encoding='utf-8')) if os.path.exists(MARKS) else {}
    marks = {k: v for k, v in marks.items() if not k.startswith('_')}
    fs = findings()
    if a.json:
        print(json.dumps(fs, ensure_ascii=False, indent=1))
        return 0
    keep = [f for f in fs if marks.get(f['key']) == '둔다']
    fix = [f for f in fs if marks.get(f['key']) == '고친다']
    todo = [f for f in fs if f['key'] not in marks]
    print('핵심 정리 범위 — 개념 글이 그 회차보다 뒤의 낱말로 설명하는 곳 %d곳 (낱말 %d개만 잰다)' % (len(fs), len(TERMS)))
    print('  둔다 %d · 고친다(아직 남음) %d · 확인 필요 %d\n' % (len(keep), len(fix), len(todo)))
    for title, L in (('고친다로 표시했는데 아직 남은 곳', fix), ('확인 필요 (선생님이 «둔다/고친다» 를 tools/core_scope.json 에)', todo)):
        if not L:
            continue
        print('── %s ──' % title)
        for f in L:
            where = ('%d회부터' % f['termRound']) if f['termRound'] else '이 과목 회차 파일에 없음'
            print('  %s %2d회 «%s» [%s] — «%s» (%s)' % (COURSE_KO[f['course']], f['round'], f['mis'], f['field'], f['term'], where))
            print('      %s' % f['quote'])
        print()
    stale = [k for k in marks if k not in {f['key'] for f in fs}]
    if stale:
        print('표시는 있는데 이제 목록에 없는 것 %d개(글이 고쳐졌거나 낱말이 빠졌다 — 표시를 지워도 된다): %s'
              % (len(stale), ', '.join(stale[:5]) + (' …' if len(stale) > 5 else '')))
    if a.check:
        print('FAIL — «고친다» 로 표시한 %d곳이 아직 그대로다' % len(fix) if fix else 'PASS (목록은 알림 · 고칠지는 선생님이 정한다)')
        return 1 if fix else 0
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except BrokenPipeError:
        os._exit(0)
