# -*- coding: utf-8 -*-
"""화학2(2022 개정) 회차 파일 18개와 문장 은행을 조립·검사한다. (화학1 심화 courses/ch1s/build_rounds.py 와 같은 틀)

  python3 courses/ch2n/build_rounds.py --write   # 원문을 고친 뒤: 재출제 칸·은행의 정시 문장·재시 3판을 다시 맞춘다
  python3 courses/ch2n/build_rounds.py --check   # 설계표·재출제 원문·은행·재시를 대조

원본(손으로 고치는 곳)
  · appdata/round_ch2n_NN.json 의 신규·복습-새 칸 문장 (앱이 읽는 자리가 곧 원본이다 — 설계 7단계에서 옮겼다)
  · courses/ch2n/forms_bank_ch2n.json 의 확인 문장(n 이 없는 것)
파생(--write 가 다시 만든다 — 손으로 고치지 않는다)
  · report.html·index.html 의 ENGINE CH2N- 항목(가족 f · 선수 pre), report.html 의 PREREQ["ch2n"](단원 선수): design.json 에서
  · appdata/forms_bank.json 의 CH2N- 항목: forms_bank_ch2n.json 을 글자 그대로 (앱은 이 한 파일만 읽는다)
  · 복습-재출제 칸: design.json blueprint 의 from_round 회 from_n 번 문장을 글자 그대로
  · 은행의 정시 문장(n 이 붙은 form): 회차 파일 문장 그대로
  · 재시 3판(retakeC): 칸마다 그 개념의 은행 문장 가운데 정시보다 쉽거나 같은 것(build_retakes)
  · appdata/challenge_link.json 의 CH2N- 항목: challenge_link_ch2n.json(심화 도전 «두 개념 엮기», 설계 9단계)을
    글자 그대로 맨 뒤에 (다른 과목 항목은 순서·글자 그대로 앞에 · 앱 파일 꼴 indent=1 · 끝 줄바꿈 없음)

은행 form 의 꼬리표: n = 이 문장이 나온 정시 칸("3-16") · from = 옛 화학2(ch2) 은행에서 글자 그대로 가져온 원래 코드.
옛 문장을 글자 그대로 두는 까닭: 옛 화학2를 들은 학생의 «이미 본 문장» 기록이 그대로 맞물린다.

처음 한 번만 쓰는 것(집필 결과 tools/_stage/ch2n/ → 원본, 비공개 작업 폴더):
  --stage-rounds   write/w_rNN.json → 회차 파일 신규·복습-새 칸
  --stage-forms    bank/f_plan.json + bank/f_U*.json → 은행(이미 있는 읽을거리는 그대로 둔다)
  --stage-reading  read/r_*.json → 은행 reading(핵심·흔한 오해·한 줄 정리) + deep_ch2n.json(한 겹 더)
"""
import collections
import glob
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import course_lib  # noqa: E402  두 과목이 함께 쓰는 검사(courses/course_lib.py)

HERE = os.path.dirname(os.path.abspath(__file__))
DT = os.path.dirname(os.path.dirname(HERE))
STAGE = os.path.join(DT, 'tools', '_stage', 'ch2n')
ROUNDS_DIR = os.path.join(DT, 'appdata')
BANK = os.path.join(HERE, 'forms_bank_ch2n.json')
DEEP = os.path.join(HERE, 'deep_ch2n.json')
READ_LIM = {'core': (40, 180), 'kill': (60, 220), 'oneline': (20, 110)}
APP_BANK = os.path.join(DT, 'appdata', 'forms_bank.json')
CHALLENGE = os.path.join(HERE, 'challenge_link_ch2n.json')
APP_CHALLENGE = os.path.join(DT, 'appdata', 'challenge_link.json')
CKEYS = {'c', 'c2', 'a', 's', 'f', 'w', 'first_round'}
COURSE = 'ch2n'
PREFIX = 'CH2N-'
NROUNDS = 18
KEYS = ('n', 'u', 'mis', 'a', 's', 'f', 'w', 'lvl', 'c')
RKEYS = ('c', 'u', 'a', 's', 'f', 'w', 'lvl')
SCORING = {'per': 1.6667, 'max': 100, 'wrong': 0, 'blank': 0, 'pass': 80}
VERSIONS = 3
RANGE = range(1, NROUNDS + 1)


def load(p):
    with open(p, encoding='utf-8') as f:
        return json.load(f)


def dump(p, obj):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
        f.write('\n')


def norm(s):
    return re.sub(r'\s+', '', s)


def round_path(r):
    return os.path.join(ROUNDS_DIR, 'round_%s_%02d.json' % (COURSE, r))


def design():
    return load(os.path.join(HERE, 'design.json'))


def old_bank():
    """옛 화학2(ch2) 은행 — CH2- 항목만."""
    return {k: v for k, v in load(APP_BANK).items() if k.startswith('CH2-')}



def splice(cur, own):
    """cur(다른 과목 항목이 섞인 표)의 PREFIX 항목을 own 으로 바꾼 표 — 제자리에서 바꾼다(처음 나온 자리에 통째로).
    없으면 뒤에 붙인다. 다른 과목 항목은 순서·글자 그대로라 과목마다 따로 --write 해도 서로의 순서를 흔들지 않는다."""
    out, put = {}, False
    for k, v in cur.items():
        if k.startswith(PREFIX):
            if not put:
                out.update(own)
                put = True
            continue
        out[k] = v
    if not put:
        out.update(own)
    return out

def merged_app_bank(bank):
    """앱 은행(appdata/forms_bank.json)에 새 화학2 은행을 넣은 모양 — 다른 과목 항목은 순서까지 그대로,
    CH2N- 항목은 뒤에 은행 순서대로. 앱 은행은 indent=1 · 끝 줄바꿈 없음."""
    return splice(load(APP_BANK), bank)


def write_app_bank(bank):
    merged = merged_app_bank(bank)          # 읽은 뒤에 연다 — 'w' 로 먼저 열면 읽을 것이 비어 있다
    with open(APP_BANK, 'w', encoding='utf-8') as f:
        json.dump(merged, f, ensure_ascii=False, indent=1)


def app_bank_errs(bank):
    app = load(APP_BANK)
    got = {k: v for k, v in app.items() if k.startswith(PREFIX)}
    if got == bank and list(got) == list(bank):
        return []
    diff = sorted(set(got) ^ set(bank)) or [k for k in bank if got.get(k) != bank[k]]
    return ['appdata/forms_bank.json 의 CH2N- 항목이 forms_bank_ch2n.json 과 다름 (--write) — %s' % ', '.join(diff[:5])]


# ───────── 화면 안 개념 그래프: report.html·index.html 의 ENGINE(개념 → 가족 f · 선수 pre),
#           report.html 의 PREREQ['ch2n'](단원 → 선수 단원) — design.json 에서 만든다 (화학1 심화와 같은 틀) ─────────
PAGES_ENGINE = (('report.html', None), ('index.html', (',', ':')))     # (파일, 그 줄의 json 구분자)


def graph(dz):
    order, unit = [], {}
    for c in dz['concepts']:
        unit[c['c']] = c['u']
        if c['u'] not in order:
            order.append(c['u'])
    eng = {}
    for c in dz['concepts']:
        eng[c['c']] = {'f': c['f'], 'pre': list(c['pre'])} if c['pre'] else {'f': c['f']}
    pq = {u: [] for u in order}
    for c in dz['concepts']:
        u = c['u']
        for p in c['pre']:
            v = unit[p]
            # 앞 단원만 선수로 둔다 — 같은 회차 안에서 서로 걸린 것을 그대로 두면 고리가 생기고,
            # 성적표의 unitDepth 는 고리를 만나면 끝나지 않는다.
            if order.index(v) < order.index(u) and v not in pq[u]:
                pq[u].append(v)
    for u in pq:
        pq[u].sort(key=order.index)
    return eng, pq


def _line(src, name):
    m = re.search(r'^const %s=(\{.*\});$' % name, src, re.M)
    if not m:
        raise SystemExit('화면에서 const %s= 줄을 못 찾았다' % name)
    return m


def page_graph(dz):
    """{파일: 새 글} — 다른 과목 항목은 순서·글자 그대로."""
    eng, pq = graph(dz)
    out = {}
    for fn, sep in PAGES_ENGINE:
        path = os.path.join(DT, fn)
        src = open(path, encoding='utf-8').read()
        m = _line(src, 'ENGINE')
        cur = json.loads(m.group(1))
        if json.dumps(cur, ensure_ascii=False, separators=sep) != m.group(1):
            raise SystemExit('%s ENGINE 줄을 글자 그대로 다시 쓸 수 없다(구분자가 다르다)' % fn)
        new = splice(cur, eng)
        src = src[:m.start(1)] + json.dumps(new, ensure_ascii=False, separators=sep) + src[m.end(1):]
        if fn == 'report.html':
            m = _line(src, 'PREREQ')
            cur = json.loads(m.group(1))
            if json.dumps(cur, ensure_ascii=False) != m.group(1):
                raise SystemExit('report.html PREREQ 줄을 글자 그대로 다시 쓸 수 없다')
            cur[COURSE] = pq
            src = src[:m.start(1)] + json.dumps(cur, ensure_ascii=False) + src[m.end(1):]
        out[path] = src
    return out


def write_page_graph(dz):
    for path, src in page_graph(dz).items():
        if open(path, encoding='utf-8').read() != src:
            open(path, 'w', encoding='utf-8').write(src)


def page_graph_errs(dz):
    return ['%s 의 ENGINE/PREREQ 화학2(2022) 항목이 design.json 과 다름 (--write)' % os.path.basename(p)
            for p, src in page_graph(dz).items() if open(p, encoding='utf-8').read() != src]


def title(r):
    return '화학2(2022) 누적 OX %d회' % r


def load_rounds():
    return {r: load(round_path(r)) for r in RANGE}


# ───────── 처음 한 번: 집필 결과 들이기 ─────────
def stage_rounds(dz):
    cm = {c['c']: c for c in dz['concepts']}
    written = {}
    for p in sorted(glob.glob(os.path.join(STAGE, 'write', 'w_r*.json'))):
        for k, v in load(p).items():
            if k in written:
                sys.exit('집필 결과에 %s 가 두 번 있다' % k)
            written[k] = v
    rounds = {}
    for r in RANGE:
        items = []
        for x in dz['blueprint'][str(r)]:
            n = '%d-%02d' % (r, x['n'])
            if x['구획'] == '복습-재출제':
                it = {'s': '', 'f': '', 'w': '', 'a': x['a'], 'lvl': x['lvl'], 'c': x['c']}   # sync_review 가 채운다
            else:
                if n not in written:
                    sys.exit('집필 결과에 %s 가 없다' % n)
                it = dict(written[n])
            it['n'] = n
            it['u'] = cm[x['c']]['u']
            it['mis'] = cm[x['c']]['m']
            items.append({k: it[k] for k in KEYS})
        rounds[r] = {'course': COURSE, 'round': r, 'title': title(r),
                     'scoring': SCORING, 'jeongsi': {'n': 60, 'items': items}, 'retakeC': []}
    return rounds


def stage_forms(dz):
    plan = load(os.path.join(STAGE, 'bank', 'f_plan.json'))
    written = {}
    for p in sorted(glob.glob(os.path.join(STAGE, 'bank', 'f_U[0-9].json'))):
        written.update(load(p))
    bank = {}
    for c in dz['concepts']:
        code = c['c']
        if code not in written:
            sys.exit('확인 문장 집필 결과에 %s 가 없다' % code)
        forms = [{'a': x['a'], 's': x['s'], 'f': x['f'], 'w': x['w'], 'lvl': x['lvl']} for x in written[code]['new']]
        have = {norm(fm['s']) for fm in forms} | {norm(x['s']) for x in plan[code]['jeongsi']}
        old = {(x['src'], x['i']): x for x in plan[code]['old']}
        for src, i in written[code]['reuse']:
            x = old[(src, i)]
            if norm(x['s']) in have:
                continue
            have.add(norm(x['s']))
            forms.append({'a': x['a'], 's': x['s'], 'f': x['f'], 'w': x['w'], 'lvl': x['lvl'], 'from': src})
        bank[code] = {'m': c['m'], 't': 'C', 'forms': forms}
    return bank


def stage_reading(bank):
    """read/r_*.json(핵심·흔한 오해·한 줄 정리·한 겹 더) → 은행 reading 과 deep_ch2n.json."""
    got = {}
    for p in sorted(glob.glob(os.path.join(STAGE, 'read', 'r_[A-Z].json'))):
        got.update(load(p))
    deep = {}
    for code, e in bank.items():
        if code not in got:
            sys.exit('읽을거리 집필 결과에 %s 가 없다' % code)
        x = got[code]
        e['reading'] = {k: x[k] for k in ('core', 'kill', 'oneline')}
        deep[code] = x['deep']
    dump(DEEP, deep)


# ───────── 파생: 재출제 · 은행의 정시 문장 · 재시 ─────────
def sync_review(dz, rounds):
    for r in RANGE:
        items = rounds[r]['jeongsi']['items']
        for i, x in enumerate(dz['blueprint'][str(r)]):
            if x['구획'] != '복습-재출제':
                continue
            src = rounds[x['from_round']]['jeongsi']['items'][x['from_n'] - 1]
            it = dict(src)
            it['n'] = items[i]['n']
            items[i] = {k: it[k] for k in KEYS}


def sync_bank_own(dz, rounds, bank):
    """은행 맨 앞에 그 개념의 정시 문장(신규·복습-새)을 회차 파일 그대로 둔다."""
    own = collections.defaultdict(list)
    for r in RANGE:
        for it, x in zip(rounds[r]['jeongsi']['items'], dz['blueprint'][str(r)]):
            if x['구획'] != '복습-재출제':
                own[it['c']].append({'a': it['a'], 's': it['s'], 'f': it['f'], 'w': it['w'],
                                     'lvl': it['lvl'], 'n': it['n']})
    for code, e in bank.items():
        e['forms'] = own.get(code, []) + [fm for fm in e['forms'] if 'n' not in fm]


def first_seen(rounds):
    out = {}
    for r in sorted(rounds):
        for it in rounds[r]['jeongsi']['items']:
            out.setdefault(norm(it['s']), r)
    return out


def _bigrams(k):
    return {k[i:i + 2] for i in range(len(k) - 1)}


def _sim(a, b):
    x, y = _bigrams(a), _bigrams(b)
    return len(x & y) / float(len(x | y) or 1)


def build_retakes(dz, rounds, bank):
    """회차마다 재시 3판 — 화학1 심화와 같은 규칙(courses/ch1s/build_rounds.py build_retakes 설명 참고)."""
    cm = {c['c']: c for c in dz['concepts']}
    seen_at = first_seen(rounds)
    across = collections.Counter()
    for r in RANGE:
        items = rounds[r]['jeongsi']['items']
        this_js = {norm(it['s']) for it in items}
        order = []
        for it in items:
            if it['c'] not in order:
                order.append(it['c'])
        used_before = collections.Counter()
        versions = []
        for v in range(VERSIONS):
            used = set()
            picked = collections.defaultdict(list)

            def key(fm, slot, idx, code):
                k = norm(fm['s'])
                t = max(1, slot['lvl'] - 1)
                sim = max([_sim(k, q) for q in picked[code]] or [0.0])
                return (used_before[k], k in seen_at, fm['a'] != slot['a'], fm['lvl'] > slot['lvl'],
                        abs(fm['lvl'] - t), across[k], round(sim, 1), idx)

            def cands(code, slot):
                out = []
                for i, fm in enumerate(bank[code]['forms']):
                    k = norm(fm['s'])
                    if k in this_js or k in used or seen_at.get(k, 0) > r:
                        continue
                    out.append((key(fm, slot, i, code), code, fm))
                return out

            out = []
            for slot in items:
                pool = cands(slot['c'], slot)
                if not pool:
                    pool = [x for code in order if code != slot['c'] for x in cands(code, slot)]
                if not pool:
                    sys.exit('%d회 %s 재시에 낼 문장이 없다' % (r, slot['n']))
                _, code, fm = min(pool, key=lambda x: x[0])
                k = norm(fm['s'])
                used.add(k)
                picked[code].append(k)
                out.append({'c': code, 'u': cm[code]['u'], 'a': fm['a'], 's': fm['s'], 'f': fm['f'],
                            'w': fm['w'], 'lvl': fm['lvl']})
            used_before.update(used)
            versions.append({'v': v + 1, 'items': out})
        for v in versions:
            across.update(norm(x['s']) for x in v['items'])
        rounds[r]['retakeC'] = versions


# ───────── 심화 도전 «두 개념 엮기»: challenge_link_ch2n.json → appdata/challenge_link.json ─────────
def is_own(e):
    return isinstance(e, dict) and str(e.get('c', '')).startswith(PREFIX)


def merged_app_challenge(link):
    """앱의 연결 파일에 엮기 문장을 넣은 모양 — 다른 과목 항목은 순서·글자 그대로 앞에, CH2N- 는 맨 뒤에."""
    app = load(APP_CHALLENGE) if os.path.exists(APP_CHALLENGE) else []
    return [e for e in app if not is_own(e)] + list(link)


def write_app_challenge(link):
    merged = merged_app_challenge(link)     # 읽은 뒤에 연다
    with open(APP_CHALLENGE, 'w', encoding='utf-8') as f:
        json.dump(merged, f, ensure_ascii=False, indent=1)


def challenge_errs(dz, rounds, bank):
    """엮기 문장의 꼴·회차 검사(내용의 옳고 그름은 사람이 본다)와 앱 파일이 원본과 같은지."""
    if not os.path.exists(CHALLENGE):
        return ['challenge_link_ch2n.json 없음']
    link = load(CHALLENGE)
    cm = {c['c']: c for c in dz['concepts']}
    errs, seen, mine = [], {}, collections.Counter()
    old = set()
    for r in rounds:
        old |= {norm(it['s']) for it in rounds[r]['jeongsi']['items']}
        for v in rounds[r].get('retakeC', []):
            old |= {norm(it['s']) for it in v['items']}
    for e in (bank or {}).values():
        old |= {norm(fm['s']) for fm in e['forms']}
    for e in load(APP_BANK).values():
        old |= {norm(fm['s']) for fm in e.get('forms', [])}
    for i, x in enumerate(link):
        tag = '엮기 #%d (%s)' % (i, x.get('c') if isinstance(x, dict) else '?')
        if not isinstance(x, dict) or set(x) != CKEYS:
            errs.append(tag + ' 키가 c·c2·a·s·f·w·first_round 가 아님')
            continue
        c, c2 = x['c'], x['c2']
        if c not in cm or c2 not in cm or c == c2:
            errs.append('%s c·c2 가 서로 다른 화학2(2022) 개념이 아님 (%s, %s)' % (tag, c, c2))
            continue
        mine[c] += 1
        want = max(cm[c]['first_round'], cm[c2]['first_round'])
        if x['first_round'] != want:
            errs.append('%s first_round %r ≠ 두 개념을 다 배운 회차 %d' % (tag, x['first_round'], want))
        if x['a'] not in ('O', 'X'):
            errs.append(tag + ' 정답이 O/X 가 아님')
            continue
        errs += form_errs(tag, x)
        k = norm(x['s'])
        if k in seen:
            errs.append('%s 문장이 %s 와 같음' % (tag, seen[k]))
        seen[k] = tag
        if k in old:
            errs.append(tag + ' 회차·재시·은행 문장과 같음')
    if sorted(mine) != sorted(cm) or set(mine.values()) != {1}:
        errs.append('엮기 문장이 개념마다 하나가 아님 (빠진 것 %d · 겹친 것 %d)'
                    % (len(set(cm) - set(mine)), sum(1 for v in mine.values() if v > 1)))
    app = load(APP_CHALLENGE) if os.path.exists(APP_CHALLENGE) else []
    if [e for e in app if is_own(e)] != link:
        errs.append('appdata/challenge_link.json 의 CH2N- 항목이 challenge_link_ch2n.json 과 다름 (--write)')
    elif [e for e in app if not is_own(e)] + link != app:
        errs.append('appdata/challenge_link.json 에서 CH2N- 항목이 맨 뒤에 모여 있지 않음 (--write)')
    return errs


def write_all(rounds, bank):
    for r, doc in rounds.items():
        dump(round_path(r), doc)
    if bank is not None:
        dump(BANK, bank)
        write_app_bank(bank)
    if os.path.exists(CHALLENGE):
        write_app_challenge(load(CHALLENGE))
    write_page_graph(design())


# ───────── 검사 ─────────
def form_errs(tag, x):
    e = []
    s, f, w = x['s'], x['f'], x['w']
    if '℃' in s + f + w:
        e.append('%s ℃ 대신 °C' % tag)
    if x['a'] == 'O' and f != s:
        e.append('%s O 인데 f≠s' % tag)
    if x['a'] == 'X' and norm(f) == norm(s):
        e.append('%s X 인데 f==s' % tag)
    if not s.rstrip().endswith('다.') or not f.rstrip().endswith('다.'):
        e.append('%s 문장이 「다.」로 끝나지 않음' % tag)
    if not w.strip():
        e.append('%s 해설 없음' % tag)
    return e


def check():
    dz = design()
    cm = {c['c']: c for c in dz['concepts']}
    errs = []
    rounds = {}
    for r in RANGE:
        p = round_path(r)
        if not os.path.exists(p):
            errs.append('%d회 파일 없음' % r)
            continue
        d = load(p)
        if (d.get('course'), d.get('round')) != (COURSE, r):
            errs.append('%d회 course/round 머리' % r)
        if d.get('scoring') != SCORING:
            errs.append('%d회 채점 설정' % r)
        rounds[r] = d
        if d['jeongsi']['n'] != 60 or len(d['jeongsi']['items']) != 60:
            errs.append('%d회 문항 수' % r)
    if errs:
        return errs
    seen = {}
    for r in RANGE:
        items = rounds[r]['jeongsi']['items']
        bp = dz['blueprint'][str(r)]
        ox = collections.Counter(it['a'] for it in items)
        info = dz['rounds'][r - 1]
        if (ox['O'], ox['X']) != (info['ox_target']['O'], info['ox_target']['X']):
            errs.append('%d회 O/X %s' % (r, dict(ox)))
        for it, x in zip(items, bp):
            tag = it['n']
            if tuple(it) != KEYS:
                errs.append('%s 키 순서·구성' % tag)
            if tag != '%d-%02d' % (r, x['n']):
                errs.append('%s 번호' % tag)
            for k in ('c', 'lvl', 'a'):
                if it[k] != x[k]:
                    errs.append('%s %s=%s ≠ 설계 %s' % (tag, k, it[k], x[k]))
            c = cm.get(it['c'])
            if c and (it['u'], it['mis']) != (c['u'], c['m']):
                errs.append('%s u·mis 가 개념표와 다름' % tag)
            errs += form_errs(tag, it)
            if x['구획'] == '복습-재출제':
                src = rounds[x['from_round']]['jeongsi']['items'][x['from_n'] - 1]
                if any(it[k] != src[k] for k in ('u', 'mis', 'a', 's', 'f', 'w', 'lvl', 'c')):
                    errs.append('%s 재출제가 %s 원문과 다름' % (tag, src['n']))
                continue
            k = norm(it['s'])
            if k in seen:
                errs.append('%s 문장이 %s 와 같음' % (tag, seen[k]))
            seen[k] = tag
    if not os.path.exists(BANK):
        return errs + ['문장 은행 forms_bank_ch2n.json 없음']
    bank = load(BANK)
    ob = old_bank()
    errs += app_bank_errs(bank)
    errs += page_graph_errs(dz)
    errs += challenge_errs(dz, rounds, bank)
    if sorted(bank) != sorted(cm):
        errs.append('은행 개념 목록이 설계와 다름')
    by_n = {it['n']: it for r in rounds for it in rounds[r]['jeongsi']['items']}
    bseen = {}
    for code, e in bank.items():
        if e.get('m') != cm.get(code, {}).get('m'):
            errs.append('%s 은행 m 이 개념 이름과 다름' % code)
        rd = e.get('reading')
        if rd is not None:
            for k, (lo, hi) in READ_LIM.items():
                v = rd.get(k, '')
                if not (lo <= len(v) <= hi) or '℃' in v or v.count('**') % 2:
                    errs.append('%s 읽을거리 %s (길이 %d · ℃ · 굵게 짝)' % (code, k, len(v)))
        forms = e['forms']
        own_n = [fm['n'] for fm in forms if 'n' in fm]
        want_n = [it['n'] for r in RANGE for it, x in zip(rounds[r]['jeongsi']['items'], dz['blueprint'][str(r)])
                  if x['구획'] != '복습-재출제' and it['c'] == code]
        if own_n != want_n:
            errs.append('%s 은행의 정시 문장 %s ≠ 회차 %s (--write)' % (code, own_n, want_n))
        fresh = [fm for fm in forms if 'n' not in fm]
        if len(fresh) < 5:
            errs.append('%s 확인 문장이 %d개뿐' % (code, len(fresh)))
        ax = collections.Counter(fm['a'] for fm in forms)
        if ax['O'] < 1 or ax['X'] < 1:
            errs.append('%s 은행에 O·X 가 다 있지 않음 %s' % (code, dict(ax)))
        for i, fm in enumerate(forms):
            tag = '%s#%d' % (code, i + 1)
            if fm.get('lvl') not in (1, 2, 3) or fm.get('a') not in ('O', 'X'):
                errs.append(tag + ' a·lvl')
            k = norm(fm['s'])
            if k in bseen:
                errs.append('%s 은행 문장 중복 %s' % (tag, bseen[k]))
            bseen[k] = tag
            if 'n' in fm:
                src = by_n.get(fm['n'])
                if not src or any(src[q] != fm[q] for q in ('a', 's', 'f', 'w', 'lvl')):
                    errs.append('%s 정시 %s 와 다름 (--write)' % (tag, fm['n']))
            elif 'from' in fm:
                orig = [x for x in ob.get(fm['from'], {}).get('forms', []) if x['s'] == fm['s']]
                if not orig or any(orig[0][q] != fm[q] for q in ('a', 'f')):
                    errs.append('%s 옛 화학2 %s 원문과 글자가 다름' % (tag, fm['from']))
                errs += course_lib.borrowed_w_errs(tag, fm)
                if fm['from'] not in cm.get(code, {}).get('ch2_equiv', []):
                    errs.append('%s from %s 가 ch2_equiv 밖' % (tag, fm['from']))
            else:
                errs += form_errs(tag, fm)
    has_rd = [c for c, e in bank.items() if e.get('reading')]
    if has_rd and len(has_rd) != len(bank):
        errs.append('읽을거리가 %d/%d 개념에만 있다' % (len(has_rd), len(bank)))
    if has_rd:
        dp = load(DEEP) if os.path.exists(DEEP) else {}
        errs += course_lib.deep_errs(dp, bank, 'deep_ch2n.json')
    errs += course_lib.truthbook_errs(os.path.join(HERE, 'truthbook'), RANGE, steps=(7, 7))
    seen_at = first_seen(rounds)
    for r in RANGE:
        rc = rounds[r].get('retakeC', [])
        if len(rc) != VERSIONS:
            errs.append('%d회 재시 판 수 %d' % (r, len(rc)))
            continue
        this_js = {norm(it['s']) for it in rounds[r]['jeongsi']['items']}
        for v in rc:
            its = v['items']
            if len(its) != 60:
                errs.append('%d회 재시 %d판 문항 수' % (r, v['v']))
            ks = [norm(x['s']) for x in its]
            if len(set(ks)) != len(ks):
                errs.append('%d회 재시 %d판 안에 같은 문장' % (r, v['v']))
            for x in its:
                if tuple(x) != RKEYS:
                    errs.append('%d회 재시 %d판 키' % (r, v['v']))
                    break
                if norm(x['s']) in this_js:
                    errs.append('%d회 재시 %d판에 정시 문장' % (r, v['v']))
                elif seen_at.get(norm(x['s']), 0) > r:
                    errs.append('%d회 재시 %d판에 아직 안 치른 %d회 정시 문장' % (r, v['v'], seen_at[norm(x['s'])]))
                if not any(fm['s'] == x['s'] and fm['a'] == x['a'] for fm in bank.get(x['c'], {}).get('forms', [])):
                    errs.append('%d회 재시 %d판 문장이 은행 %s 에 없음 (--write)' % (r, v['v'], x['c']))
    return errs


def main():
    a = sys.argv[1:]
    if any(x in a for x in ('--write', '--stage-rounds', '--stage-forms', '--stage-reading')):
        dz = design()
        rounds = stage_rounds(dz) if '--stage-rounds' in a else load_rounds()
        old = load(BANK) if os.path.exists(BANK) else None
        if '--stage-forms' in a:
            bank = stage_forms(dz)
            for c, e in bank.items():
                if old and old.get(c, {}).get('reading'):
                    e['reading'] = old[c]['reading']
        else:
            bank = old
        if '--stage-reading' in a:
            stage_reading(bank)
        sync_review(dz, rounds)
        if bank is not None:
            sync_bank_own(dz, rounds, bank)
            build_retakes(dz, rounds, bank)
        write_all(rounds, bank)
        print('썼다: 회차 파일 %d개%s' % (NROUNDS, ' · 은행 · 재시 3판' if bank is not None else ''))
    errs = check()
    for e in errs[:80]:
        print('✗', e)
    if errs:
        sys.exit('%d건 어긋남' % len(errs))
    print('화학2(2022) 회차 파일 %d개 · 은행 · 재시 · 엮기 문장 OK' % NROUNDS)


if __name__ == '__main__':
    main()
