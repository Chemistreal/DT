#!/usr/bin/env python3
"""문장 은행·심화 교정 은행을 **과목별 파일로 나눠** 둔다 — 재시 링크 첫 로드를 가볍게.

왜 이 자가 있나
---------------
학생 휴대폰이 재시 링크를 열면 채점 앱(index.html)이 다섯 과목 문장 은행을 통째로 받았다.
appdata/forms_bank.json 6 MB(압축 955 KB)와 study_bank.json 0.9 MB 다. 둘 다 와야 게이트가 뜨고,
데이터가 약한 곳에서는 «문장 은행을 못 받았습니다» 화면이 떴다(2026-12-21 점검).
재시 한 판에 쓰는 것은 그 과목(과 그 과목 회차가 부르는 선수 과목) 항목뿐이다.

무엇을 만드나
-------------
  appdata/forms_<과목>.json   forms_bank.json 에서 그 과목이 쓰는 접두어 항목만(순서·글자 그대로)
  appdata/study_<과목>.json   study_bank.json 에서 같은 접두어 항목만

원본은 여전히 forms_bank.json · study_bank.json 하나다(다른 자들이 그것을 읽는다). 이 파일들은
파생이라 손으로 고치지 않는다 — 은행을 고친 뒤 `--write`.

과목 → 접두어는 challenge.html 의 PRECOURSE 와 같다: 회차 파일이 실제로 부르는 개념의 접두어다
(화학Ⅱ 회차에는 CH1 개념 21칸, 일반화학에는 CH1·CH2 개념이 섞여 있다). `--check` 는 회차 파일이
부르는 개념 가운데 은행에 있는 것이 그 과목 파일에도 다 있는지까지 본다.

    python3 tools/split_banks.py --write
    python3 tools/split_banks.py --check
"""
import glob
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AD = os.path.join(ROOT, 'appdata')
PREFIX = {
    'ch1': ['CH1'],
    'ch1s': ['CH1S'],
    'ch2': ['CH2', 'CH1'],
    'ch2n': ['CH2N'],
    'gc': ['GC', 'CH2', 'CH1'],
}
SOURCES = (('forms_bank.json', 'forms_%s.json'), ('study_bank.json', 'study_%s.json'))
CODE = re.compile(r'"((?:CH1S|CH2N|CH1|CH2|GC)-\d{3})"')


def prefix_of(code):
    return code.rsplit('-', 1)[0]


def subset(full, course):
    keep = set(PREFIX[course])
    return {k: v for k, v in full.items() if prefix_of(k) in keep}


def dump(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(',', ':'))


def main():
    write = '--write' in sys.argv
    errs, wrote = [], []
    for src, pat in SOURCES:
        full = json.load(open(os.path.join(AD, src), encoding='utf-8'))
        for course in PREFIX:
            want = dump(subset(full, course))
            path = os.path.join(AD, pat % course)
            have = open(path, encoding='utf-8').read() if os.path.exists(path) else None
            if have != want:
                if write:
                    open(path, 'w', encoding='utf-8').write(want)
                    wrote.append(os.path.basename(path))
                else:
                    errs.append('%s 가 %s 의 %s 항목과 다르다' % (pat % course, src, '·'.join(PREFIX[course])))
            if src == 'forms_bank.json':
                used = set()
                for f in glob.glob(os.path.join(AD, 'round_%s_*.json' % course)):
                    used |= set(CODE.findall(open(f, encoding='utf-8').read()))
                lost = sorted(c for c in used if c in full and prefix_of(c) not in PREFIX[course])
                if lost:
                    errs.append('%s 회차가 부르는 개념이 과목 파일 접두어 밖에 있다: %s' % (course, ', '.join(lost[:6])))
    if write:
        print('썼다: ' + (', '.join(wrote) if wrote else '바뀐 것 없음'))
    if errs:
        print('FAIL 과목별 은행 파일')
        for e in errs:
            print('  ' + e)
        print('  고치기: python3 tools/split_banks.py --write')
        return 1
    sizes = sum(os.path.getsize(os.path.join(AD, pat % c)) for _, pat in SOURCES for c in PREFIX)
    print('PASS 과목별 은행 파일 %d개 (합 %.1f MB) = 원본 은행의 과목 몫' % (len(PREFIX) * 2, sizes / 1048576.0))
    return 0


if __name__ == '__main__':
    sys.exit(main())
