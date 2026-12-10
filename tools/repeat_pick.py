#!/usr/bin/env python3
"""**아직 아무도 안 친 회차**의 복습 칸을 다시 본다 — 바꿀 짝 후보를 표로 낸다(문항은 안 바꾼다).

왜 이 자가 있나
---------------
누적 시험의 복습 칸이 개념이 아니라 **같은 문장**을 다시 묻는다(점검 dt-content-3). 화학Ⅱ 1,080문항 가운데 서로 다른
문장은 636개뿐이고, «이상 기체 상태 방정식은 PV = nRT이다.» 는 18회 중 17회에 나온다. 학생은 해설로 이미 답을 본 문장을
기억으로 맞히고, 복습 칸은 «개념이 남아 있는가» 를 재지 못한다.
그리고 다시 내는 칸이 이미 다 맞힌 문장에 쓰인다(점검 dt-data-8). 화학Ⅰ 재출제 104칸 가운데 39칸이 앞에서 정답률 95%
이상이던 문장이었고(다시 내도 94%), 70% 미만이던 문장은 8칸뿐이었다(다시 내도 54%).

무엇을 하나
-----------
  · 회차 파일(appdata/round_*.json)과 최신 백업(backup/YYYY-MM-DD.json · 첫 응시만)을 읽는다. **쓰지 않는다.**
  · 그 과목에서 가장 나중에 친 회차(백업 기준)보다 뒤의 회차만 본다. 이미 친 회차는 문항을 옮기면 성적표 대조가 어긋난다.
  · 그 회차 정시에서
      ㄱ. 앞 회차들에서 **두 번 이상** 나온 문장이 앉은 칸 → 같은 개념 · 같은 답 · 같은 lvl 이면서 정시에 한 번도 안 쓰인
          은행 문장 후보(dt-content-3)
      ㄴ. 앞 회차 첫 응시 정답률 **95% 이상**이던 문장이 다시 나온 칸 → 같은 단원에서 정답률 **70% 미만**이었는데 아직
          다시 안 나온 문장 후보(dt-data-8)
  · 바꿀지는 선생님이 고른다. 고른 짝만 회차 파일에 바꿔 싣고 문제지·해설지·OMR·versions 를 다시 만든다.

    python3 tools/repeat_pick.py              # 회차마다 몇 칸 · 후보 몇 개
    python3 tools/repeat_pick.py --write      # docs/재출제-후보.md 로 표를 낸다(선생님이 고르는 장)
    python3 tools/repeat_pick.py --check      # ㄱ 칸 수가 박아 둔 값(tools/repeat_pick.json)보다 늘면 빨간불
    python3 tools/repeat_pick.py --pin        # 줄었을 때 다시 박는다
"""
import argparse
import collections
import glob
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PIN = os.path.join(ROOT, 'tools', 'repeat_pick.json')
DOC = os.path.join(ROOT, 'docs', '재출제-후보.md')
MIN_N = 8            # 정답률을 믿을 최소 응시 수
HIGH, LOW = 0.95, 0.70
GUESS = 55           # 같은 답 55개 이상은 찍기로 보고 뺀다(admin.html cleanCohort 와 같은 문턱)


def norm(s):
    return re.sub(r'\s+', '', s or '').replace('（', '(').replace('）', ')').strip()


def rounds():
    out = {}
    for p in sorted(glob.glob(os.path.join(ROOT, 'appdata', 'round_*.json'))):
        m = re.match(r'round_(ch1s|ch1|ch2|gc)_(\d+)\.json', os.path.basename(p))
        if m:
            out[(m.group(1), int(m.group(2)))] = json.load(open(p, encoding='utf-8'))
    return out


def latest_backup():
    fs = sorted(f for f in glob.glob(os.path.join(ROOT, 'backup', '*.json')) if re.match(r'\d{4}-\d{2}-\d{2}\.json$', os.path.basename(f)))
    return json.load(open(fs[-1], encoding='utf-8')).get('rows', []) if fs else []


def accuracy(R, rows):
    """문장(norm) → [맞음, 응시] — 첫 응시 · 찍기 제외 · 답안 길이가 문항 수와 같은 행만."""
    acc = collections.defaultdict(lambda: [0, 0])
    for r in rows:
        if r.get('isTest') or '재' in str(r.get('attempt', '')):
            continue
        key = (r.get('course'), int(r.get('round') or 0))
        if key not in R:
            continue
        items = R[key]['jeongsi']['items']
        a = str(r.get('answers') or '')
        if len(a) != len(items) or max(a.count('O'), a.count('X')) >= GUESS:
            continue
        for it, ch in zip(items, a):
            k = norm(it['s'])
            acc[k][1] += 1
            if ch == str(it['a']).upper():
                acc[k][0] += 1
    return acc


def analyse():
    R = rounds()
    bank = json.load(open(os.path.join(ROOT, 'appdata', 'forms_bank.json'), encoding='utf-8'))
    rows = latest_backup()
    taken = {(r.get('course'), int(r.get('round') or 0)) for r in rows if not r.get('isTest')}
    # 백업에 행이 없다고 다 «앞으로 칠 회차» 는 아니다(종이로만 치렀거나 기록 전에 지난 회차) — 그 과목에서 가장 나중에
    # 친 회차보다 뒤의 회차만 본다(지금: 화학Ⅰ 12~18 · 화학Ⅱ 17·18 · 일반화학 8~10).
    last = collections.defaultdict(int)
    for c, n in taken:
        last[c] = max(last[c], n)
    acc = accuracy(R, rows)
    used = collections.Counter()           # 과목 전체 정시에서 쓰인 문장(어느 회차든)
    for (c, n), j in R.items():
        for it in j['jeongsi']['items']:
            used[(c, norm(it['s']))] += 1
    res = []
    for (c, n), j in sorted(R.items()):
        if (c, n) in taken or n <= last[c] or c == 'ch1s':      # 심화는 설계 때 «한 문장 최대 2회» 로 골랐다(build_rounds.py)
            continue
        before = collections.Counter()
        for (c2, n2), j2 in R.items():
            if c2 == c and n2 < n:
                for it in j2['jeongsi']['items']:
                    before[norm(it['s'])] += 1
        reaskedThis = {norm(it['s']) for it in j['jeongsi']['items'] if before[norm(it['s'])]}
        rep2, high = [], []
        for it in j['jeongsi']['items']:
            k = norm(it['s'])
            if before[k] >= 2:
                cands = [f for f in (bank.get(it.get('c')) or {}).get('forms', [])
                         if str(f.get('a')).upper() == str(it['a']).upper() and f.get('lvl') == it.get('lvl') and not used[(c, norm(f['s']))]]
                rep2.append((it, before[k], cands[:3]))
            ok, tot = acc.get(k, [0, 0])
            if before[k] and tot >= MIN_N and ok / tot >= HIGH:
                low = []
                for (c2, n2), j2 in R.items():
                    if c2 != c or n2 >= n:
                        continue
                    for x in j2['jeongsi']['items']:
                        kx = norm(x['s']); o2, t2 = acc.get(kx, [0, 0])
                        if x.get('u') == it.get('u') and t2 >= MIN_N and o2 / t2 < LOW and kx not in reaskedThis and all(kx != norm(y[0]['s']) for y in low):
                            low.append((x, o2 / t2, n2))
                high.append((it, ok / tot, sorted(low, key=lambda z: z[1])[:3]))
        res.append({'course': c, 'round': n, 'rep2': rep2, 'high': high})
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--check', action='store_true')
    ap.add_argument('--write', action='store_true')
    ap.add_argument('--pin', action='store_true')
    a = ap.parse_args()
    res = analyse()
    now = {'%s_%02d' % (r['course'], r['round']): len(r['rep2']) for r in res}
    if a.pin:
        json.dump({'_': '점검 dt-content-3 — 아직 안 친 회차의 «앞에서 두 번 이상 나온 문장» 칸 수. 늘면 --check 가 빨간불.', 'rep2': now},
                  open(PIN, 'w', encoding='utf-8'), ensure_ascii=False, indent=1, sort_keys=True)
        print('박음:', os.path.relpath(PIN, ROOT))
        return 0
    for r in res:
        print('%-4s %2d회 · 두 번 넘게 나온 문장 %2d칸(후보 있는 칸 %2d) · 정답률 95%%↑ 재출제 %2d칸(70%%↓ 짝 있는 칸 %2d)' % (
            r['course'], r['round'], len(r['rep2']), sum(1 for x in r['rep2'] if x[2]), len(r['high']), sum(1 for x in r['high'] if x[2])))
    if a.write:
        L = ['# 재출제 칸 바꿀 후보 (아직 아무도 안 친 회차)', '',
             '> `python3 tools/repeat_pick.py --write` 가 만든다. 손으로 고치지 않는다. 문항은 바뀌지 않았다 — **선생님이 고른 짝만**',
             '> 회차 파일에 바꿔 싣고 문제지·해설지·OMR·versions 를 다시 만든다(점검 dt-content-3 · dt-data-8).', '']
        for r in res:
            if not r['rep2'] and not r['high']:
                continue
            L.append('## %s %d회' % ({'ch1': '화학Ⅰ', 'ch2': '화학Ⅱ', 'gc': '일반화학'}.get(r['course'], r['course']), r['round']))
            L.append('')
            if r['rep2']:
                L.append('**앞 회차에서 두 번 이상 나온 문장** — 같은 개념·같은 답·같은 lvl 이면서 정시에 안 쓰인 은행 문장')
                L.append('')
                L.append('| 번호 | 지금 문장 (답 · 앞서 나온 횟수) | 바꿀 후보 |')
                L.append('|---|---|---|')
                for it, k, cands in r['rep2']:
                    L.append('| %s | %s (%s · %d회) | %s |' % (it.get('n', ''), it['s'].replace('|', '/'), it['a'], k,
                             ' / '.join(f['s'].replace('|', '/') for f in cands) or '— 은행에 없음(새로 써야 함)'))
                L.append('')
            if r['high']:
                L.append('**앞에서 정답률 95% 이상이던 재출제 칸** — 같은 단원에서 정답률 70% 미만이었는데 아직 다시 안 나온 문장')
                L.append('')
                L.append('| 번호 | 지금 문장 (앞 정답률) | 바꿀 후보 (회차 · 정답률) |')
                L.append('|---|---|---|')
                for it, p, low in r['high']:
                    L.append('| %s | %s (%d%%) | %s |' % (it.get('n', ''), it['s'].replace('|', '/'), round(100 * p),
                             ' / '.join('%s (%d회 · %d%%)' % (x['s'].replace('|', '/'), n2, round(100 * q)) for x, q, n2 in low) or '—'))
                L.append('')
        open(DOC, 'w', encoding='utf-8').write('\n'.join(L) + '\n')
        print('썼다:', os.path.relpath(DOC, ROOT))
    if a.check:
        was = json.load(open(PIN, encoding='utf-8')).get('rep2', {}) if os.path.exists(PIN) else {}
        bad = ['%s: 두 번 넘게 나온 문장 칸 %d → %d' % (k, was.get(k, 0), v) for k, v in sorted(now.items()) if v > was.get(k, 0)]
        if bad:
            for b in bad:
                print('  ✗ ' + b)
            print('FAIL · 아직 안 친 회차에 «같은 문장 세 번째» 칸이 늘었다')
            return 1
        print('PASS · 아직 안 친 회차 %d개 · «같은 문장 세 번째» 칸은 박아 둔 값 이하' % len(now))
    return 0


if __name__ == '__main__':
    sys.exit(main())
