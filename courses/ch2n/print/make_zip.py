# -*- coding: utf-8 -*-
"""「화학2 DT.zip」 — 선수노트 합본 두 권(1~9회 · 10~18회) + 회차마다 N차시_주제_답.pdf(해설지) · N차시_주제_문제.pdf(표지·주기율표·문제·OMR).
   python3 courses/ch2n/print/make_zip.py [나갈 곳]      (make_print.py · truthbook/volume.py 다음에)
   화학1 DT.zip 과 같은 이름 규칙. 넣은 PDF 가 모두 열리고 파일 이름의 차시와 PDF 안의 회차가 같은지 확인한다."""
import json
import os
import re
import sys
import zipfile

import pymupdf

HERE = os.path.dirname(os.path.abspath(__file__))
CH = os.path.dirname(HERE)
DT = os.path.dirname(os.path.dirname(CH))
STAGE = os.path.join(DT, 'tools', '_stage', 'ch2n')
LIVE = os.path.exists(os.path.join(DT, 'appdata', 'round_ch2n_01.json'))
PRINT = DT if LIVE else os.path.join(STAGE, 'print', 'out')
VOLS = os.path.join(DT, 'volumes') if LIVE else os.path.join(STAGE, 'volumes')
out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(STAGE, '화학2 DT.zip')
dz = json.load(open(os.path.join(CH, 'design.json'), encoding='utf-8'))
root = '화학2(DT)/'
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    z.write(os.path.join(VOLS, 'chem2n_volume1_rounds1to9.pdf'), root + '[화학2]선수노트_1-9회.pdf')
    z.write(os.path.join(VOLS, 'chem2n_volume2_rounds10to18.pdf'), root + '[화학2]선수노트_10-18회.pdf')
    for r in range(1, 19):
        t = re.sub(r'\s+', '', dz['rounds'][r - 1]['title'])
        z.write(os.path.join(PRINT, 'haeseol_ch2n_round%02d.pdf' % r), root + '%d차시_%s_답.pdf' % (r, t))
        z.write(os.path.join(PRINT, 'munje_ch2n_round%02d.pdf' % r), root + '%d차시_%s_문제.pdf' % (r, t))
z = zipfile.ZipFile(out)
for name in z.namelist():
    d = pymupdf.open(stream=z.read(name), filetype='pdf')
    m = re.match(r'.*/(\d+)차시', name)
    if m and ('화학 Ⅱ %s회' % m.group(1)) not in ''.join(p.get_text() for p in d).replace('\n', ' '):
        sys.exit('차시와 회차가 다르다: ' + name)
print('%s · %d개 · %.1fMB · 모두 열림 · 차시=회차' % (out, len(z.namelist()), os.path.getsize(out) / 1e6))
