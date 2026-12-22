#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""틀린 문항이 **정확히 어느 개념강의 한 편**으로 가는지 지킨다.

무슨 일이 있었나
----------------
성적표는 틀린 문항마다 오개념 이름을 적어 준다. 그런데 그 개념을 **어디서
배우는지**는 어디에도 없었다 — 학부모는 「분자간 힘」이라는 말만 받고,
그걸 어디서 다시 봐야 하는지는 못 받았다.

강의는 이미 있다. exam 저장소에 125편이 있고, DT 의 오개념 이름과 회차 자료는
이미 100% 물린다(회차 파일 46개 2,760문항의 mis 792종이 CORE 사전 안에 다 있다).
없던 것은 **오개념 이름 → 강의 한 편** 을 잇는 표 하나뿐이다.

    2026-09-02 실측: 이름이 exam 쪽 표와 그대로 겹치는 것 157종.
    문항으로 세면 2,760 가운데 665(24%). 나머지는 손으로 이어야 한다.

■ 강의가 다른 저장소에 있다

`https://chemistreal.github.io/exam/lec-013-…html`. 그래서 이 자는 파일이
실제로 있는지 디스크에서 확인할 수 없다. `concept-lecture-dt.json` 의
`lectures` 칸에 그 목록을 **베껴 두고** 그것과 대조한다. exam 쪽 강의가 늘거나
이름이 바뀌면 `--sync` 로 다시 베낀다(두 저장소가 같은 기계에 있을 때만).

■ 이 자가 지키는 것

    · 표가 가리키는 강의 번호가 lectures 칸에 실제로 있는가
    · 회차 자료의 오개념이 map·byUnit·unmapped 중 **한 곳에는** 있는가
      (조용히 빠지는 길을 안 남긴다 — 빠지면 그 문항은 강의 없이 흘러간다)
    · 한 이름이 map 과 byUnit 에 **둘 다** 있지는 않은가
      (화면은 byUnit 을 먼저 본다. 둘 다 있으면 byUnit 에 안 적힌 단원이
       조용히 map 의 한 강의로 뭉개진다)
    · 덮는 문항 수가 **줄지 않았는가** (바닥은 늘기만 한다)

⚠ 이 자는 «배정이 옳은지» 를 안 본다. 「전기음성도」를 015강에 보낸 것이 맞는지는
  화학을 아는 사람이 본다. 여기서 재는 것은 «이어져 있는가» 뿐이다.

■ 강의 한 편이 아니라 **절 하나**로 (2026-09-11)

강의 한 편은 대여섯 절이다. 집필자가 why 에 「lec-060 본문 03절이 …」라고 근거를
적어 두었으므로, 그 절을 `sec` 표에 따로 둔다 — { "<map 키 또는 byUnit 키>":
"03" | "q" }. "q" 는 근거가 확인 문제 해설뿐인 자리다. exam 쪽 강의 파일은 본문
절에 id="sNN"(인쇄 번호와 같다), 확인 문제에 id="q" 를 달아 두었으므로, --emit 이
주소 뒤에 '#s03' / '#q' 를 붙이면 그 자리로 바로 열린다.

    · `--secs`  가 why 의 절 인용(「03절」「§03」「03·04 절」…)을 읽어 조각의 sec 칸에
      적는다. **고른 강의의 절일 때만** 쓴다 — why 가 다른 강의 번호 옆에서 절을
      말하면(「lec-059 는 01절만 …」) 버린다. 여러 절이면 첫 번째. 본문 절 인용이
      없고 확인 문제만 근거로 들면 "q".
      첫 채움만 한다 — 조각에 sec 칸이 **이미 있으면 손대지 않는다**(사람이 고쳐
      둔 값이 산다). 사람이 판정한 것이 원고의 값이고, 이 자는 초안만 낸다.
    · `--absorb` 가 sec 칸을 표로 옮긴다. `--check` 는 sec 표의 키가 map·byUnit 에
      있는지, 값이 두 자리 숫자 또는 "q" 인지, 그리고 exam 저장소가 디스크에
      있으면 그 강의 파일에 id="sNN" / id="q" 가 **실제로** 있는지 본다(없으면
      빨간불; exam 이 없으면 형식만 본다).

■ 확인 문제만으로도 잇는다 · 부분 적합은 잇되 표시한다 (선생님 결정 2026-09-28)

한 조각은 「본문에는 없고 확인 문제(해설)에만 나온다」며 비워 두고, 다른 조각은
같은 까닭으로 이었다 — 판정이 갈려 있었다. 이제 확인 문제가 그 오개념을 실제로
바로잡으면 잇고 sec 를 "q" 로 둔다(그 자리로 바로 열린다).

강의가 **일부만** 맞는 자리(why 가 「다만 …」「…라는 말은 강의에 없다」처럼 스스로
모자람을 적은 곳)도 잇되, 무엇이 모자란지를 `note` 표에 한 줄(40자 이하)로 적는다 —
{ "<map 키 또는 byUnit 키>": "‘고장액’이라는 말은 강의에 없음" }. 성적표가 「▶ 개념
강의 보기」 아래 회색 한 줄로 「§01 참고 · …」(확인 문제면 「확인 문제 참고 · …」)처럼
보여 준다. 조각에서는 sec 와 같은 꼴의 `note` 칸이다(pick 항목은 글자열, byUnit 항목은
단원마다 하나인 사전). `--absorb` 가 표로 옮기고, `--emit` 이 report.html 의 LECNOTE 로
내보내고, `--check` 가 키·길이와 report.html 의 세 상수가 표와 같은지를 본다. note 는
사람이 why 와 강의를 읽고 쓴다 — 이 자는 짓지 않는다.

(표의 설명 글은 `about` 칸에 있다. 예전에는 그 자리가 `note` 였다.)

■ 확인 문제 자리의 근거 글자 — qref (2026-12-22)

sec 가 "q" 인 자리는 «확인 문제 한 문항의 해설» 이 근거다. 그런데 그 문항은 exam 의
tools/lecture_quiz.py 가 은행이 바뀔 때마다 **다시 고른다**. 근거 문항이 빠져도 id="q" 는
남으므로 anchor 만 봐서는 모른다 — 학생은 그 개념이 없는 확인 문제로 간다. 그래서 자리마다
근거 문장의 짧은 조각을 `qref` 표에 적고({ "<sec 와 같은 키>": "B에 대해 0차" }), exam 저장소가
곁에 있으면 `--check` 가 그 글자가 **확인 문제 절 안에** 아직 있는지 본다(띄어쓰기와 태그는 무시).
CI 에는 exam 저장소가 없어 «모든 q 자리에 qref 가 있는가» 만 본다 — 글자까지 보려면 두 저장소가
함께 있는 자리에서 돌린다. 글자가 사라졌으면 그 강의의 확인 문제를 열어 보고, 같은 개념의 문항이
아직 있으면 qref 를 고치고, 없으면 다른 강의·절로 옮기거나 unmapped 로 돌린다.

■ 과목 안에서만 찾는 과목 — 화학Ⅰ 심화 ch1s (설계 8단계, 2026-10-03)

화학Ⅰ 심화의 개념 이름 211개 가운데 18개가 화학Ⅰ 이름과 글자까지 같다(「전기음성도」
「헤스 법칙」 …). 그런데 뜻은 심화 개념이라 화학Ⅰ 표(map 은 이름 키)를 그대로 쓰면 안
되고, 같은 이름을 byUnit 으로 옮기면 화학Ⅰ 의 이름 키(LECMAP)가 사라진다. 그래서 SCOPED
과목은 **«과목/단원|이름» 키 하나로만** 잇는다 — byUnit 에 'ch1s/Ⅰ-1|동위원소 정의',
강의가 없으면 unmapped 에 같은 키. 화면(report.html lecFor)도 이 과목은 LECUNIT 의 자기
과목 키만 보고 LECMAP 으로 내려가지 않는다(같은 이름의 화학Ⅰ 강의로 새지 않는다).
이 자는 SCOPED 과목의 문항을 이름 단위 검사(missing·straddle·thin)에 섞지 않고, 키
단위로 따로 센다 — 회차 파일의 «과목/단원|이름» 이 byUnit·unmapped 중 한 곳에 있는가.
--chunks·--absorb 는 이름 단위 과목만 다룬다(SCOPED 과목의 표는 사람이 키로 적는다).

화학Ⅱ(2022 개정) ch2n 도 같은 길이다(설계 8단계, 2026-12-21). 개념 359개 가운데 200여 개가 옛 화학Ⅱ 에서
왔고 이름이 같은 것이 많다 — 옛 화학Ⅱ 의 이름 키·«ch2/단원|이름» 키로 새지 않게 «ch2n/Ⅰ-1|이름» 키로만 잇는다.

    python3 tools/lec_link.py           # 지금 얼마나 이어져 있나
    python3 tools/lec_link.py --check   # 끊기거나 줄면 빨간불 (CI)
    python3 tools/lec_link.py --seal    # 지금 덮는 수를 새 바닥으로
    python3 tools/lec_link.py --chunks  # 아직 안 이은 것을 집필 조각으로 끊는다
    python3 tools/lec_link.py --secs    # 조각의 why 에서 절 인용을 sec 칸으로(첫 채움만)
    python3 tools/lec_link.py --absorb  # 집필 조각을 표로 옮긴다
    python3 tools/lec_link.py --emit    # 표를 report.html 의 LECMAP·LECUNIT·LECNOTE 로
    python3 tools/lec_link.py --sync    # exam 저장소에서 강의 목록을 다시 베낀다
"""
import collections
import glob
import html
import io
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAP = os.path.join(ROOT, 'concept-lecture-dt.json')
SEAL = os.path.join(ROOT, 'tools', 'lec_link.json')
# 집필 조각이 놓이는 자리. **저장소 안**이다 — 임시 폴더에 두었다가 컨테이너가
# 사라지면서 여덟 시간치 배선 작업을 통째로 잃었다(2026-09-02). 저장소 안에
# 두면 자동 저장이 4분마다 밀어 넣으므로 같은 일이 안 난다.
#
# ⚠ 이 폴더는 **작업 중인 원고**다. 검증을 다 거치지 않은 조각이 섞여 있을 수
#   있으므로, 여기 있는 것을 바로 화면에 쓰지 않는다 — `--absorb` 로 표에
#   옮긴 것만 쓴다.
WIP = os.path.join(ROOT, 'tools', '_lecwip')
EXAM = '/home/user/exam'
SEP = '|'
NOTE_MAX = 40   # 부분 적합 한 줄의 글자 수 상한 — 휴대폰 한 줄
QREF_MIN = 5    # 근거 글자 조각의 길이(띄어쓰기 빼고) — 너무 짧으면 아무 데서나 맞는다
QREF_MAX = 40


def load(p):
    return json.load(io.open(p, encoding='utf-8'))


def save(doc):
    io.open(MAP, 'w', encoding='utf-8').write(
        json.dumps(doc, ensure_ascii=False, indent=1) + '\n')


# 과목 안에서만 찾는 과목(머리말 «과목 안에서만 찾는 과목»). 이 과목의 문항은 «과목/단원|이름» 키로만
# 표에 앉고, 화면도 LECMAP(이름 키)으로 내려가지 않는다. report.html 의 lecFor 와 같은 목록이다.
# 화학Ⅱ(2022 개정 · ch2n)도 여기 든다(설계 8단계 2026-12-21) — 개념 359개 가운데 많은 수가 옛 화학Ⅱ 와 이름이
# 같아 이름 키(map)로 가면 옛 화학Ⅱ 강의·절로 샌다. 표에는 «ch2n/Ⅰ-1|분자 간 힘 종류» 키로만 앉는다.
SCOPED = {'ch1s', 'ch2n'}
# 강의 표를 아직 안 이은 과목 — 설계 8단계 전의 새 과목이 여기 든다(그동안 이 자가 안 세고 성적표에 강의 문이
# 안 달린다). 이을 때 여기서 빼고 SCOPED 에 넣은 뒤 byUnit 에 «과목/…» 키를 채운다. 지금은 없다.
NOT_YET = set()


def course_of(f):
    return os.path.basename(f).split('_')[1]


def round_files(scoped=False):
    """이름 단위 과목의 회차 파일(scoped=True 면 SCOPED 과목의 회차 파일)."""
    for f in sorted(glob.glob(os.path.join(ROOT, 'appdata', 'round_*.json'))):
        if course_of(f) in NOT_YET or (course_of(f) in SCOPED) != scoped:
            continue
        yield f


def squeeze(t):
    """태그·띄어쓰기를 뺀 글자만. 근거 조각(qref)과 강의 글을 같은 꼴로 맞대려고 쓴다."""
    return re.sub(r'\s+', '', html.unescape(re.sub(r'<[^>]+>', '', t)))


def quiz_text(page):
    """강의 한 편에서 확인 문제 절(id="q")의 글자만. 뒤따르는 숙제 칸·다음 절은 넣지 않는다."""
    i = page.find('id="q"')
    if i < 0:
        return ''
    ends = [e for e in (page.find(w, i) for w in ('class="lq__src"', 'class="hw"', 'class="sec"')) if e > 0]
    return squeeze(page[i:min(ends)] if ends else page[i:])


def is_scoped(k):
    return SEP in k and k.split('/', 1)[0] in SCOPED


def rounds_scoped():
    """SCOPED 과목 문항 → «과목/단원|이름» 키별 문항 수."""
    n = collections.Counter()
    for f in round_files(scoped=True):
        course = course_of(f)
        for it in ((load(f).get('jeongsi') or {}).get('items') or []):
            m = str(it.get('mis') or '').strip()
            if m:
                n['%s/%s%s%s' % (course, it.get('u') or '', SEP, m)] += 1
    return n


def rounds():
    """회차 자료의 오개념 → 문항 수, 그리고 어느 「과목/단원」에 나오는지(이름 단위 과목만)."""
    n = collections.Counter()
    unit = collections.defaultdict(collections.Counter)
    for f in round_files():
        course = course_of(f)
        d = load(f)
        for it in ((d.get('jeongsi') or {}).get('items') or []):
            m = str(it.get('mis') or '').strip()
            if not m:
                continue
            n[m] += 1
            unit[m][course + '/' + str(it.get('u') or '')] += 1
    return n, unit


def sync():
    src = os.path.join(EXAM, 'concept-lecture.json')
    if not os.path.exists(src):
        print('exam 저장소를 못 찾았다: %s' % src)
        return 1
    lec = load(src)['lectures']
    doc = load(MAP)
    doc['lectures'] = {k: {'file': v['file'], 'title': v['title']}
                       for k, v in sorted(lec.items())}
    save(doc)
    print('강의 목록 %d편을 다시 베꼈다.' % len(doc['lectures']))
    return 0


# ── why 의 절 인용 → sec ──────────────────────────────────────────────
# ⚠ 정규식에 lookbehind 를 쓰지 않는다 — 화면 쪽 JS 는 옛 사파리에서 lookbehind 로
#   페이지가 죽으므로 금지인데, 파이썬 쪽도 같은 제약을 지켜 두 쪽이 같은 꼴을 유지한다.
RX_LEC = re.compile(r'lec-(\d{3})')                         # 「lec-060」
RX_BARE = re.compile(r'(?:^|[^0-9.,−\-×+=/])(\d{3})(?![0-9°℃%.])')   # 「060 의」 「050 은」
# 세 자리 수 뒤에 단위·「강」·「배」·「도」가 오면 강의 번호가 아니라 값이다(「125강」「100 mL」「273 K」).
RX_NOTLEC = re.compile(r'\s?(?:kJ|kPa|K(?![A-Za-z])|J(?![A-Za-z])|mL|mol|g(?![A-Za-z])|nm|pm|atm|°|℃|%|강|배|도)')
# 「03절」「03 절」「§03」「03·04절」 — 여러 개면 첫 번째. 「절반·절대·절차」는 절이 아니다.
RX_SEC = re.compile(r'§\s*(\d{1,2})|(\d{1,2})(?:\s*[·,~]\s*\d{1,2})*\s*절(?![반대차연약])')
RX_THIS = re.compile(r'이 강의')
RX_QUIZ = re.compile(r'확인\s*문제')


def sec_from_why(why, n, lec):
    """why 가 강의 n 의 어느 절을 근거로 드는가 → "03" | "q" | "".

    왼쪽에서 오른쪽으로 읽으며 「지금 말하고 있는 강의」를 따라간다. 처음은 n 이다
    (why 는 고른 강의 이야기다). 다른 강의 번호(lec-059, 059 는 …)가 나오면 그
    뒤의 절은 그 강의 것이라 버리고, 「이 강의」가 나오면 다시 n 으로 돌아온다.
    n 의 절이 하나도 없고 n 의 확인 문제만 들먹였으면 "q".
    """
    ev = []
    for m in RX_LEC.finditer(why):
        ev.append((m.start(), 'lec', m.group(1)))
    for m in RX_BARE.finditer(why):
        v = m.group(1)
        if v not in lec or RX_NOTLEC.match(why, m.end(1)):
            continue
        if why[max(0, m.start(1) - 4):m.start(1)] == 'lec-':
            continue
        ev.append((m.start(1), 'lec', v))
    for m in RX_SEC.finditer(why):
        ev.append((m.start(), 'sec', m.group(1) or m.group(2)))
    for m in RX_THIS.finditer(why):
        ev.append((m.start(), 'this', ''))
    for m in RX_QUIZ.finditer(why):
        ev.append((m.start(), 'quiz', ''))
    cur, quiz = n, False
    for _, kind, val in sorted(ev):
        if kind == 'lec':
            cur = val
        elif kind == 'this':
            cur = n
        elif kind == 'sec' and cur == n:
            return '%02d' % int(val)
        elif kind == 'quiz' and cur == n:
            quiz = True
    return 'q' if quiz else ''


def secs():
    """조각의 why 에서 절 인용을 읽어 sec 칸에 적는다 — **첫 채움만**.

    pick 항목은 sec 가 글자열("03"·"q"·""), byUnit 항목은 단원마다 하나인 사전
    {"ch2/액체": "02", …}. 이미 sec 칸이 있는 항목은 건드리지 않는다 — 사람이
    읽고 고친 값이 이 자의 짐작보다 앞선다.
    """
    doc = load(MAP)
    lec = doc['lectures']
    f2n = {d['file']: n for n, d in lec.items()}
    filled = kept = body = quiz = none = 0
    for p in sorted(glob.glob(os.path.join(WIP, '*.json'))):
        d = load(p)
        dirty = False
        for mis, v in d.items():
            v = v or {}
            pick, per = v.get('pick') or '', v.get('byUnit') or {}
            if not pick and not per:
                continue
            if 'sec' in v:
                kept += 1
                continue
            # 목록에 없는 강의(ghost)는 절도 못 찾은 것으로 둔다 — --absorb 가 따로 빨간불을 켠다.
            why = v.get('why') or ''
            if pick:
                got = sec_from_why(why, f2n[pick], lec) if pick in f2n else ''
            else:
                got = {u: (sec_from_why(why, f2n[f], lec) if f in f2n else '')
                       for u, f in per.items()}
            v['sec'] = got
            dirty = True
            filled += 1
            for x in ([got] if isinstance(got, str) else got.values()):
                if x == 'q':
                    quiz += 1
                elif x:
                    body += 1
                else:
                    none += 1
        if dirty:
            io.open(p, 'w', encoding='utf-8').write(
                json.dumps(d, ensure_ascii=False, indent=1) + '\n')
    print('sec 칸을 새로 적은 항목 %d (본문 절 %d · 확인 문제 %d · 못 찾음 %d) · 이미 있어 둔 항목 %d'
          % (filled, body, quiz, none, kept))
    print('⚠ 초안이다 — why 를 읽고 틀린 것은 조각의 sec 칸을 손으로 고친 뒤 --absorb 한다.')
    return 0


def upgrade(doc):
    """표의 설명 글이 `note` 칸(글자열)에 있던 옛 꼴이면 `about` 으로 옮긴다(자리는 그대로).

    2026-09-28 부터 `note` 는 「부분 적합」 한 줄을 담는 표다. 같은 이름을 두 뜻으로
    쓰면 화면(challenge.html 도 이 파일을 읽는다)이 글자열을 표로 읽는다.
    """
    if isinstance(doc.get('note'), str):
        doc = dict(('about', v) if k == 'note' else (k, v) for k, v in doc.items())
    return doc


def notes_of(doc):
    nt = doc.get('note')
    return nt if isinstance(nt, dict) else {}


def absorb():
    """집필 조각(dtlecwip/*.json)을 표로 옮긴다. 조각의 sec·note 칸도 함께 옮긴다."""
    doc = upgrade(load(MAP))
    lec = doc['lectures']
    f2n = {d['file']: n for n, d in lec.items()}
    mp = doc.setdefault('map', {})
    bu = doc.setdefault('byUnit', {})
    un = doc.setdefault('unmapped', {})
    sc = doc.setdefault('sec', {})
    nt = dict(notes_of(doc))
    parts = sorted(glob.glob(os.path.join(WIP, '*.json')))
    if not parts:
        print('옮길 조각이 없다 (%s 가 비어 있다)' % WIP)
        return 1
    added = paired = noted = untouched = 0
    ghosts = []
    for p in parts:
        for mis, v in load(p).items():
            v = v or {}
            pick, why = v.get('pick') or '', v.get('why') or ''
            per = v.get('byUnit') or {}
            # ⚠ **아무도 안 본 자리를 「강의가 없다」고 적지 않는다.**
            #   조각은 pick·why 가 빈 채로 만들어진다. 아직 집필 안 한 조각을
            #   그대로 옮기면, 사람이 들여다본 적도 없는 개념이 unmapped 에
            #   「맞는 강의가 목록에 없다」는 이유를 달고 앉는다 — 저장소가
            #   스스로 거짓말을 하게 되고, 다음 사람은 그 자리를 이미 판정이
            #   끝난 곳으로 읽고 건너뛴다.
            if not pick and not why and not per:
                untouched += 1
                continue
            sec = v.get('sec')
            note = v.get('note')
            if pick or per:
                # 이어진 이름은 unmapped 에서 뺀다 — 확인 문제만으로 잇기로 한 날(2026-09-28)
                # 전에는 조각이 비었다가 채워지는 일이 없어 이 줄이 없었다. 없으면 한 이름이
                # map 과 unmapped 에 함께 앉아 lecture-gap 화면이 «강의 없음» 이라고 거짓말한다.
                un.pop(mis, None)
            if pick:
                n = f2n.get(pick)
                if not n:
                    ghosts.append('%s → %s' % (mis, pick))
                    continue
                mp[mis] = n
                added += 1
                # 절: 조각에 적힌 것이 곧 표의 값이다. 비어 있으면 표에서도 뺀다.
                if isinstance(sec, str) and sec:
                    sc[mis] = sec
                else:
                    sc.pop(mis, None)
                # 부분 적합 한 줄: 절과 같은 규칙 — 조각에 적힌 것이 곧 표의 값이다.
                if isinstance(note, str) and note:
                    nt[mis] = note
                else:
                    nt.pop(mis, None)
            for u, f in per.items():
                n = f2n.get(f)
                if not n:
                    ghosts.append('%s(%s) → %s' % (mis, u, f))
                    continue
                bu[u + SEP + mis] = n
                paired += 1
                us = (sec or {}).get(u) if isinstance(sec, dict) else ''
                if us:
                    sc[u + SEP + mis] = us
                else:
                    sc.pop(u + SEP + mis, None)
                un_ = (note or {}).get(u) if isinstance(note, dict) else ''
                if un_:
                    nt[u + SEP + mis] = un_
                else:
                    nt.pop(u + SEP + mis, None)
            if not pick and not per:
                un[mis] = why or '맞는 강의가 목록에 없다'
                noted += 1
    # byUnit 이 맡은 이름은 map 에서 뺀다 — 화면이 byUnit 을 먼저 보기 때문이다.
    moved = sorted({k.split(SEP, 1)[1] for k in bu if SEP in k and not is_scoped(k)} & set(mp))
    for t in moved:
        mp.pop(t, None)
    doc['map'] = dict(sorted(mp.items()))
    doc['byUnit'] = dict(sorted(bu.items()))
    doc['unmapped'] = dict(sorted(un.items()))
    # sec 는 map·byUnit 에 있는 키만 남긴다(byUnit 이 맡아 map 에서 뺀 이름의 절도 함께 빠진다).
    doc['sec'] = dict(sorted((k, x) for k, x in sc.items() if k in mp or k in bu))
    # note 도 같은 규칙 — map·byUnit 에 있는 키만 남긴다.
    doc['note'] = dict(sorted((k, x) for k, x in nt.items() if k in mp or k in bu))
    save(doc)
    print('조각 %d개 → 이은 오개념 %d · 단원별로 갈린 짝 %d · 강의 없음 %d · 절까지 %d · 부분 적합 표시 %d'
          % (len(parts), added, paired, noted, len(doc['sec']), len(doc['note'])))
    if untouched:
        print('아직 아무도 안 본 자리 %d — 옮기지 않았다(집필이 끝나면 다시 부른다)'
              % untouched)
    if moved:
        print('byUnit 이 맡은 이름 %d개를 map 에서 뺐다: %s'
              % (len(moved), ', '.join(moved[:8])))
    if ghosts:
        print('없는 강의를 가리킨 곳 %d: %s' % (len(ghosts), ', '.join(ghosts[:8])))
        return 1
    return 0


# report.html 에 내보내는 세 상수. 차례가 곧 파일 안의 차례다(LECNOTE 는 LECMAP 바로 뒤).
CONSTS = (
    ('LECUNIT', '과목·단원이 함께 정해 주는 강의. 같은 오개념 이름이 화학Ⅰ과\n'
                '   화학Ⅱ에서 다른 것을 물을 때 쓴다. LECMAP 보다 먼저 본다.'),
    ('LECMAP', '오개념 이름 → 개념강의 한 편(exam 저장소). 오답 개념 클리닉의\n'
               '   「강의 보기」가 쓴다.'),
    ('LECNOTE', '강의가 일부만 맞는 자리의 한 줄(키는 LECMAP·LECUNIT 과 같다). 「▶ 개념 강의\n'
                '   보기」 아래 회색 한 줄로 뜬다 — 선생님 결정 2026-09-28 「부분 적합은 잇되 표시한다」.'),
)


def tables(doc):
    """표 → report.html 의 세 상수 값. emit 과 --check 가 같은 것을 쓴다."""
    lec = doc['lectures']
    base = doc.get('base') or ''
    sc = doc.get('sec', {})
    fn = lambda n: (lec.get(n) or {}).get('file') or ''
    # 절이 적힌 자리는 '#s03' / '#q' 를 붙여 그 절로 바로 연다. 없으면 강의 머리.
    tail = lambda k: ('#q' if sc.get(k) == 'q' else '#s' + sc[k]) if sc.get(k) else ''
    m = {k: base + fn(v) + tail(k) for k, v in sorted(doc.get('map', {}).items()) if fn(v)}
    u = {k: base + fn(v) + tail(k) for k, v in sorted(doc.get('byUnit', {}).items()) if fn(v)}
    n = {k: x for k, x in sorted(notes_of(doc).items()) if k in m or k in u}
    return {'LECUNIT': u, 'LECMAP': m, 'LECNOTE': n}


def const_body(table):
    # '<' 는 \u003c 로 — 표의 글이 '</script>' 를 품어도 script 가 끊기지 않게.
    return json.dumps(table, ensure_ascii=False, separators=(',', ':')).replace('<', '\\u003c')


def const_pat(name):
    return re.compile(r'(/\* %s —.*?\*/\n)?const %s=\{.*?\};\n' % (name, name), re.S)


def emit():
    """표를 report.html 의 LECMAP·LECUNIT·LECNOTE 상수로 내보낸다.

    세 상수는 **여기서만** 만든다. 손으로 고치면 표와 화면이 갈리고, 갈린 것을
    아무도 못 본다 — 화면은 잘못된 강의를 자신 있게 걸고 표는 옳은 것을 담고 있다.
    (--check 가 세 상수가 표와 같은지 본다.)
    """
    doc = load(MAP)
    sc = doc.get('sec', {})
    T = tables(doc)
    src = os.path.join(ROOT, 'report.html')
    s = io.open(src, encoding='utf-8').read()
    prev = None
    for name, note in CONSTS:
        line = ('/* %s — tools/lec_link.py --emit 가 concept-lecture-dt.json 에서 만든다.\n'
                '   %s\n'
                '   ⚠ 손으로 고치지 않는다. 고치려면 표를 고치고 다시 내보낸다. */\n'
                'const %s=%s;\n') % (name, note, name, const_body(T[name]))
        pat = const_pat(name)
        if pat.search(s):
            s = pat.sub(lambda mm: line, s, count=1)
        else:
            # 처음 내보내는 상수는 앞 상수 바로 뒤에 둔다(없으면 segRankSec 앞).
            mm = const_pat(prev).search(s) if prev else None
            at = mm.end() if mm else s.index('function segRankSec(')
            s = s[:at] + line + s[at:]
        prev = name
    io.open(src, 'w', encoding='utf-8').write(s)
    anchored = sum(1 for k in list(T['LECMAP']) + list(T['LECUNIT']) if sc.get(k))
    print('report.html 에 LECUNIT %d · LECMAP %d · LECNOTE %d 를 썼다 (절 anchor 붙은 주소 %d).'
          % (len(T['LECUNIT']), len(T['LECMAP']), len(T['LECNOTE']), anchored))
    return 0


def chunks(per=45):
    """아직 안 이어진 오개념을 **집필용 조각**으로 끊어 `tools/_lecwip/` 에 놓는다.

    조각 하나에 무엇이 들어가나
        mis      오개념 이름(회차 자료 items[].mis 의 값 그대로)
        n        그 오개념이 걸린 문항 수 — 많이 걸린 것부터 앞에 온다
        units    어느 과목/단원에 나오는가(같은 이름이 두 단원에 걸치면 byUnit 으로 갈린다)
        ex       그 오개념이 붙은 문항의 문장·해설 두 개까지 — **이것이 판단 근거다**
        guess    이름만 보고 짐작한 강의. **믿으라고 주는 것이 아니라 의심하라고 준다.**
        pick     집필자가 채운다. 맞는 강의가 없으면 빈 글자열로 두고 why 에 적는다
        why      왜 그 강의인가 / 왜 없는가
        sec      그 강의의 어느 절인가 — "03" 또는 확인 문제만 근거면 "q". --secs 가
                 why 에서 초안을 적고, 사람이 고친다. byUnit 항목은 단원마다 하나인 사전.
        note     강의가 일부만 맞으면 무엇이 모자란지 한 줄(40자 이하, 예: 「‘고장액’이라는
                 말은 강의에 없음」). 다 맞으면 비워 둔다. 모양은 sec 와 같다.

    ⚠ `guess` 를 그대로 두는 것이 가장 흔한 실패다. 이름이 닮았다고 내용이
      같지는 않다 — 「결합 차수」가 그랬다. exam 의 lec-020 은 결합 차수를
      「공유한 전자쌍 수」로만 정의하고 결합성/반결합성이라는 말이 파일 전체에
      없는데, DT 문항은 분자 오비탈 판 결합 차수를 묻고 있었다. 020 을 켜 줘도
      학생의 오류는 안 고쳐진다(맞는 곳은 lec-027 이었다).

        python3 tools/lec_link.py --chunks [개수]
    """
    doc = load(MAP)
    mp, bu = doc.get('map', {}), doc.get('byUnit', {})
    done = set(mp) | {k.split(SEP, 1)[1] for k in bu if SEP in k and not is_scoped(k)} | set(doc.get('unmapped', {}))
    n, unit = rounds()
    # 문항에 붙은 문장·해설을 오개념별로 두 개까지 모은다
    ex = collections.defaultdict(list)
    for f in round_files():
        for it in ((load(f).get('jeongsi') or {}).get('items') or []):
            m = str(it.get('mis') or '').strip()
            if not m or len(ex[m]) >= 2:
                continue
            ex[m].append({'s': it.get('s') or '', 'w': it.get('w') or ''})
    todo = [m for m in sorted(n, key=lambda x: (-n[x], x)) if m not in done]
    if not todo:
        print('이을 것이 남아 있지 않다.')
        return 0
    lec = doc['lectures']
    titles = {d['title']: d['file'] for d in lec.values()}
    def guess(m):
        """이름이 가장 많이 겹치는 강의. 어디까지나 **의심할 출발점**이다."""
        best, hi = '', 0
        key = re.sub(r'[\s·,]+', '', m)
        for t, f in titles.items():
            tt = re.sub(r'[\s·,]+', '', t)
            share = len({tt[i:i + 2] for i in range(len(tt) - 1)}
                        & {key[i:i + 2] for i in range(len(key) - 1)})
            if share > hi:
                best, hi = f, share
        return best if hi >= 2 else ''
    os.makedirs(WIP, exist_ok=True)
    made = []
    for i in range(0, len(todo), per):
        part = todo[i:i + per]
        key = 'D%02d' % (i // per + 1)
        body = {}
        for m in part:
            body[m] = {'n': n[m], 'units': sorted(unit[m]), 'ex': ex.get(m, []),
                       'guess': guess(m), 'pick': '', 'why': '', 'sec': '', 'note': ''}
        io.open(os.path.join(WIP, key + '.json'), 'w', encoding='utf-8').write(
            json.dumps(body, ensure_ascii=False, indent=1) + '\n')
        made.append(key)
    io.open(os.path.join(WIP, 'lectures.txt'), 'w', encoding='utf-8').write(
        ''.join('%s\t%s\n' % (d['file'], d['title']) for d in lec.values()))
    print('조각 %d개 · 아직 안 이어진 오개념 %d종 (%s)'
          % (len(made), len(todo), WIP))
    return 0


def main():
    check = '--check' in sys.argv
    if '--sync' in sys.argv:
        return sync()
    if '--secs' in sys.argv:
        return secs()
    if '--absorb' in sys.argv:
        return absorb()
    if '--emit' in sys.argv:
        return emit()
    if '--chunks' in sys.argv:
        i = sys.argv.index('--chunks')
        per = int(sys.argv[i + 1]) if len(sys.argv) > i + 1 and sys.argv[i + 1].isdigit() else 45
        return chunks(per)
    doc = load(MAP)
    lec, mp, un = doc['lectures'], doc.get('map', {}), doc.get('unmapped', {})
    bu = doc.get('byUnit', {})
    bu_names = {k.split(SEP, 1)[1] for k in bu if SEP in k and not is_scoped(k)}
    n, unit = rounds()
    ns = rounds_scoped()
    nQ = sum(n.values()) + sum(ns.values())

    ghost = sorted({v for v in mp.values() if v not in lec}
                   | {v for v in bu.values() if v and v not in lec})
    missing = sorted(t for t in n if t not in mp and t not in un and t not in bu_names)
    stale = sorted(t for t in list(mp) + list(un) if t not in n and not is_scoped(t))
    straddle = sorted(bu_names & set(mp))
    # SCOPED 과목: 회차 파일의 «과목/단원|이름» 키가 byUnit·unmapped 중 한 곳에 있는가(이름으로 대신하지 않는다).
    missing_s = sorted(k for k in ns if k not in bu and k not in un)
    stale_s = sorted(k for k in list(bu) + list(un) if is_scoped(k) and k not in ns)
    thin = []
    for t in sorted(bu_names):
        want = set(unit[t])
        have = {k.split(SEP, 1)[0] for k in bu if k.split(SEP, 1)[1] == t}
        gap = sorted(want - have)
        if gap:
            thin.append((t, gap))

    covQ = sum(n[t] for t in n if t in mp or t in bu_names) + sum(ns[k] for k in ns if k in bu)
    covT = sum(1 for t in n if t in mp or t in bu_names) + sum(1 for k in ns if k in bu)
    nT = len(n) + len(ns)
    print('오개념 %d종 · 문항 %d개 · 개념강의 %d편' % (nT, nQ, len(lec)))
    print('이어진 오개념 %d종(%d%%) · 이어진 문항 %d개(%d%%)'
          % (covT, round(100 * covT / max(1, nT)),
             covQ, round(100 * covQ / max(1, nQ))))
    if un:
        print('못 이은 오개념 %d종(문항 %d개) — 까닭이 적혀 있다'
              % (len(un), sum(ns.get(t, 0) if is_scoped(t) else n.get(t, 0) for t in un)))
    for c in sorted(SCOPED):
        ks = [k for k in ns if k.startswith(c + '/')]
        if ks:
            print('  그 가운데 %s(과목 키): 개념 %d종 · 이은 %d · 강의 없음 %d'
                  % (c, len(ks), sum(1 for k in ks if k in bu), sum(1 for k in ks if k in un)))

    # ── 절(anchor) 표 ──
    sc = doc.get('sec', {})
    sec_key = sorted(k for k in sc if k not in mp and k not in bu)
    sec_val = sorted(k for k, x in sc.items() if not re.match(r'^(\d\d|q)$', str(x)))
    sec_ghost = []
    exam_here = os.path.isdir(EXAM)
    if exam_here:
        cache = {}
        for k, x in sorted(sc.items()):
            if k in sec_key or k in sec_val:
                continue
            nn = bu.get(k) if k in bu else mp.get(k)
            f = os.path.join(EXAM, (lec.get(nn) or {}).get('file') or '_')
            if f not in cache:
                cache[f] = io.open(f, encoding='utf-8').read() if os.path.isfile(f) else ''
            want = 'id="q"' if x == 'q' else 'id="s%s"' % x
            if want not in cache[f]:
                sec_ghost.append('%s → %s#%s' % (k, nn, x))

    # ── 확인 문제 자리의 근거 글자(qref) ──
    qr = doc.get('qref') if isinstance(doc.get('qref'), dict) else {}
    q_sites = {k for k, x in sc.items() if x == 'q'}
    qr_none = sorted(q_sites - set(qr))
    qr_extra = sorted(set(qr) - q_sites)
    qr_len = sorted(k for k, x in qr.items()
                    if not isinstance(x, str) or not QREF_MIN <= len(squeeze(x)) <= QREF_MAX)
    qr_gone = []
    if exam_here:
        for k in sorted(q_sites & set(qr)):
            nn = bu.get(k) if k in bu else mp.get(k)
            f = os.path.join(EXAM, (lec.get(nn) or {}).get('file') or '_')
            if k not in qr_len and cache.get(f) and squeeze(qr[k]) not in quiz_text(cache[f]):
                qr_gone.append('%s → %s#q «%s»' % (k, nn, qr[k]))

    names = set(mp) | bu_names | {k for k in bu if is_scoped(k)}
    sec_names = {k.split(SEP, 1)[1] if SEP in k and not is_scoped(k) else k for k in sc}
    print('절까지 이어진 오개념 %d종(%d 중) · 자리 %d(map·byUnit %d 중; 본문 절 %d · 확인 문제 %d)%s'
          % (len(sec_names & names), len(names), len(sc), len(mp) + len(bu),
             sum(1 for x in sc.values() if x != 'q'), sum(1 for x in sc.values() if x == 'q'),
             '' if exam_here else ' — exam 저장소가 없어 anchor 는 형식만 봤다'))

    print('확인 문제 근거 글자 %d자리 가운데 %d자리에 적혀 있다%s'
          % (len(q_sites), len(q_sites & set(qr)),
             ' — 그 글자가 확인 문제 안에 아직 있는지도 봤다' if exam_here
             else ' — exam 저장소가 없어 글자가 남아 있는지는 못 봤다'))

    # ── 부분 적합 한 줄(note) 표 ──
    raw_nt = doc.get('note', {})
    nt = notes_of(doc)
    nt_type = not isinstance(raw_nt, dict)
    nt_key = sorted(k for k in nt if k not in mp and k not in bu)
    nt_val = sorted(k for k, x in nt.items()
                    if not isinstance(x, str) or not x.strip() or len(x) > NOTE_MAX)
    print('부분 적합 표시 %d자리(한 줄 %d자 이하)' % (len(nt), NOTE_MAX))
    # 이어진 이름이 unmapped 에도 남아 있으면 lecture-gap 이 «강의 없음» 이라고 거짓말한다.
    both = sorted(((set(mp) | bu_names) & set(un)) | {k for k in bu if is_scoped(k) and k in un})
    # report.html 의 세 상수가 표와 같은가(손으로 고쳤거나 --emit 을 잊었으면 갈린다).
    drift = []
    src = os.path.join(ROOT, 'report.html')
    if os.path.isfile(src):
        s = io.open(src, encoding='utf-8').read()
        for name, want in sorted(tables(doc).items()):
            mm = re.search(r'\nconst %s=(\{[^\n]*\});\n' % name, s)
            if not mm or json.loads(mm.group(1)) != want:
                drift.append(name)

    bad = False
    if nt_type:
        bad = True
        print('\nnote 칸이 표(사전)가 아니다 — 옛 꼴이면 --absorb 가 설명 글을 about 으로 옮긴다')
    if nt_key:
        bad = True
        print('\nnote 표의 키가 map·byUnit 에 없다 %d: %s' % (len(nt_key), ', '.join(nt_key[:8])))
    if nt_val:
        bad = True
        print('\nnote 가 비었거나 %d자를 넘는다 %d: %s'
              % (NOTE_MAX, len(nt_val), ', '.join('%s=%r' % (k, nt[k]) for k in nt_val[:8])))
    if both:
        bad = True
        print('\n이어졌는데 unmapped 에도 남은 이름 %d: %s' % (len(both), ', '.join(both[:8])))
    if drift:
        bad = True
        print('\nreport.html 의 %s 가 표와 다르다 — python3 tools/lec_link.py --emit' % '·'.join(drift))
    if sec_key:
        bad = True
        print('\nsec 표의 키가 map·byUnit 에 없다 %d: %s' % (len(sec_key), ', '.join(sec_key[:8])))
    if sec_val:
        bad = True
        print('\nsec 값이 두 자리 숫자도 "q" 도 아니다 %d: %s'
              % (len(sec_val), ', '.join('%s=%r' % (k, sc[k]) for k in sec_val[:8])))
    if sec_ghost:
        bad = True
        print('\nexam 강의 파일에 그 절 anchor 가 없다 %d: %s' % (len(sec_ghost), ', '.join(sec_ghost[:8])))
    if qr_none:
        bad = True
        print('\n확인 문제(#q)로 잇는데 근거 글자(qref)가 없다 %d: %s' % (len(qr_none), ', '.join(qr_none[:8])))
    if qr_extra:
        bad = True
        print('\nqref 표의 키가 확인 문제 자리가 아니다 %d: %s' % (len(qr_extra), ', '.join(qr_extra[:8])))
    if qr_len:
        bad = True
        print('\nqref 가 너무 짧거나 길다(%d~%d자) %d: %s'
              % (QREF_MIN, QREF_MAX, len(qr_len), ', '.join('%s=%r' % (k, qr[k]) for k in qr_len[:8])))
    if qr_gone:
        bad = True
        print('\n**근거 글자가 확인 문제에서 사라졌다** %d: %s' % (len(qr_gone), ', '.join(qr_gone[:8])))
        print('  → 그 강의의 확인 문제가 다시 뽑힌 것이다. 같은 개념의 문항이 남았으면 qref 를 고치고, 없으면 자리를 옮긴다.')
    if ghost:
        bad = True
        print('\n없는 강의로 보내는 자리 %d: %s' % (len(ghost), ', '.join(ghost[:10])))
    if missing:
        bad = True
        print('\nmap·byUnit·unmapped 어디에도 없는 오개념 %d종 (문항 %d개):'
              % (len(missing), sum(n[t] for t in missing)))
        for t in missing[:20]:
            print('  %-30s %d문항' % (t, n[t]))
    if straddle:
        bad = True
        print('\n한 이름이 map 과 byUnit 에 둘 다 있다 %d종: %s'
              % (len(straddle), ', '.join(straddle[:10])))
    if thin:
        bad = True
        print('\nbyUnit 이 단원을 다 안 적은 이름 %d종:' % len(thin))
        for t, g in thin[:10]:
            print('  %-20s 빠진 단원: %s' % (t, ', '.join(g[:6])))
    if missing_s:
        bad = True
        print('\n과목 키(%s)가 byUnit·unmapped 어디에도 없다 %d종 (문항 %d개):'
              % ('·'.join(sorted(SCOPED)), len(missing_s), sum(ns[k] for k in missing_s)))
        for k in missing_s[:20]:
            print('  %-36s %d문항' % (k, ns[k]))
    if stale:
        print('\n회차 자료에 없는 오개념이 표에 남아 있다 %d종: %s'
              % (len(stale), ', '.join(stale[:8])))
    if stale_s:
        bad = True
        print('\n회차 자료에 없는 과목 키가 표에 남아 있다 %d: %s'
              % (len(stale_s), ', '.join(stale_s[:8])))

    if '--seal' in sys.argv:
        io.open(SEAL, 'w', encoding='utf-8').write(json.dumps(
            {'설명': '이어진 문항·오개념 수. 이 수는 **늘기만 한다** — 줄면 빨간불이다. '
                    '회차 문항 자체가 줄어 함께 준 것이면 까닭을 커밋에 적고 --seal 로 다시 적는다.',
             '바닥': {'문항': covQ, '오개념': covT}},
            ensure_ascii=False, indent=1, sort_keys=True) + '\n')
        print('\n지금 값을 tools/lec_link.json 에 바닥으로 적었다.')
        return 0
    # 바닥 파일이 없으면 «줄었나» 를 못 본다. 없는 것을 조용히 넘기면 검사가 있는 줄 안다(2026-12-22 까지 그랬다).
    if not os.path.exists(SEAL):
        bad = True
        print('\n바닥 파일이 없다(%s) — python3 tools/lec_link.py --seal 로 적는다' % os.path.basename(SEAL))
    else:
        was = load(SEAL).get('바닥', {})
        for name, now in (('문항', covQ), ('오개념', covT)):
            if now < was.get(name, 0):
                bad = True
                print('\n**줄었다** — 이어진 %s %d → %d' % (name, was[name], now))
        if covQ > was.get('문항', 0):
            print('\n늘었다 — 이어진 문항 %d → %d. --seal 로 새 바닥을 적는다.'
                  % (was['문항'], covQ))
    if bad:
        return 1 if check else 0
    print('\n끊긴 데 없다.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
