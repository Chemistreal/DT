#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""「다음 단계 · 한 겹 더」 에 싣는 글(DEEP)을 appdata/deep_notes.json 에서 성적표에 넣는다.

무슨 일이 있었나
----------------
「한 겹 더」 는 CORE(개념 설명)의 **첫 문장을 잘라 내고 남은 것**을 보여 주고 있었다.
그건 한 겹 더 들어간 내용이 아니라 같은 설명의 뒷부분이다 — 학부모는 「더 깊은 것」
이라는 제목 아래 이미 본 설명의 나머지를 받았다.

선생님 결정(2026-09-28): 자주 나오는 오개념 100개에 **따로 쓴 글**을 둔다
(appdata/deep_notes.json = {오개념 이름: 글}). 글이 없는 개념은 「한 겹 더」 글을
아예 안 싣는다(이름과 강의 링크만) — CORE 나머지로 채우지 않는다.

성적표는 한 파일로 열려야 해서 글을 베껴 넣는다. 표는 마커 두 줄 사이에 있다:

    /* DEEP-BEGIN … */
    const DEEP={…};
    /* DEEP-END */

⚠ 손으로 고치지 않는다. 글을 고치려면 deep_notes.json 을 고치고 --write 로 다시 넣는다.

    python3 tools/deep_notes.py            # 글 수만 보여 준다
    python3 tools/deep_notes.py --write    # report.html 의 DEEP · CH1S_NOTE · CH2N_NOTE 를 다시 만든다
    python3 tools/deep_notes.py --check    # json 과 어긋났으면 빨간불 (CI)

화학Ⅰ 심화(ch1s)는 개념 코드로 찾는다 (2026-10-03)
--------------------------------------------------
심화반 개념 이름 211개 가운데 13개가 화학Ⅰ 오개념 이름과 같다. 이름으로 찾으면 심화반 학생에게
화학Ⅰ 글이 붙는다. 그래서 심화반 글은 따로 코드 키 표로 넣는다:

    /* CH1S-BEGIN … */
    const CH1S_NOTE={"CH1S-001":{"m":이름,"o":한 줄 정리,"c":핵심,"d":한 겹 더}, …};
    /* CH1S-END */

원본: courses/ch1s/deep_ch1s.json(한 겹 더) · courses/ch1s/forms_bank_ch1s.json 의 reading
(oneline·core). 성적표는 과목이 ch1s 면 이름을 이 표의 m 으로 코드에 맞대어 d 를 찾고(DEEP 은 안 본다),
ONELINE·CORE 에 없는 심화반 이름에는 o·c 를 채운다(이미 있는 이름은 그대로 — 같은 이름은 같은 뜻이다).
"""
import argparse
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'appdata', 'deep_notes.json')
REPORT = os.path.join(ROOT, 'report.html')
ENGINE = os.path.join(ROOT, 'chemengine.js')

BEGIN = ('/* DEEP-BEGIN — 「한 겹 더」 글(오개념 이름 → 글). tools/deep_notes.py --write 가 '
         'appdata/deep_notes.json 에서 만든다. 손으로 고치지 않는다. */')
END = '/* DEEP-END */'

# 개념 코드로 찾는 과목 — (과목, 코드 머리, 이름표, 원본 폴더 이름). 이름이 다른 과목과 겹쳐서 DEEP(이름 키)을 못 쓴다.
#   화학Ⅰ 심화(ch1s · 2026-10-03) · 화학Ⅱ 2022 개정(ch2n · 2026-12-21 — 옛 화학2 이름을 많이 그대로 썼다)
CODE_COURSES = (
    ('ch1s', 'CH1S', '화학Ⅰ 심화', '심화'),
    ('ch2n', 'CH2N', '화학Ⅱ(2022)', '화학2(2022)'),
)


def cpaths(course):
    return (os.path.join(ROOT, 'courses', course, 'deep_%s.json' % course),
            os.path.join(ROOT, 'courses', course, 'forms_bank_%s.json' % course))


def cmarks(course, pfx, label):
    b = ('/* %s-BEGIN — %s 개념 글(개념 코드 → 이름 m · 한 줄 o · 핵심 c · 한 겹 더 d). '
         'tools/deep_notes.py --write 가 courses/%s/deep_%s.json · forms_bank_%s.json 에서 만든다. 손으로 고치지 않는다. */'
         % (pfx, label, course, course, course))
    return b, '/* %s-END */' % pfx


CORE_LINE = re.compile(r'^const CORE=(\{.*\});$', re.M)
CANON_LINE = re.compile(r'^ {0,2}var MIS_CANON = (\{.*\});$', re.M)


def read(p):
    return open(p, encoding='utf-8').read()


def load():
    d = json.load(open(SRC, encoding='utf-8'))
    if not isinstance(d, dict):
        raise SystemExit('deep_notes.json 이 {오개념: 글} 꼴이 아니다')
    return d


def block(notes):
    body = json.dumps(dict(sorted(notes.items())), ensure_ascii=False, separators=(',', ':'))
    return BEGIN + '\nconst DEEP=' + body + ';\n' + END


def span(src, begin=BEGIN, end=END, tag='DEEP'):
    nb, ne = src.count(begin), src.count(end)
    if nb == 0 and ne == 0:
        return None
    if nb != 1 or ne != 1:
        raise SystemExit('%s 마커가 하나씩이 아니다 (BEGIN %d · END %d)' % (tag, nb, ne))
    a = src.find(begin)
    b = src.find(end, a)
    if b < a:
        raise SystemExit('%s-END 가 %s-BEGIN 앞에 있다' % (tag, tag))
    return a, b + len(end)


def code_notes(course):
    """개념 코드 → {m, o, c, d}. 은행 순서(CH1S-001 …)."""
    dp, bp = cpaths(course)
    if not (os.path.exists(dp) and os.path.exists(bp)):
        return None
    deep = json.load(open(dp, encoding='utf-8'))
    bank = json.load(open(bp, encoding='utf-8'))
    out = {}
    for code, e in bank.items():
        rd = e.get('reading') or {}
        out[code] = {'m': e.get('m', ''), 'o': rd.get('oneline', ''), 'c': rd.get('core', ''), 'd': deep.get(code, '')}
    return out


def code_block(course, pfx, label, notes):
    b, e = cmarks(course, pfx, label)
    return b + '\nconst %s_NOTE=' % pfx + json.dumps(notes, ensure_ascii=False, separators=(',', ':')) + ';\n' + e


def code_lint(pfx, tag, notes):
    bad = []
    names = {}
    for code, v in notes.items():
        if not re.match(r'^%s-\d{3}$' % pfx, code):
            bad.append('%s 「%s」: 개념 코드 꼴이 아니다' % (tag, code))
        for k in ('m', 'o', 'c', 'd'):
            if not isinstance(v.get(k), str) or len(v[k].strip()) < (2 if k == 'm' else 10):
                bad.append('%s %s: %s 가 비었거나 너무 짧다' % (tag, code, k))
            elif '℃' in v[k]:
                bad.append('%s %s: %s 에 ℃ 대신 °C' % (tag, code, k))
        if v.get('m') in names:
            bad.append('%s %s: 이름 「%s」 이 %s 와 겹친다(이름 → 코드가 하나로 안 정해진다)' % (tag, code, v['m'], names[v['m']]))
        names[v.get('m')] = code
    return bad


def lint(notes, src):
    """글이 붙을 이름이 성적표가 아는 이름인지 — 모르는 이름이면 그 글은 영영 안 뜬다."""
    bad = []
    m = CORE_LINE.search(src)
    core = json.loads(m.group(1)) if m else {}
    cm = CANON_LINE.search(read(ENGINE))
    canon = json.loads(cm.group(1)) if cm else {}
    known = set(core) | set(canon) | set(canon.values())
    for k, v in notes.items():
        if not isinstance(v, str) or len(v.strip()) < 10:
            bad.append('「%s」: 글이 비었거나 너무 짧다' % k)
        elif '℃' in v:
            bad.append('「%s」: ℃ 대신 °C 로 적는다' % k)
        if known and k not in known:
            bad.append('「%s」: 성적표가 모르는 오개념 이름이다(CORE·대표 이름 표에 없음)' % k)
    return bad


MORE = os.path.join(ROOT, 'appdata', 'deep_more.json')


def more_lint(notes, src):
    """appdata/deep_more.json — 성적표가 그린 뒤가 아니라 그리기 전에 받아 DEEP 에 더하는 글(2026-12-21 · 화학Ⅰ·Ⅱ 546개).
    성적표 한 파일에 다 베껴 넣으면 첫 화면이 60KB(압축) 늦어진다. 그래서 자주 나오는 100개만 베껴 넣고 나머지는 따로 받는다.
    같은 이름이 두 곳에 있으면 안 된다(어느 글이 뜰지 모른다) · 이름은 성적표가 아는 이름 · 길이 80~240자 · ℃ 대신 °C."""
    if not os.path.exists(MORE):
        return []
    more = json.load(open(MORE, encoding='utf-8'))
    bad = ['deep_more.json ' + x for x in lint(more, src)]
    for k, v in more.items():
        if k in notes:
            bad.append('「%s」: deep_notes.json 과 deep_more.json 둘 다에 있다' % k)
        if not (80 <= len(v) <= 240) or re.search('교재|교과서', v):
            bad.append('「%s」: deep_more 글 길이 %d · 교재 언급' % (k, len(v)))
    return bad


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--write', action='store_true')
    ap.add_argument('--check', action='store_true')
    a = ap.parse_args()
    notes = load()
    want = block(notes)
    src = read(REPORT)
    bad = lint(notes, src) + more_lint(notes, src)
    codes = []                                   # (과목, 머리, 이름표, 표, 넣을 글)
    for course, pfx, label, tag in CODE_COURSES:
        cn = code_notes(course)
        if cn is None:
            continue
        codes.append((course, pfx, label, cn, code_block(course, pfx, label, cn)))
        bad += code_lint(pfx, tag, cn)
    extra = ''.join(' · %s %d 개' % (lb, len(cn)) for _c, _p, lb, cn, _w in codes)
    if a.write:
        if bad:
            print('\n'.join(bad))
            return 1
        sp = span(src)
        if sp is None:
            m = CORE_LINE.search(src)
            if not m:
                raise SystemExit('report.html 에서 CORE 를 못 찾았다 — 처음 넣는 자리는 CORE 다음')
            at = m.end() + 1
            new = src[:at] + want + '\n' + src[at:]
        else:
            new = src[:sp[0]] + want + src[sp[1]:]
        prev_end = span(new)[1]                  # 처음 넣는 자리는 앞 블록(DEEP-END · 앞 과목 END) 다음
        for course, pfx, label, cn, cwant in codes:
            cb, ce = cmarks(course, pfx, label)
            cs = span(new, cb, ce, pfx)
            if cs is None:
                at = prev_end + 1
                new = new[:at] + cwant + '\n' + new[at:]
                prev_end = at + len(cwant)
            else:
                new = new[:cs[0]] + cwant + new[cs[1]:]
                prev_end = cs[0] + len(cwant)
        if new != src:
            open(REPORT, 'w', encoding='utf-8').write(new)
            print('report.html 에 DEEP %d 개%s를 썼다.' % (len(notes), extra))
        else:
            print('report.html 의 DEEP 이 이미 같다 (%d 개).' % len(notes))
        return 0
    if a.check:
        try:
            sp = span(src)
        except SystemExit as e:
            bad.append(str(e))
            sp = False
        if sp is None:
            bad.append('report.html 에 DEEP 마커가 없다 (--write 로 넣는다)')
        elif sp and src[sp[0]:sp[1]] != want:
            bad.append('report.html 의 DEEP 이 appdata/deep_notes.json 과 다르다 (--write 로 맞춘다)')
        for course, pfx, label, cn, cwant in codes:
            cb, ce = cmarks(course, pfx, label)
            try:
                cs = span(src, cb, ce, pfx)
            except SystemExit as e:
                bad.append(str(e))
                cs = False
            if cs is None:
                bad.append('report.html 에 %s 마커가 없다 (--write 로 넣는다)' % pfx)
            elif cs and src[cs[0]:cs[1]] != cwant:
                bad.append('report.html 의 %s_NOTE 가 courses/%s/deep_%s.json·forms_bank_%s.json 과 다르다 (--write 로 맞춘다)'
                           % (pfx, course, course, course))
        if bad:
            print('\n'.join(bad))
            return 1
        print('DEEP %d 개%s · report.html 과 같다.' % (len(notes), extra))
        return 0
    print('deep_notes.json 글 %d 개%s' % (len(notes), (' · 문제 %d' % len(bad)) if bad else ''))
    for b in bad:
        print('  ' + b)
    return 0


if __name__ == '__main__':
    sys.exit(main())
