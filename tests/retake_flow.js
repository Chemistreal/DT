/* ============================================================
   **재시: 찍어서 통과하지 못하고, 저장은 확인된 뒤에만 «저장됨»** (2026-12-10 점검 반영)
   ------------------------------------------------------------
   선생님 결정(2026-12-10)
     · 재시·게이트 문장을 고를 때 정답 O/X 를 반반으로 맞춘다 — «켜는 날» 이후 첫 응시분부터(BALANCE_FROM)
     · 게이트는 틀리면 정답을 바로 보여 주지 않고, 강의록을 다시 펴게 한 뒤 **다른 문장**으로 다시 묻는다
     · 같은 날 재시 횟수는 막지 않고, 걸린 시간·한쪽 답 비율을 저장 행에 적는다

   ① 엔진(브라우저 없이)
     · 반반 규칙을 끄면 예전과 글자까지 같다(이미 나간 재시지 대조가 안 깨진다)
     · 켜면 재시마다 |O − X| ≤ 2 이고, «전부 O» 로는 재시 6번 안에 통과하지 못한다(예전: 56개 회차 전부 11번 안에 통과)
     · 같은 입력이면 같은 재시 · 게이트 확인 문제의 O 가 반쯤 · 다시 묻기 문장은 확인 문제와 다르고 seen 에 안 들어간다
     · 간격 복습 개념을 넘기면 맞힌 개념 자리에 «복습» 문항으로 들어간다
   ② 학생 재시 화면(브라우저 · 시트는 흉내)
     · 서버가 HTML(오류 쪽)·ok:false 를 주거나 끊기면 «저장되었습니다» 가 아니다 · 답안은 기기에 남는다
     · 저장 중에는 «내 성적표 보기» 가 잠긴다 · 학생 재시는 src:'online' 과 응시정보(meta)를 싣는다
     · 다시 들어오면 게이트보다 먼저 «보내지 못한 재시 결과» — 보내면 그다음으로 이어진다
     · 게이트: 첫 오답에는 정답이 안 보이고 다른 문장이 나온다 · 두 번째 오답에 정답
     · 문장 은행을 못 받으면 내장본으로 넘어가지 않고 «다시 시도»
     · 재시 중 새로고침하면 «풀던 재시가 있습니다 · 이어서 풀기»

   실행:
       node tests/retake_flow.js                         # 엔진만(브라우저 없으면 ②는 건너뜀)
       NODE_PATH=tests/node_modules REQUIRE_BROWSER=1 node tests/retake_flow.js
   ============================================================ */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CE = require(path.join(ROOT, 'chemengine.js'));
const FORMS = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'forms_bank.json'), 'utf8'));
const RD = f => JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', f), 'utf8'));

let fail = 0;
const chk = (n, ok, extra) => { console.log((ok ? '  PASS  ' : '  FAIL  ') + n + (extra ? '  ' + extra : '')); if (!ok) fail++; };
const up = a => (String(a).toUpperCase() === 'O' ? 'O' : 'X');
const flip = a => (up(a) === 'O' ? 'X' : 'O');

/* index.html 과 같은 차례: 채점 → 진단 → 게이트(seen 을 먼저 씀) → 재시 */
function chain(rd, strat, opts, tries) {
  const items = rd.jeongsi.items, seen = {}, ws = {}, out = [];
  let g = CE.gradeAttempt(items.map(strat), items, rd.scoring);
  if (g.pass) return { passAt: 1, papers: out };
  let dx = CE.diagnose(g, FORMS);
  items.forEach(x => { seen[CE.norm(x.s)] = 1; });
  g.perItem.forEach((p, i) => { if (!p.ok) ws[CE.norm(items[i].s)] = 1; });
  for (let k = 0; k < tries; k++) {
    const gate = CE.buildGate(dx.wrongConcepts, FORMS, seen, opts);
    const rt = CE.buildRetake(k + 2, rd.retakeC, dx.wrongConcepts.map(w => w.c).filter(Boolean), FORMS, seen, ws,
      CE.lvlOn(rd.course, rd.round) ? items : false, opts);
    out.push({ gate, rt });
    const g2 = CE.gradeAttempt(rt.items.map(strat), rt.items, rd.scoring);
    if (g2.pass) return { passAt: k + 2, papers: out };
    dx = CE.diagnose(g2, FORMS);
    g2.perItem.forEach((p, i) => { if (!p.ok) ws[CE.norm(rt.items[i].s)] = 1; });
  }
  return { passAt: null, papers: out };
}

console.log('── ① 엔진 ──');
const SAMPLE = ['round_ch1_03.json', 'round_ch1_14.json', 'round_ch1s_02.json', 'round_ch2_05.json', 'round_ch2_17.json', 'round_gc_04.json', 'round_gc_09.json'];
{
  chk('balanceOn — 켜는 날(한국 시각) 0시부터', CE.balanceOn('2026-12-10T15:00:00Z') === true && CE.balanceOn('2026-12-10T14:59:59Z') === false
    && CE.balanceOn('') === false && CE.balanceOn(null) === false, CE.BALANCE_FROM);

  /* 끄면 예전과 같다 — opts 를 안 넘긴 것과 {balance:false} 가 글자까지 같다 */
  let same = true;
  for (const f of SAMPLE) {
    const rd = RD(f), allO = () => 'O';
    const a = chain(rd, allO, undefined, 2), b = chain(rd, allO, { balance: false }, 2);
    if (JSON.stringify(a.papers.map(p => p.rt.items)) !== JSON.stringify(b.papers.map(p => p.rt.items))) same = false;
    if (JSON.stringify(a.papers.map(p => p.gate.gates.map(g => g.checks))) !== JSON.stringify(b.papers.map(p => p.gate.gates.map(g => g.checks)))) same = false;
  }
  chk('반반 규칙을 끄면 재시·게이트가 예전과 글자까지 같다', same);

  let band = true, passed = [], gO = 0, gN = 0, altBad = 0, det = true, worst = '';
  for (const f of SAMPLE) {
    const rd = RD(f), r = chain(rd, () => 'O', { balance: true }, 6);
    if (r.passAt) passed.push(f + '@' + r.passAt);
    r.papers.forEach((p, k) => {
      const o = p.rt.items.filter(x => up(x.a) === 'O').length, n = p.rt.items.length;
      if (Math.abs(o - (n - o)) > 2) { band = false; worst = f + ' ' + (k + 2) + '차 O ' + o + '/' + n; }
      p.gate.gates.forEach(g => {
        g.checks.forEach(c => { gN++; if (up(c.a) === 'O') gO++; });
        (g.alts || []).forEach(a => { if (g.checks.some(c => CE.norm(c.s) === CE.norm(a.s))) altBad++; });
      });
    });
    const r2 = chain(rd, () => 'O', { balance: true }, 3);
    if (JSON.stringify(r2.papers.map(p => p.rt.items)) !== JSON.stringify(r.papers.slice(0, 3).map(p => p.rt.items))) det = false;
  }
  chk('켜면 재시마다 |O − X| ≤ 2', band, worst);
  chk('«전부 O» 로는 재시 6번 안에 통과하지 못한다', passed.length === 0, passed.join(' '));
  chk('같은 입력이면 같은 재시(링크 재진입·종이 재시 대조)', det);
  chk('게이트 확인 문제의 O 가 35~65%', gN > 0 && gO / gN >= 0.35 && gO / gN <= 0.65, (100 * gO / gN).toFixed(0) + '% (' + gN + '문제)');
  chk('다시 묻기 문장은 확인 문제와 다르다', altBad === 0, altBad + '건');

  /* 다시 묻기 문장은 seen 에 안 들어간다 — 학생이 틀려야 나오는 문장이라, 넣으면 같은 입력에 다른 재시가 나온다 */
  {
    const rd = RD('round_ch2_05.json'), items = rd.jeongsi.items;
    const g = CE.gradeAttempt(items.map(() => 'O'), items, rd.scoring), dx = CE.diagnose(g, FORMS), seen = {};
    const gt = CE.buildGate(dx.wrongConcepts, FORMS, seen, { balance: true });
    const leak = gt.gates.reduce((n, x) => n + (x.alts || []).filter(a => seen[CE.norm(a.s)] && !x.checks.some(c => CE.norm(c.s) === CE.norm(a.s))).length, 0);
    const withAlt = gt.gates.filter(x => (x.alts || []).length).length;
    chk('다시 묻기 문장(alts)이 있고 seen 에 안 들어간다', withAlt > 0 && leak === 0, withAlt + '/' + gt.gates.length + '개 게이트 · 새어 든 것 ' + leak);
  }

  /* 간격 복습 — 맞힌 개념 자리에 «복습» 문항 */
  {
    const rd = RD('round_ch1_08.json'), items = rd.jeongsi.items;
    const ans = items.map((x, i) => (i % 4 === 0 ? flip(x.a) : up(x.a)));
    const g = CE.gradeAttempt(ans, items, rd.scoring), dx = CE.diagnose(g, FORMS), seen = {}, ws = {};
    items.forEach(x => { seen[CE.norm(x.s)] = 1; }); g.perItem.forEach((p, i) => { if (!p.ok) ws[CE.norm(items[i].s)] = 1; });
    const wrong = dx.wrongConcepts.map(w => w.c).filter(Boolean);
    /* 4회·7회에 틀린 오개념 — 8회 기준으로 «다시 볼 때»(간격 1 → 3 → 7: 4+4=8 · 7+1=8). 이 회차 재시에 이미 나오는 개념은
       복습으로 따로 안 넣으므로 여러 개를 넘긴다. */
    const mis = r => Array.from(new Set(RD(r).jeongsi.items.slice(0, 30).map(x => x.mis)));
    const rows = [{ course: 'ch1', round: 4, attempt: '첫 응시', wrongMis: mis('round_ch1_04.json'), isTest: false },
                  { course: 'ch1', round: 7, attempt: '첫 응시', wrongMis: mis('round_ch1_07.json'), isTest: false }];
    const rv = CE.reviewCids(rows, 'ch1', 8, FORMS);
    CE.buildGate(dx.wrongConcepts, FORMS, seen, { balance: true });
    const rt = CE.buildRetake(2, rd.retakeC, wrong, FORMS, seen, ws, CE.lvlOn('ch1', 8) ? items : false, { balance: true, review: rv });
    const rvItems = rt.items.filter(x => x.review);
    chk('reviewCids 가 지난 회차 «다시 볼 때» 개념을 은행 코드로 준다', rv.length >= 1 && rv.every(c => /^CH1-\d+$/.test(c)), rv.join(','));
    chk('복습 개념이 재시에 «복습» 문항으로 들어간다 · 틀린 개념 자리는 안 건드린다',
      rvItems.length >= 1 && rvItems.length <= CE.REVIEW_MAX && rvItems.every(x => rv.indexOf(x.c) >= 0 && !x.targeted) && rt.review === rvItems.length,
      rvItems.map(x => x.c).join(','));
    const later = rows.concat([{ course: 'ch1', round: 9, attempt: '첫 응시', wrongMis: ['다른 개념'], isTest: false }]);
    chk('뒤 회차 기록이 쌓여도 같은 복습 개념(재진입 대조)', JSON.stringify(CE.reviewCids(later, 'ch1', 8, FORMS)) === JSON.stringify(rv));
  }
}

/* ── ② 학생 재시 화면 ── */
const PLAYWRIGHT = process.env.PLAYWRIGHT_MODULE || 'playwright';
let chromium = null;
try { ({ chromium } = require(PLAYWRIGHT)); } catch (e) { chromium = null; }

const MIME = { html: 'text/html; charset=utf-8', json: 'application/json', js: 'text/javascript', css: 'text/css', png: 'image/png', svg: 'image/svg+xml' };
function serve() {
  return new Promise(res => {
    const srv = http.createServer((rq, rs) => {
      const f = path.join(ROOT, decodeURIComponent(rq.url.split('?')[0]));
      if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { rs.writeHead(404); rs.end('nf'); return; }
      rs.writeHead(200, { 'content-type': MIME[path.extname(f).slice(1)] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(rs);
    });
    srv.listen(0, '127.0.0.1', () => res({ srv, port: srv.address().port }));
  });
}

(async () => {
  if (!chromium) {
    if (process.env.REQUIRE_BROWSER) { console.log('실패: playwright 를 찾지 못했다'); process.exit(1); }
    console.log('\n건너뜀: playwright 가 없어 ② 학생 화면은 안 쟀다');
    process.exit(fail ? 1 : 0);
  }
  console.log('\n── ② 학생 재시 화면 ──');
  const { srv, port } = await serve();
  const browser = await chromium.launch(Object.assign({ args: ['--no-sandbox'] }, process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}));
  const rd = RD('round_ch2_03.json'), items = rd.jeongsi.items;
  const ans1 = items.map((x, i) => (i % 3 === 0 ? flip(x.a) : up(x.a)));
  const g1 = CE.gradeAttempt(ans1, items, rd.scoring);
  const LINK = 'https://example.test/report.html?student=abcdef0123456';
  const FIRST = { name: '테스트갑', reportLink: LINK, date: '2026-12-20T01:00:00Z', score: g1.score, pass: false, studentKey: '가상중-테스트갑',
    school: '가상중', year: '2', course: 'ch2', round: 3, attempt: '첫 응시', wrongMis: [], wrongAxes: {}, isTest: false, units: [], axes: [], answers: ans1.join('') };
  const URL = `http://127.0.0.1:${port}/index.html?retake=abcdef0123456&c=ch2&r=3`;

  /* mode: 'ok'(받고 확인되면 저장됨) · 'html'(HTML 200) · 'okfalse' · 'abort' · 'nosave'(받았다면서 시트에 없음) */
  async function page(ctx, st) {
    await ctx.route('**://script.google*.com/**', async r => {
      const req = r.request(), u = req.url();
      if (req.method() === 'POST') {
        st.posts.push(JSON.parse(req.postData() || '{}'));
        if (st.delay) await new Promise(z => setTimeout(z, st.delay));
        if (st.mode === 'abort') return r.abort();
        if (st.mode === 'html') return r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>오류</title><p>Service unavailable</p>' });
        if (st.mode === 'okfalse') return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Exception: busy' }) });
        if (st.mode !== 'nosave') st.saved.push(st.posts[st.posts.length - 1]);
        return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, updated: false, reportLink: LINK }) });
      }
      if (u.includes('student=')) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, rows: [FIRST].concat(st.saved) }) });
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
    });
    if (st.noForms) await ctx.route(/\/appdata\/forms_[a-z0-9]+\.json/, r => (st.noForms() ? r.abort() : r.continue()));
    return ctx.newPage();
  }
  const waitView = (p, v) => p.waitForFunction(x => typeof S !== 'undefined' && S && S.view === x, v, { timeout: 25000 });
  const unlockAndStart = p => p.evaluate(() => { S.gate.gates.forEach(g => { g._unlocked = true; }); startRetake(); });
  const submitHalf = p => p.evaluate(() => { S.answers = S.keyItems.map((x, i) => (i % 2 ? 'O' : 'X')); doGrade(); });

  /* (가) 저장이 확인 안 되는 세 가지 + 확인되는 한 가지 */
  for (const [mode, label] of [['html', 'HTML 오류 쪽(200)'], ['okfalse', 'ok:false'], ['abort', '끊김'], ['nosave', '받았다면서 시트에 없음']]) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const st = { mode, posts: [], saved: [] };
    const p = await page(ctx, st);
    const errs = []; p.on('pageerror', e => errs.push(String(e)));
    await p.goto(URL); await waitView(p, 'gate');
    await unlockAndStart(p); await submitHalf(p);
    await p.waitForFunction(() => SAVE_STATE && SAVE_STATE !== 'saving', null, { timeout: 15000 });
    const r = await p.evaluate(() => ({ st: SAVE_STATE, txt: document.body.innerText, un: (JSON.parse(localStorage.getItem('chemistreal_unsent_v1') || '[]') || []).length }));
    chk('저장 · ' + label + ' → «저장되었습니다» 가 아니다', r.st === 'fail' && !/저장되었습니다/.test(r.txt) && /확인되지 않았습니다/.test(r.txt), r.st);
    chk('저장 · ' + label + ' → 답안이 기기에 남는다', r.un === 1, r.un + '건');
    chk('저장 · ' + label + ' → JS 오류 없음', errs.length === 0, errs[0] || '');
    await ctx.close();
  }
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const st = { mode: 'ok', posts: [], saved: [], delay: 1500 };
    const p = await page(ctx, st);
    await p.goto(URL); await waitView(p, 'gate');
    await unlockAndStart(p); await submitHalf(p);
    await p.waitForFunction(() => S.view === 'report');
    const mid = await p.evaluate(() => { const a = document.getElementById('stuRpt'); return { st: SAVE_STATE, href: a && a.getAttribute('href'), dis: a && a.getAttribute('aria-disabled') }; });
    chk('저장 중에는 «내 성적표 보기» 가 잠긴다', mid.st === 'saving' && !mid.href && mid.dis === 'true', JSON.stringify(mid));
    await p.waitForFunction(() => SAVE_STATE === 'ok', null, { timeout: 15000 });
    const r = await p.evaluate(() => ({ txt: document.body.innerText, un: localStorage.getItem('chemistreal_unsent_v1'), href: (document.getElementById('stuRpt') || {}).getAttribute && document.getElementById('stuRpt').getAttribute('href') }));
    chk('확인되면 «저장되었습니다» · 기기 사본을 지운다 · 성적표 링크가 열린다', /결과가 저장되었습니다/.test(r.txt) && r.un === null && r.href === LINK, JSON.stringify([r.un, r.href]));
    const pl = st.posts[0] || {};
    chk('학생 재시는 src:online · 응시정보(걸린 초 · 한쪽 답 %)', pl.src === 'online' && pl.meta && typeof pl.meta.secs === 'number' && pl.meta.one === 50 && pl.meta.n === 60 && pl.meta.bal === 1,
      JSON.stringify(pl.meta));
    chk('재시 문항 서명이 정답 반반(|O − X| ≤ 2)', pl.retakeKeys && Math.abs((pl.retakeKeys.match(/O/g) || []).length - (pl.retakeKeys.match(/X/g) || []).length) <= 2, pl.retakeKeys);
    await ctx.close();
  }

  /* (나) 보내지 못한 결과가 있으면 다시 들어왔을 때 게이트보다 먼저 */
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const st = { mode: 'abort', posts: [], saved: [] };
    const p = await page(ctx, st);
    await p.goto(URL); await waitView(p, 'gate');
    await unlockAndStart(p); await submitHalf(p);
    await p.waitForFunction(() => SAVE_STATE === 'fail', null, { timeout: 15000 });
    await p.goto(URL); await waitView(p, 'unsent');
    const t1 = await p.evaluate(() => document.body.innerText);
    chk('다시 들어오면 «보내지 못한 재시 결과» 가 먼저', /보내지 못한 재시 결과/.test(t1) && /다시 보내기/.test(t1));
    st.mode = 'ok';
    await p.click('button:has-text("다시 보내기")');
    await p.waitForFunction(() => S && /^(gate|retakepassed|retakefail|retakebusy)$/.test(S.view), null, { timeout: 20000 });
    const r = await p.evaluate(() => ({ v: S.view, no: S.attemptNo, un: localStorage.getItem('chemistreal_unsent_v1') }));
    chk('보내면 그 결과로 이어진다(다음은 재재시 게이트)', r.v === 'gate' && r.no === 2 && r.un === null, JSON.stringify(r));
    await ctx.close();
  }

  /* (다) 게이트: 첫 오답에 정답이 안 보이고 다른 문장 · 두 번째 오답에 정답 */
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const st = { mode: 'ok', posts: [], saved: [] };
    const p = await page(ctx, st);
    await p.goto(URL); await waitView(p, 'gate');
    const r = await p.evaluate(() => {
      const i = S.gate.gates.findIndex(g => (g.alts || []).length), g = S.gate.gates[i];
      if (i < 0) return { none: true };
      const q0 = gateQ(g), wrongOf = q => (q.a === 'O' ? 'X' : 'O');
      answerCheck(i, wrongOf(q0));
      const card = () => document.querySelectorAll('.gate')[S.gate.gates.filter(x => x._required).indexOf(g)].innerText;
      const t1 = card();
      retryCheck(i);
      const q1 = gateQ(g), t2 = card();
      answerCheck(i, wrongOf(q1));
      const t3 = card();
      retryCheck(i); answerCheck(i, q1.a);
      return { t1, t2, t3, s0: q0.s, s1: q1.s, a1: q1.a, stage: g._stage, unl: g._unlocked, shown: !!g._shown };
    });
    chk('게이트 · 다른 문장이 있는 개념이 있다', !r.none);
    if (!r.none) {
      chk('게이트 · 첫 오답에는 정답을 안 보여 준다', !/정답은\s*[OX]/.test(r.t1) && /강의록을 다시 펴서/.test(r.t1), r.t1.split('\n').slice(-3).join(' / '));
      chk('게이트 · 다시 풀기는 다른 문장', r.s0 !== r.s1 && r.t2.indexOf(r.s1) >= 0, r.s1.slice(0, 30));
      chk('게이트 · 두 번째 오답에 정답', /정답은\s*[OX]/.test(r.t3));
      chk('게이트 · 답을 본 뒤 맞히면 다음 단계로 (답 본 표시가 남는다)', r.shown === true && (r.stage >= 1 || r.unl), JSON.stringify([r.stage, r.unl]));
    }
    await ctx.close();
  }

  /* (라) 문장 은행을 못 받으면 «다시 시도» — 내장본(52개념)으로 조용히 넘어가지 않는다 */
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    let dead = true;
    const st = { mode: 'ok', posts: [], saved: [], noForms: () => dead };
    const p = await page(ctx, st);
    await p.goto(URL); await waitView(p, 'formsfail');
    const t = await p.evaluate(() => document.body.innerText);
    chk('문장 은행을 못 받으면 «다시 시도» 화면', /문장 은행을 받지 못했습니다/.test(t) && /다시 시도/.test(t));
    dead = false;
    await p.click('button:has-text("다시 시도")'); await waitView(p, 'gate');
    const n = await p.evaluate(() => Object.keys(FORMS || {}).length);
    chk('다시 시도하면 전체 은행으로 게이트가 선다', n > 300, n + '개념');   // 과목별 은행(화학Ⅱ ≈ 900) · 내장본은 52
    await ctx.close();
  }

  /* (마) 재시 중 새로고침 → 이어서 풀기 */
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const st = { mode: 'ok', posts: [], saved: [] };
    const p = await page(ctx, st);
    await p.goto(URL); await waitView(p, 'gate');
    await unlockAndStart(p);
    for (let i = 0; i < 5; i++) await p.click('.focusq .oxbig.x');
    const before = await p.evaluate(() => S.keyItems.map(x => x.s).join('|'));
    await p.reload(); await waitView(p, 'retakeresume');
    const t = await p.evaluate(() => document.body.innerText);
    chk('새로고침하면 «풀던 재시가 있습니다 · 5/60»', /풀던 재시가 있습니다/.test(t) && /5\s*\/\s*60/.test(t), t.split('\n').slice(0, 3).join(' / '));
    await p.click('button:has-text("이어서 풀기")'); await waitView(p, 'retake');
    const r = await p.evaluate(() => ({ n: S.answers.filter(a => a === 'X').length, cur: S.cur, same: S.keyItems.map(x => x.s).join('|') }));
    chk('이어서 풀면 같은 문항 · 답 5개 · 그다음 자리', r.n === 5 && r.cur === 5 && r.same === before, JSON.stringify([r.n, r.cur]));
    await ctx.close();
  }

  /* (바) 서비스워커는 화면 뼈대만 · 물음표 뒤를 뗀 주소로 쌓는다 — 자료 JSON(4.6MB 은행)·학생마다 다른 주소는 안 쌓는다 */
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const st = { mode: 'ok', posts: [], saved: [] };
    const p = await page(ctx, st);
    await p.goto(URL); await waitView(p, 'gate');
    await p.evaluate(() => navigator.serviceWorker && navigator.serviceWorker.ready);
    await p.reload(); await waitView(p, 'gate');                     // 두 번째부터 서비스워커가 가로챈다
    await p.waitForTimeout(800);
    const c = await p.evaluate(async () => {
      const names = await caches.keys(), out = [];
      for (const n of names) { const cc = await caches.open(n); (await cc.keys()).forEach(r => out.push(r.url)); }
      return { names, urls: out };
    });
    const bad = c.urls.filter(u => /\.json|\?/.test(u));
    chk('서비스워커 캐시는 v2 하나 · JSON·물음표 주소가 없다', c.names.join(',') === 'chemistreal-v2' && bad.length === 0 && c.urls.some(u => /index\.html$/.test(u)),
      c.names.join(',') + ' · ' + c.urls.length + '개 · 나쁜 것 ' + bad.slice(0, 2).join(' '));
    await ctx.close();
  }

  await browser.close(); srv.close();
  console.log(fail ? '\n실패 ' + fail + '건' : '\n재시는 찍어서 통과하지 못하고, 저장은 확인된 뒤에만 «저장됨» 이다.');
  process.exit(fail ? 1 : 0);
})();
