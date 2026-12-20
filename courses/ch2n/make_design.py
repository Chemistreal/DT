# -*- coding: utf-8 -*-
"""화학2(2022 개정) 설계표 design.json 을 만든다.

입력: tools/_stage/ch2n/concepts/U1~U7.json (교재에서 뽑은 단원별 개념표, 비공개 작업 폴더)
출력: courses/ch2n/design.json — 회차 rounds · 개념 concepts · 칸 설계표 blueprint

칸 규칙 (화학1 심화와 같다)
  · 1회: 60칸 모두 신규.
  · 2~12·14~17회: 1~30번 복습(복습-새 15 + 복습-재출제 15), 31~60번 신규 30.
  · 13회(중간 평가 Ⅰ~Ⅴ)·18회(총괄 평가 Ⅰ~Ⅶ): 60칸 모두 복습(복습-새 30 + 복습-재출제 30).
  · 신규 칸: 그 회차에 처음 나오는 개념을 교재 순서대로, 개념마다 slots 칸.
  · 복습-새: 이번 회차 새 개념의 선수 → 아직 복습 안 한 개념 → 직전 회차 순. 한 회차 복습 안에 같은 개념은 한 칸.
  · 재출제: 앞 회차 신규·복습-새 칸 중 lvl2·3 원문을 글자 그대로. 한 원문은 한 번만.
  · 난이도: 회차 목표(lvl_target)에 맞추되 순서는 개념 보통 난이도를 따른다. 재출제는 원문 그대로.
  · O/X: 회차마다 O 37~38 · X 22~23. 두 칸 받은 개념은 O·X 하나씩. X 3번, O 5번 넘게 잇따르지 않게.
같은 입력이면 같은 결과(고정 seed).

  python3 courses/ch2n/make_design.py          # 검사만 하고 요약을 찍는다
  python3 courses/ch2n/make_design.py --write  # design.json 을 쓴다
"""
import glob
import json
import os
import random
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
STAGE = os.environ.get('CH2N_STAGE') or os.path.join(ROOT, 'tools', '_stage', 'ch2n', 'concepts')
sys.path.insert(0, HERE)
import design_io  # noqa: E402

UNITS = ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ', 'Ⅶ']
ROUNDS = [
    (1, '분자 사이 힘과 기체 ❶', ['Ⅰ-1 분자 사이에 작용하는 힘', 'Ⅰ-2 기체 ❶']),
    (2, '기체 ❷', ['Ⅰ-2 기체 ❷']),
    (3, '액체와 고체', ['Ⅰ-3 액체', 'Ⅰ-4 고체']),
    (4, '물의 성질과 농도', ['Ⅱ-1 물의 성질', 'Ⅱ-2 농도']),
    (5, '묽은 용액의 총괄성', ['Ⅱ-3 묽은 용액의 총괄성']),
    (6, '반응 엔탈피', ['Ⅲ-1 반응 엔탈피']),
    (7, '엔트로피와 자발성', ['Ⅲ-2 엔트로피와 자발성']),
    (8, '반응 속도', ['Ⅳ 반응 속도']),
    (9, '산 염기 평형', ['Ⅴ-1 산 염기 평형']),
    (10, '중화 반응', ['Ⅴ-2 중화 반응']),
    (11, '염의 가수 분해와 완충 용액', ['Ⅴ-3 염의 가수 분해와 완충 용액']),
    (12, '중화 적정', ['Ⅴ-4 중화 적정']),
    (13, '중간 평가 Ⅰ~Ⅴ', []),
    (14, '산화 환원', ['Ⅵ-1 산화 환원']),
    (15, '화학 전지', ['Ⅵ-2 화학 전지']),
    (16, '전지 전위와 전기 분해', ['Ⅵ-3 전지 전위와 전기 분해']),
    (17, '탄소 화합물', ['Ⅶ 탄소 화합물']),
    (18, '총괄 평가 Ⅰ~Ⅶ', []),
]
REVIEW_ONLY = {13: range(1, 13), 18: range(1, 18)}   # 회 → 복습 범위
N_NEW = {r: (60 if r == 1 else 0 if r in REVIEW_ONLY else 30) for r, _, _ in ROUNDS}
FAMS = {'A1', 'A2', 'A3', 'A4', 'B1', 'B2', 'B3', 'C1', 'C2', 'D1', 'D2', 'D3', 'E1'}
SEED = 20261220
# 앞 단원 선수 이름 → 이 과정의 개념 이름 (개념표가 다른 이름으로 적은 것)
ALIAS = {
    '분자 사이 힘과 끓는점': '분자 간 힘과 물리적 성질',
    '분자 사이의 힘': '분자 간 힘 종류',
    'pH 정의': 'pH·pOH 정의와 척도',
    '약산과 이온화 상수': '이온화 상수 Ka·Kb',
    '염의 가수분해': '강산+약염기 염은 산성',
    '결정의 종류(공유 결합 결정·분자 결정)': '공유 결정',
    '열량 Q = cmΔT': '간이 열량계',
    '기체 1몰의 부피': '기체 상수와 몰 부피',
}


def lvl_target(r):
    # 1회 14·28·18 에서 18회 10·26·24 까지 lvl3 를 조금씩 늘린다(화학1 심화와 같은 흐름)
    t = (r - 1) / 17.0
    l1 = round(14 - 4 * t)
    l3 = round(18 + 6 * t)
    return {'1': l1, '2': 60 - l1 - l3, '3': l3}


def ox_target(r):
    return {'O': 38, 'X': 22} if r % 2 else {'O': 37, 'X': 23}


# ───────── 개념 ─────────
def load_concepts():
    out, errs = [], []
    by_name = {}
    for ui, u in enumerate(UNITS, 1):
        p = os.path.join(STAGE, 'U%d.json' % ui)
        if not os.path.exists(p):
            errs.append('개념표 없음: U%d.json' % ui)
            continue
        d = json.load(open(p, encoding='utf-8'))
        local = {}
        for x in d['concepts']:
            code = 'CH2N-%03d' % (len(out) + 1)
            local[x['id']] = code
            c = {'c': code, 'm': x['m'], 'u': x['u'], 'first_round': x['first_round'], 'slots': x['slots'],
                 'adv': bool(x.get('adv')), 'lvl': x['lvl'], 'f': x['f'],
                 'pre': [], 'ch2_equiv': x.get('ch2_equiv', []), 'section_ref': x.get('section_ref', ''),
                 '_pre': x.get('pre', []), '_pre_ext': x.get('pre_ext', []), '_unit': ui}
            out.append(c)
        for c in out:
            if c['_unit'] == ui:
                c['pre'] = [local[p] for p in c['_pre'] if p in local and local[p] < c['c']]
                bad = [p for p in c['_pre'] if p not in local or local[p] >= c['c']]
                if bad:
                    errs.append('%s %s: 앞 개념이 아닌 선수 %s' % (c['c'], c['m'], bad))
        for c in out:
            if c['_unit'] == ui:
                by_name.setdefault(c['m'], c['c'])
    # 앞 단원 선수(이름) 풀기. 화학1·부록 선수는 이 과정 밖이라 건너뛴다.
    import re
    norm = lambda t: re.sub(r'\s|·|\(.*?\)', '', t)
    unresolved = []
    for c in out:
        for name in c['_pre_ext']:
            if re.search(r'화학\s*(1|Ⅰ|I)\b|화학1|화학Ⅰ|부록', name):
                continue
            n = norm(ALIAS.get(name, name))
            earlier = [x for x in out if x['c'] < c['c']]
            hit = next((x['c'] for x in earlier if norm(x['m']) == n), None)
            if not hit:
                cand = [x for x in earlier if n and (n in norm(x['m']) or norm(x['m']) in n)]
                hit = cand[0]['c'] if cand else None
            if hit:
                if hit not in c['pre']:
                    c['pre'].append(hit)
            else:
                unresolved.append('%s %s ← %s' % (c['c'], c['m'], name))
    # 검사
    seen = {}
    for c in out:
        if c['f'] not in FAMS:
            errs.append('%s 가족 코드 %s' % (c['c'], c['f']))
        if c['lvl'] not in (1, 2, 3):
            errs.append('%s lvl %s' % (c['c'], c['lvl']))
        if c['slots'] not in (1, 2, 3):
            errs.append('%s slots %s' % (c['c'], c['slots']))
        for o in c['ch2_equiv']:
            if o in seen:
                errs.append('옛 코드 %s 가 %s·%s 둘에 걸림' % (o, seen[o], c['c']))
            seen[o] = c['c']
    for r in N_NEW:
        s = sum(c['slots'] for c in out if c['first_round'] == r)
        if s != N_NEW[r]:
            errs.append('%d회 신규 칸 합 %d (목표 %d)' % (r, s, N_NEW[r]))
    return out, errs, unresolved


# ───────── 칸 ─────────
def assign_lvl(cells, target):
    """재출제 칸은 그대로, 나머지는 예비 난이도 순으로 줄 세워 목표 개수대로 1·2·3 을 나눈다."""
    fixed = {k: sum(1 for x in cells if x['구획'] == '복습-재출제' and x['lvl'] == k) for k in (1, 2, 3)}
    need = {k: target[str(k)] - fixed[k] for k in (1, 2, 3)}
    for k in (1, 2, 3):          # 재출제가 목표를 넘으면 남은 칸에서 덜어 낸다
        if need[k] < 0:
            nxt = 2 if k != 2 else 3
            need[nxt] += need[k]
            need[k] = 0
    adj = [x for x in cells if x['구획'] != '복습-재출제']
    adj.sort(key=lambda x: (x['_pl'], x['_base'], x['n']))
    i = 0
    for k in (1, 2, 3):
        for x in adj[i:i + need[k]]:
            x['lvl'] = k
        i += need[k]
    for x in adj[i:]:
        x['lvl'] = 3


def runs_ok(cells):
    run, prev = 0, None
    for x in cells:
        run = run + 1 if x['a'] == prev else 1
        prev = x['a']
        if (x['a'] == 'X' and run > 3) or (x['a'] == 'O' and run > 5):
            return False
    return True


def reorder_review(cells):
    """재출제 답은 못 바꾸니, 복습 구간에서 같은 답이 너무 이어지면 가까운 반대 답 칸을 끼워 넣는다."""
    nrev = sum(1 for x in cells if x['구획'] != '신규')
    for _ in range(60):
        i = first_bad(cells)
        if i < 0 or i >= nrev:
            return
        js = sorted((j for j in range(nrev) if cells[j]['a'] != cells[i]['a']), key=lambda j: abs(j - i))
        moved = False
        for j in js:
            before = bad_runs(cells[:nrev])
            x = cells.pop(j)
            cells.insert(i if j > i else i - 1, x)
            if bad_runs(cells[:nrev]) < before:
                moved = True
                break
            cells.pop(i if j > i else i - 1)
            cells.insert(j, x)
        if not moved:
            return


def assign_ox(cells, target, rng):
    fixed_x = sum(1 for x in cells if x['구획'] == '복습-재출제' and x['a'] == 'X')
    need_x = target['X'] - fixed_x
    adj = [x for x in cells if x['구획'] != '복습-재출제']
    for x in adj:
        x['a'] = 'O'
    # 두 칸 이상 받은 개념의 두 번째 칸 → X (O·X 짝)
    first = [x for x in adj if x.get('_slot', 0) >= 1]
    for x in first[:need_x]:
        x['a'] = 'X'
    need_x -= min(need_x, len(first))
    rest = [x for x in adj if x['a'] == 'O' and x.get('_slot', 0) == 0]
    # 고르게 퍼뜨린다
    if need_x > 0 and rest:
        step = len(rest) / float(need_x)
        picks = sorted({int(i * step + step / 2) for i in range(need_x)})
        for i in picks:
            if i < len(rest):
                rest[i]['a'] = 'X'
    # 연속 깨기: 넘친 줄 안의 바꿀 수 있는 칸을 반대 답 칸과 맞바꾼다(줄어드는 것만)
    for _ in range(60):
        cur = bad_runs(cells)
        if not cur:
            return
        i = first_bad(cells)
        best = None
        for a in [x for x in cells[max(0, i - 5):i + 1] if x['구획'] != '복습-재출제' and x['a'] == cells[i]['a']]:
            for b in [y for y in adj if y['a'] != a['a']]:
                a['a'], b['a'] = b['a'], a['a']
                v = bad_runs(cells)
                a['a'], b['a'] = b['a'], a['a']
                if v < cur and (best is None or v < best[0]):
                    best = (v, a, b)
        if not best:
            return
        _, a, b = best
        a['a'], b['a'] = b['a'], a['a']


def assign_ox_fix(cells):
    """순서를 바꾼 뒤에도 남은 연속은 바꿀 수 있는 칸끼리 맞바꿔 푼다."""
    adj = [x for x in cells if x['구획'] != '복습-재출제']
    for _ in range(60):
        cur = bad_runs(cells)
        if not cur:
            return
        best = None
        for a in adj:
            for b in adj:
                if a['a'] == b['a']:
                    continue
                a['a'], b['a'] = b['a'], a['a']
                v = bad_runs(cells)
                a['a'], b['a'] = b['a'], a['a']
                if v < cur and (best is None or v < best[0]):
                    best = (v, a, b)
        if not best:
            return
        best[1]['a'], best[2]['a'] = best[2]['a'], best[1]['a']


def first_bad(cells):
    run, prev = 0, None
    for i, x in enumerate(cells):
        run = run + 1 if x['a'] == prev else 1
        prev = x['a']
        if (x['a'] == 'X' and run > 3) or (x['a'] == 'O' and run > 5):
            return i
    return -1


def bad_runs(cells):
    n, run, prev = 0, 0, None
    for x in cells:
        run = run + 1 if x['a'] == prev else 1
        prev = x['a']
        if (x['a'] == 'X' and run > 3) or (x['a'] == 'O' and run > 5):
            n += 1
    return n


def build(concepts):
    rng = random.Random(SEED)
    cm = {c['c']: c for c in concepts}
    order = {c['c']: i for i, c in enumerate(concepts)}
    bp = {}
    reviewed = {c['c']: 0 for c in concepts}        # 복습 칸에 나온 횟수
    used_src = set()                                # 재출제에 쓴 원문 (회, 번)
    pool = []                                       # 재출제 후보 원문 칸
    for r, _, _ in ROUNDS:
        new = [c for c in concepts if c['first_round'] == r]
        new_codes = {c['c'] for c in new}
        review = []
        if r > 1:
            rng_rounds = list(REVIEW_ONLY.get(r, range(1, r)))
            n_rev = 30 if r in REVIEW_ONLY else 15
            past = [c for c in concepts if c['first_round'] in rng_rounds]
            pre_of_new = {p for c in new for p in c['pre']}
            last = max(x for x in rng_rounds if N_NEW[x])

            def score(c):
                s = 0.0
                if c['c'] in pre_of_new:
                    s += 3
                s += 2.0 / (1 + reviewed[c['c']])
                if not reviewed[c['c']] and c['first_round'] < last:
                    s += 3          # 직전 회차를 지나도록 한 번도 복습 안 한 개념
                if c['first_round'] == last:
                    s += 1.5
                elif c['first_round'] == last - 1:
                    s += 0.6
                return s + rng.random() * 0.5
            if r in REVIEW_ONLY:
                per = {}
                for c in sorted(past, key=score, reverse=True):
                    k = c['first_round']
                    cap = -(-n_rev // len([x for x in rng_rounds if N_NEW[x]])) + 1
                    # 한 번도 복습 안 한 개념은 회차 몫과 상관없이 먼저 넣는다
                    if (per.get(k, 0) < cap or not reviewed[c['c']]) and len(review) < n_rev:
                        review.append(c)
                        per[k] = per.get(k, 0) + 1
            else:
                review = sorted(past, key=score, reverse=True)[:n_rev]
            rev_codes = {c['c'] for c in review}
            cells = [{'구획': '복습-새', 'c': c['c'], '_pl': min(3, c['lvl'] + 1), '_base': c['lvl']} for c in review]
            # 재출제
            cand = [p for p in pool if (p['r'], p['n']) not in used_src and p['c'] not in rev_codes
                    and p['c'] not in new_codes and cm[p['c']]['first_round'] in rng_rounds]

            def wsrc(p):
                back = r - p['r'] if r not in REVIEW_ONLY else 0
                w = {1: 4.0, 2: 2.0, 3: 1.4}.get(back, 1.0)
                if r in REVIEW_ONLY:
                    w = 1.0 if reviewed[p['c']] else 20.0
                w *= 2.0 / (1 + reviewed[p['c']])
                if not reviewed[p['c']] and r not in REVIEW_ONLY and back > 1:
                    w *= 6.0
                return rng.random() ** (1.0 / w)
            picked, pc = [], set(rev_codes)
            per = {}
            nsrc_rounds = len([x for x in rng_rounds if N_NEW[x]])
            for p in sorted(cand, key=wsrc, reverse=True):
                if p['c'] in pc:
                    continue
                if r in REVIEW_ONLY and reviewed[p['c']] and per.get(cm[p['c']]['first_round'], 0) >= -(-n_rev // nsrc_rounds) + 1:
                    continue
                picked.append(p)
                pc.add(p['c'])
                per[cm[p['c']]['first_round']] = per.get(cm[p['c']]['first_round'], 0) + 1
                if len(picked) == n_rev:
                    break
            for p in picked:
                used_src.add((p['r'], p['n']))
                cells.append({'구획': '복습-재출제', 'c': p['c'], 'lvl': p['lvl'], 'a': p['a'],
                              'from_round': p['r'], 'from_n': p['n'], '_pl': p['lvl'], '_base': p['lvl']})
            for x in cells:
                reviewed[x['c']] += 1
            cells.sort(key=lambda x: (order[x['c']], x['구획']))
        else:
            cells = []
        for c in new:
            for k in range(c['slots']):
                cells.append({'구획': '신규', 'c': c['c'], '_slot': k,
                              '_pl': min(3, c['lvl'] + (1 if k else 0)) - (0.5 if k == 0 else 0), '_base': c['lvl']})
        for i, x in enumerate(cells):
            x['n'] = i + 1
        assign_lvl(cells, lvl_target(r))
        assign_ox(cells, ox_target(r), rng)
        reorder_review(cells)
        for i, x in enumerate(cells):
            x['n'] = i + 1
        assign_ox_fix(cells)
        for x in cells:
            if x['구획'] != '복습-재출제' and x['lvl'] >= 2:
                pool.append({'r': r, 'n': x['n'], 'c': x['c'], 'lvl': x['lvl'], 'a': x['a']})
        bp[str(r)] = [{k: v for k, v in x.items() if not k.startswith('_')} for x in cells]
        for x in bp[str(r)]:
            x.setdefault('a', 'O')
        bp[str(r)] = [dict([('n', x['n']), ('구획', x['구획']), ('c', x['c']), ('lvl', x['lvl']), ('a', x['a'])]
                           + ([('from_round', x['from_round']), ('from_n', x['from_n'])] if 'from_round' in x else []))
                      for x in bp[str(r)]]
    return bp, reviewed


def round_meta(concepts):
    out = []
    for r, title, secs in ROUNDS:
        if r == 1:
            rr = '없음 — 60문항 모두 신규'
        elif r in REVIEW_ONLY:
            rr = '%d~%d회 전체 — 60문항 모두 복습' % (1, max(REVIEW_ONLY[r]))
        else:
            rr = '1~%d회 · 직전 회차(%d회) 비중 큼' % (r - 1, r - 1 if r != 14 else 12)
        out.append({'round': r, 'title': title, 'new_sections': secs, 'review_range': rr,
                    'lvl_target': lvl_target(r), 'ox_target': ox_target(r)})
    return out


def main():
    concepts, errs, unresolved = load_concepts()
    for e in errs:
        print('오류:', e)
    if unresolved:   # 대부분 화학1(몰·양적 관계·전기음성도)·부록(평형 상수) 선수 — 이 과정 밖이라 그래프에 안 넣는다
        print('과정 밖 선수 %d건 (화학1·부록 — 그래프에 안 넣음)' % len(unresolved))
        if '-v' in sys.argv:
            for u in unresolved:
                print('  ', u)
    if errs:
        sys.exit(1)
    bp, reviewed = build(concepts)
    # 요약·검사
    bad = 0
    for r, title, _ in ROUNDS:
        b = bp[str(r)]
        lv = {k: sum(1 for x in b if x['lvl'] == k) for k in (1, 2, 3)}
        ox = {k: sum(1 for x in b if x['a'] == k) for k in 'OX'}
        kinds = {k: sum(1 for x in b if x['구획'] == k) for k in ('신규', '복습-새', '복습-재출제')}
        rev = [x['c'] for x in b if x['구획'] != '신규']
        flag = ''
        if len(b) != 60 or len(rev) != len(set(rev)) or not runs_ok(b):
            flag = ' ← 확인'
            bad += 1
        if ox != ox_target(r) or {str(k): v for k, v in lv.items()} != lvl_target(r):
            flag += ' (목표와 다름)'
        print('%2d회 %-14s 칸 %d %s 난이도 %s O/X %s%s' % (r, title, len(b), kinds, lv, ox, flag))
    never = [c for c in concepts if reviewed[c['c']] == 0]
    print('개념 %d개 · 심화 %d개 · 옛 코드 연결 %d · 복습 칸에 한 번도 안 나온 개념 %d개'
          % (len(concepts), sum(c['adv'] for c in concepts), sum(len(c['ch2_equiv']) for c in concepts), len(never)))
    if '--write' in sys.argv:
        d = {'course': 'ch2n', 'name': '화학2 (2022 개정)', 'rounds': round_meta(concepts),
             'concepts': [{k: c[k] for k in ('c', 'm', 'u', 'first_round', 'slots', 'adv', 'pre', 'f',
                                              'ch2_equiv', 'section_ref')} for c in concepts],
             'blueprint': bp}
        design_io.save(d)
        print('썼다:', design_io.PATH)
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
