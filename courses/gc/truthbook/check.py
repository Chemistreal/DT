# -*- coding: utf-8 -*-
"""일반화학 선수노트(오답노트) 검사 — 걸린 것이 0 이어야 통과(끝 코드 0).

  python3 courses/gc/truthbook/check.py --check   # 글: round_NN.json 만 읽는다(PDF · PyMuPDF 없이)
  python3 courses/gc/truthbook/check.py --pdf     # 인쇄본: render.js all → volume.py 다음에

--check 가 보는 것
  ① 열 권이 다 있고 머리 · 걸음 7개 · 걸음마다 옳은 문장 3 · 함정 · 그림이 찼다(courses/course_lib.py · 다른 과목과 같은 자)
  ② 함정(낚시) 문장이 그 회차 정시의 틀린 문장과 글자까지 같다. 아래 OWN 셋만 우리가 쓴 문장이고,
     그것은 회차 파일(정시 · 재시)과 은행에 없어야 한다(같은 문장이 답을 달고 먼저 나가면 재시가 헛돈다).
  ③ 학생 화면에 쓰지 않는 말 · 모양(«교재» · ℃)
--pdf 가 보는 것
  ④ 회차별 PDF 열 권이 짝수 쪽(양면 인쇄에서 다음 권이 뒷면에 붙지 않게) · 합본 두 권의 쪽수 = 앞 2쪽 + 다섯 권의 합
  ⑤ PDF 글이 지금의 round_NN.json · 회차 파일과 같다(글만 고치고 다시 안 찍은 PDF 를 잡는다)
  ⑥ Unifont(ₗ 가 ₁ 처럼 찍힌다) · 쪽 리소스에서 빠진 글꼴(글자가 빈칸으로 찍힌다)
"""
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
DT = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
sys.path.insert(0, os.path.join(DT, 'courses'))
from course_lib import truthbook_errs  # noqa: E402

ROUNDS = range(1, 11)
VOLUMES = [('chemgc_volume1_rounds1to5.pdf', range(1, 6)), ('chemgc_volume2_rounds6to10.pdf', range(6, 11))]
# 그 회차 정시에 걸음과 맞는 틀린 문장이 없어 우리가 쓴 함정. (회차, 걸음)
OWN = {(2, 3), (5, 4), (9, 3)}


def load(*p):
    return json.load(open(os.path.join(DT, *p), encoding='utf-8'))


def book(r):
    return load('courses', 'gc', 'truthbook', 'round_%02d.json' % r)


def items(r):
    return load('appdata', 'round_gc_%02d.json' % r)['jeongsi']['items']


def squash(s):
    return re.sub(r'\s+', '', s)


def check_text():
    errs = truthbook_errs(HERE, ROUNDS, steps=(7, 7))
    bank = squash(json.dumps(load('appdata', 'forms_bank.json'), ensure_ascii=False))
    for r in ROUNDS:
        if not os.path.exists(os.path.join(HERE, 'round_%02d.json' % r)):
            errs.append('%d회 글이 없다' % r)
            continue
        d = book(r)
        if not (d.get('title') and d.get('toc') and len(d.get('headline', [])) == 2 and d.get('intro')):
            errs.append('%d회 제목 · 차례 줄 · 머리말이 빠졌다' % r)
        if '교재' in json.dumps(d, ensure_ascii=False):
            errs.append('%d회 «교재» 라는 말' % r)
        wrong = {it['s'] for it in items(r) if it['a'] == 'X'}
        whole = squash(json.dumps(load('appdata', 'round_gc_%02d.json' % r), ensure_ascii=False))
        for i, s in enumerate(d['steps'], 1):
            q = (s.get('trap') or {}).get('q', '')
            if (r, i) in OWN:
                if squash(q) in whole or squash(q) in bank:
                    errs.append('%d-%d 함정이 회차 파일이나 은행에 있는 문장이다: %s' % (r, i, q))
            elif q not in wrong:
                errs.append('%d-%d 함정이 %d회 정시의 틀린 문장이 아니다: %s' % (r, i, r, q))
    return errs


def hangul(s):
    """한글만 남긴다. 첨자 · 기호 · 붙는 칸은 PDF 에서 글자가 갈려 나와 견줄 수 없다."""
    return ''.join(re.findall('[가-힣]', s))


def pdf_text(fp):
    p = subprocess.run(['pdftotext', '-layout', fp, '-'], capture_output=True, text=True)
    return p.stdout, p.stderr


def sentences(r):
    """그 회차 PDF 에 찍혀 있어야 하는 글 — 걸음마다 제목 · 함정 · 옳은 문장, 확장의 60문항 옳은 문장."""
    d = book(r)
    out = [d['title']]
    for s in d['steps']:
        out += [s['title'], s['trap']['q'], s['trap']['fix']] + s['truths']
    return out + [it['f'] for it in items(r)]


def check_pdf():
    import pymupdf
    errs, pages = [], {}
    files = [('truthbooks/chemgc_round%02d_truthbook_bw.pdf' % r, [r]) for r in ROUNDS] + \
            [('volumes/' + n, list(rs)) for n, rs in VOLUMES]
    for rel, rs in files:
        fp = os.path.join(DT, rel)
        if not os.path.exists(fp):
            errs.append(rel + ' 없음')
            continue
        n = pymupdf.open(fp).page_count
        if rel.startswith('truthbooks/'):
            pages[rs[0]] = n
            if n % 2:
                errs.append('%s: %d쪽 — 홀수' % (rel, n))
        elif n != 2 + sum(pages.get(r, 0) for r in rs):
            errs.append('%s: %d쪽 — 회차별 권의 합과 다르다(volume.py 를 다시)' % (rel, n))
        txt, er = pdf_text(fp)
        body = hangul(txt)
        for r in rs:
            miss = [s for s in sentences(r) if hangul(s) not in body]
            if miss:
                errs.append('%s: %d회 글 %d줄이 PDF 와 다르다(render.js 를 다시) — %s' % (rel, r, len(miss), miss[0]))
        nf = er.count('No font in show') + er.count('Unknown font tag') + er.count('font resource is not a dictionary')
        if nf:
            errs.append('%s: 쪽 리소스에서 빠진 글꼴 %d곳(글자가 빈칸으로 찍힌다)' % (rel, nf))
        fonts = subprocess.run(['pdffonts', fp], capture_output=True, text=True).stdout.splitlines()[2:]
        if not fonts:
            errs.append(rel + ': pdffonts 가 글꼴을 못 읽었다')
        uni = sorted({ln.split()[0] for ln in fonts if 'unifont' in ln.lower()})
        if uni:
            errs.append('%s: Unifont 글꼴 %s' % (rel, ', '.join(uni)))
    return errs


def main(argv):
    pdf = '--pdf' in argv
    errs = check_pdf() if pdf else check_text()
    for e in errs:
        print('✗', e)
    print('일반화학 선수노트 %s 검사: 걸린 것 %d건' % ('인쇄본' if pdf else '글', len(errs)))
    return 1 if errs else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
