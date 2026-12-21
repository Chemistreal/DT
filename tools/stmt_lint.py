#!/usr/bin/env python3
"""문장 자료(은행 · 회차 · 5버전)가 **스스로 모순되지 않는지** 본다.

왜 이 자가 있나
---------------
2026-12-10 점검에서 화학Ⅱ 은행 CH2-179 의 한 문장이 화학적으로 틀린 답을 달고 있었다.

    «반응물 결합 에너지 합이 생성물보다 크면 발열 반응이다.»   은행 O · 해설 «ΔH < 0»
    «반응물 결합 에너지 합이 생성물보다 크면 흡열 반응이다.»   은행 O (CH2-181)
    같은 «발열» 문장                                           회차 재시 묶음(retakeC) 7곳은 X

ΔH ≈ Σ(반응물 결합 에너지) − Σ(생성물 결합 에너지) 이므로 반응물 쪽이 크면 흡열이다. 게이트·재시에서
이 문장을 X 로 맞게 답한 학생이 «다시 봅시다. 정답은 O» 를 받았고, 종이 재시 답 키(versions/ 20곳)도 O 였다.
두 가지 모양이 다 기계로 잡힌다 — 같은 문장이 파일마다 다른 답을 달고 있었고, 반의어(발열↔흡열)만 바꾼
문장이 둘 다 참이었다. 아무도 안 쟀을 뿐이다.

무엇을 보나
-----------
  막는 것(--check 빨간불)
    ① 같은 문장(공백 무시)이 은행 · 회차 정시 · 재시 묶음 · versions/ 에서 **다른 답**을 단다
    ② 한 문장의 반의어 한 군데(발열↔흡열 · 증가↔감소 …)만 바꾼 문장이 **둘 다 O** 다
  더 나빠지지 않게만 막는 것(박아 둔 값 · tools/stmt_lint.json)
    ③ 한 시험지(정시 60문항) 안에 거의 같은 문장이 **답만 반대로** 실린 짝 — 한 문항이 다른 문항의 답을
       알려 준다(점검 dt-content-7). 심화는 설계 때 고쳐 0쌍이다. 나머지 과목은 방침이 정해질 때까지
       지금 수를 박아 두고 **늘어나면** 빨간불이다.
    ④ 한 회차에서 같은 오개념 이름이 13문항 이상(점검 dt-data-3) — 그 개념 하나를 모르면 나머지를 다
       맞혀도 미달이다. 이미 치른 회차는 문항을 옮기면 성적표 대조가 어긋나 그대로 두고, 새로 생기는 것만 막는다.
    ⑥ 은행 해설(w)이 15자 미만인 문장 수(점검 dt-content-10) — 게이트 «다시 봅시다» 와 재시 해설에 그대로 나온다.
       자주 틀리는 개념부터 «까닭 + 예» 로 고쳐 가는 중이라 지금 수를 박아 두고 **늘어날 때만** 막는다.
  보고만 하는 것
    ⑤ 단서어(«항상» · «~수 있다» …)가 든 문장의 O 비율(점검 dt-content-8). 전체 O 비율(약 62%)은 선생님이
       정한 값이라 건드리지 않는다 — 단서어별로 한쪽에 몰리면 학생이 개념 대신 낱말을 보고 답한다.

    python3 tools/stmt_lint.py              # 숫자 전부
    python3 tools/stmt_lint.py --check      # ①② 가 있거나 ③④ 가 박아 둔 값보다 늘면 빨간불 (CI)
    python3 tools/stmt_lint.py --pin        # ③④ 를 지금 값으로 다시 박는다(줄었을 때만 쓴다)
"""
import argparse
import difflib
import glob
import json
import os
import re
import sys
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PIN = os.path.join(ROOT, 'tools', 'stmt_lint.json')

# 반의어 짝 — 한 문장에서 **한 번만** 나오는 낱말을 바꿨을 때 다른 참 문장과 같으면 모순이다.
ANT = [('발열', '흡열'), ('증가', '감소'), ('커진다', '작아진다'), ('높아진다', '낮아진다'),
       ('방출', '흡수'), ('크다', '작다'), ('높다', '낮다'), ('빠르다', '느리다'), ('강하다', '약하다'),
       ('크면', '작으면'), ('많다', '적다'), ('산화', '환원'), ('양극', '음극'), ('정반응', '역반응')]
SIM = 0.85            # ③ 짝으로 보는 문장 닮음(글자 기준 difflib 비율)
CONC = 13             # ④ 한 회차 같은 오개념 문항 수 문턱
CUES = [('항상', r'항상'), ('반드시', r'반드시'), ('모든', r'모든'), ('~수 있다', r'수\s*있다'),
        ('대체로·일반적으로', r'대체로|일반적으로|주로')]


def norm(s):
    """chemengine.js norm() 과 같은 규칙 — 공백을 지우고 전각 괄호를 맞춘다."""
    return re.sub(r'\s+', '', s or '').replace('（', '(').replace('）', ')').strip()


def rel(p):
    return os.path.relpath(p, ROOT)


def load_sources():
    """(문장 → {(답, 어디)}) 와 회차 목록."""
    src = defaultdict(set)
    banks = [os.path.join(ROOT, 'appdata', 'forms_bank.json')]
    b2 = os.path.join(ROOT, 'courses', 'ch1s', 'forms_bank_ch1s.json')
    if os.path.exists(b2):
        banks.append(b2)
    for bp in banks:
        for cid, v in json.load(open(bp, encoding='utf-8')).items():
            for f in (v or {}).get('forms', []) or []:
                if f.get('s'):
                    src[norm(f['s'])].add((f.get('a'), rel(bp) + ':' + cid))
    rounds = []
    for p in sorted(glob.glob(os.path.join(ROOT, 'appdata', 'round_*.json'))):
        j = json.load(open(p, encoding='utf-8'))
        rounds.append((os.path.basename(p), j))
        for it in j.get('jeongsi', {}).get('items', []):
            src[norm(it.get('s'))].add((it.get('a'), os.path.basename(p) + ' 정시 ' + str(it.get('n', ''))))
        for v in j.get('retakeC', []) or []:
            for it in v.get('items', []):
                src[norm(it.get('s'))].add((it.get('a'), os.path.basename(p) + ' 재시묶음'))
    for p in sorted(glob.glob(os.path.join(ROOT, 'versions', '*.json'))):
        j = json.load(open(p, encoding='utf-8'))
        for diff, vs in (j.get('byDiff') or {}).items():
            for v in vs:
                for it in v.get('items', []):
                    if it.get('s'):
                        src[norm(it['s'])].add((it.get('a'), rel(p)))
    src.pop('', None)
    return src, rounds


def mixed_answers(src):
    out = []
    for k, v in sorted(src.items()):
        ans = {a for a, _ in v}
        if len(ans) > 1:
            out.append((k, sorted(v)))
    return out


def antonym_both_true(src):
    true = {k for k, v in src.items() if any(a == 'O' for a, _ in v)}
    seen, out = set(), []
    for k in sorted(true):
        for a, b in ANT:
            for x, y in ((a, b), (b, a)):
                if k.count(x) == 1 and k.count(y) == 0:
                    k2 = k.replace(x, y)
                    if k2 in true and (k2, k) not in seen:
                        seen.add((k, k2))
                        out.append((k, k2))
    return out


def course_of(fname):
    m = re.match(r'round_(ch1s|ch1|ch2n|ch2|gc)_(\d+)\.json', fname)
    return (m.group(1), int(m.group(2))) if m else (None, None)


def paper_pairs(rounds):
    """정시 한 장 안에서 닮음 ≥ SIM 이고 답이 반대인 짝 수 → {회차파일: n}."""
    out = {}
    for fn, j in rounds:
        its = [(norm(it.get('s')), it.get('a')) for it in j.get('jeongsi', {}).get('items', [])]
        n = 0
        for i in range(len(its)):
            for k in range(i + 1, len(its)):
                if its[i][1] == its[k][1] or not its[i][0] or not its[k][0]:
                    continue
                if difflib.SequenceMatcher(None, its[i][0], its[k][0]).ratio() >= SIM:
                    n += 1
        out[fn] = n
    return out


def concentration(rounds):
    """한 회차 정시에서 가장 많이 나온 오개념 이름과 그 수 — CONC 이상만."""
    out = {}
    for fn, j in rounds:
        cnt = defaultdict(int)
        for it in j.get('jeongsi', {}).get('items', []):
            if it.get('mis'):
                cnt[it['mis']] += 1
        if cnt:
            m, n = max(cnt.items(), key=lambda x: (x[1], x[0]))
            if n >= CONC:
                out[fn] = [m, n]
    return out


def short_w():
    n = 0
    for v in json.load(open(os.path.join(ROOT, 'appdata', 'forms_bank.json'), encoding='utf-8')).values():
        for f in (v or {}).get('forms', []) or []:
            if len(f.get('w') or '') < 15:
                n += 1
    return n


def cue_table(rounds):
    tab = {}
    for name, pat in CUES:
        o = x = 0
        for fn, j in rounds:
            for it in j.get('jeongsi', {}).get('items', []):
                if re.search(pat, it.get('s') or ''):
                    if it.get('a') == 'O':
                        o += 1
                    else:
                        x += 1
        tab[name] = (o, x)
    return tab


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--check', action='store_true')
    ap.add_argument('--pin', action='store_true')
    a = ap.parse_args()

    src, rounds = load_sources()
    mixed = mixed_answers(src)
    ant = antonym_both_true(src)
    pairs = paper_pairs(rounds)
    conc = concentration(rounds)
    sw = short_w()

    if a.pin:
        json.dump({'_': '점검 dt-content-7 · dt-data-3 — 지금 수를 박아 둔다. 늘어나면 stmt_lint.py --check 가 빨간불이다.',
                   'paper_pairs': pairs, 'concentration': conc, 'short_w': sw},
                  open(PIN, 'w', encoding='utf-8'), ensure_ascii=False, indent=1, sort_keys=True)
        print('박음:', rel(PIN))
        return 0

    pin = json.load(open(PIN, encoding='utf-8')) if os.path.exists(PIN) else {'paper_pairs': {}, 'concentration': {}}
    bad = []
    for k, v in mixed:
        bad.append('① 같은 문장 · 다른 답: «%s» — %s' % (k[:60], ' / '.join('%s(%s)' % (w, ans) for ans, w in v[:6])))
    for k, k2 in ant:
        bad.append('② 반의어만 바꾼 두 문장이 둘 다 O: «%s» ↔ «%s»' % (k[:60], k2[:60]))
    for fn, n in sorted(pairs.items()):
        was = pin.get('paper_pairs', {}).get(fn)
        if n > (was if was is not None else 0):
            bad.append('③ %s 정시 안 «답만 반대인 닮은 짝» %d쌍 (박아 둔 값 %s) — 한쪽을 다른 복습 문장으로 바꾸거나 번호를 떨어뜨린다'
                       % (fn, n, was if was is not None else '없음 → 새 회차는 0'))
    for fn, (m, n) in sorted(conc.items()):
        was = pin.get('concentration', {}).get(fn)
        if not was or n > was[1]:
            bad.append('④ %s 한 오개념 «%s» 이 %d문항 (문턱 %d) — 그 개념 하나를 모르면 나머지를 다 맞혀도 미달이다' % (fn, m, n, CONC))

    if 'short_w' in pin and sw > pin['short_w']:
        bad.append('⑥ 은행 해설 15자 미만 %d → %d — 새 문장의 해설은 «까닭 + 예» 로 쓴다' % (pin['short_w'], sw))
    by = defaultdict(lambda: [0, 0])
    for fn, n in pairs.items():
        c, _ = course_of(fn)
        by[c][0] += n
        by[c][1] += 1 if n else 0
    if not a.check:
        print('① 같은 문장 · 다른 답: %d' % len(mixed))
        print('② 반의어만 바꾼 두 문장이 둘 다 O: %d' % len(ant))
        print('③ 정시 한 장 안 «답만 반대인 닮은 짝» (닮음 ≥ %.2f):' % SIM)
        for c in ['ch1', 'ch1s', 'ch2', 'gc']:
            if c in by:
                print('     %-4s %3d쌍 · 짝이 있는 회차 %d' % (c, by[c][0], by[c][1]))
        print('⑥ 은행 해설 15자 미만: %d문장 (박아 둔 값 %s)' % (sw, pin.get('short_w', '없음')))
        print('④ 한 회차 같은 오개념 %d문항 이상: %d회차' % (CONC, len(conc)))
        for fn, (m, n) in sorted(conc.items()):
            print('     %s  %s %d' % (fn, m, n))
        print('⑤ 단서어가 든 정시 문장의 답 (보고만):')
        for name, (o, x) in cue_table(rounds).items():
            t = o + x
            print('     %-10s O %3d · X %3d%s' % (name, o, x, ('  → O %d%%' % round(100 * o / t)) if t else ''))
    if bad:
        for b in bad:
            print('  ✗ ' + b)
        print('FAIL · %d건' % len(bad))
        return 1 if a.check else 0
    print('PASS · 같은 문장은 어디서나 같은 답 · 반의어 모순 없음 · 짝 %d쌍·몰림 %d회차는 박아 둔 값 이하'
          % (sum(pairs.values()), len(conc)))
    return 0


if __name__ == '__main__':
    sys.exit(main())
