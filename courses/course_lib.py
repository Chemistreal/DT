"""과목 빌드(courses/<과목>/build_rounds.py)가 함께 쓰는 검사 — 2026-12-21 점검.

화학Ⅰ 심화(ch1s)와 화학Ⅱ(2022)(ch2n)는 같은 틀로 만들었는데 검사가 따로 자라서, 심화반에만 있던 검사
(선수노트 글 칸 · 가져온 문장의 해설 비었음 · 한 겹 더 길이)가 ch2n 에는 빠져 있었다. 두 빌드가 이 파일의
같은 함수를 부르게 해 한쪽에만 생기는 일을 막는다. 새 과목을 만들면 여기 있는 것부터 건다.
"""
import json
import os


def truthbook_errs(truth_dir, rounds, steps=(6, 7)):
    """선수노트 글(truthbook/round_NN.json) — 머리 · 걸음 수 · 걸음마다 참 3 · 함정 q/a/fix · 그림 SVG · °C."""
    errs = []
    for r in rounds:
        tp = os.path.join(truth_dir, 'round_%02d.json' % r)
        if not os.path.exists(tp):
            continue
        tb = json.load(open(tp, encoding='utf-8'))
        if tb.get('round') != r or not (steps[0] <= len(tb.get('steps', [])) <= steps[1]):
            errs.append('선수노트 %d회 머리·걸음 수' % r)
        for i, s in enumerate(tb.get('steps', []), 1):
            if len(s.get('truths', [])) != 3 or not all((s.get('trap') or {}).get(k) for k in ('q', 'a', 'fix')) \
                    or '<svg' not in (s.get('fig') or {}).get('svg', ''):
                errs.append('선수노트 %d-%d 칸이 빠졌다' % (r, i))
            if '℃' in json.dumps(s, ensure_ascii=False):
                errs.append('선수노트 %d-%d ℃ 대신 °C' % (r, i))
    return errs


def deep_errs(dp, bank, name, lo=90, hi=200):
    """한 겹 더(deep_<과목>.json) — 개념 목록이 은행과 같고, 글마다 lo~hi 자 · ℃ 없음."""
    errs = []
    if sorted(dp) != sorted(bank):
        errs.append('%s 개념 목록이 은행과 다름' % name)
    for c, v in dp.items():
        if not (lo <= len(v) <= hi) or '℃' in v:
            errs.append('%s 한 겹 더 길이 %d · ℃' % (c, len(v)))
    return errs


def borrowed_w_errs(tag, fm):
    """다른 과목 은행에서 가져온 문장(from) — 해설이 비면 안 된다."""
    return [] if (fm.get('w') or '').strip() else ['%s 해설 없음' % tag]
