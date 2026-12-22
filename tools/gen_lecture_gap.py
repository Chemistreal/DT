#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""문제로는 나오는데 **가르치는 강의가 없는** 주제를 모은다.

왜 이것을 따로 내는가
---------------------
`tools/lec_link.py` 가 오개념 792종을 125강에 이었다. 718종은 이었고
74종은 못 이었는데, 그 74종은 «아무도 안 봤다» 가 아니다 — 하나하나
125강을 훑고 «이 주제를 가르치는 대목이 본문에 없다» 를 확인한 것이고,
까닭이 `concept-lecture-dt.json` 의 unmapped 에 적혀 있다.

그러면 그 74종은 **실패 목록이 아니라 커리큘럼 구멍 목록**이다.
학생이 여기서 틀리면 성적표는 「이 개념이 약하다」까지는 말하지만
**보낼 강의가 없다.** 약점을 고치라고 만든 물건이 고칠 길을 못 주는 자리다.

그래서 「못 이은 것」이 아니라 「문항 몇 개가 갈 곳이 없나」로 세어서 낸다.

    python3 tools/gen_lecture_gap.py            # 세기만
    python3 tools/gen_lecture_gap.py --write    # lecture-gap.html 을 쓴다
    python3 tools/gen_lecture_gap.py --check    # 화면이 자료와 맞는지

강의 문이 열렸나 (2026-12-22 · 개선 분석 8)
-------------------------------------------
구멍이 0 이 된 뒤에 남은 물음은 «이어 둔 문을 실제로 누르나» 다. 성적표가 문을
누를 때마다 서버(apps-script.gs lecOpen_ · 「_강의열람」)에 **과목 · 개념 · 강의 ·
절**만 보내고, 이 화면이 아래쪽에서 그 횟수를 서버에 물어(?action=lecopens)
최근 30일 표와 «한 번도 안 열린 강의» 를 보여 준다. 누가 눌렀는지는 서버에도 없다.
이 화면은 **문이 달린 강의 목록**(번호 · 제목 · 그 강의로 가는 개념 수)만 미리 싣는다.
"""

from __future__ import annotations

import glob
import html
import io
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import theme  # noqa: E402  — 생성기가 옷을 직접 입힌다(아래 까닭)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'concept-lecture-dt.json')
OUT = os.path.join(ROOT, 'lecture-gap.html')


FOOT = ('<footer>이 화면은 <code>tools/gen_lecture_gap.py</code> 가 '
        '<code>concept-lecture-dt.json</code> 의 unmapped 와 '
        '<code>appdata/round_*.json</code> 에서 만든다. 손으로 고치지 마라. '
        '«강의 문이 열렸나» 의 횟수만 열 때마다 서버에서 받는다.'
        '</footer></body></html>')


def esc(s):
    return html.escape(str(s), quote=True)


# 서버(Apps Script 웹앱) — 다른 화면과 같은 주소다. 바뀌면 tests/run.js 의 장면이 먼저 안다.
EXEC = ('https://script.google.com/macros/s/'
        'AKfycbzvFaPXgEgCBQ8HowtP8tPTtdiIVFtmZSUf0KFXUOVOh3ektrFMkz4KSR4I52LDBzB8rw/exec')
COURSE = {'ch1': '화학Ⅰ', 'ch1s': '화학Ⅰ 심화', 'ch2': '화학Ⅱ', 'ch2n': '화학Ⅱ 2022', 'gc': '일반화학'}


def doors():
    """문이 달린 강의 — {번호: [제목, 그 강의로 가는 개념(문) 수]}.

    이름 키(map)와 «과목/단원|이름» 키(byUnit)를 모두 문으로 센다. 성적표는 둘 가운데
    하나로 문을 단다(report.html lecFor)."""
    d = json.load(io.open(SRC, encoding='utf-8'))
    lec = d.get('lectures') or {}
    n = {}
    for tab in ('map', 'byUnit'):
        for _k, no in (d.get(tab) or {}).items():
            n[no] = n.get(no, 0) + 1
    return {no: [(lec.get(no) or {}).get('title') or '', n[no]] for no in sorted(n)}


# 과목 안에서만 찾는 과목(tools/lec_link.py SCOPED). unmapped 키가 이름이 아니라 «과목/단원|이름» 이다 —
# 그 과목 문항은 그 키로만 세고, 이름 키 주제에는 섞지 않는다(심화 이름 18개가 화학Ⅰ 과 같다).
# 화학Ⅱ(2022 개정 · ch2n)는 옛 화학Ⅱ 와 이름이 같은 개념이 많아 같은 길로 잇는다(설계 8단계 2026-12-21).
SCOPED = {'ch1s': '화학Ⅰ 심화', 'ch2n': '화학Ⅱ 2022'}
# 강의 표를 아직 안 이은 과목(tools/lec_link.py NOT_YET) — 설계 8단계 전까지 세지 않는다. 지금은 없다.
NOT_YET = set()


def collect():
    un = json.load(io.open(SRC, encoding='utf-8'))['unmapped']
    cnt = {}
    where = {}
    for f in sorted(glob.glob(os.path.join(ROOT, 'appdata', 'round_*.json'))):
        r = json.load(io.open(f, encoding='utf-8'))
        course = r.get('course', '')
        if course in NOT_YET:
            continue
        rid = '%s %s회' % (course, r.get('round', ''))
        for it in (r.get('jeongsi') or {}).get('items') or []:
            m = it.get('mis')
            if not m:
                continue
            if course in SCOPED:
                m = '%s/%s|%s' % (course, it.get('u') or '', m)
            cnt[m] = cnt.get(m, 0) + 1
            where.setdefault(m, set()).add(rid)

    def topic(k):
        c = k.split('/', 1)[0]
        if '|' in k and c in SCOPED:
            return '%s (%s)' % (k.split('|', 1)[1], SCOPED[c])
        return k
    rows = [{'topic': topic(k), 'n': cnt.get(k, 0), 'why': v,
             'rounds': sorted(where.get(k, []))}
            for k, v in un.items()]
    rows.sort(key=lambda r: (-r['n'], r['topic']))
    return rows


CSS = """
:root{--bg:#F7F6F2;--ink:#1f1d1a;--ink-2:#57534c;--muted:#767066;
      --navy:#1F4E5F;--rust:#B5563F;--line:#E4E0D6;--mono:ui-monospace,Menlo,monospace}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);
     font-family:-apple-system,"Noto Sans KR",sans-serif;line-height:1.65}
header{background:linear-gradient(180deg,#1F4E5F,#163844);color:#fff;
       padding:26px 16px;text-align:center}
header .logo{font-size:12px;letter-spacing:.2em;opacity:.82;font-weight:600}
header h1{margin:7px 0 4px;font-size:23px}
header .sub{font-size:12.5px;opacity:.88}
.wrap{max-width:940px;margin:0 auto;padding:16px}
.back{display:inline-block;margin:12px 0 2px;font-size:12.5px;color:var(--navy);
      text-decoration:none;border-bottom:1px dotted var(--rust)}
.lead{background:#fff;border:1px solid var(--line);border-left:3px solid var(--rust);
      border-radius:9px;padding:13px 16px;font-size:13px;color:var(--ink-2);margin:12px 0 16px}
.lead b{color:var(--ink)}
.sum{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:16px}
.sum .c{background:#fff;border:1px solid var(--line);border-radius:10px;
        padding:9px 14px;font-size:12.5px;color:var(--ink-2)}
.sum .c b{display:block;font-size:19px;color:var(--navy);
          font-family:var(--mono);line-height:1.3}
table{width:100%;border-collapse:collapse;background:#fff;
      border:1px solid var(--line);border-radius:10px;overflow:hidden}
th{background:#EFEDE6;font-size:11.5px;color:var(--muted);text-align:left;
   padding:8px 12px;font-weight:700;letter-spacing:.03em}
td{border-top:1px solid #F0EDE4;padding:10px 12px;font-size:12.5px;
   color:var(--ink-2);vertical-align:top}
td.n{font-family:var(--mono);text-align:right;width:58px;color:var(--rust);
     font-weight:700;font-variant-numeric:tabular-nums}
td.t{width:190px;color:var(--ink);font-weight:700}
td.r{width:150px;font-size:11.5px;color:var(--muted)}
.scroll{overflow-x:auto}
footer{max-width:940px;margin:0 auto;padding:10px 16px 34px;
       font-size:11.5px;color:var(--muted)}
.lo{margin-top:26px;padding-top:18px;border-top:1px solid var(--line)}
.lo h2{margin:0 0 4px;font-size:18px;color:var(--navy)}
.lo h2 span{font-size:12px;color:var(--muted);font-weight:600;margin-left:6px}
.lo .why{font-size:12.5px;color:var(--ink-2);margin:0 0 12px}
.lo .msg{background:#fff;border:1px solid var(--line);border-radius:9px;padding:11px 14px;
         font-size:12.5px;color:var(--ink-2);margin-bottom:12px}
.lo .msg.bad{border-left:3px solid var(--rust)}
.lo button{font:inherit;font-size:12.5px;min-height:44px;padding:8px 14px;border-radius:9px;
           border:1px solid var(--navy);background:#fff;color:var(--navy);cursor:pointer;margin:0 8px 8px 0}
.lo td.l{color:var(--ink);font-weight:700}
.lo td.l small,.lo td.m small{display:block;font-weight:400;color:var(--muted);font-size:11.5px}
.lo .d{width:92px;font-size:11.5px;color:var(--muted);white-space:nowrap}
.lo details{background:#fff;border:1px solid var(--line);border-radius:10px;padding:4px 14px;margin-top:14px}
.lo summary{cursor:pointer;font-size:13px;font-weight:700;color:var(--ink);padding:9px 0;min-height:44px}
.lo ul{margin:0 0 12px;padding-left:18px;font-size:12.5px;color:var(--ink-2);columns:2;column-gap:28px}
.lo li small{color:var(--muted)}
@media(max-width:700px){.lo ul{columns:1}.lo .d{display:none}}
@media(max-width:700px){td.t{width:auto}td.r{display:none}}
"""


OPEN_JS = r"""
(function(){
var EXEC=%(exec)s, LEC=%(lec)s, CN=%(cn)s, DAYS=30;
var $=function(id){ return document.getElementById(id); };
function esc(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
/* 관리 열쇠 — 다른 선생님 화면과 같은 자리(dt_admtok). 서버에 열쇠를 안 정했으면 없이도 읽힌다. */
function tok(){ try{ return (localStorage.getItem('dt_admtok')||'').trim(); }catch(e){ return ''; } }
function msg(t, bad, btn){ var m=$('lo-msg'); m.className='msg'+(bad?' bad':''); m.innerHTML=esc(t)+(btn||''); m.hidden=false; }
function secName(s){ return s==='q' ? '확인 문제' : (/^s\d\d$/.test(s) ? '§'+s.slice(1) : ''); }
function lecName(no){ return (LEC[no]&&LEC[no][0]) || '(지금 표에 없는 강의)'; }
function show(j){
  if(j && j.needToken){
    msg('이 표는 관리 열쇠가 있어야 보입니다.', true, ' <button type="button" id="lo-key">관리 열쇠 넣기</button>');
    $('lo-key').addEventListener('click', function(){
      var v=prompt('관리 열쇠를 넣어 주세요.\n(Apps Script › 프로젝트 설정 › 스크립트 속성 DT_ADMIN_KEY 의 값 · 이 기기에 기억합니다)');
      if(v==null || !String(v).trim()) return;
      try{ localStorage.setItem('dt_admtok', String(v).trim()); }catch(e){}
      load();
    });
    return;
  }
  if(!j || j.ok!==true || !Array.isArray(j.rows) || !Array.isArray(j.opened)){
    msg('서버가 아직 이 표를 주지 않습니다. 서버가 새 판으로 바뀌기 전이거나 잠시 답이 없는 것입니다.', true,
        ' <button type="button" id="lo-again">다시 불러오기</button>');
    $('lo-again').addEventListener('click', load); return;
  }
  var all=Object.keys(LEC).sort(), seen={}; j.opened.forEach(function(o){ if(o && o.n>0) seen[o.lec]=1; });
  var never=all.filter(function(no){ return !seen[no]; });
  var lec30={}; j.rows.forEach(function(r){ lec30[r.lec]=1; });
  $('lo-sum').innerHTML='<div class="c">최근 '+DAYS+'일 열린 횟수<b>'+j.total+'번</b></div>'
    +'<div class="c">그동안 열린 강의<b>'+Object.keys(lec30).length+'편</b></div>'
    +'<div class="c">한 번도 안 열린 강의<b>'+never.length+'편</b>문이 달린 '+all.length+'편 가운데</div>';
  $('lo-sum').hidden=false;
  if(!j.from){ msg('아직 한 번도 세지 않았습니다. 성적표에서 «▶ 개념 강의 보기» 를 누르면 그때부터 여기에 줄이 섭니다.'); }
  else if(!j.rows.length){ msg('최근 '+DAYS+'일에는 열린 강의 문이 없습니다. (세기 시작한 날 '+esc(j.from)+' · 그 뒤 모두 '+j.all+'번)'); }
  else { msg('세기 시작한 날 '+esc(j.from)+' · 그 뒤 모두 '+j.all+'번. 많이 열린 문이 위에 있습니다.'); }
  var tb=$('lo-body'); tb.innerHTML=j.rows.map(function(r){
    var sec=secName(r.sec);
    return '<tr><td class="n">'+r.n+'</td><td class="l">'+esc(r.lec)+'강 '+esc(lecName(r.lec))+(sec?'<small>'+esc(sec)+'</small>':'')+'</td>'
      +'<td class="m">'+esc(r.mis)+'<small>'+esc(CN[r.course]||r.course)+'</small></td><td class="d">'+esc(r.last||'')+'</td></tr>';
  }).join('');
  $('lo-tbl').hidden=!j.rows.length;
  $('lo-never-n').textContent=never.length;
  $('lo-never-l').innerHTML=never.map(function(no){ return '<li>'+esc(no)+'강 '+esc(lecName(no))+' <small>· 이 강의로 가는 개념 '+LEC[no][1]+'개</small></li>'; }).join('');
  $('lo-never').hidden=!never.length;
}
function load(){
  msg('불러오는 중입니다…');
  var t=tok();
  fetch(EXEC+'?action=lecopens&days='+DAYS+(t?'&token='+encodeURIComponent(t):'')+'&t='+Date.now(), {cache:'no-store'})
    .then(function(r){ return r.json(); }).then(show)
    .catch(function(){ msg('지금 서버에서 받지 못했습니다. 주소나 자료에는 문제가 없습니다.', true, ' <button type="button" id="lo-again">다시 불러오기</button>');
      $('lo-again').addEventListener('click', load); });
}
load();
})();
"""


def open_block():
    """«강의 문이 열렸나» — 횟수는 서버가 주고, 여기는 틀과 문이 달린 강의 목록만 싣는다."""
    lec = doors()
    js = OPEN_JS % {'exec': json.dumps(EXEC),
                    'lec': json.dumps(lec, ensure_ascii=False, separators=(',', ':')),
                    'cn': json.dumps(COURSE, ensure_ascii=False, separators=(',', ':'))}
    return ('<section class="lo" id="lecopen" aria-labelledby="lo-h">'
            '<h2 id="lo-h">강의 문이 열렸나<span>최근 30일</span></h2>'
            '<p class="why">성적표의 «▶ 개념 강의 보기» 를 누른 횟수다. <b>누가 눌렀는지는 남기지 않는다</b> — '
            '문마다 횟수만 센다. 선생님 화면 · 미리보기 · 시험용 기록에서 누른 것은 세지 않는다.</p>'
            '<div class="sum" id="lo-sum" hidden></div>'
            '<div class="msg" id="lo-msg" role="status" aria-live="polite">불러오는 중입니다…</div>'
            '<div class="scroll"><table id="lo-tbl" hidden>'
            '<thead><tr><th scope="col">횟수</th><th scope="col">강의</th><th scope="col">개념</th>'
            '<th scope="col" class="d">마지막 날</th></tr></thead>'
            '<tbody id="lo-body"></tbody></table></div>'
            '<details id="lo-never" hidden><summary>한 번도 안 열린 강의 <span id="lo-never-n">0</span>편 '
            '— 문이 달린 %d편 가운데</summary><ul id="lo-never-l"></ul></details>'
            '</section>\n<script>%s</script>' % (len(lec), js))


def build(rows):
    tot = sum(r['n'] for r in rows)
    # 강의 수는 표의 lectures 칸(exam 에서 --sync 로 베낀 목록)이 말한다.
    # 125 를 박아 두었더니 126강이 생긴 뒤에도 「125강에 없는 것」이라 적었다.
    nlec = len(json.load(io.open(SRC, encoding='utf-8')).get('lectures') or {})
    hit = [r for r in rows if r['n']]
    p = ['<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8">',
         '<meta name="viewport" content="width=device-width, initial-scale=1, '
         'maximum-scale=5">',
         '<meta name="robots" content="noindex,nofollow">',
         '<title>강의가 없는 주제 · 다원 화학</title>',
         '<style>%s</style></head><body>' % CSS,
         '<header><div class="logo">DAWON</div><h1>강의가 없는 주제</h1>'
         '<div class="sub">문제로는 나오는데, 보낼 강의가 %d강에 없는 것</div>' % nlec +
         '</header>',
         '<div class="wrap">',
         '<a class="back" href="index.html">← 처음으로</a>']

    p.append('<div class="sum">')
    p.append('<div class="c">주제<b>%d개</b></div>' % len(rows))
    p.append('<div class="c">걸린 문항<b>%d개</b></div>' % tot)
    if hit:
        p.append('<div class="c">가장 큰 구멍<b>%s</b>%d문항</div>'
                 % (esc(hit[0]['topic']), hit[0]['n']))
    p.append('</div>')

    if not rows:
        # 2026-12-22 에 처음으로 0 이 됐다. 빈 표만 남으면 고장으로 읽힌다.
        p.append('<div class="lead"><b>지금은 없다.</b> DT 에 나오는 개념이 모두 강의 한 편에 '
                 '이어져 있다. 새 회차에 강의 없는 개념이 들어오면 여기에 다시 줄이 선다.</div>')
        p.append(open_block() + '</div>')
        p.append(FOOT)
        return '\n'.join(p) + '\n'

    p.append('<div class="lead">'
             '<b>이건 「못 이었다」가 아니라 「가르치는 데가 없다」다.</b> '
             '주제마다 강의 본문을 실제로 훑고 확인한 것이고, 아래 「까닭」이 '
             '무엇을 찾아봤는지 적고 있다.<br><br>'
             '학생이 여기서 틀리면 성적표는 <b>「이 개념이 약하다」까지는 말하지만 '
             '보낼 강의가 없다.</b> 약점을 고치라고 만든 물건이 고칠 길을 못 주는 '
             '자리라, 강의를 새로 만들 곳을 고르실 때 <b>문항 수가 많은 위쪽부터</b> '
             '보시면 된다.</div>')

    p.append('<div class="scroll"><table>')
    p.append('<tr><th scope="col">문항</th><th scope="col">주제</th>'
             '<th scope="col">나오는 회차</th>'
             '<th scope="col">왜 이을 강의가 없나</th></tr>')
    for r in rows:
        p.append('<tr><td class="n">%s</td><td class="t">%s</td>'
                 '<td class="r">%s</td><td>%s</td></tr>'
                 % (r['n'] or '·', esc(r['topic']),
                    esc(', '.join(r['rounds'])) or '·', esc(r['why'])))
    p.append('</table></div>')
    p.append(open_block() + '</div>')
    p.append(FOOT)
    return '\n'.join(p) + '\n'


def themed(page):
    """옷을 여기서 입힌다.

    ⚠ 이걸 안 하면 생성기와 `theme.py` 가 서로 다툰다. 한쪽이 쓰면 다른
      쪽이 「어긋났다」고 빨간불을 켜고, 그쪽이 쓰면 이번엔 이쪽이 켠다 —
      마지막에 돌린 쪽만 통과하고 판은 영영 빨갛다.
      2026-09-09 에 실제로 그랬다(exam 의 gen_review_notes.py 에서도
      같은 일이 있어 같은 방법으로 고쳤다). 옷의 주인은 theme.py 이므로,
      생성기가 theme 을 불러 입힌 것을 «맞는 것»으로 삼는다."""
    return theme.apply(page, theme.plan(os.path.basename(OUT), page)) or page


def main():
    check = '--check' in sys.argv
    write = '--write' in sys.argv
    rows = collect()
    tot = sum(r['n'] for r in rows)
    print('강의가 없는 주제 %d개 · 걸린 문항 %d개' % (len(rows), tot))
    for r in rows[:12]:
        print('  %4s  %s' % (r['n'] or '·', r['topic']))

    want = themed(build(rows))
    have = io.open(OUT, encoding='utf-8').read() if os.path.exists(OUT) else None
    if write:
        io.open(OUT, 'w', encoding='utf-8').write(want)
        print('\n%s 에 적었다 (%.1fKB)'
              % (os.path.basename(OUT), len(want.encode('utf-8')) / 1024))
        return 0
    if have is None:
        print('\nlecture-gap.html 이 없다 — --write 로 만든다.')
        return 1 if check else 0
    if have != want:
        print('\nFAIL lecture-gap.html 이 자료와 어긋난다 — --write 로 다시 만든다.')
        return 1 if check else 0
    print('\nPASS 화면이 자료와 맞는다.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
