/* ============================================================
   Chemistreal DT 회귀 테스트 스위트 (Playwright)

   실행:  NODE_PATH=<playwright가 설치된 node_modules> node tests/run.js
   또는:  cd tests && npm install && node run.js
   옵션:  CHROMIUM_PATH=<크로뮴 실행파일> (미지정 시 playwright 기본 탐색)

   설계 원칙
   - 정적 서버 내장: 리포지토리 루트를 임시 포트로 서빙 (외부 의존 없음)
   - 구글 Apps Script 호출은 전부 모킹 → 시트에 어떤 기록도 남지 않고,
     네트워크 없이도 항상 같은 결과 (결정적)
   - 각 테스트는 독립 브라우저 컨텍스트에서 실행
   ============================================================ */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const MIME = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css',
  json: 'application/json', png: 'image/png', jpg: 'image/jpeg', pdf: 'application/pdf', svg: 'image/svg+xml' };

function serveStatic() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const p = decodeURIComponent(req.url.split('?')[0]);
      const file = path.join(ROOT, p === '/' ? 'home.html' : p);
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404); res.end('not found'); return;
      }
      res.writeHead(200, { 'content-type': MIME[path.extname(file).slice(1)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, base: 'http://127.0.0.1:' + srv.address().port + '/' }));
  });
}

/* 네트워크 통제: 로컬 서버만 허용, Apps Script는 모킹, 그 외(CDN 폰트 등)는 차단.
   → 시트에 기록이 남지 않고, 외부 네트워크 지연·유무와 무관하게 항상 같은 결과 */
async function controlNetwork(context) {
  await context.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith('http://127.0.0.1')) return route.continue();
    if (url.includes('script.google.com')) {
      let body = { ok: true };
      if (url.includes('action=pending')) body = { ok: true, pending: { active: [], stale: [], activeDays: 14, generatedAt: 'TEST' } };
      else if (url.includes('action=absentees')) body = { ok: true, absentees: { classes: [], generatedAt: 'TEST' } };
      else if (url.includes('action=passed')) body = { ok: true, passed: { passed: [], days: 14, generatedAt: 'TEST' } };
      else if (url.includes('action=cohortmis')) body = { ok: true, rows: [] };
      else if (url.includes('student=')) body = { ok: true, student: 'demo', rows: [], excluded: [], cumulative: null, rank: null, cohort: null };
      else if (route.request().method() === 'POST') body = { ok: true, updated: false, reportLink: 'https://example.test/report' };
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    }
    return route.abort();   // CDN 폰트 등 외부 요청 차단 (렌더에는 영향 없음)
  });
}

const results = [];
let BROWSER, BASE;
const SHARD = /^\d+\/\d+$/.test(process.env.SHARD || '') ? process.env.SHARD.split('/').map(Number) : null;
let seen = 0;

async function test(name, fn, opts) {
  opts = opts || {};
  if (process.env.ONLY && name.indexOf(process.env.ONLY) < 0) return;   // ONLY=survey 처럼 이름 조각으로 골라 돌린다
  if (SHARD && (seen++ % SHARD[1]) !== SHARD[0] - 1) return;            // SHARD=1/3 · 2/3 · 3/3 을 동시에 돌리면 전체와 같다
  const ctx = await BROWSER.newContext({
    viewport: opts.viewport || { width: 390, height: 844 },
    permissions: opts.clipboard ? ['clipboard-read', 'clipboard-write'] : [],
  });
  await controlNetwork(ctx);
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(String(e)));
  page.on('dialog', d => d.accept());
  if (opts.adminGate) await page.addInitScript(() => { try { localStorage.setItem('dt_admgate', 'ok'); } catch (e) {} });
  const t0 = Date.now();
  try {
    await fn(page, pageErrors);
    if (pageErrors.length) throw new Error('페이지 JS 에러: ' + pageErrors[0]);
    results.push({ name, ok: true, ms: Date.now() - t0 });
    console.log('  PASS  ' + name + ' (' + (Date.now() - t0) + 'ms)');
  } catch (e) {
    results.push({ name, ok: false, ms: Date.now() - t0, err: String(e && e.message || e) });
    console.log('  FAIL  ' + name + ' — ' + String(e && e.message || e).split('\n')[0]);
    try { await page.screenshot({ path: path.join(__dirname, 'fail-' + name.replace(/[^\w가-힣]+/g, '_') + '.png'), fullPage: true }); } catch (e2) {}
  }
  await ctx.close();
}

function assert(cond, msg) { if (!cond) throw new Error(msg); }

/* 공용 검사: 가로 오버플로 0px */
async function assertNoOverflow(page, label) {
  const ovf = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(ovf <= 0, (label || '') + ' 가로 오버플로 ' + ovf + 'px');
}

(async () => {
  const { srv, base } = await serveStatic();
  BASE = base;
  BROWSER = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  console.log('DT 회귀 테스트 · ' + BASE + '\n');

  /* ── 1. 공유 페이지 5종: OG 메타 + 이미지 파일 + 렌더 + 오버플로 ── */
  const SHARED = [
    { page: 'home.html', gate: false },
    { page: 'exam.html?c=ch2&r=3', gate: false },
    { page: 'report.html?student=demo', gate: false },
    { page: 'challenge.html?course=ch2', gate: false },
    { page: 'index.html', gate: true },
  ];
  for (const s of SHARED) {
    await test('OG · ' + s.page.split('?')[0], async page => {
      await page.goto(BASE + s.page); await page.waitForTimeout(700);
      const img = await page.$eval('meta[property="og:image"]', m => m.content);
      const title = await page.$eval('meta[property="og:title"]', m => m.content);
      assert(title && title.length > 3, 'og:title 없음');
      const fname = img.split('/').pop();
      const st = await page.evaluate(u => fetch(u).then(r => r.status), BASE + fname);
      assert(st === 200, 'og 이미지 파일 없음: ' + fname + ' (' + st + ')');
      await assertNoOverflow(page, s.page);
    }, { adminGate: s.gate });
  }

  /* ── 2. 온라인 응시: 회차 로드 ── */
  await test('exam · 회차 렌더', async page => {
    await page.goto(BASE + 'exam.html?c=ch2&r=3'); await page.waitForTimeout(900);
    const h1 = await page.$eval('h1', e => e.textContent);
    assert(/화학2.*3회/.test(h1), '회차 제목 불일치: ' + h1);
  });

  /* ── 3. 채점 흐름: 학생정보 → 회차 → 60문항 → 채점 → 결과 (시트 POST는 모킹) ── */
  await test('index · 채점 전체 흐름', async page => {
    await page.goto(BASE + 'index.html?test=1'); await page.waitForTimeout(900);  // 테스트 모드는 URL로만
    /* 차례가 바뀌었다: 회차 → 학생 → 시험지 → 채점. 수업은 회차 단위로 도는데
       예전에는 학생부터 물어서, 학생마다 회차를 다시 골라야 했다. */
    assert(await page.$('.rchip'), '첫 화면이 회차 선택이 아님');
    assert(!(await page.$('#f_test')), '테스트 모드 체크박스는 제거되어야 함');
    await page.click('.rchip');                        // 첫 회차
    // index.html은 `let S`라 window.S가 없음 → typeof로 접근
    await page.waitForFunction(() => typeof S !== 'undefined' && S.round && S.round.jeongsi && S.round.jeongsi.items, null, { timeout: 8000 });
    assert(await page.$('#f_name'), '회차를 고른 뒤 학생 정보 화면이 아님');
    await page.fill('#f_name', '회귀테스트'); await page.fill('#f_school', '테스트중'); await page.fill('#f_grade', '2');
    // 학생 화면의 단추는 [회차로][이 학생 채점 시작] — 마지막 것이 진행
    await page.click('.btnrow button:last-child'); await page.waitForTimeout(600);
    // 시험 출제·응시 화면 → 'OMR 채점' 버튼(뒤로/OMR 채점 중 마지막)
    await page.click('.btnrow button:last-child'); await page.waitForTimeout(400);
    assert(await page.$('#entry'), '채점 입력 화면이 아님');
    await page.evaluate(() => { S.answers = S.answers.map(() => 'O'); render(); });
    await page.waitForTimeout(200);
    await page.evaluate(() => doGrade());
    await page.waitForFunction(() => typeof S !== 'undefined' && !!S.graded, null, { timeout: 10000 });
    const graded = await page.evaluate(() => S.graded && typeof S.graded.score === 'number');
    assert(graded, '채점 결과(S.graded.score) 없음');
  }, { adminGate: true });

  /* 못 물어봤을 때 하는 말이 선생님이 할 수 있는 일이어야 한다. 예전에는
     "Apps Script 배포(/exec)와 권한을 확인하세요" 였다 — 맞는 말이지만
     그 자리에서 할 수 있는 일이 아니고, 다시 누를 자리도 없었다. */
  await test('pending · 못 물어봤으면 다시 물을 자리를 준다', async page => {
    let dead = true, asked = 0;
    await page.route('**/macros/s/**', route => {
      asked++;
      if (dead) return route.abort();
      const cb = new URL(route.request().url()).searchParams.get('callback') || '';
      const j = JSON.stringify({ ok: true, pending: [], absentees: [], passed: [] });
      return route.fulfill({ status: 200,
        contentType: cb ? 'application/javascript' : 'application/json',
        body: cb ? cb + '(' + j + ');' : j });
    });
    await page.goto(BASE + 'pending.html');
    await page.waitForTimeout(5000);
    const txt = await page.evaluate(() => document.body.innerText);
    assert(/못 물어보지|물어보지 못한|불러오지 못했습니다/.test(txt), '못 불러왔다는 말이 없다');
    assert(await page.evaluate(() => !!document.getElementById('pendRetry')),
           '다시 불러오는 자리가 없다');
    const before = asked;
    dead = false;
    await page.click('#pendRetry');
    await page.waitForTimeout(2500);
    assert(asked > before, '다시 눌러도 안 물어본다');
    assert(await page.evaluate(() => !document.getElementById('pendRetry')),
           '성공했는데 실패 안내가 남아 있다');
  }, { adminGate: true });

  /* ── 4. 미응시 현황: 문자 복사 3종 + 시점 표현 금지 + 미응시 안내 ── */
  await test('pending · 문자 복사와 문구 규칙', async page => {
    await page.goto(BASE + 'pending.html?demo'); await page.waitForTimeout(500);
    for (const [sel, must] of [['.copybtn.s1', '재시 안내'], ['.copybtn.s2', '리마인드'], ['.copybtn.s3', '최종 안내']]) {
      await page.click(sel); await page.waitForTimeout(250);
      const msg = await page.evaluate(() => navigator.clipboard.readText());
      assert(msg.includes('조준모'), sel + ' 복사 실패');
      assert(msg.includes(must), sel + ' 문구 누락: ' + must);
      assert(!/오늘|내일|전날/.test(msg), sel + ' 발송일 가정 표현 잔존');
    }
    await page.click('.copybtn.abc'); await page.waitForTimeout(250);   // 반 전체 공지
    const bc = await page.evaluate(() => navigator.clipboard.readText());
    assert(bc.includes('exam.html?c='), '반 공지에 응시 링크 없음');
  }, { clipboard: true });

  /* ── 4-2. 통과한 학생에게 보내는 문자 ──────────────────────────────
     여태 이 페이지에서 복사할 수 있는 것은 전부 독촉이었다 — 재시 안내,
     시험 안내, 리마인드, 최종 안내. 통과한 학생에게는 아무것도 가지 않았다.

     한 번에 통과한 것과 재시로 마무리한 것은 다른 이야기다. 재시로 통과한
     학생에게 "한 번에 넘겼다" 고 쓰면 안 읽어 본 티가 난다. */
  await test('pending · 통과 문자 복사', async page => {
    await page.goto(BASE + 'pending.html?demo'); await page.waitForTimeout(500);
    const n = await page.$$eval('.copybtn.pass', b => b.length);
    assert(n >= 2, '통과 문자 버튼이 없다: ' + n);

    // 첫 줄 = 한 번에 통과(정시), 둘째 줄 = 재시로 통과
    await page.click('.copybtn.pass'); await page.waitForTimeout(250);
    const one = await page.evaluate(() => navigator.clipboard.readText());
    assert(one.includes('조준모'), '통과 문자 복사 실패');
    assert(one.includes('통과 안내'), '제목에 통과 안내 없음');
    assert(one.includes('한 번에'), '정시 통과인데 문구가 다르다');
    assert(!/재시로|다시 잡아/.test(one), '정시 통과에 재시 문구가 섞였다');
    // 독촉 문구가 섞이면 축하 문자가 아니다
    assert(!/미통과|아직 확인되지|안내드립니다\n/.test(one), '통과 문자에 독촉 문구 잔존');
    assert(!/오늘|내일|전날/.test(one), '발송일 가정 표현 잔존');

    await page.click('.copybtn.pass >> nth=1'); await page.waitForTimeout(250);
    const two = await page.evaluate(() => navigator.clipboard.readText());
    assert(/재시/.test(two), '재시 통과인데 재시 문구가 없다');
    assert(!two.includes('한 번에'), '재시 통과에 "한 번에" 가 들어갔다');
    assert(two !== one, '두 문자가 똑같다');

    // 리포트 링크가 있어야 학부모가 결과를 열어 본다
    assert(/report\.html\?student=/.test(one), '통과 문자에 리포트 링크 없음');
  }, { clipboard: true });

  /* ── 4-3. 복사 폴백(clipboard API 가 없는 브라우저) ────────────────
     execCommand('copy') 가 false 를 돌려주면 복사된 것이 아니다 — 「복사됨 ✓」 이라
     하지 않고 창(prompt)에 문자를 띄운다. 임시 textarea 는 execCommand 가 던져도
     지운다(안 지우면 보이지 않는 칸이 body 에 쌓인다). */
  await test('pending · 복사 폴백은 실패를 «복사됨» 이라 하지 않고 textarea 를 남기지 않는다', async page => {
    await page.addInitScript(() => { try { Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }); } catch (e) {} });
    await page.goto(BASE + 'pending.html?demo'); await page.waitForTimeout(500);
    assert(await page.evaluate(() => !navigator.clipboard), 'clipboard API 를 못 없앴다 — 폴백이 아니라 API 경로를 재고 있다');
    const before = await page.$$eval('textarea', t => t.length);
    for (const mode of ['false', 'throw']) {
      const r = await page.evaluate(m => {
        window.__prompts = 0; window.prompt = function () { window.__prompts++; return null; };
        document.execCommand = function () { if (m === 'throw') throw new Error('copy blocked'); return false; };
        const btn = document.querySelector('.copybtn.s1'); btn.click();
        return { label: btn.textContent, copied: btn.classList.contains('copied'), prompts: window.__prompts, tas: document.querySelectorAll('textarea').length };
      }, mode);
      assert(r.tas === before, mode + ': 임시 textarea 가 ' + (r.tas - before) + '개 남았다');
      assert(!/복사됨/.test(r.label) && !r.copied, mode + ': 복사 안 됐는데 «복사됨» 이라 한다: ' + r.label);
      assert(r.prompts === 1, mode + ': 창을 ' + r.prompts + '번 띄웠다(1번이어야 한다)');
    }
    /* 반대로 execCommand 가 true 면 «복사됨» — 폴백이 성공을 실패로 읽지도 않는다 */
    const okr = await page.evaluate(() => {
      window.__prompts = 0; document.execCommand = function () { return true; };
      const btn = document.querySelector('.copybtn.s2'); btn.click();
      return { label: btn.textContent, prompts: window.__prompts, tas: document.querySelectorAll('textarea').length };
    });
    assert(/복사됨/.test(okr.label) && okr.prompts === 0 && okr.tas === before, '복사가 됐는데 «복사됨» 이 아니거나 창을 띄웠다: ' + JSON.stringify(okr));
  });

  /* ── 5. 미응시 현황: 보낸 표시는 **시트에**(_안내기록 · 단계까지) ──
     예전에는 «안내함 · 숨김» 이 이 브라우저에만 남았고(dt_pending_hide_v1), 이 화면을 바로 열어 복사하면 시트에 아무것도
     안 적혔다(점검 dt-teacher-5). 이제 복사하면 marksent(단계 포함)를 부르고, 그 줄에 «보냄» 이 붙는다(숨기지 않는다). */
  await test('pending · 복사하면 보낸 표시(단계)가 시트로 간다 · 따로 보냄/취소', async page => {
    const posts = [];
    await page.route('**/macros/s/**', route => {
      const r = route.request();
      if (r.method() === 'POST') { try { posts.push(JSON.parse(r.postData() || '{}')); } catch (e) {} }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
    });
    await page.goto(BASE + 'pending.html?demo'); await page.waitForTimeout(500);
    const before = await page.$$eval('.row', r => r.length);
    await page.click('.row .copybtn.s2'); await page.waitForTimeout(400);
    const m = posts.filter(p => p.action === 'marksent')[0];
    assert(m && m.kind === 'pend' && m.stage === '2단계' && m.name && m.round, '복사해도 보낸 표시를 안 보낸다: ' + JSON.stringify(posts));
    assert(/보냄/.test(await page.$eval('.row .sentslot', e => e.textContent)), '줄에 «보냄» 이 안 붙었다');
    assert(await page.$$eval('.row', r => r.length) === before, '보낸 줄을 숨겼다(숨기지 않고 표시만 한다)');
    await page.click('.row .hidebtn'); await page.waitForTimeout(400);   // 같은 줄의 «보냄 취소»
    assert(posts.some(p => p.action === 'marksent' && p.off === true), '보냄 취소가 off 로 안 간다');
  }, { clipboard: true });

  /* ── 5-1b. 재시 미시작 묶음 (점검 dt-data-5 (나)) ──
     첫 응시 미달 뒤 3일이 지났는데 재시가 0번인 학생을 맨 위에 세운다. 들어갈 줄과 빠질 줄을 하나씩 두고 가른다. */
  await test('pending · «재시 미시작» 묶음이 맨 위에 · 들어갈 줄만 · 여러 회차는 한 통', async page => {
    const mk = (name, course, round, att, days, more) => Object.assign({ studentKey: '가나중-' + name, name, school: '가나중', year: '2', course, round, lastAttempt: att,
      score: 71, nextNeeded: att === '정시' ? '재시' : '재재시', days, lastDate: '12/1', reportLink: 'https://chemistreal.github.io/DT/report.html?student=' + round, inRoster: true }, more || {});
    let P = { activeDays: 14, generatedAt: 'T', active: [
      mk('가상병', 'ch1', 9, '정시', 9), mk('가상을', 'ch1', 8, '재시', 6),                                   // 재시를 본 학생은 빠진다
      mk('가상을', 'gc', 3, '정시', 5, { alsoPassed: [{ studentKey: '다라중-가상을', attempt: '재시', score: 90 }] }),   // 다른 열쇠로 통과 — 까닭부터 볼 줄
      mk('테스트갑', 'ch1', 6, '정시', 3), mk('가상갑', 'ch2', 4, '정시', 2)                                      // 3일은 들고 2일은 빠진다
    ], stale: [ mk('가상병', 'ch1', 5, '정시', 30), mk('가상병', 'ch1', 7, '정시', 20), mk('가상갑', 'ch1', 2, '정시', 40, { inRoster: false }) ] };
    const posts = [];
    await page.route('**/macros/s/**', route => {
      const r = route.request(), u = new URL(r.url()), cb = u.searchParams.get('callback') || '', act = u.searchParams.get('action');
      let body = { ok: true };
      if (r.method() === 'POST') { try { posts.push(JSON.parse(r.postData() || '{}')); } catch (e) {} }
      else if (act === 'pending') body.pending = P;
      else if (act === 'absentees') body.absentees = { classes: [], generatedAt: 'T' };
      else if (act === 'passed') body.passed = { passed: [], generatedAt: 'T' };
      const j = JSON.stringify(body);
      return route.fulfill({ status: 200, contentType: cb ? 'application/javascript' : 'application/json', body: cb ? cb + '(' + j + ');' : j });
    });
    await page.goto(BASE + 'pending.html'); await page.waitForSelector('.nscard', { timeout: 15000 });
    assert(/^재시 미시작/.test(await page.$eval('.sec-h', e => e.textContent)), '맨 위 묶음이 «재시 미시작» 이 아니다');
    const lines = () => page.$$eval('.nsrow', es => es.map(e => e.querySelector('.nsname').textContent + ' ' + e.querySelector('.nswhat').textContent));
    const got = await lines();
    assert(got.length === 2, '두 줄(가상병 · 테스트갑)이어야 한다: ' + got.join(' | '));
    assert(/^가상병 .*5·7·9회 · 30일째/.test(got[0]) && /^테스트갑 .*6회 71\.00점 · 3일째/.test(got[1]), '오래된 순 · 회차 모음이 다르다: ' + got.join(' | '));
    /* 한 회차면 아래 «재시 필요» 줄의 1단계와 같은 글 · 보낸 표시는 두 자리에 함께 */
    const clip = async sel => { await page.click(sel); await page.waitForTimeout(400); return page.evaluate(() => navigator.clipboard.readText()); };
    const top = await clip('.nsrow:nth-child(2) .copybtn');
    const m1 = posts.filter(p => p.action === 'marksent')[0];
    assert(m1 && m1.kind === 'pend' && m1.name === '테스트갑' && Number(m1.round) === 6 && m1.stage === '1단계', '보낸 표시가 다르다: ' + JSON.stringify(m1));
    const below = await page.evaluate(() => { const r = [].slice.call(document.querySelectorAll('.row')).filter(e => /테스트갑/.test(e.textContent))[0]; r.querySelector('.copybtn.s1').click(); return r.querySelector('.sentslot').textContent; });
    await page.waitForTimeout(300);
    assert(/보냄/.test(below), '아래 줄에는 보낸 표시가 안 붙었다');
    assert(top.length > 80 && top === await page.evaluate(() => navigator.clipboard.readText()), '맨 위에서 복사한 글이 아래 1단계와 다르다');
    /* 여러 회차는 한 통 */
    const many = await clip('.nsrow:nth-child(1) .copybtn');
    assert(/5·7·9회 재시가 아직 남아/.test(many) && /가장 오래된 5회부터/.test(many) && /student=5/.test(many), '여러 회차 글이 다르다: ' + many);
    assert(posts.some(p => p.action === 'marksent' && p.name === '가상병' && Number(p.round) === 5), '가상병 보낸 표시가 없다');
    await assertNoOverflow(page, 'pending-notstarted');
    /* 해당 학생이 없으면 묶음도 없다 */
    P = { activeDays: 14, generatedAt: 'T', active: [mk('가상을', 'ch1', 8, '재시', 6)], stale: [] };
    await page.reload(); await page.waitForSelector('.row', { timeout: 15000 });
    assert(!(await page.$('.nscard')) && !(await page.$$eval('.sec-h', es => es.map(e => e.textContent).join('|'))).includes('재시 미시작'), '해당 학생이 없는데 묶음이 섰다');
  }, { clipboard: true, adminGate: true });

  /* ── 5-1-2. 밀린 회차 · 재시 횟수 · 반복해서 틀리는 개념 (2026-12-22) ────────────────────────
     ① 통과 못 한 회차가 많이 밀린 학생이 «재시 미시작» 맨 위로 — 셋 이상이면 딱지와 그 회차를 모두 담은 한 통
     ② 한 회차에서 재시를 두 번 넘게 보고도 통과 전이면 딱지(막지 않는다 — 다음 재시 단추는 그대로)
     ③ 학생마다 서로 다른 회차의 첫 응시에서 두 번 이상 틀린 개념 · 강의 문. 자료를 못 받으면 그 칸만 빠진다. */
  await test('pending · 밀린 회차 셋 이상은 위로 · 재시 N번 딱지 · 반복해서 틀리는 개념 표', async page => {
    const lec = JSON.parse(fs.readFileSync(path.join(ROOT, 'concept-lecture-dt.json'), 'utf8'));
    const mk = (name, course, round, att, days, more) => Object.assign({ studentKey: '가나중-' + name, name, school: '가나중', year: '2', course, round, lastAttempt: att,
      score: 71, nextNeeded: att === '정시' ? '재시' : att + '재', days, lastDate: '12/1', reportLink: 'https://chemistreal.github.io/DT/report.html?student=' + name + round, inRoster: true }, more || {});
    const P = { activeDays: 14, generatedAt: 'T', active: [
      mk('가상갑', 'ch1', 9, '정시', 4),                                                    // 가상갑: 2 · 9회 미시작(둘) — 가장 오래됐지만 밀린 회차는 둘
      mk('가상을', 'ch1', 8, '정시', 5),                                                    // 가상을: 3 · 6회는 재시를 보고도 통과 전 + 8회 미시작 → 밀린 회차 셋
      mk('가상병', 'ch1', 7, '재재시', 2, { retakes: 2, flags: ['재시 2번 · 아직 통과 전', '찍기 구간 두 번'] }),
      mk('테스트갑', 'ch1', 7, '재재재시', 2)                                               // 옛 서버 판(retakes 없음) — 화면이 마지막 시도 이름으로 센다
    ], stale: [ mk('가상을', 'ch1', 3, '재시', 40, { retakes: 1 }), mk('가상을', 'ch1', 6, '재시', 25, { retakes: 1 }), mk('가상갑', 'ch1', 2, '정시', 50) ] };
    let RP = { days: 60, minRounds: 2, generatedAt: 'T', rows: [
      { studentKey: '가나중-가상을', name: '가상을', school: '가나중', year: '2', course: 'ch1', taken: 6, lastRound: 8, days: 5, inRoster: true, open: 3,
        reportLink: 'https://chemistreal.github.io/DT/report.html?student=rp1', list: [
          { mis: '몰 정의', rounds: [3, 6, 8], asked: 4, chronic: true, open: true },
          { mis: '결합 에너지', rounds: [6, 8], asked: 2, chronic: false, open: true },
          { mis: '비활성 기체', rounds: [3, 8], asked: 3, chronic: true, open: true },             // 단원마다 강의가 갈리는 이름 — 문을 달지 않는다
          { mis: '결합 기초', rounds: [1, 2], asked: 6, chronic: false, open: false } ] },        // 가장 최근에는 맞힘 — 접어 둔다
      { studentKey: '가나중-가상병', name: '가상병', school: '가나중', year: '2', course: 'ch1', taken: 3, lastRound: 7, days: 2, inRoster: true, open: 1, reportLink: '',
        list: [ { mis: '표에 없는 개념', rounds: [5, 7], asked: 2, chronic: false, open: true } ] } ] };
    const posts = [];
    await page.route('**/macros/s/**', route => {
      const r = route.request(), u = new URL(r.url()), cb = u.searchParams.get('callback') || '', act = u.searchParams.get('action');
      let body = { ok: true };
      if (r.method() === 'POST') { try { posts.push(JSON.parse(r.postData() || '{}')); } catch (e) {} }
      else if (act === 'pending') body.pending = P;
      else if (act === 'absentees') body.absentees = { classes: [], generatedAt: 'T' };
      else if (act === 'passed') body.passed = { passed: [], generatedAt: 'T' };
      else if (act === 'repeatmis') { if (RP) body.repeat = RP; else body = { ok: false, error: 'unknown action' }; }
      const j = JSON.stringify(body);
      return route.fulfill({ status: 200, contentType: cb ? 'application/javascript' : 'application/json', body: cb ? cb + '(' + j + ');' : j });
    });
    await page.goto(BASE + 'pending.html'); await page.waitForSelector('.nscard', { timeout: 15000 });
    /* ① 줄 세우기 · 딱지 · 한 통 */
    const ns = await page.$$eval('.nsrow', es => es.map(e => ({ name: e.querySelector('.nsname').textContent, what: e.querySelector('.nswhat').textContent,
      tag: (e.querySelector('.flag.owed') || {}).textContent || '', btn: e.querySelector('.copybtn').textContent })));
    assert(ns.length === 2 && ns[0].name === '가상을' && ns[1].name === '가상갑', '밀린 회차가 많은 학생이 위가 아니다: ' + JSON.stringify(ns));
    assert(/8회 71\.00점 · 5일째/.test(ns[0].what) && ns[0].tag === '밀린 회차 3개 · 3·6·8회' && ns[0].btn === '밀린 회차 3개 안내 복사', '셋 이상 밀린 줄이 다르다: ' + JSON.stringify(ns[0]));
    assert(/2·9회 · 50일째/.test(ns[1].what) && !ns[1].tag && ns[1].btn === '밀린 재시 안내 복사', '두 회차 줄에 딱지가 붙었다: ' + JSON.stringify(ns[1]));
    const clip = async sel => { await page.click(sel); await page.waitForTimeout(400); return page.evaluate(() => navigator.clipboard.readText()); };
    const heavy = await clip('.nsrow:nth-child(1) .copybtn');
    assert(/가상을 학생의 화학Ⅰ 3·6·8회 재시가 아직 남아/.test(heavy) && /3개까지 쌓이면/.test(heavy) && /가장 오래된 3회부터 하나만 먼저/.test(heavy) && /student=%EA%B0%80%EC%83%81%EC%9D%843|student=가상을3/.test(heavy)
      && heavy.split('재시는 틀린 개념을 중심으로 60문항을 새로 내며, 처음 본 문항과 겹치지 않습니다.').length === 2 && !/가나중/.test(heavy), '셋 이상 밀린 학생의 글이 다르다: ' + heavy);
    const ms = posts.filter(p => p.action === 'marksent')[0];
    assert(ms && ms.kind === 'pend' && ms.name === '가상을' && Number(ms.round) === 3 && ms.stage === '밀린 재시', '보낸 표시가 가장 오래된 회차에 남지 않았다: ' + JSON.stringify(ms));
    assert(/보냄/.test(await page.$eval('.nsrow:nth-child(1) .sentslot', e => e.textContent)), '그 줄에 보낸 표시가 안 붙었다');
    const light = await clip('.nsrow:nth-child(2) .copybtn');
    assert(/2·9회 재시가 아직 남아/.test(light) && /가장 오래된 2회부터 하나씩/.test(light) && !/쌓이면/.test(light), '두 회차 글이 바뀌었다: ' + light);
    /* 아래 «재원생 · 밀린 재시» 의 같은 학생도 같은 한 통 · 같은 보낸 표시 */
    const bl = await page.evaluate(() => { const r = [].slice.call(document.querySelectorAll('.row')).filter(e => /가상을/.test(e.textContent) && e.querySelector('.copygrp[data-kind="rtback"]'))[0];
      return r ? { tag: (r.querySelector('.flag.owed') || {}).textContent || '', btn: r.querySelector('.copybtn').textContent, rounds: r.querySelector('.copygrp').getAttribute('data-rounds'), sent: r.querySelector('.sentslot').textContent } : null; });
    assert(bl && bl.tag === '밀린 회차 3개 · 3·6·8회' && bl.btn === '밀린 회차 3개 안내 복사' && bl.rounds === '3,6,8' && /보냄/.test(bl.sent), '밀린 재시 묶음이 다르다: ' + JSON.stringify(bl));
    /* ② 재시 횟수 딱지 — 서버가 준 것 · 옛 판이면 화면이 센 것 · 막지 않는다 */
    const flags = await page.evaluate(() => { const o = {}; [].forEach.call(document.querySelectorAll('.row'), r => { const n = r.querySelector('.rname'); if (!n) return;
      (o[n.textContent.trim()] || (o[n.textContent.trim()] = [])).push([].map.call(r.querySelectorAll('.flag'), f => f.textContent).join('|')); }); return o; });
    assert((flags['가상병'] || []).some(f => /^재시 2번 · 아직 통과 전\|찍기 구간 두 번/.test(f)), '서버가 준 재시 횟수 딱지가 없다(또는 두 번 붙었다): ' + JSON.stringify(flags['가상병']));
    assert((flags['테스트갑'] || []).some(f => /재시 3번 · 아직 통과 전/.test(f)), '옛 서버 판에서 화면이 재시 횟수를 세지 않았다: ' + JSON.stringify(flags['테스트갑']));
    assert((flags['가상갑'] || []).every(f => !/재시 \d+번|밀린 회차/.test(f)), '재시를 안 본 학생에게 딱지가 붙었다: ' + JSON.stringify(flags['가상갑']));
    assert((flags['가상을'] || []).some(f => /밀린 회차 3개 · 3·6·8회/.test(f)), '«재시 필요» 줄에 밀린 회차 딱지가 없다: ' + JSON.stringify(flags['가상을']));
    const stillOpen = await page.evaluate(() => { const r = [].slice.call(document.querySelectorAll('.row')).filter(e => /가상병/.test(e.textContent) && e.querySelector('.copybtn.s1'))[0]; return !!r && !r.querySelector('.copybtn.s1').disabled; });
    assert(stillOpen, '재시를 두 번 본 학생의 안내 단추가 막혔다(재시는 통과할 때까지다)');
    /* ③ 반복해서 틀리는 개념 */
    await page.waitForSelector('#repeatBox .rprow', { timeout: 15000 });
    await page.waitForSelector('#repeatBox a.rpchip', { timeout: 15000 });      // 강의 대응표가 온 뒤
    const rp = await page.evaluate(() => ({ head: document.querySelector('#repeatBox .sec-h').textContent, jump: getComputedStyle(document.getElementById('repeatJump')).display,
      rows: [].map.call(document.querySelectorAll('#repeatBox .rprow'), r => ({ name: r.querySelector('.rpname').textContent, sub: r.querySelector('.rpsub').textContent,
        top: [].map.call(r.querySelectorAll(':scope > .rpchips .rpchip'), c => ({ t: c.textContent, tag: c.tagName, href: c.getAttribute('href') || '', cls: c.className, target: c.getAttribute('target') || '' })),
        more: (r.querySelector('.rpmore summary') || {}).textContent || '', folded: [].map.call(r.querySelectorAll('.rpmore .rpchip'), c => c.textContent + '/' + c.className) })) }));
    assert(/^반복해서 틀리는 개념 2/.test(rp.head) && rp.jump !== 'none', '표 머리 또는 바로 가기 단추가 다르다: ' + JSON.stringify([rp.head, rp.jump]));
    const a = rp.rows[0], b = rp.rows[1];
    assert(a.name === '가상을' && /가나중 · 화학Ⅰ · 본 회차 6개 · 아직 안 잡힌 개념 3개 · 성적표/.test(a.sub), '학생 줄이 다르다: ' + JSON.stringify(a));
    const want = (nm, no, sec, r) => lec.base + lec.lectures[no].file + '?from=dt&c=ch1&r=' + r + '#s' + sec;
    assert(lec.map['몰 정의'] && lec.byUnit['ch1/엔탈피|결합 에너지'], '검사가 기대는 대응표 자리가 사라졌다');
    assert(a.top[0].t === '몰 정의3·6·8회' && a.top[0].tag === 'A' && a.top[0].target === '_blank' && /chronic/.test(a.top[0].cls)
      && a.top[0].href === want('몰 정의', lec.map['몰 정의'], lec.sec['몰 정의'], 8), '이름 표로 가는 강의 문이 다르다: ' + JSON.stringify(a.top[0]));
    assert(a.top[1].t === '결합 에너지6·8회' && !/chronic/.test(a.top[1].cls) && a.top[1].href === want('결합 에너지', lec.byUnit['ch1/엔탈피|결합 에너지'], lec.sec['ch1/엔탈피|결합 에너지'], 8), '과목 자리로 가는 강의 문이 다르다: ' + JSON.stringify(a.top[1]));
    assert(a.top[2].t === '비활성 기체3·8회' && a.top[2].tag === 'SPAN' && !a.top[2].href, '단원마다 강의가 갈리는 이름에 문이 달렸다: ' + JSON.stringify(a.top[2]));
    assert(a.top.length === 3 && /^그 밖 1개 \(가장 최근에는 맞힌 개념 1개 포함\)/.test(a.more) && a.folded.length === 1 && /^결합 기초1·2회\/.*healed/.test(a.folded[0]), '가장 최근에 맞힌 개념을 접어 두지 않았다: ' + JSON.stringify([a.top.length, a.more, a.folded]));
    assert(b.name === '가상병' && b.top.length === 1 && b.top[0].tag === 'SPAN' && !/성적표/.test(b.sub), '강의가 없는 개념 · 링크 없는 학생 줄이 다르다: ' + JSON.stringify(b));
    await assertNoOverflow(page, 'pending-owed-repeat');
    /* 옛 서버 판(창구를 모른다)이면 표만 빠지고 나머지는 그대로 */
    RP = null;
    await page.reload(); await page.waitForSelector('.nscard', { timeout: 15000 }); await page.waitForTimeout(2500);
    const gone = await page.evaluate(() => ({ box: document.getElementById('repeatBox').innerHTML, jump: getComputedStyle(document.getElementById('repeatJump')).display, ns: document.querySelectorAll('.nsrow').length }));
    assert(gone.box === '' && gone.jump === 'none' && gone.ns === 2, '창구가 없을 때 표가 남았거나 다른 목록이 깨졌다: ' + JSON.stringify(gone));
  }, { clipboard: true, adminGate: true });

  /* ── 5-2. 「같은 사람으로 처리해 줘」 ────────────────────────────────
     합치는 함수는 오래전부터 있었지만 **스크립트 편집기에서만** 부를 수 있었다.
     걸지 않은 자는 없는 자와 같다 — 화면에 문이 났는지, 그 문이 무엇을 합칠지
     **먼저 보여 주는지**, 그리고 눌렀을 때 정말 창구를 부르는지 본다. */
  await test('pending · 갈라진 같은 학생을 화면에서 합친다', async page => {
    await page.goto(BASE + 'pending.html?demo'); await page.waitForTimeout(500);
    const txt = await page.evaluate(() => document.body.innerText);
    assert(/같은 사람 합치기/.test(txt), '합치는 자리가 없다');
    /* 무엇을 합칠지 눌러 보기 전에 다 적혀 있어야 한다 — 학생키와 이미 보낸
       리포트 주소가 걸린 일이라, 누른 뒤에 알게 되면 늦다. */
    assert(/서울두레중-이몽룡/.test(txt) && /두레중-이몽룡/.test(txt), '무엇을 합칠지 안 적었다');
    assert(/두레중학교/.test(txt), '표기 정리 대상을 안 적었다');
    assert(/동명이인/.test(txt), '동명이인 주의를 안 적었다');
    const btn = await page.$('#mgGo');
    assert(btn, '합치는 버튼이 없다');
    const box = await btn.boundingBox();
    assert(box.height >= 32, '버튼이 손가락보다 작다: ' + box.height);

    /* 눌렀을 때 정말 창구를 부르는가. 부른 자와 도는 자는 다르다. */
    let posted = null;
    await page.route('**/macros/s/**', route => {
      const r = route.request();
      if (r.method() === 'POST') { try { posted = JSON.parse(r.postData() || '{}'); } catch (e) { posted = {}; } }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });
    /* 누르기 전에 한 번 묻는다(학생키와 리포트 주소가 걸린 일 · 점검 dt-teacher-9). 확인하면 부른다. */
    let asked = 0;
    page.on('dialog', () => { asked++; });           // 받아 주는 것은 공통 처리기(d.accept)가 한다
    await page.click('#mgGo'); await page.waitForTimeout(600);
    assert(asked === 1, '합치기 전에 묻지 않는다');
    assert(posted && posted.action === 'merge', '눌러도 합치라고 안 한다: ' + JSON.stringify(posted));
    await assertNoOverflow(page, 'pending-merge');
  });

  /* 합칠 것이 없을 때 «없다» 고 말하고, 못 물어봤을 때는 «없다» 고 하지 않는다.
     이 둘을 같은 말로 적으면 화면이 거짓말을 한다. */
  await test('pending · 못 물어본 것과 없는 것을 다르게 말한다', async page => {
    await page.route('**/macros/s/**', route => {
      const u = route.request().url();
      const cb = new URL(u).searchParams.get('callback') || '';
      if (u.includes('action=mergeplan')) return route.abort();      // 이것만 못 물어본다
      let body = { ok: true, pending: { active: [], stale: [], activeDays: 14, generatedAt: 'T' } };
      if (u.includes('action=absentees')) body = { ok: true, absentees: { classes: [], generatedAt: 'T' } };
      if (u.includes('action=passed')) body = { ok: true, passed: { passed: [], generatedAt: 'T' } };
      const j = JSON.stringify(body);
      return route.fulfill({ status: 200,
        contentType: cb ? 'application/javascript' : 'application/json',
        body: cb ? cb + '(' + j + ');' : j });
    });
    await page.goto(BASE + 'pending.html'); await page.waitForTimeout(5000);
    const txt = await page.evaluate(() => document.body.innerText);
    assert(/같은 사람 합치기/.test(txt), '합치는 자리가 없다');
    assert(/물어보지 못했습니다/.test(txt), '못 물어봤다고 안 한다');
    assert(!/갈라져 저장된 학생은 없습니다/.test(txt), '못 물어봤는데 «없다» 고 한다');
  }, { adminGate: true });

  /* ── 5-2b. 옛 채점기(OX_grader.html)의 정답은 회차 파일에서 ─────────────────
     «전 56회 정답 내장» 이 56회 중 29회에서 지금 시험지와 달랐다(화학Ⅰ 9회 60문항 중 29문항 · 점검 dt-teacher-1).
     이제 정답을 회차 파일에서 읽는다 — 화면이 보여 주는 정답표가 회차 파일 jeongsi 정답과 글자 그대로 같은지 본다. */
  await test('OX 채점기 · 정답표가 회차 파일과 같다(화학Ⅰ 9회 · 화학Ⅱ 14회)', async page => {
    await page.goto(BASE + 'OX_grader.html'); await page.waitForTimeout(800);
    assert(!/전 56회 정답 내장/.test(await page.evaluate(() => document.body.innerText)), '«정답 내장» 문구가 남아 있다');
    for (const [c, r] of [['ch1', 9], ['ch2', 14]]) {
      await page.click('#courseSeg button[data-c="' + c + '"]'); await page.waitForTimeout(300);
      await page.selectOption('#roundSel', { label: r + '회' }); await page.waitForTimeout(500);
      await page.click('#modes button[data-m="key"]'); await page.waitForTimeout(200);
      const shown = await page.$$eval('#grid .ox .sel', e => e.map(x => x.textContent).join(''));
      const want = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'round_' + c + '_' + String(r).padStart(2, '0') + '.json'), 'utf8'))
        .jeongsi.items.map(it => it.a).join('');
      assert(shown === want, c + ' ' + r + '회 정답표가 회차 파일과 다르다');
      await page.click('#modes button[data-m="pad"]'); await page.waitForTimeout(100);
    }
  });

  /* ── 5-3. 심화가 안 배운 범위를 내지 않는다 ──────────────────────────
     선생님: "심화문제 나올때 아직 안배운 범위가 나오거나 한 부분이 있는지
     확인하고 안배운문제를 내지 않도록 해줘" (2026-08-15)

     재어 보니 있었다. 이 화면은 **과목 접두만** 보고 뽑아서, 화학Ⅰ 1회를 막
     통과한 학생에게 후보 54개념 중 44개(81%)가 18회까지 가야 배우는 것이었다.
     여기서는 화면에 실제로 뜬 문항 하나하나를 회차 표와 대 본다. */
  await test('challenge · 배운 회차 밖 문항이 안 나온다', async page => {
    await page.goto(BASE + 'challenge.html?course=ch2&round=3'); await page.waitForTimeout(400);
    const txt = await page.evaluate(() => document.body.innerText);
    assert(/3회까지 배운 범위/.test(txt), '어디까지 내는지 화면이 말하지 않는다');
    await page.click('.btn'); await page.waitForTimeout(300);
    /* 여러 번 뽑아도 한 번도 새면 안 된다 — 무작위라 한 판만 보면 놓친다. */
    const bad = await page.evaluate(() => {
      const out = [];
      for (let t = 0; t < 40; t++) {
        start();
        S.qs.forEach(q => {
          if (!/^CH2-/.test(q.c)) return;            // 선수 과목(CH1)은 다 배운 것
          const first = CHALLENGE_ROUND[q.c];
          if (first == null || first > 3) out.push(q.c + '(' + first + '회)');
        });
      }
      return Array.from(new Set(out));
    });
    assert(bad.length === 0, '3회 학생에게 안 배운 개념이 나왔다: ' + bad.slice(0, 8).join(' '));

    /* 자가 눈먼 것이 아닌지 본다 — 문 없이 뽑으면 정말 새는지. */
    const leaks = await page.evaluate(() => {
      const out = [];
      Object.keys(CHALLENGE_BANK).forEach(p => CHALLENGE_BANK[p].forEach(c => {
        if (/^CH2-/.test(c.c) && CHALLENGE_ROUND[c.c] > 3) out.push(c.c);
      }));
      return out;
    });
    assert(leaks.length > 0, '3회 밖 개념이 아예 없으면 이 검사는 아무것도 안 막는다');
  });

  /* 선수 과목은 막지 않는다. 일반화학 학생은 화학Ⅰ·Ⅱ 를 이미 마쳤으므로
     그 개념은 회차와 무관하게 낸다 — 여기까지 막으면 심화가 텅 빈다.
     ⚠ 회차 표를 만드는 자가 과목을 안 보고 세면 이 경계가 무너진다.
       일반화학 회차 파일에 실린 CH1 개념이 «화학Ⅰ 1회» 가 되어, 화학Ⅰ 1회
       학생에게 4회 개념이 나갔다(2026-08-15, 스스로 검토하다 잡음). */
  await test('challenge · 선수 과목은 회차로 막지 않는다', async page => {
    await page.goto(BASE + 'challenge.html?course=gc&round=1'); await page.waitForTimeout(400);
    const got = await page.evaluate(() => {
      const p = poolFor('gc', 1);
      return { pre: p.filter(q => !/^GC-/.test(q.c)).length,
               own: p.filter(q => /^GC-/.test(q.c)).length,
               late: p.filter(q => /^GC-/.test(q.c) && CHALLENGE_ROUND[q.c] > 1).length };
    });
    assert(got.pre > 0, '선수 과목 개념이 하나도 안 나온다');
    assert(got.own > 0, '일반화학 1회 개념이 하나도 안 나온다');
    assert(got.late === 0, '일반화학인데 안 배운 회차가 샜다: ' + got.late);
  });

  /* 배운 것이 12개가 안 되면 **모자란 채로** 낸다. 채우려고 안 배운 것을
     끌어오면 그것이 바로 고치려던 병이다. 그리고 몇 개인지 말한다.

     화학Ⅰ 1회가 실제로 10개였다(12개가 아니다). 처음엔 12로 보였는데, 그건
     회차 표를 만드는 자가 **과목을 안 보고** 세었기 때문이었다 — 일반화학
     회차 파일에 실린 CH1 개념을 «화학Ⅰ 1회» 로 오인했다. 스스로 검토하다
     잡았다. 그래서 여기서는 실데이터로 한 번, 표를 좁혀 한 번 본다.
     (2026-09-11 은행을 회차 파일의 lvl3 문항으로 다시 만든 뒤에는 2개다 —
      1회 정시에 3단계 문항이 둘뿐이라서. 규칙은 그대로, 수만 다시 쟀다.) */
  await test('challenge · 모자라면 모자란 대로 내고 그렇다고 말한다', async page => {
    await page.goto(BASE + 'challenge.html?course=ch1&round=1'); await page.waitForTimeout(400);
    /* 엮기 문장(CHALLENGE_LINK)이 들어오면 그것도 낼 수 있는 문항이다(2026-09-28 반반). */
    const real = await page.evaluate(() => poolFor('ch1', 1)
      .filter((q, i, a) => a.findIndex(x => x.c === q.c) === i).length + linkPoolFor('ch1', 1).length);
    /* 2026-12-21 심화 은행을 깊게(엮기 721 · lvl3 467) 채우자 1회도 12개를 넘는다 — 실데이터에서는
       «모자라면 사실대로» 만 보고(모자랄 때만), 모자란 경우는 아래에서 표를 좁혀 만든다. */
    assert(real > 0, '화학Ⅰ 1회에 낼 문항이 하나도 없다 (' + real + ')');
    const t0 = await page.evaluate(() => document.body.innerText);
    if (real < 12) assert(t0.includes('심화 문항 ' + real + '개'), '실데이터에서 수를 사실대로 안 적었다: ' + real);

    const n = await page.evaluate(() => {
      /* 표를 다섯 개념으로 좁힌다 — 그 다섯은 1회에 배운 것으로, 나머지는 아직
         안 배운 것(99회)으로 둔다. 옛 은행에서는 앞 다섯이 마침 다 1회라 그냥
         잘랐는데, 은행을 회차 파일에서 만들자 앞 다섯의 회차가 섞였다(2026-09-11).
         재는 규칙은 그대로다: 표를 좁히면 후보가 그만큼 줄고 화면이 그 수를 말한다. */
      CHALLENGE_LINK.length = 0;                     // 개념 수만 재려고 엮기 문장은 뺀다
      const keep = Object.keys(CHALLENGE_ROUND).filter(k => /^CH1-/.test(k) && CHALLENGE_BANK.CH1.some(c => c.c === k)).slice(0, 5);
      Object.keys(CHALLENGE_ROUND).forEach(k => { CHALLENGE_ROUND[k] = keep.includes(k) ? 1 : 99; });
      render();
      return poolFor('ch1', 1).filter((q, i, a) => a.findIndex(x => x.c === q.c) === i).length;
    });
    assert(n === 5, '좁혔는데도 개념 수가 안 줄었다: ' + n);
    const txt = await page.evaluate(() => document.body.innerText);
    assert(txt.includes('심화 문항 ' + n + '개'), '문항 수를 사실대로 안 적었다: ' + n);
    assert(/개라 .*문항입니다/.test(txt), '왜 적은지 말하지 않는다');
    await page.click('.btn'); await page.waitForTimeout(300);
    const got = await page.evaluate(() => S.qs.length);
    assert(got === n, '적어 놓은 수와 실제 문항 수가 다르다: ' + got + ' vs ' + n);
    const head = await page.evaluate(() => document.querySelector('h2').textContent);
    assert(head.includes(n + '문항'), '제목은 아직 12문항이라고 한다: ' + head);

    /* 하나도 없으면 «없다» 고 말하고 시작 버튼을 안 준다. */
    const none = await page.evaluate(() => {
      S.view = 'intro';
      Object.keys(CHALLENGE_ROUND).forEach(k => { CHALLENGE_ROUND[k] = 99; });
      render();
      return { txt: document.body.innerText, btn: !!document.querySelector('.btn') };
    });
    assert(/낼 만한 개념이 없습니다/.test(none.txt), '없는데 없다고 안 한다');
    assert(!none.btn, '낼 것이 없는데 시작 버튼이 있다');
  });

  /* 이미 학생들에게 나간 옛 링크에는 회차가 없다. 그때 «다 배웠다» 고 치면
     고친 것이 도로 풀린다 — 지어내지 말고 묻는다. */
  await test('challenge · 회차를 모르면 지어내지 않고 묻는다', async page => {
    await page.goto(BASE + 'challenge.html?course=ch2'); await page.waitForTimeout(400);
    const txt = await page.evaluate(() => document.body.innerText);
    assert(/어디까지 배웠나요/.test(txt), '회차를 안 묻는다');
    assert(!/도전 시작/.test(txt), '회차도 모르는데 바로 풀린다');
    const n = await page.$$eval('.rpick', b => b.length);
    assert(n === 18, '화학Ⅱ 회차 수가 18이 아니다: ' + n);
    const h = await page.$eval('.rpick', b => b.getBoundingClientRect().height);
    assert(h >= 32, '회차 버튼이 손가락보다 작다: ' + h);
    await page.click('.rpick:nth-child(3)'); await page.waitForTimeout(500);
    assert(/round=3/.test(page.url()), '눌러도 회차가 안 붙는다: ' + page.url());
    assert(/3회까지 배운 범위/.test(await page.evaluate(() => document.body.innerText)),
           '고른 회차가 화면에 안 반영된다');
    await assertNoOverflow(page, 'challenge-pick');
  });

  /* 주소는 사람이 고친다. 이상한 값이 와도 **화면이 거짓말하면 안 된다.**
     세 가지가 실제로 그랬다(2026-08-16 에 훑다 잡음):
       · course 가 엉터리면 화학Ⅰ 회차를 보여 줬고, 눌러도 과목이 그대로라
         같은 화면이 다시 떴다 — 무한 반복
       · round=999 면 「999회까지 배운 범위」 라고 적었다 — 그런 회차는 없다
       · round 가 0·음수·글자면 그냥 회차를 물었다(이건 맞다) */
  await test('challenge · 이상한 주소에도 거짓말하지 않는다', async page => {
    const look = async u => {
      await page.goto(BASE + u); await page.waitForTimeout(300);
      return page.evaluate(() => {
        const t = document.body.innerText;
        return { course: /어느 과목인가요/.test(t), round: /어디까지 배웠나요/.test(t),
                 start: !!document.querySelector('.btn'),
                 scope: (t.match(/(\d+)회까지 배운 범위/) || [])[1] || null };
      });
    };
    let r = await look('challenge.html?course=xyz&round=3');
    assert(r.course && !r.start, '모르는 과목인데 문제를 낸다');
    r = await look('challenge.html');
    assert(r.course, '과목도 회차도 없는데 안 묻는다');
    /* 과목을 고르면 회차를 묻는 자리로 넘어가야 한다(같은 화면이 다시 뜨면 안 된다). */
    await page.click('.rpick'); await page.waitForTimeout(400);
    const t2 = await page.evaluate(() => document.body.innerText);
    assert(/어디까지 배웠나요/.test(t2), '과목을 골라도 같은 화면이 다시 뜬다');
    assert(/course=/.test(page.url()), '고른 과목이 주소에 안 붙는다: ' + page.url());

    r = await look('challenge.html?course=ch2&round=999');
    assert(r.scope === '18', '없는 회차를 있다고 적는다: ' + r.scope);
    r = await look('challenge.html?course=gc&round=999');
    assert(r.scope === '10', '과목마다 마지막 회차가 다른데 안 본다: ' + r.scope);
    for (const bad of ['0', '-5', 'abc', '']) {
      r = await look('challenge.html?course=ch2&round=' + bad);
      assert(r.round && !r.start, 'round=' + bad + ' 인데 그냥 문제를 낸다');
    }
    /* 대문자로 와도 같은 과목이다. */
    r = await look('challenge.html?course=CH2&round=3');
    assert(r.scope === '3' && r.start, '대문자 과목을 못 알아본다');
  });

  /* 성적표·응시 화면이 회차를 안 넘기면 위 문이 아무 소용이 없다. */
  await test('challenge · 부르는 쪽이 회차를 같이 넘긴다', async page => {
    for (const f of ['report.html', 'index.html']) {
      const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
      const m = src.match(/challenge\.html\?course=\$\{[^}]+\}([^"']*)/);
      assert(m, f + ' 에 심화 링크가 없다');
      assert(/round=/.test(m[1]), f + ' 이 회차를 안 넘긴다: ' + m[0]);
    }
  });

  /* 푼 결과는 어디에도 안 남는다(저장할지는 선생님이 정할 일). 학생이 한 줄로
     들고 갈 수 있게 「결과 복사」 를 둔다 — 이름 없이, 화면의 수와 같은 수로.
     문구는 pending.html 의 복사 단추와 같은 길로 클립보드에 간다. */
  await test('challenge · 결과 화면에 「결과 복사」 가 있고 누르면 평문이 된다', async page => {
    await page.goto(BASE + 'challenge.html?course=ch2&round=5'); await page.waitForTimeout(400);
    await page.click('.btn'); await page.waitForTimeout(300);
    const want = await page.evaluate(() => {
      /* 앞의 셋은 틀리고 나머지는 맞힌다 — 어느 개념이 «다시 볼 개념» 인지 알고 재려고. */
      S.qs.forEach((q, i) => { S.ans[i] = i < 3 ? (q.a === 'O' ? 'X' : 'O') : q.a; });
      submit();
      const wrong = []; S.qs.slice(0, 3).forEach(q => [q.m].concat(q.kind === 'link' && q.m2 && q.m2 !== q.m ? [q.m2] : [])
        .forEach(m => { if (!wrong.includes(m)) wrong.push(m); }));   // 엮기 문장은 두 개념 다
      return { n: S.qs.length, wrong, text: document.body.innerText };
    });
    assert(want.n === 12, '화학Ⅱ 5회인데 12문항이 아니다: ' + want.n);
    assert(/결과 복사/.test(want.text), '결과 화면에 복사 단추가 없다');
    assert(want.text.includes((want.n - 3) + ' / ' + want.n), '점수가 화면에 없다');
    await page.click('.copybtn'); await page.waitForTimeout(200);
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    const exp = '심화 도전 · 화학Ⅱ 5회 범위 · ' + want.n + '문항 중 ' + (want.n - 3) + ' 맞음 · 다시 볼 개념: ' + want.wrong.join(', ');
    assert(clip === exp, '복사된 문구가 화면과 다르다:\n  ' + clip + '\n  ' + exp);
    assert(!/\n/.test(clip), '한 줄이어야 한다');
    const label = await page.$eval('.copybtn', b => b.textContent);
    assert(/복사됨/.test(label), '눌렀는데 복사됐다고 안 한다: ' + label);
    /* 다 맞으면 «다시 볼 개념: 없음» — 빈 칸을 남기지 않는다. */
    const all = await page.evaluate(() => { S.qs.forEach((q, i) => { S.ans[i] = q.a; }); submit(); return resultText(); });
    assert(/12문항 중 12 맞음 · 다시 볼 개념: 없음$/.test(all), '다 맞았을 때 문구가 틀리다: ' + all);
  }, { clipboard: true });

  /* 「복습하면 좋을 개념」 칩은 이름뿐이었다. 성적표가 쓰는 표(concept-lecture-dt.json
     의 map[mis] → lectures[n].file)로 같은 강의를 건다. 표에 없는 개념은 이름만 —
     없는 강의를 지어내지 않는다. 표가 안 와도(망) 화면은 그대로다. */
  await test('challenge · 복습 칩이 개념 강의로 이어진다 (표에 있는 것만)', async page => {
    const lec = JSON.parse(fs.readFileSync(path.join(ROOT, 'concept-lecture-dt.json'), 'utf8'));
    await page.goto(BASE + 'challenge.html?course=gc&round=10'); await page.waitForTimeout(400);
    await page.click('.btn'); await page.waitForTimeout(300);
    const got = await page.evaluate(map => {
      /* 표에 있는 개념 하나 + 없는 개념 하나를 골라 둘 다 틀린다. */
      const pool = poolFor('gc', 10);
      const on = pool.find(q => map[q.m]), off = pool.find(q => !map[q.m]);
      if (!on || !off) return { miss: !on ? 'mapped' : 'unmapped' };
      S.qs = [on, off]; S.ans = S.qs.map(q => q.a === 'O' ? 'X' : 'O'); submit();
      return { on: on.m, off: off.m };
    }, lec.map);
    assert(!got.miss, '일반화학 10회 후보에 ' + got.miss + ' 개념이 없다 — 검사 전제를 다시 보라');
    await page.waitForFunction(() => window.LEC, null, { timeout: 5000 });
    await page.evaluate(() => render());
    const chips = await page.$$eval('.mchips .mchip', els => els.map(e => ({
      tag: e.tagName, text: e.textContent, href: e.getAttribute('href'), target: e.getAttribute('target') })));
    assert(chips.length === 2, '칩이 둘이 아니다: ' + chips.length);
    const a = chips.find(c => c.text.startsWith(got.on)), b = chips.find(c => c.text.startsWith(got.off));
    assert(a && a.tag === 'A' && a.target === '_blank', '표에 있는 개념인데 링크가 아니다: ' + JSON.stringify(a));
    const file = lec.lectures[lec.map[got.on]].file;
    /* 절이 적힌 개념이면 성적표와 같은 꼬리(#sNN / #q)까지 같아야 한다. 없으면 꼬리도 없다. */
    const sec = (lec.sec || {})[got.on] || '';
    const tail = sec === 'q' ? '#q' : (sec ? '#s' + sec : '');
    /* 강의 쪽 띠(«DT 일반화학 10회에서 틀린 개념입니다»)를 위해 ?from=dt&c=과목&r=회차 가 #절 앞에 온다. */
    assert(a.href === 'https://chemistreal.github.io/exam/' + file + '?from=dt&c=gc&r=10' + tail, '강의 주소가 성적표 규칙과 다르다: ' + a.href);
    assert(b && b.tag === 'SPAN' && !b.href, '표에 없는 개념인데 링크를 지어냈다: ' + JSON.stringify(b));
    const txt = await page.evaluate(() => document.body.innerText);
    assert(/누르면 개념 강의/.test(txt), '링크가 있는데 누르라는 말이 없다');
  });

  await test('challenge · 강의 표가 안 와도 결과 화면은 그대로다', async page => {
    await page.route('**/concept-lecture-dt.json', r => r.abort());
    await page.goto(BASE + 'challenge.html?course=ch1&round=18'); await page.waitForTimeout(400);
    await page.click('.btn'); await page.waitForTimeout(600);
    const r = await page.evaluate(() => {
      S.ans = S.qs.map(q => q.a === 'O' ? 'X' : 'O'); submit();
      const names = []; S.qs.forEach(q => [q.m].concat(q.kind === 'link' && q.m2 && q.m2 !== q.m ? [q.m2] : [])
        .forEach(m => { if (!names.includes(m)) names.push(m); }));   // 칩은 개념 이름마다 하나(엮기 문장은 두 개념)
      return { lec: !!window.LEC, want: names.length, chips: document.querySelectorAll('.mchips .mchip').length,
               links: document.querySelectorAll('.mchips a').length, copy: !!document.querySelector('.copybtn') };
    });
    assert(!r.lec && r.chips === r.want && r.chips > 0 && r.links === 0 && r.copy,
           '표 없이도 이름 칩·복사 단추가 그대로여야 한다: ' + JSON.stringify(r));
  });

  /* ── 강의 링크가 강의 머리가 아니라 **절**까지 간다 (2026-09-11) ─────────
     강의 한 편은 대여섯 절이다. concept-lecture-dt.json 의 sec 표가 절을 알면
     (집필자가 why 에 「lec-060 본문 03절이 …」라고 적어 둔 것) --emit 이 주소 뒤에
     #sNN(본문 절) / #q(확인 문제) 를 붙인다. 여기서 못 박는 것:
     · 표본 하나 — 성적표의 lecFor 가 그 개념을 '…html#sNN' 으로 낸다
     · 전수 — LECMAP·LECUNIT 의 꼬리가 표의 sec 와 **정확히** 같다(있으면 붙고,
       없으면 안 붙는다 — 없는 절을 지어내지 않는다). anchor 가 exam 쪽 파일에
       실제로 있는지는 lec_link.py --check 가 디스크에서 본다. */
  await test('성적표 강의 링크가 절 anchor 를 갖는다(한 개념 표본)', async () => {
    const lec = JSON.parse(fs.readFileSync(path.join(ROOT, 'concept-lecture-dt.json'), 'utf8'));
    const src = fs.readFileSync(path.join(ROOT, 'report.html'), 'utf8');
    const constOf = (name) => {
      const m = src.match(new RegExp('\\nconst ' + name + '=(\\{[^\\n]*\\});\\n'));
      assert(m, name + ' 상수를 못 찾았다');
      return JSON.parse(m[1]);
    };
    const LECMAP = constOf('LECMAP'), LECUNIT = constOf('LECUNIT');
    const at = src.indexOf('function lecFor(');
    assert(at > 0, 'lecFor 를 못 찾았다');
    const lecFor = new Function('LECMAP', 'LECUNIT', src.slice(at, src.indexOf('\n}\n', at) + 3) + '\nreturn lecFor;')(LECMAP, LECUNIT);
    const sec = lec.sec || {};
    const tail = k => sec[k] ? (sec[k] === 'q' ? '#q' : '#s' + sec[k]) : '';
    /* (1) 표본: 본문 절이 적힌 map 개념 하나 */
    const mis = Object.keys(sec).find(k => k.indexOf('|') < 0 && lec.map[k] && /^\d\d$/.test(sec[k]));
    assert(mis, '본문 절이 적힌 개념이 하나도 없다');
    const want = lec.base + lec.lectures[lec.map[mis]].file + '#s' + sec[mis];
    assert(lecFor(mis, '', '') === want, mis + ' 의 주소가 절까지 안 간다: ' + lecFor(mis, '', '') + ' (기대 ' + want + ')');
    /* (2) 확인 문제만 근거인 개념은 #q */
    const qm = Object.keys(sec).find(k => k.indexOf('|') < 0 && lec.map[k] && sec[k] === 'q');
    if (qm) assert(/\.html#q$/.test(lecFor(qm, '', '')), qm + ' 이 확인 문제로 안 간다: ' + lecFor(qm, '', ''));
    /* (3) 절이 없는 개념은 꼬리 없이 강의 머리로 */
    const plain = Object.keys(lec.map).find(k => !sec[k]);
    assert(plain && lecFor(plain, '', '').indexOf('#') < 0, '절이 없는 개념에 꼬리를 지어냈다: ' + plain + ' → ' + lecFor(plain, '', ''));
    /* (4) 전수: 두 상수의 꼬리가 표와 같다 */
    let n = 0;
    [LECMAP, LECUNIT].forEach(T => Object.keys(T).forEach(k => {
      const h = T[k], i = h.indexOf('#'), got = i < 0 ? '' : h.slice(i);
      assert(got === tail(k), k + ' 의 꼬리가 표와 다르다: ' + got + ' vs ' + tail(k));
      if (got) n++;
    }));
    assert(n === Object.keys(sec).length, '절 anchor 붙은 주소 수가 표와 다르다: ' + n + ' vs ' + Object.keys(sec).length);
  });

  /* ── 강의 문이 ?from=dt 를 달고, 일부만 맞는 자리는 회색 한 줄을 단다 (2026-09-28) ──
     · exam 의 강의는 ?from=dt&c=<과목>&r=<회차> 로 열리면 «DT 화학Ⅰ 12회에서 틀린 개념입니다» 띠를
       띄운다. 그 꼬리는 **#절 앞**에 와야 한다(뒤에 오면 절 이름의 일부가 된다). LECMAP 은 그대로다.
     · 과목·회차를 모르면 ?from=dt 만 — 없는 회차를 지어내지 않는다.
     · LECNOTE(부분 적합 한 줄)는 강의 문 아래 한 줄로 「§03 참고 · …」/「확인 문제 참고 · …」.
       글은 이스케이프한다. note 가 없는 자리엔 줄을 만들지 않는다. */
  await test('성적표 강의 문 · ?from=dt 꼬리와 부분 적합 한 줄', async () => {
    const lec = JSON.parse(fs.readFileSync(path.join(ROOT, 'concept-lecture-dt.json'), 'utf8'));
    const src = fs.readFileSync(path.join(ROOT, 'report.html'), 'utf8');
    const constOf = (name) => JSON.parse(src.match(new RegExp('\\nconst ' + name + '=(\\{[^\\n]*\\});\\n'))[1]);
    const LECMAP = constOf('LECMAP'), LECUNIT = constOf('LECUNIT'), LECNOTE = constOf('LECNOTE');
    const fnSrc = name => { const at = src.indexOf('function ' + name + '('); assert(at > 0, name + ' 를 못 찾았다');
      return src.slice(at, src.indexOf('\n}\n', at) + 3); };
    /* 2026-12-22 에 강의를 보강해 «일부만 맞는 자리» 가 하나도 없게 됐다. 한 줄을 다는 길은 그대로 있어야 하므로
       자리마다 시험용 한 줄을 얹어 본다(표에 다시 생겨도 이 검사는 그대로 선다). */
    const first = (o, re, bar) => Object.keys(o).find(k => (k.indexOf('|') > 0) === bar && re.test(o[k] || ''));
    const bodyK = first(LECMAP, /#s\d\d$/, false), qK = first(LECMAP, /#q$/, false), uK = first(LECUNIT, /#s\d\d$/, true);
    const NOTE = Object.assign({}, LECNOTE); [bodyK, qK, uK].forEach(k => { NOTE[k] = '<시험용> 한 줄'; });
    const api = new Function('LECMAP', 'LECUNIT', 'LECNOTE', 'rEsc',
      ['lecFor', 'lecScopedKey', 'lecNoteFor', 'lecDtHref', 'lecLinkHTML'].map(fnSrc).join('\n')
      + '\nreturn { lecFor: lecFor, lecLinkHTML: lecLinkHTML, lecDtHref: lecDtHref };')(LECMAP, LECUNIT, NOTE,
      t => String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));
    /* 표와 같다 — 키는 map·byUnit 안, 글은 40자 이하 */
    assert(JSON.stringify(LECNOTE) === JSON.stringify(lec.note), 'LECNOTE 가 표의 note 와 다르다 — lec_link.py --emit');
    Object.keys(LECNOTE).forEach(k => {
      assert(LECMAP[k] || LECUNIT[k], 'note 가 강의 없는 자리에 붙었다: ' + k);
      assert(LECNOTE[k].length <= 40, 'note 가 40자를 넘는다: ' + k);
    });
    /* (1) ?from=dt 는 #절 앞에 — 과목·회차를 알 때만 c·r */
    assert(api.lecDtHref('https://x/lec-1.html#s03', 'ch1', 12) === 'https://x/lec-1.html?from=dt&c=ch1&r=12#s03', '꼬리가 #절 앞에 안 온다');
    assert(api.lecDtHref('https://x/lec-1.html#q', 'gc', '4') === 'https://x/lec-1.html?from=dt&c=gc&r=4#q', '확인 문제 주소에 꼬리가 틀리다');
    assert(api.lecDtHref('https://x/lec-1.html', 'ch2', 7) === 'https://x/lec-1.html?from=dt&c=ch2&r=7', '절 없는 주소에 꼬리가 틀리다');
    assert(api.lecDtHref('https://x/lec-1.html#s01', '', 5) === 'https://x/lec-1.html?from=dt#s01', '과목을 모르는데 c 를 지어냈다');
    assert(api.lecDtHref('https://x/lec-1.html#s01', 'ch1', null) === 'https://x/lec-1.html?from=dt#s01', '회차를 모르는데 r 을 지어냈다');
    assert(api.lecDtHref('https://x/lec-1.html', 'xx', 3) === 'https://x/lec-1.html?from=dt', '모르는 과목 이름을 그대로 실었다');
    /* (2) note 있는 map 자리 — 본문 절이면 「§NN 참고 · 」 */
    assert(bodyK && qK && uK, '본문 절 · 확인 문제 · 단원별 자리 가운데 없는 것이 있다');
    const h1 = api.lecLinkHTML(bodyK, 'ch1', '', 9), s1 = LECMAP[bodyK].slice(-2);
    assert(h1.indexOf('href="' + LECMAP[bodyK].replace('#', '?from=dt&amp;c=ch1&amp;r=9#') + '"') > 0, '강의 문 주소가 틀리다: ' + h1);
    assert(h1.indexOf('<div class="muted lecnote">§' + s1 + ' 참고 · &lt;시험용&gt; 한 줄') > 0, '부분 적합 한 줄이 없다(또는 글을 날로 넣었다): ' + h1);
    /* (3) note 있는 확인 문제 자리 — 「확인 문제 참고 · 」 */
    assert(api.lecLinkHTML(qK, 'gc', '', 4).indexOf('>확인 문제 참고 · ') > 0, qK + ' 의 한 줄이 확인 문제를 안 가리킨다');
    /* (4) byUnit 자리의 note 는 그 단원으로 찾는다 */
    {
      const cu = uK.split('|')[0], mis = uK.split('|')[1], c = cu.split('/')[0], u = cu.slice(c.length + 1);
      assert(api.lecLinkHTML(mis, c, u, 3).indexOf('lecnote') > 0, uK + ' 의 한 줄이 안 뜬다');
    }
    /* (5) note 없는 자리엔 줄이 없다 */
    const plain = Object.keys(LECMAP).find(k => !NOTE[k]);
    assert(api.lecLinkHTML(plain, 'ch1', '', 2).indexOf('lecnote') < 0, '표시할 것이 없는데 한 줄을 만들었다: ' + plain);
  });

  /* lec-sys-10 — 같은 이름이 단원마다 다른 강의로 가는 개념은 byUnit 키(«과목/단원|이름»)에만 있다. 「이번 주 확인할 개념」·
     심화·부모님 자료·Word 고질은 단원을 '' 로 넘겨 강의 문이 사라졌다. 과목 안에서 강의가 하나면 그것, 여럿이면
     그 학생이 마지막으로 틀린 단원의 것, 그래도 모르면 걸지 않는다(엉뚱한 단원 강의를 걸지 않게). */
  await test('성적표 강의 문 · 단원 없이 온 이름도 과목 안에서 찾는다 · 단원마다 갈리면 마지막으로 틀린 단원', async page => {
    await page.goto(BASE + 'report.html'); await page.waitForTimeout(1200);
    const r = await page.evaluate(() => {
      const one = [['ch1', '농도 환산'], ['ch2', '농도 환산'], ['ch2', '동적 평형'], ['gc', '동적 평형'], ['gc', '비활성 기체']]
        .map(([c, m]) => [c, m, lecFor(m, c, ''), lecLinkHTML(m, c, '', 3)]);
      const keep = window._deepWrong;
      const noHint = [lecFor('비활성 기체', 'ch1', ''), lecFor('자기성', 'gc', '')];
      window._deepWrong = [{ mis: '비활성 기체', unit: 'Ⅲ-2' }, { mis: '자기성', unit: '분자' }];
      const hint = [lecFor('비활성 기체', 'ch1', ''), lecFor('자기성', 'gc', '')];
      window._deepWrong = keep;
      return { one, noHint, hint, withUnit: lecFor('비활성 기체', 'ch1', 'Ⅱ-4') };
    });
    r.one.forEach(([c, m, h, html]) => assert(h && /leclink/.test(html), c + ' «' + m + '» 강의 문이 없다(단원 없이)'));
    assert(/lec-054/.test(r.one[1][2]) && /lec-050/.test(r.one[2][2]), '과목 안의 강의가 아니다: ' + r.one[1][2] + ' · ' + r.one[2][2]);
    assert(r.noHint.every(h => h === ''), '단원마다 갈리는 이름인데 단원을 모르면서 강의를 걸었다: ' + r.noHint.join(' · '));
    assert(/lec-078/.test(r.hint[0]) && /lec-006/.test(r.hint[1]), '마지막으로 틀린 단원의 강의가 아니다: ' + r.hint.join(' · '));
    assert(/lec-011/.test(r.withUnit), '단원을 넘기면 그 단원 강의여야 한다: ' + r.withUnit);
  });

  /* lec-sys-11 — 확인 문제(#q)로 잇는 자리는 해설 한 문항이 근거인데, 그 문항은 exam 쪽에서 다시 뽑힌다.
     근거 글자(qref)가 사라지면, qref 가 비면, 이어진 수가 줄면, 바닥 파일이 없으면 자가 빨간불이어야 한다.
     exam 저장소 대신 임시 폴더에 강의 껍데기를 만들어 재므로 CI 에서도 같은 값이 나온다. */
  await test('강의 링크 자 · 확인 문제 근거 글자 · 바닥 파일 — 사라지거나 줄면 빨간불', async page => {
    const { execFileSync } = require('child_process');
    const code = `
import contextlib, io, json, os, sys, tempfile
sys.path.insert(0, os.path.join(${JSON.stringify(ROOT)}, 'tools'))
import lec_link as L
T = tempfile.mkdtemp()
doc = L.load(L.MAP)
def write(d, drop=None):
    pages = {}
    for k, x in d['sec'].items():
        n = d['byUnit'].get(k) or d['map'].get(k)
        p = pages.setdefault(n, {'a': set(), 'q': []})
        p['a'].add('q' if x == 'q' else 's' + x)
        if x == 'q' and k != drop: p['q'].append(d['qref'].get(k, ''))
    for n, p in pages.items():
        body = ''.join('<div class="sec" id="%s"></div>' % a for a in sorted(p['a']) if a != 'q')
        body += '<div class="sec lq" id="q"><p>%s</p><p class="lq__src">끝</p></div>' % '</p><p>'.join(x.replace('&', '&amp;').replace('<', '&lt;') for x in p['q'])
        body += '<div class="hw">%s</div>' % (doc['qref'].get(drop, '') if drop else '')
        io.open(os.path.join(T, d['lectures'][n]['file']), 'w', encoding='utf-8').write(body)
def run(d=None, seal=None, drop=None):
    m = os.path.join(T, 'map.json'); io.open(m, 'w', encoding='utf-8').write(json.dumps(d or doc, ensure_ascii=False))
    write(d or doc, drop)
    keep = L.MAP, L.SEAL, L.EXAM
    L.MAP, L.SEAL, L.EXAM = m, seal or keep[1], T
    sys.argv = ['lec_link.py', '--check']
    out = io.StringIO()
    with contextlib.redirect_stdout(out): rc = L.main()
    L.MAP, L.SEAL, L.EXAM = keep
    return [rc, out.getvalue()]
cp = lambda: json.loads(json.dumps(doc))
q = sorted(k for k, x in doc['sec'].items() if x == 'q')
where = lambda k: doc['byUnit'].get(k) or doc['map'].get(k)
solo = next(k for k in q if '|' not in k and not any(j != k and where(j) == where(k) for j in q))
r = {'n': len(q), 'solo': solo + ' → ' + where(solo) + '#q', 'ok': run(), 'gone': run(drop=solo)}
d = cp(); d['qref'].pop(q[0]); r['none'] = run(d)
d = cp(); d['qref'][q[0]] = '차'; r['short'] = run(d)
hi = os.path.join(T, 'hi.json'); was = L.load(L.SEAL)['바닥']
io.open(hi, 'w', encoding='utf-8').write(json.dumps({'바닥': {'문항': was['문항'] + 1, '오개념': was['오개념']}}))
r['less'] = run(seal=hi); r['noseal'] = run(seal=os.path.join(T, 'none.json'))
print(json.dumps(r))
`;
    const r = JSON.parse(execFileSync('python3', ['-c', code], { encoding: 'utf8', maxBuffer: 16 << 20 }).trim().split('\n').pop());
    /* 2026-12-22 에 70 → 36 — 강의가 보강되어 본문 절로 옮긴 만큼 줄었다(더 줄어도 좋은 일이다). 여기서는 «하나도 못 세는데 통과» 만 막는다. */
    assert(r.n >= 10, '확인 문제로 잇는 자리가 너무 적다: ' + r.n);
    assert(r.ok[0] === 0, '멀쩡한 표인데 빨간불이다: ' + r.ok[1].slice(-300));
    assert(r.gone[0] === 1 && r.gone[1].indexOf('사라졌다** 1: ' + r.solo) > 0, '근거 글자가 확인 문제에서 빠졌는데 못 잡았다(숙제 칸에만 남은 글자를 확인 문제로 읽나): ' + r.gone[1].slice(-300));
    assert(r.none[0] === 1 && /근거 글자\(qref\)가 없다 1/.test(r.none[1]), 'qref 가 빈 자리를 못 잡았다');
    assert(r.short[0] === 1 && /너무 짧거나/.test(r.short[1]), '한 글자짜리 근거를 받았다');
    assert(r.less[0] === 1 && /줄었다\*\* — 이어진 문항/.test(r.less[1]), '이어진 문항이 줄었는데 초록이다');
    assert(r.noseal[0] === 1 && /바닥 파일이 없다/.test(r.noseal[1]), '바닥 파일이 없는데 초록이다');
  });

  /* 은행의 문장·개념 이름·해설은 JSON 글자 그대로다. innerHTML 에 날로 넣으면
     「Q<K 정반응·Q>K 역반응」 의 <K …> 가 태그로 먹혀 『QK 역반응』 이 된다 —
     2026-09-11 은행을 회차 파일에서 다시 만들며 GC-123 에서 실제로 그랬다.
     여기서는 은행에서 그런 해설을 찾아(없으면 지어낸 문장만) 화면 글자가 원문과
     같은지, 태그가 하나도 안 생기는지 본다. */
  await test('challenge · 은행 글자(<·&·")가 HTML 로 먹히지 않는다', async page => {
    await page.goto(BASE + 'challenge.html?course=gc&round=10'); await page.waitForTimeout(400);
    await page.click('.btn'); await page.waitForTimeout(300);
    const r = await page.evaluate(() => {
      const strip = t => (t || '').replace(/\*\*(.+?)\*\*/g, '$1');
      let real = null;
      Object.keys(CHALLENGE_BANK).some(p => CHALLENGE_BANK[p].some(c => {
        if (/<[A-Za-z]/.test(c.ol || '') && c.forms.length) { real = { c: c.c, m: c.m, ol: c.ol, a: c.forms[0].a, s: c.forms[0].s }; return true; }
        return false; }));
      const fake = { c: 'ZZ-1', m: '<b>x</b>"&', ol: 'a<b>c & d', a: 'O', s: 'pH<7 & <i>i</i> "q"' };
      S.qs = real ? [real, fake] : [fake]; S.ans = S.qs.map(() => null); S.view = 'quiz'; render();
      const quiz = Array.from(document.querySelectorAll('.qs')).map(e => e.textContent);
      S.ans = S.qs.map(q => q.a === 'O' ? 'X' : 'O'); submit();
      return { real: real && real.c, quiz,
               want: S.qs.map(q => ({ s: q.s, m: q.m, ol: strip(q.ol) })),
               res: Array.from(document.querySelectorAll('.card .qs')).map(e => e.textContent),
               mis: Array.from(document.querySelectorAll('.qmis')).map(e => e.textContent),
               fb: Array.from(document.querySelectorAll('.fb')).map(e => e.textContent),
               tags: document.querySelectorAll('.qs b,.qs i,.fb b,.fb i,.fb k,.qmis b').length };
    });
    r.want.forEach((w, i) => {
      assert(r.quiz[i] === w.s, '퀴즈 문장이 원문과 다르다: ' + r.quiz[i] + ' vs ' + w.s);
      assert(r.res[i] === w.s, '결과 문장이 원문과 다르다: ' + r.res[i] + ' vs ' + w.s);
      assert(r.mis[i] === w.m, '개념 이름이 원문과 다르다: ' + r.mis[i] + ' vs ' + w.m);
      assert(r.fb[i].endsWith(' · ' + w.ol), '해설이 원문과 다르다: ' + r.fb[i] + ' vs ' + w.ol);
    });
    assert(r.tags === 0, '은행 글자가 태그가 됐다: ' + r.tags);
  });

  /* ── 5-4. 심화의 뜻 = 반반 · 선수 과목 3까지 · 기록한다 (선생님 결정 2026-09-28) ──
     절반은 약한 개념의 lvl3 문장(성적표가 &mis= 로 넘기는 이름), 절반은 두 개념을 엮는
     문장(CHALLENGE_LINK). 화학Ⅱ·일반화학의 선수 과목 문항은 12 중 3까지. 다 푼 한 판은
     &stu= 가 있을 때만 시트로 보낸다(kind:'challenge'). */
  await test('challenge · 약한 개념(&mis=)을 먼저 낸다 · 이름은 엔진과 같은 대표 이름으로', async page => {
    await page.goto(BASE + 'challenge.html?course=ch2&round=10'); await page.waitForTimeout(300);
    /* 화학Ⅱ 10회 범위의 화학Ⅱ 개념에만 닿는 이름 다섯 + 없는 이름 하나. 옛 이름(대표 이름이
       아닌 것)도 하나 섞는다 — 대표 이름으로 바꿔 맞대야 닿는다. */
    const pick = await page.evaluate(() => {
      const inScope = c => /^CH2-/.test(c) && CHALLENGE_ROUND[c] != null && CHALLENGE_ROUND[c] <= 10
        && CHALLENGE_BANK.CH2.some(x => x.c === c);
      const good = Object.keys(CHALLENGE_MIS).filter(m => CHALLENGE_MIS[m].every(inScope));
      const alias = Object.keys(CHALLENGE_CANON).find(k => good.includes(CHALLENGE_CANON[k]));
      const names = good.filter(m => m !== (alias && CHALLENGE_CANON[alias])).slice(0, 4);
      const set = {}; names.concat(alias ? [CHALLENGE_CANON[alias]] : []).forEach(m => CHALLENGE_MIS[m].forEach(c => { set[c] = 1; }));
      return { names, alias, canon: alias && CHALLENGE_CANON[alias], set: Object.keys(set) };
    });
    assert(pick.names.length === 4 && pick.alias, '검사 전제: 범위 안 이름 넷과 옛 이름 하나가 있어야 한다 ' + JSON.stringify(pick));
    const mis = pick.names.concat(['  ' + pick.alias + ' ', '없는 개념 이름']).join('|');
    await page.goto(BASE + 'challenge.html?course=ch2&round=10&mis=' + encodeURIComponent(mis)); await page.waitForTimeout(300);
    const want = Math.min(6, pick.set.length);
    const intro = await page.evaluate(() => document.body.innerText);
    assert(intro.includes('약했던 개념 가운데 ' + want + '개'), '몇 개를 먼저 내는지 사실대로 안 적는다: ' + intro.slice(0, 400));
    const got = await page.evaluate(set => {
      const out = [];
      for (let t = 0; t < 30; t++) {
        start();
        out.push({ n: S.qs.length, hit: S.qs.filter(q => set.includes(q.c)).length,
                   weak: S.qs.filter(q => q.kind === 'weak').length,
                   weakOut: S.qs.filter(q => q.kind === 'weak' && !set.includes(q.c)).length,
                   late: S.qs.filter(q => /^CH2-/.test(q.c) && !(CHALLENGE_ROUND[q.c] <= 10)).length });
      }
      return out;
    }, pick.set);
    got.forEach(g => {
      assert(g.n === 12, '12문항이 아니다: ' + g.n);
      assert(g.hit >= want && g.weak === want, '약한 개념이 ' + want + '개 먼저 나와야 한다: ' + JSON.stringify(g));
      assert(g.weakOut === 0, '약한 개념이 아닌 것을 약한 개념이라 셌다');
      assert(g.late === 0, '약한 개념이라도 안 배운 회차는 안 된다');
    });
    /* 옛 이름 하나만 넘겨도 대표 이름의 개념에 닿는다 */
    await page.goto(BASE + 'challenge.html?course=ch2&round=10&mis=' + encodeURIComponent(pick.alias)); await page.waitForTimeout(300);
    const one = await page.evaluate(canon => { start(); return S.qs.filter(q => q.kind === 'weak').map(q => q.c)
      .every(c => CHALLENGE_MIS[canon].includes(c)) && S.qs.some(q => q.kind === 'weak'); }, pick.canon);
    assert(one, '옛 이름(' + pick.alias + ')이 대표 이름(' + pick.canon + ')의 개념에 안 닿는다');
    /* &mis= 가 없으면 그렇다고 말하고, 약한 개념 갈래는 0 */
    await page.goto(BASE + 'challenge.html?course=ch2&round=10'); await page.waitForTimeout(300);
    const none = await page.evaluate(() => { start(); return { w: S.qs.filter(q => q.kind === 'weak').length, n: S.qs.length }; });
    assert(none.w === 0 && none.n === 12, '넘겨받은 것이 없는데 약한 개념이라 셌다: ' + JSON.stringify(none));
  });

  await test('challenge · 선수 과목은 12문항 중 3까지 (약한 개념이 선수 과목이어도)', async page => {
    await page.goto(BASE + 'challenge.html?course=ch2&round=17'); await page.waitForTimeout(300);
    const r = await page.evaluate(() => {
      const out = { n: [], pre: [] };
      for (let t = 0; t < 40; t++) { start(); out.n.push(S.qs.length); out.pre.push(S.qs.filter(q => /^CH1-/.test(q.c)).length); }
      /* 자가 눈먼 것이 아닌지: 상한 없이 뽑으면 화학Ⅰ 이 3을 넘는가 */
      const pool = poolFor('ch2', 17), uniq = pool.filter((q, i, a) => a.findIndex(x => x.c === q.c) === i);
      out.poolPre = uniq.filter(q => /^CH1-/.test(q.c)).length; out.poolAll = uniq.length;
      return out;
    });
    assert(r.poolPre > 3, '검사 전제: 화학Ⅰ 후보가 3보다 많아야 한다');
    assert(r.n.every(n => n === 12), '화학Ⅱ 17회인데 12문항이 아니다: ' + r.n.join(','));
    assert(Math.max.apply(null, r.pre) <= 3, '화학Ⅰ 이 3문항을 넘었다: ' + r.pre.join(','));
    /* 약한 개념이 전부 화학Ⅰ 이어도 3까지 */
    const ch1Names = await page.evaluate(() => Object.keys(CHALLENGE_MIS)
      .filter(m => CHALLENGE_MIS[m].every(c => /^CH1-/.test(c))).slice(0, 6));
    await page.goto(BASE + 'challenge.html?course=ch2&round=17&mis=' + encodeURIComponent(ch1Names.join('|'))); await page.waitForTimeout(300);
    const w = await page.evaluate(() => { const o = []; for (let t = 0; t < 30; t++) { start();
      o.push({ pre: S.qs.filter(q => /^CH1-/.test(q.c)).length, weak: S.qs.filter(q => q.kind === 'weak').length, n: S.qs.length }); } return o; });
    w.forEach(x => assert(x.pre <= 3 && x.weak <= 3 && x.n === 12, '약한 개념이 선수 과목이면 3에 든다: ' + JSON.stringify(x)));
    assert(w.some(x => x.weak === 3), '화학Ⅰ 약한 개념이 하나도 안 나온다');
    /* 일반화학 1회: 선수 과목이 3에서 멈추므로 12가 안 된다 — 수를 사실대로 말한다 */
    await page.goto(BASE + 'challenge.html?course=gc&round=1'); await page.waitForTimeout(300);
    const gc = await page.evaluate(() => {
      const own = poolFor('gc', 1).filter((q, i, a) => /^GC-/.test(q.c) && a.findIndex(x => x.c === q.c) === i).length;
      start(); return { own, links: linkPoolFor('gc', 1).length, n: S.qs.length, pre: S.qs.filter(q => !/^GC-/.test(q.c)).length };
    });
    assert(gc.pre <= 3 && gc.n === Math.min(12, gc.own + 3 + gc.links), '일반화학 1회 문항 수가 규칙과 다르다: ' + JSON.stringify(gc));
    await page.evaluate(() => { S.view = 'intro'; render(); });
    const gt = await page.evaluate(() => document.body.innerText);
    assert(gt.includes('심화 문항 ' + gc.n + '개') && /선수 과목 문항은 12문항 중 3개까지/.test(gt), '상한과 문항 수를 화면이 말하지 않는다');
  });

  /* 엮기 문장은 연결 파일 → tools/challenge_bank.py → 화면 으로 온다. 작은 연결 파일
     (tests/fixtures/challenge_link.json)로 그 길을 통째로 잰다 — 저장소의 파일은 안 건드리고,
     자가 만든 화면을 요청 가로채기로 내준다. 연결 파일에는 일부러 틀린 것도 넣었다:
     적어 온 first_round 가 이른 것(8번 · 17회로 늦춰야 한다), 화학Ⅰ 문장에 화학Ⅱ 개념(10번 · 빼야 한다),
     정답이 O/X 가 아닌 것(12번), 같은 문장 두 번(13번). */
  await test('challenge · 두 개념 엮기 절반 (연결 파일 → 생성기 → 화면)', async page => {
    const { execFileSync } = require('child_process');
    const html = execFileSync('python3', [path.join(ROOT, 'tools', 'challenge_bank.py'), '--page-with-link',
      path.join(ROOT, 'tests', 'fixtures', 'challenge_link.json')], { encoding: 'utf8', maxBuffer: 64 << 20 });
    assert(/const CHALLENGE_LINK=\[\{/.test(html), '생성기가 엮기 문장을 안 실었다');
    await page.route('**/challenge.html*', route => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }));
    await page.goto(BASE + 'challenge.html?course=ch2&round=3'); await page.waitForTimeout(300);
    const r = await page.evaluate(() => {
      const L = CHALLENGE_LINK.map(e => e.s.match(/문장 (\d+)/)[1] + ':' + e.first_round);
      const runs = [];
      for (let t = 0; t < 30; t++) { start();
        runs.push({ n: S.qs.length, link: S.qs.filter(q => q.kind === 'link').map(q => +q.s.match(/문장 (\d+)/)[1]) }); }
      return { L, runs, intro: (S.view = 'intro', render(), document.body.innerText) };
    });
    assert(r.L.join(',') === '1:2,2:2,3:2,4:2,5:2,6:2,7:2,8:17,9:17,11:1', '생성기가 연결 파일을 잘못 걸렀다: ' + r.L.join(','));
    r.runs.forEach(x => {
      assert(x.n === 12, '12문항이 아니다: ' + x.n);
      assert(x.link.length === 6, '엮기 문장이 6개가 아니다: ' + x.link.join(','));
      assert(x.link.every(k => k >= 1 && k <= 7), '범위 밖·다른 과목 엮기 문장이 나왔다: ' + x.link.join(','));
      assert(new Set(x.link).size === 6, '같은 엮기 문장이 두 번 나왔다');
    });
    assert(/두 개념을 엮는 문장 6개/.test(r.intro), '엮기 문장 수를 안 말한다: ' + r.intro.slice(0, 500));
    /* 결과 화면: 두 갈래를 따로 센다. 엮기 문장만 다 틀리고 나머지는 다 맞힌다. */
    const res = await page.evaluate(() => {
      start(); S.ans = S.qs.map(q => q.kind === 'link' ? (q.a === 'O' ? 'X' : 'O') : q.a); submit();
      const rows = Array.from(document.querySelectorAll('.halves .half')).map(e => e.innerText.replace(/\s+/g, ' ').trim());
      const chips = Array.from(document.querySelectorAll('.mchips .mchip')).map(e => e.textContent.replace('▶ 강의', ''));
      const want = []; S.qs.filter(q => q.kind === 'link').forEach(q => [q.m, q.m2].forEach(m => { if (m && !want.includes(m)) want.push(m); }));
      return { rows, chips, want, copy: resultText() };
    });
    assert(res.rows.some(t => t === '두 개념 엮기 6문항 중 0'), '엮기 갈래를 따로 안 센다: ' + res.rows.join(' / '));
    assert(res.rows.some(t => /^(약한 개념 다시|배운 개념에서 채움) 6문항 중 6$/.test(t)), '나머지 갈래 수가 틀리다: ' + res.rows.join(' / '));
    assert(res.want.every(m => res.chips.includes(m)), '엮기 문장을 틀렸는데 두 개념이 다 복습 칩에 안 뜬다');
    assert(/6문항 중 0|12문항 중 6/.test(res.copy), '복사 문구의 수가 이상하다: ' + res.copy);
    /* 엮기 문장이 모자라면 나머지를 배운 개념에서 채워 12를 지킨다 */
    const short = await page.evaluate(() => { CHALLENGE_LINK.splice(2); start();
      return { n: S.qs.length, link: S.qs.filter(q => q.kind === 'link').length }; });
    assert(short.n === 12 && short.link === 2, '엮기 문장이 둘뿐일 때 12를 못 채운다: ' + JSON.stringify(short));
    /* 1회에는 엮기 문장이 아직 없다(모두 2회부터) — 그렇다고 말한다 */
    await page.goto(BASE + 'challenge.html?course=ch2&round=1'); await page.waitForTimeout(300);
    const r1 = await page.evaluate(() => ({ t: document.body.innerText, n: linkPoolFor('ch2', 1).length }));
    assert(r1.n === 0 && /이 회차 범위에는 아직 없어/.test(r1.t), '범위에 엮기 문장이 없다고 안 한다');
    /* 다른 과목 학생에게는 안 나간다: 일반화학 1회에는 11번 하나만 */
    await page.goto(BASE + 'challenge.html?course=gc&round=1'); await page.waitForTimeout(300);
    const g = await page.evaluate(() => linkPoolFor('gc', 1).map(q => q.c));
    assert(g.join(',') === 'GC-001', '일반화학 엮기 문장이 이상하다: ' + g.join(','));
  });

  await test('challenge · 기록: &stu= 가 있을 때만 kind:challenge 로 보낸다 · 결과는 기다리지 않는다', async page => {
    const posts = []; let mode = 'slow';
    await page.route('**/macros/s/**', async route => {
      const req = route.request();
      if (req.method() !== 'POST') return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
      posts.push(JSON.parse(req.postData() || '{}'));
      if (mode === 'dead') return route.abort();
      if (mode === 'slow') await new Promise(r => setTimeout(r, 1500));
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
    });
    const finish = () => page.evaluate(() => { start(); S.ans = S.qs.map((q, i) => i % 4 === 0 ? (q.a === 'O' ? 'X' : 'O') : q.a); submit();
      return { t: S.qs.length, ok: S.qs.filter((q, i) => S.ans[i] === q.a).length,
               kinds: S.qs.map(q => q.kind), cs: S.qs.map(q => q.kind === 'link' ? q.c + '+' + q.c2 : q.c),
               shown: !!document.querySelector('.result .score'), line: (document.getElementById('savest') || {}).textContent || '' }; });
    /* stu 없음 → 아무것도 안 보낸다. 「결과 복사」 는 그대로. */
    await page.goto(BASE + 'challenge.html?course=ch2&round=5'); await page.waitForTimeout(300);
    let a = await finish(); await page.waitForTimeout(400);
    assert(posts.length === 0, 'stu 가 없는데 보냈다');
    assert(a.shown && !a.line && await page.$('.copybtn'), 'stu 가 없을 때 결과·복사 단추가 그대로여야 한다');
    /* stu 있음 → 결과는 바로, 저장 줄은 «저장 중» → «저장됨» */
    const mis = await page.evaluate(() => Object.keys(CHALLENGE_MIS).filter(m => CHALLENGE_MIS[m].every(c => /^CH2-/.test(c) && CHALLENGE_ROUND[c] <= 5)).slice(0, 3));
    await page.goto(BASE + 'challenge.html?course=ch2&round=5&stu=abc123def&mis=' + encodeURIComponent(mis.join('|'))); await page.waitForTimeout(300);
    a = await finish();
    assert(a.shown && /저장 중/.test(a.line), '결과가 저장을 기다리거나 저장 중이라고 안 한다: ' + a.line);
    await page.waitForFunction(() => /저장됨/.test((document.getElementById('savest') || {}).textContent || ''), null, { timeout: 5000 });
    assert(posts.length === 1, '한 번 보내야 한다: ' + posts.length);
    const p = posts[0], cnt = k => a.kinds.filter(x => x === k).length;
    assert(p.kind === 'challenge' && p.stu === 'abc123def' && p.course === 'ch2' && p.round === 5, '보낸 꼴이 틀리다: ' + JSON.stringify(p));
    assert(p.n === a.t && p.ok === a.ok && p.weakN === cnt('weak') && p.linkN === cnt('link') && p.weakN > 0, '수가 화면과 다르다: ' + JSON.stringify(p));
    assert(p.weakOk <= p.weakN && p.linkOk <= p.linkN && JSON.stringify(p.concepts) === JSON.stringify(a.cs), '개념 목록이 화면과 다르다');
    assert(p.isTest === false && !('name' in p) && !('school' in p), '이름·학교는 안 보낸다');
    /* 틀린 문항만 다시 풀기는 기록하지 않는다 */
    await page.evaluate(() => { retryWrong(); S.ans = S.qs.map(q => q.a); submit(); });
    await page.waitForTimeout(400);
    assert(posts.length === 1, '다시 풀기까지 보냈다');
    assert(/따로 기록하지 않습니다/.test(await page.evaluate(() => document.getElementById('savest').textContent)), '다시 풀기는 기록 안 한다고 안 한다');
    /* 망이 끊기면 «저장 안 됨 · 다시 시도» — 결과는 그대로, 누르면 같은 판을 다시 보낸다 */
    mode = 'dead';
    await page.evaluate(() => { S.view = 'intro'; });
    a = await finish();
    await page.waitForFunction(() => /저장 안 됨/.test((document.getElementById('savest') || {}).textContent || ''), null, { timeout: 5000 });
    assert(a.shown && await page.$('.savest .savebtn'), '실패했는데 다시 시도 단추가 없다');
    mode = 'fast';
    await page.click('.savest .savebtn');
    await page.waitForFunction(() => /저장됨/.test((document.getElementById('savest') || {}).textContent || ''), null, { timeout: 5000 });
    assert(posts.length === 3 && JSON.stringify(posts[2]) === JSON.stringify(posts[1]), '다시 시도가 같은 판을 안 보낸다');
    await assertNoOverflow(page, 'challenge-result');
  });

  /* ── 6. 문자 템플릿: 탭 구성 + 복사 = 미리보기 일치 + 미입력 경고 ── */
  await test('letters · 탭/복사/자리표시', async page => {
    await page.goto(BASE + 'letters.html'); await page.waitForTimeout(800);
    const tabs = await page.$$eval('#tabs button', bs => bs.map(b => b.textContent));
    /* 회차 수는 app_manifest.json 에서(점검 dt-teacher-10 — 예전에는 16/16/6 으로 박혀 17·18회 칸이 없었다). */
    const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'app_manifest.json'), 'utf8')).rounds;
    const nOf = c => Math.max.apply(null, man.filter(r => r.course === c).map(r => r.round));
    assert(tabs.join(' ') === ['화학Ⅰ (' + nOf('ch1') + '회)', '화학Ⅰ 심화 (' + nOf('ch1s') + '회)', '화학Ⅱ (' + nOf('ch2') + '회)', '화학Ⅱ(2022) (' + nOf('ch2n') + '회)', '일반화학 (' + nOf('gc') + '회)'].join(' '), '탭 회차 수가 회차 목록과 다르다: ' + tabs.join(','));
    /* 탭 순서는 화학Ⅰ → 화학Ⅰ 심화 → 화학Ⅱ → 일반화학. 자리 번호가 아니라 이름으로 누른다. */
    await page.click('#tabs button:has-text("화학Ⅱ")');                  // 화학Ⅱ
    await page.click('#rgrid .rchip:nth-child(9)'); await page.waitForTimeout(250);
    const preview = await page.$eval('#pvText', t => t.value);
    assert(preview.includes('화학올림피아드 담당하는 조준모입니다'), '문자 골격 누락');
    await page.click('#copyBtn'); await page.waitForTimeout(250);
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    assert(clip === preview, '복사 내용이 미리보기와 다름');
    await page.click('#rgrid .rchip:nth-child(1)'); await page.waitForTimeout(250); // 미입력 회차
    assert(!(await page.$eval('#pvWarn', w => w.hidden)), '미입력 경고 미표시');
    const ph = await page.$eval('#pvText', t => t.value);
    assert(ph.includes('〔'), '자리표시 없음');
    /* 미입력 회차의 주제는 그 회차 시험지에 새로 나온 개념으로 초안을 채운다 — 빈 틀만 내지 않는다. */
    assert(!/〔이번 주 주제〕/.test(ph), '미입력 회차인데 주제 초안이 없다');
    await assertNoOverflow(page, 'letters');
  }, { clipboard: true });

  /* 고친 글을 시트에 남기고 다음에 다시 쓴다(점검 dt-teacher-10 ③ · 2026-12-22). 서버는 흉내 — 실제 창구의 규칙은 test_gs_ops.js 가 본다. */
  await test('letters · 고친 글을 저장하면 다음에 그 글이 나온다 · 열쇠 · 되돌리기', async page => {
    const DB = {}, posts = []; let key = '', dead = false;
    await page.route('**/macros/s/**', route => {
      const q = route.request(), u = new URL(q.url()), send = o => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
      if (dead) return route.abort();
      if (q.method() === 'POST') {
        const d = JSON.parse(q.postData()); posts.push(d);
        if (key && d.token !== key) return send({ ok: false, error: 'auth', needToken: true });
        if (/테스트갑/.test(d.text)) return send({ ok: false, error: 'private', msg: '글에 학생 이름이 들어 있어 저장하지 않았습니다.' });
        const k = d.course + '#' + d.round;
        if (!d.text) { delete DB[k]; return send({ ok: true, removed: 1 }); }
        DB[k] = { course: d.course, round: d.round, text: d.text, at: '2026-12-22 14:00' }; return send({ ok: true, letter: DB[k] });
      }
      if (u.searchParams.get('action') === 'letters') {
        if (key && u.searchParams.get('token') !== key) return send({ ok: false, error: 'auth', needToken: true });
        return send({ ok: true, letters: Object.values(DB) });
      }
      return send({ ok: true });
    });
    const open = async n => { await page.click('#rgrid .rchip:nth-child(' + n + ')'); await page.waitForTimeout(350); };
    const srv = () => page.$eval('#srvLine', e => e.textContent);
    await page.goto(BASE + 'letters.html'); await page.waitForTimeout(900);
    assert(/아직 저장해 둔 글이 없습니다/.test(await srv()), '저장된 글이 없다는 말이 없다: ' + await srv());
    await open(3);
    const draft = await page.$eval('#pvText', t => t.value);
    assert(!(await page.$eval('#pvWarn', w => w.hidden)) && await page.$eval('#resetBtn', b => b.hidden), '초안 안내가 없거나 되돌리기가 먼저 보인다');
    assert(/〔 〕 자리가 \d+곳/.test(await page.$eval('#editNote', e => e.textContent)), '남은 빈칸 수를 안 알린다');
    const mine = '안녕하세요. 화학올림피아드 담당하는 조준모입니다.\n이번 주에는 몰을 다루었습니다.';
    await page.fill('#pvText', mine);
    assert(/아직 저장되지 않았습니다/.test(await page.$eval('#editNote', e => e.textContent)), '저장 전이라는 말이 없다');
    await open(4); await open(3);
    assert(await page.$eval('#pvText', t => t.value) === mine, '다른 회차를 보고 오면 고친 글이 사라진다');
    await page.click('#saveBtn'); await page.waitForTimeout(400);
    assert(posts.length === 1 && posts[0].action === 'letter' && posts[0].course === 'ch1' && posts[0].round === 3 && posts[0].text === mine, '보낸 것이 다르다: ' + JSON.stringify(posts));
    assert(/저장했습니다/.test(await page.$eval('#editNote', e => e.textContent)) && await page.$eval('#pvWarn', w => w.hidden), '저장했다는 말이 없다');
    assert(!(await page.$eval('#rgrid .rchip:nth-child(3)', c => c.classList.contains('empty'))), '저장한 회차에 «미입력» 점이 남았다');
    /* 다시 열면 저장한 글이 나온다 */
    await page.reload(); await page.waitForTimeout(900); await open(3);
    assert(await page.$eval('#pvText', t => t.value) === mine, '다시 열었는데 저장한 글이 아니다');
    assert(/저장한 글/.test(await page.$eval('#pvTitle', e => e.textContent)), '저장한 글이라는 표시가 없다');
    /* 거절되면 까닭을 보여 주고 고친 글은 그대로 둔다 */
    await page.fill('#pvText', mine + ' 테스트갑'); await page.click('#saveBtn'); await page.waitForTimeout(300);
    assert(/학생 이름이 들어 있어/.test(await page.$eval('#editNote', e => e.textContent)) && /테스트갑/.test(await page.$eval('#pvText', t => t.value)), '거절 까닭이 안 보이거나 글이 사라졌다');
    /* 초안으로 되돌리기 */
    await page.click('#resetBtn'); await page.waitForTimeout(500);
    assert(await page.$eval('#pvText', t => t.value) === draft && !DB['ch1#3'], '되돌렸는데 초안이 아니다');
    /* 열쇠를 정한 서버: 열쇠를 넣으면 읽고 저장한다 */
    key = 'k1'; DB['ch1#5'] = { course: 'ch1', round: 5, text: '다섯째 글', at: '2026-12-01 10:00' };
    page.removeAllListeners('dialog'); page.on('dialog', d => d.accept('k1'));
    await page.reload(); await page.waitForTimeout(900);
    assert(/관리 열쇠가 필요합니다/.test(await srv()), '열쇠가 필요하다는 말이 없다: ' + await srv());
    await page.click('#srvLine button'); await page.waitForTimeout(500); await open(5);
    assert(await page.$eval('#pvText', t => t.value) === '다섯째 글', '열쇠를 넣었는데 저장한 글이 안 나온다');
    /* 서버가 죽어도 초안과 복사는 된다 · 저장 단추는 꺼진다 */
    dead = true; await page.reload(); await page.waitForTimeout(900); await open(3);
    assert(/불러오지 못했습니다/.test(await srv()) && await page.$eval('#saveBtn', b => b.disabled), '서버가 죽었는데 저장 단추가 켜져 있다');
    assert(await page.$eval('#pvText', t => t.value) === draft, '서버가 죽으면 초안도 안 나온다');
    await assertNoOverflow(page, 'letters-save');
  });

  /* 새 절의 ⑤ 「다음 주 예습」 을 예전 모양 성적표(화학Ⅰ·Ⅱ·일반화학·화학Ⅱ 2022)에도 — 2026-12-21 점검. */
  await test('report · 예전 모양 성적표에도 「다음 주 N회 예습」 이 선다', async page => {
    await page.goto(BASE + 'report.html'); await page.waitForTimeout(1500);
    const t = await page.$eval('#preview-card', e => e.innerText).catch(() => '');
    assert(/다음 주 \d+회/.test(t) && /처음 나오는 개념은 \d+개/.test(t), '예습 카드가 없다: ' + t.slice(0, 80));
    await assertNoOverflow(page, 'report-preview');
  });
  /* ── 7. 리포트: 기록 없음(빈 데이터) 경로가 에러 없이 렌더 ── */
  await test('report · 미해석 링크는 데모 대신 오류 표시', async page => {
    // student 파라미터가 있는데 서버가 못 여는(cumulative:null) 경우: 남의 데모 학생을 보여주면 안 된다.
    await page.goto(BASE + 'report.html?student=demo'); await page.waitForTimeout(1200);
    const text = await page.$eval('#app', e => e.textContent).catch(() => '');
    assert(text.length > 0, '리포트 본문 비어 있음');
    assert(text.indexOf('조준모T테스트예시자료') < 0, '미해석 링크에 데모 학생 데이터가 노출됨');
    assert(/열 수 없습니다|확인/.test(text), '링크 오류 안내가 표시되지 않음');
    await assertNoOverflow(page, 'report');
  });
  /* 못 물어본 것과 기록이 없는 것은 다르다. 앱스크립트가 줄을 세우는 동안
     학부모가 링크를 누르면 이 한 번뿐인 요청이 줄에 걸려 실패하는데, 여태
     화면에는 "링크가 오래되어…" 가 떴다 — 링크는 멀쩡한데 학부모는 링크를
     의심하고 선생님께 문의한다. */
  await test('report · 못 물어본 것을 링크 탓으로 돌리지 않는다', async page => {
    let asked = 0;
    await page.route('**/macros/s/**', route => {
      if (/student=/.test(route.request().url())) { asked++; return route.abort(); }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
    });
    await page.goto(BASE + 'report.html?student=abc');
    /* 기다리는 동안 빈 화면이 아니다 — 멈춘 줄 안다(2026-10-17) */
    await page.waitForSelector('#repWait', { timeout: 5000 });
    assert(/성적 분석 중/.test(await page.$eval('#repWait', e => e.textContent)), '기다리는 동안 안내가 없다');
    /* 네 번 묻는다(0.8 · 1.6 · 2.4 · 3.2 초 쉬며 — 2026-10-17 과목 단추 오류 뒤 세 번에서 늘림) */
    await page.waitForFunction(() => !!document.getElementById('retryRep'), null, { timeout: 15000 }).catch(() => {});
    /* 한 번 실패했다고 포기하면 줄이 빠진 뒤에도 못 연다. */
    assert(asked >= 2, '한 번만 묻고 포기했다 (' + asked + '회)');
    const text = await page.$eval('#app', e => e.textContent).catch(() => '');
    assert(/링크에는 문제가 없습니다/.test(text), '링크 탓으로 읽히는 안내: ' + text.slice(0, 80));
    assert(/오래되어/.test(text) === false, '멀쩡한 링크를 오래됐다고 한다');
    assert(await page.$('#retryRep'), '다시 시도할 길이 없다');
    /* 남의 성적을 보여 주는 일은 여전히 없어야 한다. */
    assert(text.indexOf('조준모T테스트예시자료') < 0, '데모 학생이 노출됨');
    await assertNoOverflow(page, 'report-fail');
  });

  await test('report · 서버가 기록 없다고 답하면 그렇게 적는다', async page => {
    await page.route('**/macros/s/**', route => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, cumulative: null, rows: [] }) }));
    await page.goto(BASE + 'report.html?student=abc');
    await page.waitForTimeout(1500);
    const text = await page.$eval('#app', e => e.textContent).catch(() => '');
    /* 이때는 링크·기록을 확인하라는 원래 안내가 맞다. */
    assert(/열 수 없습니다/.test(text), '원래 안내가 안 뜬다: ' + text.slice(0, 80));
    assert(/링크에는 문제가 없습니다/.test(text) === false, '못 물어본 것으로 잘못 읽는다');
    assert(text.indexOf('조준모T테스트예시자료') < 0, '데모 학생이 노출됨');
  });

  await test('report · 빈 student 파라미터도 데모 대신 오류', async page => {
    // ?student= (값 없음)로 열려도 학생 링크이므로 데모(가짜 학생)를 보여주면 안 된다
    await page.goto(BASE + 'report.html?student='); await page.waitForTimeout(1000);
    const text = await page.$eval('#app', e => e.textContent).catch(() => '');
    assert(text.indexOf('조준모T테스트예시자료') < 0, '빈 파라미터에 데모 학생이 노출됨');
    assert(/열 수 없습니다|확인/.test(text), '링크 오류 안내가 표시되지 않음');
  });
  /* 선생님 2026-10-04 — «** 사용 금지». 학부모 성적표에 «첫 응시 점수보다 **재시로 무엇을 잡았는지**가»
     처럼 별표가 글자 그대로 찍혔다. 화면 전체에서 «**» 가 보이지 않아야 하고, 나중에 붙는 글도 지운다(nostar.js). */
  await test('report · 화면 어디에도 «**» 가 글자로 안 보인다 (나중에 붙는 글 포함)', async page => {
    await page.goto(BASE + 'report.html'); await page.waitForTimeout(1500);
    const before = await page.evaluate(() => document.body.innerText.indexOf('**'));
    await page.evaluate(() => { const d = document.createElement('div'); d.id = 'starProbe'; d.textContent = '먼저 **굵게** 볼 것'; document.body.appendChild(d); });
    await page.waitForTimeout(100);
    const probe = await page.$eval('#starProbe', e => e.textContent);
    assert(before < 0, '성적표 화면에 «**» 가 보인다');
    assert(probe === '먼저 굵게 볼 것', '나중에 붙은 글의 «**» 를 안 지웠다: ' + probe);
  });
  await test('report · 파라미터 없으면 미리보기(데모) 표시', async page => {
    // 링크 없이 report.html 직접 열기 = 미리보기. 이때만 데모 학생을 보여준다(OG 프리뷰 용).
    await page.goto(BASE + 'report.html'); await page.waitForTimeout(1200);
    const text = await page.$eval('#app', e => e.textContent).catch(() => '');
    assert(text.indexOf('조준모T테스트예시자료') >= 0, '파라미터 없는 미리보기에서 데모가 사라짐');
    await assertNoOverflow(page, 'report');
  });

  /* ── 7.5 점수 표기 ──────────────────────────
     학부모가 받은 성적표에 이렇게 찍혔다.
       "반 평균보다 0.29999999999999716점 높습니다"
     점수를 그냥 빼서 문자열에 붙이면 부동소수점 찌꺼기가 그대로 나간다.
     pt() 가 반올림해 소수 한 자리(.0 이면 정수)로 적는다(2026-12-10 · 예전엔 둘째 자리). */
  /* 파이널 성적표는 틀린 문항마다 해설·동형문제를 걸어 준다. DT 성적표는
     "총괄성 크기를 틀렸습니다" 까지만 말하고 **갈 곳을 안 줬다** — 자료는 이
     저장소에 다 있는데도. 학부모는 문자로 받은 링크 하나뿐이라 더 볼 수 없다. */
  /* 눈으로 보면 "좀 흐린가?" 로 끝나고, 흐린 채로 남는다. 재서 정한다.
     학부모가 휴대폰으로 읽는 문서라 여기서 아끼면 안 읽힌다. */
  /* ══════════════════════════════════════════════════════════════
     이름만 주고 도움을 안 주면 안 된다.

     성적표는 오개념 이름을 짚어 준다 — "총괄성 크기 · 3개 회차 반복". 그런데
     설명(ONELINE)이 없는 태그는 코드가 그 줄을 **조용히 빼 버린다**:

         ${ONELINE[m.mis] ? '<b>핵심:</b> …' : ''}

     그러면 세 회차나 막힌 것을 짚어 놓고 **아무것도 알려 주지 않는 화면**이
     된다. 재어 보니 태그 열 개가 그랬고, 걸리는 문항이 2,760개 중 339개
     (12.3%)였다 — 고체 결정구조 · 오비탈 마디 · 전자전이 계열 같은 화학Ⅱ 뒷단원.

     회차를 새로 만들면 새 태그가 생긴다. 그때 설명을 안 쓰면 여기서 빨간불이
     난다 — 그게 이 검사의 목적이다.
     ══════════════════════════════════════════════════════════════ */
  /* 이 문단은 **매주** 학부모에게 간다. 상황별 변형이 둘뿐이면 같은 상황이
     이어질 때 격주로 같은 글이 가고, 두 주 연달아 같으면 그때부터 안 읽힌다.
     (게다가 chronic 은 늘 [0] 만 쓰고 있어서 뱅크를 늘려도 안 나왔다.) */
  /* ══════════════════════════════════════════════════════════════
     학생 화면과 성적표가 **약속**한다: "틀린 개념만 골라 강의록으로 다시 잡은 뒤,
     새 문항으로 확인합니다(**같은 문제는 다시 나오지 않습니다**)."

     그런데 buildRetake 는 맞힌 개념에서 `seenStatements` 를 안 봤다("form 절약").
     retakeC 문장의 13%가 정시 문장과 글자까지 같아서, 정시를 30% 틀린 학생이
     60문항 중 5~6문항을 **그대로 다시** 봤다. 기억으로 답하면 확인이 안 되고,
     무엇보다 한 약속이 깨진다. 아낄 것은 form 이 아니라 약속이다.
     ══════════════════════════════════════════════════════════════ */
  /* ══════════════════════════════════════════════════════════════
     재시는 **그 학생이 틀린 개념**을 다시 묻는 시험이다. 그런데 재시 묶음
     (retakeC)은 회차마다 고정이고, 세어 보니 그 묶음이 정시 개념의 **55.9%만**
     담고 있었다 — 학생이 틀린 개념이 나머지 44% 쪽이면 "틀린 개념만 골라 새
     문항으로 확인" 한다면서 **그 개념을 한 번도 안 묻는다.**

     새 문항을 만들 필요는 없었다. 빠진 개념 1,008개가 **전부 forms_bank 에
     문항을 갖고 있다** — 배치 문제였다.
     ══════════════════════════════════════════════════════════════ */
  await test('재시 · 틀린 개념이 빠지지 않는다', async () => {
    const E = require(path.join(ROOT, 'chemengine.js'));
    const AD = path.join(ROOT, 'appdata');
    const norm = x => (x || '').replace(/\s+/g, '').replace(/（/g, '(').replace(/）/g, ')').trim();
    const FBraw = JSON.parse(fs.readFileSync(path.join(AD, 'forms_bank.json'), 'utf8'));
    const FB = FBraw.forms || FBraw;

    let wrongTot = 0, covered = 0, sims = 0, notSixty = 0, dupInTest = 0;
    fs.readdirSync(AD).filter(f => /^round_.*\.json$/.test(f)).sort().forEach(f => {
      const d = JSON.parse(fs.readFileSync(path.join(AD, f), 'utf8'));
      const j = (d.jeongsi && d.jeongsi.items) || [], rc = d.retakeC || [];
      if (!j.length || !rc.length) return;
      /* 조금 틀린 학생부터 많이 틀린 학생까지 — 어느 쪽에서도 빠지면 안 된다. */
      [0.1, 0.3, 0.5, 0.8].forEach(frac => {
        const seen = {}; j.forEach(it => { seen[norm(it.s)] = 1; });
        const wrong = [], ws = {};
        j.forEach((it, i) => { if ((i % 10) / 10 < frac) { wrong.push(it.c); ws[norm(it.s)] = 1; } });
        const W = {}; wrong.forEach(c => { W[c] = 1; });
        const r = E.buildRetake(2, rc, wrong, FB, Object.assign({}, seen), ws);
        sims++;
        const got = {}; r.items.forEach(x => { got[x.c] = 1; });
        Object.keys(W).forEach(c => { wrongTot++; if (got[c]) covered++; });
        /* 채점이 성립하려면 문항 수가 그대로여야 한다(1.6667 × 60 = 100). */
        if (r.items.length !== 60) notSixty++;
        /* 한 시험 안에서 같은 문장이 두 번 나오면 안 된다. */
        const uniq = {}; r.items.forEach(x => { uniq[norm(x.s)] = 1; });
        if (Object.keys(uniq).length !== r.items.length) dupInTest++;
      });
    });
    const pct = 100 * covered / wrongTot;
    console.log('  시뮬 ' + sims + '회 · 틀린 개념 ' + wrongTot + '개 중 재시에 나온 것 ' +
                covered + ' (' + pct.toFixed(1) + '%)');
    assert(sims >= 150, '시뮬레이션이 제대로 안 돌았다');
    assert(notSixty === 0, '문항 수가 60이 아닌 재시 ' + notSixty + '건');
    assert(dupInTest === 0, '한 시험 안에 같은 문장이 두 번 나온 재시 ' + dupInTest + '건');
    /* form 이 동난 개념은 낼 문항이 없어 빠질 수 있다(지금 748개 중 2개).
       0 으로 못 박으면 검사가 거짓말이 되므로, 눈에 띄는 선으로 둔다. */
    assert(pct >= 99.5, '틀린 개념이 재시에 나오는 비율이 ' + pct.toFixed(1) + '% (이전 55.9%)');

    const src = fs.readFileSync(path.join(ROOT, 'chemengine.js'), 'utf8');
    assert(/filledGap: true/.test(src), '빈 자리를 채우는 표시가 사라졌다');
    /* 이미 틀린 개념이 잡은 **첫** 자리를 빼앗으면 안 된다 — 그 개념이 도로
       빠진다. 다만 같은 개념이 두 번 차지한 자리는 내줘도 된다(그래야 많이 틀린
       학생도 빠지는 개념이 없다 — 오답률 80%에서 40개가 그랬다). */
    assert(/if \(wrong\[items\[s2\]\.c\] && !dupSlot\) continue;/.test(src),
      '틀린 개념의 첫 자리를 지킨다는 조건이 사라졌다');
    assert(/var dupSlot = firstAt\[items\[s2\]\.c\] !== s2;/.test(src),
      '두 번째 이후 자리를 가리는 규칙이 사라졌다');
  });

  await test('재시 · 같은 문제는 다시 나오지 않는다', async () => {
    const E = require(path.join(ROOT, 'chemengine.js'));
    const norm = x => (x || '').replace(/\s+/g, '').replace(/（/g, '(').replace(/）/g, ')').trim();
    const AD = path.join(ROOT, 'appdata');
    const FBraw = JSON.parse(fs.readFileSync(path.join(AD, 'forms_bank.json'), 'utf8'));
    const FB = FBraw.forms || FBraw;

    let items = 0, repeat = 0, rounds = 0, worst = ['', 0];
    fs.readdirSync(AD).filter(f => /^round_.*\.json$/.test(f)).sort().forEach(f => {
      const d = JSON.parse(fs.readFileSync(path.join(AD, f), 'utf8'));
      const j = (d.jeongsi && d.jeongsi.items) || [], rc = d.retakeC || [];
      if (!j.length || !rc.length) return;
      rounds++;
      const seen = {}; j.forEach(it => { seen[norm(it.s)] = 1; });
      /* 합격선 바로 밑에서 떨어진 전형적인 재시 응시자(30% 오답)를 흉내 낸다. */
      const wrong = [], wrongStmts = {};
      j.forEach((it, i) => { if (i % 10 < 3) { wrong.push(it.c); wrongStmts[norm(it.s)] = 1; } });
      const r = E.buildRetake(2, rc, wrong, FB, Object.assign({}, seen), wrongStmts);
      let rep = 0;
      r.items.forEach(it => { items++; if (seen[norm(it.s)]) { rep++; repeat++; } });
      if (rep > worst[1]) worst = [f, rep];
    });
    console.log('  회차 ' + rounds + ' · 재시 ' + items + '문항 중 이미 본 문장 ' + repeat +
                '개 (최악 ' + worst[0].replace(/round_|\.json/g, '') + ' ' + worst[1] + ')');
    assert(rounds >= 40 && items >= 2000, '회차 자료를 제대로 못 읽었다');
    /* form 이 동난 개념은 원본으로 돌아갈 수밖에 없다(그때는 다른 개념으로도 못
       바꾼다). 그런 자리를 0 으로 못 박으면 검사가 거짓말이 되므로, 눈에 띄면
       바로 알 수 있는 선(회차당 1문항 미만)으로 둔다. 지금은 46회차 통틀어 2개다. */
    assert(repeat <= rounds, '이미 본 문장이 재시에 ' + repeat + '개 (회차당 1개를 넘음) · 최악 ' + worst[0]);
    assert(worst[1] <= 3, worst[0] + ' 한 회차에만 ' + worst[1] + '개');

    /* 규칙 자체도 본다 — 맞힌 개념이라고 seen 을 건너뛰면 안 된다. */
    const src = fs.readFileSync(path.join(ROOT, 'chemengine.js'), 'utf8');
    assert(/!usedThis\[norm\(orig\.s\)\] && !seenStatements\[norm\(orig\.s\)\]/.test(src),
      '맞힌 개념에서 이미 본 문장을 다시 거른다는 조건이 사라졌다');
  });

  /* 재재시 이상에서도 정시 문장이 다시 나오지 않는다 (2026-10-07). 재시(2)만 지키고 재재시부터는 안 본 문장이
     떨어지면 이미 본 문장을 허용했다 — 화학Ⅰ 심화 10회를 오답 두 무늬로 돌리면 재재시 0~5 · 재시 3차 2~12문장이
     정시 문장이었다. 화학Ⅰ 심화 1~10회 × 오답 두 무늬 × 재시~재시 5차(앞 재시는 20문항 오답)에서 정시 문장 0,
     60문항 · 한 시험 안 중복 0. 다른 과목(이미 치른 회차의 재재시 서명)은 그대로인지 재시 2 를 맞대 본다. */
  await test('재시 · 재재시 이상에서도 정시 문장이 다시 나오지 않는다 (화학Ⅰ 심화 10회 × 오답 두 무늬)', async () => {
    const E = require(path.join(ROOT, 'chemengine.js'));
    const BANK = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'forms_bank.json'), 'utf8'));
    const RF = (c, n) => JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'round_' + c + '_' + String(n).padStart(2, '0') + '.json'), 'utf8'));
    const flip = a => (a === 'O' ? 'X' : 'O');
    let checked = 0;
    const bad = [];
    for (let n = 1; n <= 10; n++) for (const [pk, wf] of [['3의 배수', i => i % 3 === 0], ['4로 나눠 1', i => i % 4 === 1]]) {
      const R = RF('ch1s', n), items = R.jeongsi.items, seen = {}, ws = {};
      let g = E.gradeAttempt(items.map((x, i) => wf(i) ? flip(x.a) : x.a), items, R.scoring), dx = E.diagnose(g, BANK);
      items.forEach(x => { seen[E.norm(x.s)] = 1; }); g.perItem.forEach((p, i) => { if (!p.ok) ws[E.norm(items[i].s)] = 1; });
      const J = new Set(items.map(x => E.norm(x.s)));
      for (let att = 2; att <= 6; att++) {
        E.buildGate(dx.wrongConcepts, BANK, seen);
        const its = E.buildRetake(att, R.retakeC, dx.wrongConcepts.map(w => w.c).filter(Boolean), BANK, seen, ws, E.lvlOn('ch1s', n) ? items : false).items;
        const re = its.filter(x => J.has(E.norm(x.s))).length, uq = new Set(its.map(x => E.norm(x.s))).size;
        checked++;
        if (re || its.length !== 60 || uq !== 60) bad.push(n + '회 ' + pk + ' ' + E.attemptName(att) + ': 정시 문장 ' + re + ' · ' + its.length + '문항 · 중복 ' + (its.length - uq));
        g = E.gradeAttempt(its.map((x, i) => i < 20 ? flip(x.a) : x.a), its, R.scoring); dx = E.diagnose(g, BANK);
        g.perItem.forEach((p, i) => { if (!p.ok) ws[E.norm(its[i].s)] = 1; });
      }
    }
    console.log('  화학Ⅰ 심화 재시 ' + checked + '벌(재시~재시 5차) · 정시 문장 재노출 ' + bad.length + '벌');
    assert(checked === 100, '돌린 벌 수가 다르다: ' + checked);
    assert(bad.length === 0, bad.slice(0, 4).join(' / '));
    /* 이미 치른 회차가 있는 과목은 켜지 않았다 — 같은 입력이면 예전과 같은 재시(서명 대조·종이 채점) */
    const src = fs.readFileSync(path.join(ROOT, 'chemengine.js'), 'utf8');
    /* 2026-12-10: 백업 605건에 화학Ⅰ 12회 · 화학Ⅱ 17회 · 일반화학 8회 이상의 행이 하나도 없음을 확인하고 LVL_FROM 과 같은 회차부터 켰다(점검 dt-content-9).
       다시 바꿀 때도 «그 회차부터 아직 아무도 재재시를 안 봤는가» 를 먼저 확인한다. */
    assert(/var REEXP_FROM = \{ ch1: 12, ch1s: 1, ch2: 17, ch2n: 1, gc: 8 \};/.test(src), 'REEXP_FROM 이 바뀌었다 — 이미 치른 회차의 재재시 서명이 갈리지 않는지 먼저 확인할 것');
  });

  /* 오답 뒤에 읽는 해설이 개념 이름만 던지면 도움이 안 된다. 고쳐 놓은 것이
     되돌아가지 않게 못 박는다(재어 보고 고른 것들이다). */
  await test('내용 · 해설이 정의를 되풀이하지 않는다', async () => {
    /* 정의형 O문항의 해설이 그 정의의 **이름**만 되뇌는 자리가 38종 78문항
       있었다 — "끓는점은 증기 압력이 외부 압력과 같아지는 온도이다" → `끓는점의
       정의.` 학생은 이미 그 문장을 읽었고, 알고 싶은 것은 그래서 무엇이 달라지는가다.
       (짧다고 다 나쁜 것은 아니다 — `H⁺가 많다.` 처럼 이유를 말하는 해설은 그대로 뒀다.) */
    const AD = path.join(ROOT, 'appdata');
    const NAME = /^[가-힣A-Za-z0-9·\s]{2,16}(정의|법칙|원리|규칙)\.?$/;
    const hit = [];
    fs.readdirSync(AD).filter(f => /^round_.*\.json$/.test(f)).forEach(f => {
      const d = JSON.parse(fs.readFileSync(path.join(AD, f), 'utf8'));
      [d.jeongsi].concat(d.retakeC || []).forEach(b => {
        if (!b || !Array.isArray(b.items)) return;
        b.items.forEach(it => {
          const w = String((it && it.w) || '').trim();
          if (NAME.test(w)) hit.push(f.replace(/round_|\.json/g, '') + ' ' + it.n + ' → ' + w);
        });
      });
    });
    assert(hit.length === 0, '개념 이름만 던지는 해설 ' + hit.length + '건: ' + hit.slice(0, 4).join(' / '));
  });

  await test('내용 · 해설이 이름만 던지지 않는다', async () => {
    const AD = path.join(ROOT, 'appdata');
    const bad = { '확장옥텟 분자의 입체 구조.': 0, '오비탈 양자수.': 0 };
    let n = 0;
    fs.readdirSync(AD).filter(f => /^round_.*\.json$/.test(f)).forEach(f => {
      const t = fs.readFileSync(path.join(AD, f), 'utf8');
      Object.keys(bad).forEach(k => { const m = t.split('"w": "' + k + '"').length - 1; bad[k] += m; });
      n++;
    });
    assert(n >= 40, '회차 자료를 못 읽었다');
    /* '확장옥텟 분자의 입체 구조.' 는 SF₄·PF₅·ClF₃… 열 분자에 같은 문구가 붙어
       있었다 — 정답이 O 든 X 든 똑같아서 무엇이 틀렸는지 알 길이 없었다.
       '오비탈 양자수.' 는 스핀양자수 문항에 붙은 **다른 개념 이름**이었다. */
    Object.keys(bad).forEach(k => assert(bad[k] === 0, '되돌아온 해설: "' + k + '" ' + bad[k] + '건'));
  });

  await test('내용 · 매주 가는 문구가 되풀이되지 않는다', async page => {
    await page.goto(BASE + 'report.html');
    await page.waitForTimeout(1500);
    const r = await page.evaluate(() => {
      const sizes = {};
      Object.keys(RXBANK.openers).forEach(k => { sizes['openers.' + k] = RXBANK.openers[k].length; });
      Object.keys(RXBANK.chronic).forEach(k => { sizes['chronic.' + k] = RXBANK.chronic[k].length; });
      sizes['closers'] = RXBANK.closers.length;
      /* 뽑는 규칙 자체를 확인한다: 지난 회차와 같은 자리를 고르면 비켜서야 한다. */
      const arr = ['a', 'b', 'c', 'd', 'e'];
      const same = _rxPick(arr, 7, 7);          // 같은 씨앗 → 비켜서야 한다
      const alone = _rxPick(['only'], 7, 7);    // 하나뿐이면 비킬 곳이 없다
      const noPrev = _rxPick(arr, 7, null);     // 첫 회차엔 피할 것이 없다
      return { sizes, same, alone, noPrev, plain: arr[7 % arr.length] };
    });
    Object.keys(r.sizes).forEach(k => {
      const need = k.indexOf('chronic') === 0 ? 2 : 5;
      assert(r.sizes[k] >= need, k + ' 변형이 ' + r.sizes[k] + '개뿐 (최소 ' + need + ')');
    });
    assert(r.same !== r.plain, '지난 회차와 같은 문단을 다시 고른다');
    assert(r.alone === 'only', '변형이 하나뿐일 때 비어 버린다');
    assert(r.noPrev === r.plain, '첫 회차에서 괜히 비켜선다');

    /* 뱅크에 넣어 놓고 안 쓰면 없는 것과 같다. */
    const src = fs.readFileSync(path.join(ROOT, 'report.html'), 'utf8');
    assert(/RXBANK\.chronic\.many\[0\]/.test(src) === false, 'chronic 이 첫 문단만 쓴다');
    assert(/_rxPick\(RXBANK\.chronic\.many/.test(src), 'chronic 을 골라 쓰지 않는다');
  });

  /* ══════════════════════════════════════════════════════════════
     "반복해서 막히는 개념" 은 서로 다른 회차에서 **같은 이름**의 오개념을
     틀렸을 때만 뜬다. 이름이 갈려 있으면 같은 곳에서 세 번 막혀도 신호가 없다.

     세어 보니 793종 가운데 474종(59.8%)이 단 한 회차에만 있어서, 문항
     602개(21.8%)는 아무리 틀려도 구조적으로 신호를 못 냈다 — 갈린 이유는
     대부분 조사와 어순(`몰농도 온도`/`몰농도와 온도`)이었다.
     ══════════════════════════════════════════════════════════════ */
  await test('내용 · 같은 개념이 이름 때문에 갈리지 않는다', async () => {
    const E = require(path.join(ROOT, 'chemengine.js'));
    const AD = path.join(ROOT, 'appdata');
    const used = {}, rounds = {};
    fs.readdirSync(AD).filter(f => /^round_.*\.json$/.test(f)).forEach(f => {
      const d = JSON.parse(fs.readFileSync(path.join(AD, f), 'utf8'));
      const key = d.course + '#' + d.round;
      [d.jeongsi].concat(d.retakeC || []).forEach(b => {
        if (!b || !Array.isArray(b.items)) return;
        b.items.forEach(it => {
          const m = String((it && it.mis) || '').trim(); if (!m) return;
          used[m] = (used[m] || 0) + 1;
          (rounds[m] || (rounds[m] = {}))[key] = 1;
        });
      });
    });
    const nRound = m => Object.keys(rounds[m] || {}).length;
    const merged = {};
    Object.keys(rounds).forEach(m => {
      const c = E.misCanon(m);
      Object.keys(rounds[m]).forEach(k => { (merged[c] || (merged[c] = {}))[k] = 1; });
    });
    const blockedBefore = Object.keys(used).filter(m => nRound(m) < 2)
      .reduce((t, m) => t + used[m], 0);
    const blockedAfter = Object.keys(used)
      .filter(m => Object.keys(merged[E.misCanon(m)] || {}).length < 2)
      .reduce((t, m) => t + used[m], 0);
    console.log('  신호를 못 내던 문항 ' + blockedBefore + ' → ' + blockedAfter +
                ' · 매핑 ' + Object.keys(E.MIS_CANON).length + '개');
    assert(blockedAfter < blockedBefore, '이름 정리가 아무것도 살리지 못했다');
    assert(blockedAfter <= 520, '아직 ' + blockedAfter + '문항이 신호를 못 낸다');

    /* ⚠ 이름만 닮고 개념이 다른 것을 합치면 남의 약점이 섞인다. 사람이 빼 둔
       것들이 실수로 다시 들어오면 여기서 걸린다. */
    [['원자 구성', '원자핵 구성'], ['몰농도 정의', '몰랄 농도 정의'],
     ['전자 전이', '전자 이동'], ['끓는점 오름', '어는점 내림'],
     ['반응 차수', '반응 지수'], ['원자 수 세기', '원소 수 세기']]
      .forEach(([a, b]) => assert(E.misCanon(a) !== E.misCanon(b),
        '다른 개념을 합쳤다: ' + a + ' / ' + b));

    /* 대표 이름으로 바뀐 뒤에도 설명을 찾을 수 있어야 한다 — 못 찾으면
       "3개 회차 반복" 을 짚어 놓고 도움을 못 준다. */
    const src = fs.readFileSync(path.join(ROOT, 'report.html'), 'utf8');
    const one = JSON.parse(src.match(/const ONELINE=(\{[\s\S]*?\});\n/)[1]);
    const core = JSON.parse(src.match(/const CORE=(\{[\s\S]*?\});\n/)[1]);
    /* 화면은 과목 코드 글(CH1S_NOTE · CH2N_NOTE)의 이름(m)으로도 ONELINE·CORE 를 채운다(CODE_BYNAME) —
       심화반 이름이 대표 이름인 매핑(«Q=nΔH·용해 엔탈피» → «Q=−nΔH·용해 엔탈피», 2026-12-21 Q 부호 통일)도 그 길로 설명이 선다. */
    ['CH1S_NOTE', 'CH2N_NOTE'].forEach(nm => {
      const N = JSON.parse(src.match(new RegExp('const ' + nm + '=(\\{[\\s\\S]*?\\});\\n'))[1]);
      Object.keys(N).forEach(c => { const v = N[c]; if (v && v.m) { if (v.o && one[v.m] == null) one[v.m] = v.o; if (v.c && core[v.m] == null) core[v.m] = v.c; } });
    });
    const noHelp = Object.keys(E.MIS_CANON).map(k => E.MIS_CANON[k])
      .filter(t => !one[t] || !core[t]);
    assert(noHelp.length === 0, '대표 이름에 설명이 없다: ' + noHelp.slice(0, 4).join(' / '));

    /* 자료(mis)와 해설 사전은 손대지 않는다 — 시트에 쌓인 지난 기록이 옛 이름이라,
       집계에서만 바꿔야 지난 학기까지 같이 살아난다. */
    const eng = fs.readFileSync(path.join(ROOT, 'chemengine.js'), 'utf8');
    assert(/var mk = misCanon\(m\);/.test(eng), '집계에서 대표 이름을 안 쓴다');
    assert(Object.keys(used).some(m => E.MIS_CANON[m]), '자료의 태그가 매핑에 안 걸린다');
  });

  /* 온도 표기가 두 글자로 갈려 있었다: °C 384곳 · ℃ 38곳.
     ℃(U+2103)는 CJK 호환용이라 유니코드가 쓰지 말라고 권하고, 글꼴에 따라
     작은 크기에서 뭉개지며, "°C" 로 찾으면 안 걸린다. exam 저장소도 같은
     방향(°C)으로 모았으니 두 앱이 다시 갈리지 않게 지킨다. */
  /* 주기율표는 휴대폰에서 610px 이 화면 밖에 있는데 **잘렸다는 표시가 없었다.**
     시험 중에 여는 학생은 1~6족만 보고 나머지가 있는 줄 모른다. 안내는
     실제로 잘릴 때만 떠야 한다 — 넓은 화면에서 "옆으로 미세요" 도 거짓말이다. */
  await test('exam · 주기율표가 잘리면 잘렸다고 말한다', async page => {
    for (const [w, cut] of [[390, true], [1200, false]]) {
      await page.setViewportSize({ width: w, height: 844 });
      await page.goto(BASE + 'exam.html');
      await page.waitForTimeout(700);
      await page.evaluate(() => document.getElementById('cxpBtn').click());
      await page.waitForTimeout(400);
      const st = await page.evaluate(() => {
        const c = document.querySelector('.cxpCard'), h = document.querySelector('.cxpHint');
        const sc = document.querySelector('.cxpScroll');
        return { cut: c.classList.contains('cut'),
                 hint: h ? getComputedStyle(h).display !== 'none' : false,
                 over: sc.scrollWidth > sc.clientWidth + 4 };
      });
      assert(st.over === cut, w + 'px 에서 잘림 여부가 예상과 다르다: ' + st.over);
      assert(st.cut === cut, w + 'px 에서 잘림 표시가 ' + st.cut);
      assert(st.hint === cut, w + 'px 에서 안내가 ' + st.hint + ' — 안 잘리는데 띄우면 거짓말이다');
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  });

  /* "복습 시점" 이라고 적어 놓고 시점 설계가 없었다 — 과거에 한 번이라도 틀린
     개념을 회차마다 그대로 다시 늘어놓았다. 선생님이 정한 간격: 1 → 3 → 7회차. */
  await test('간격 반복 · 1 → 3 → 7 회차에만 떠오른다', async () => {
    const E = require(path.join(ROOT, 'chemengine.js'));
    const rows = [{ round: 10, attempt: '정시', wrongMis: ['총괄성'] }];
    const seen = [];
    for (let n = 10; n <= 22; n++) if (E.spacedReview(rows, n).length) seen.push(n);
    assert(JSON.stringify(seen) === JSON.stringify([11, 14, 21]),
           '떠오르는 회차가 11·14·21 이 아니다: ' + JSON.stringify(seen));

    /* 사이 회차에 뜨면 목록이 길어지고, 길어지면 안 읽힌다. */
    assert(E.spacedReview(rows, 12).length === 0, '12회에 떴다 — 사이는 비어야 한다');
    assert(E.spacedReview(rows, 22).length === 0, '졸업한 개념이 또 떴다');

    /* 다시 틀리면 기준이 그 회차로 옮겨져 처음부터 다시 센다. */
    const again = [{ round: 10, attempt: '정시', wrongMis: ['총괄성'] },
                   { round: 12, attempt: '정시', wrongMis: ['총괄성'] }];
    const seen2 = [];
    for (let n = 12; n <= 24; n++) if (E.spacedReview(again, n).length) seen2.push(n);
    assert(JSON.stringify(seen2) === JSON.stringify([13, 16, 23]),
           '다시 틀린 뒤 기준이 안 옮겨졌다: ' + JSON.stringify(seen2));
    assert(E.spacedReview(again, 13)[0].times === 2, '틀린 횟수를 안 센다');

    /* 엔진은 네 곳에 같은 코드로 들어 있다. 하나만 고치면 화면마다 다르게
       동작하는데, 그것을 잡는 검사가 없었다. */
    const eng = fs.readFileSync(path.join(ROOT, 'chemengine.js'), 'utf8');
    const i = eng.indexOf('  /* ---------- 간격 반복'), j = eng.indexOf('  // ---------- export');
    assert(i > 0 && j > i, 'chemengine.js 에서 간격 반복 자리를 못 찾았다');
    const ref = eng.slice(i, j);
    ['exam.html', 'report.html'].forEach(f => {   // chemistreal_app.html 은 2026-12-10 에 index.html 로 넘기는 장이 됐다
      const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
      assert(src.includes(ref), f + ' 의 엔진이 chemengine.js 와 갈렸다');
    });
  });

  /* 매주 가는 글이라 같은 문장이 두 주 연달아 오면 그때부터 안 읽는다 —
     여는·만성·맺음 문단은 그래서 여러 벌 중에서 지난 회차와 안 겹치게 고른다.
     그런데 **가장 내용에 가까운 축 문단만 한 벌뿐**이라 매주 똑같이 나갔다.
     문단을 새로 쓰는 것은 선생님 몫이라 자리부터 열어 뒀다 — 배열이면 고른다. */
  await test('처방 코멘트 · 축 문단도 여러 벌을 받을 수 있다', async page => {
    const src = fs.readFileSync(path.join(ROOT, 'report.html'), 'utf8');
    assert(/Array\.isArray\(av\)/.test(src), '축 문단이 배열을 못 받는다');
    assert(/_rxPick\(av,\s*seed>>>11/.test(src), '축 문단이 다른 자리와 같은 규칙으로 안 고른다');

    /* 배열을 넣어 보고 실제로 갈리는지 — 지금 값(글 하나)도 그대로 돌아야 한다. */
    await page.goto(BASE + 'report.html?demo');
    await page.waitForTimeout(2500);
    const r = await page.evaluate(() => {
      const out = { 글하나: null, 배열: [] };
      const key = Object.keys(RXBANK.axis)[0];
      const orig = RXBANK.axis[key];
      out.글하나 = typeof orig === 'string';
      RXBANK.axis[key] = ['가 문단', '나 문단', '다 문단'];
      for (let i = 0; i < 3; i++) {
        const av = RXBANK.axis[key];
        out.배열.push(Array.isArray(av) ? av.length : 0);
      }
      RXBANK.axis[key] = orig;
      return out;
    });
    assert(r.글하나 === true, '지금 값이 글 하나가 아니다 — 하위호환을 봐야 한다');
    assert(r.배열[0] === 3, '배열을 못 넣는다');
  });

  /* 선생님 2026-11-09: 화학Ⅰ 1회(결합 기초만 틀림) 성적표가 «O·H 기준으로 산화수를 직접 배분하는
     계산» 을 권했다 — 산화수는 아직 안 배웠다. 축 문단은 그 축에서 실제로 틀린 개념으로 고른다. */
  await test('처방 코멘트 · 축 문단이 배운 범위를 넘지 않는다', async page => {
    await page.goto(BASE + 'report.html?demo');
    await page.waitForTimeout(2500);
    const r = await page.evaluate(() => {
      const keep = { rows: allRows, latest: latest };
      const ax = (course, mis, key) => { allRows = [{ course: course, round: 1, wrongMis: mis }]; latest = Object.assign({}, keep.latest, { course: course }); return rxAxisText(key); };
      const out = {
        결합: ax('ch1', ['결합 기초', '루이스 전자점식'], 'A3'),
        산화: ax('ch1', ['결합 기초', '산화수 계산'], 'A3'),
        극성: ax('ch1', ['결합의 극성'], 'A3'),
        기체: ax('ch1', ['기체 몰부피'], 'A2'),
        속도: ax('ch2', ['반응 속도와 온도'], 'A2'),
        반응열: ax('ch1', ['반응열과 발열'], 'A1'),
        다른과목: ax('ch2', ['산화수 계산'], 'A3') && (allRows = [{ course: 'ch2', round: 1, wrongMis: ['산화수 계산'] }], latest = Object.assign({}, keep.latest, { course: 'ch1' }), rxAxisText('A3')),
        없음: ax('ch1', [], 'A3'),
        /* 2026-12-10 점검 — 남은 네 갈래 */
        주기율표: ax('ch1', ['주기율표 기초'], 'A5'),
        증발속도: ax('ch2', ['증발 속도'], 'A2'),
        수소결합: ax('ch2', ['수소 결합 조건'], 'A3'),
        증기압: ax('ch2', ['증기압과 온도'], 'A4'),
        포화: ax('ch2', ['용해도와 온도', '포화 용액'], 'A4'),
        농도: ax('ch2', ['몰농도 계산'], 'A4')
      };
      allRows = keep.rows; latest = keep.latest;
      return out;
    });
    assert(!/산화수/.test(r.결합) && /결합/.test(r.결합), '결합만 틀렸는데 산화수 얘기: ' + r.결합);
    assert(/산화수/.test(r.산화), '산화수를 틀렸는데 산화수 처방이 없다: ' + r.산화);
    assert(/극성/.test(r.극성) && !/산화수/.test(r.극성), '극성 처방이 아니다: ' + r.극성);
    assert(!/촉매/.test(r.기체) && /기체/.test(r.기체), '기체만 틀렸는데 촉매 얘기: ' + r.기체);
    assert(/촉매/.test(r.속도), '반응 속도를 틀렸는데 속도 처방이 없다: ' + r.속도);
    assert(!/ΔS|엔트로피/.test(r.반응열), '반응열만 틀렸는데 엔트로피 얘기: ' + r.반응열);
    assert(!/산화수/.test(r.다른과목), '다른 과목 오답으로 이 과목 처방을 골랐다: ' + r.다른과목);
    assert(!/산화수|결합/.test(r.없음), '틀린 개념이 없는데 특정 내용을 권한다: ' + r.없음);
    assert(!/핵전하|가리움|이온화/.test(r.주기율표) && /주기율표/.test(r.주기율표), '«주기율표 기초» 만 틀렸는데 핵전하·가리움(4회부터): ' + r.주기율표);
    assert(!/촉매|반응 속도/.test(r.증발속도) && /증발/.test(r.증발속도), '«증발 속도» 만 틀렸는데 반응 속도 처방(12회부터): ' + r.증발속도);
    assert(!/화학 결합|전자를 잃는지/.test(r.수소결합), '«수소 결합» 을 화학 결합 처방으로: ' + r.수소결합);
    assert(!/석출|용해/.test(r.증기압) && /증발/.test(r.증기압), '증기압만 틀렸는데 «용해↔석출»(11회부터): ' + r.증기압);
    assert(/석출/.test(r.포화), '포화·용해도를 틀렸는데 용해 평형 처방이 없다: ' + r.포화);
    assert(/농도/.test(r.농도) && !/석출/.test(r.농도), '농도 계산을 틀렸는데 농도 처방이 아니다: ' + r.농도);
  });

  await test('내용 · 온도 표기가 한 가지다', async () => {
    const AD = path.join(ROOT, 'appdata');
    const bad = [];
    fs.readdirSync(AD).filter(f => f.endsWith('.json')).forEach(f => {
      const t = fs.readFileSync(path.join(AD, f), 'utf8');
      const n = (t.match(/\u2103/g) || []).length;
      if (n) bad.push(f + '(' + n + '곳)');
    });
    assert(bad.length === 0, '℃ 로 남아 있다 — °C 로 모은다: ' + bad.slice(0, 5).join(', '));
  });

  await test('내용 · 짚은 개념에는 설명이 있다', async () => {
    const src = fs.readFileSync(path.join(ROOT, 'report.html'), 'utf8');
    const dictOf = name => {
      const m = src.match(new RegExp('const ' + name + '=(\\{[\\s\\S]*?\\});\\n'));
      assert(m, name + ' 사전을 못 찾았다');
      return JSON.parse(m[1]);
    };
    const ONELINE = dictOf('ONELINE'), CORE = dictOf('CORE');
    /* 화학Ⅰ 심화 개념 글은 코드 키 표(CH1S_NOTE · tools/deep_notes.py)로 들어가고, 화면이 처음 열릴 때
       ONELINE·CORE 에 없는 심화반 이름만 채운다(CH1S_BYNAME 앞의 즉시 함수). 그 규칙대로 합쳐 본다. */
    /* 화학Ⅱ 2022(CH2N_NOTE · 2026-12-21)도 같은 길이다(CODE_NOTE). */
    ['CH1S', 'CH2N'].forEach(P => {
      const T = (src.match(new RegExp('^const ' + P + '_NOTE=(\\{.*\\});$', 'm')) || [])[1];
      assert(T, P + '_NOTE 표를 못 찾았다');
      Object.values(JSON.parse(T)).forEach(v => {
        if (v.o && ONELINE[v.m] == null) ONELINE[v.m] = v.o;
        if (v.c && CORE[v.m] == null) CORE[v.m] = v.c;
      });
    });
    assert(/if\(v\.o&&ONELINE\[v\.m\]==null\) ONELINE\[v\.m\]=v\.o; if\(v\.c&&CORE\[v\.m\]==null\) CORE\[v\.m\]=v\.c;/.test(src),
      '성적표가 심화반 글을 ONELINE·CORE 에 채우지 않는다');

    const used = {};
    let items = 0, rounds = 0;
    fs.readdirSync(path.join(ROOT, 'appdata'))
      .filter(f => /^round_.*\.json$/.test(f))
      .forEach(f => {
        rounds++;
        const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', f), 'utf8'));
        ['jeongsi', 'jaesi', 'jaejaesi'].forEach(sec => {
          const b = d[sec];
          if (!b || !Array.isArray(b.items)) return;
          b.items.forEach(it => {
            items++;
            const m = String((it && it.mis) || '').trim();
            if (m) used[m] = (used[m] || 0) + 1;
          });
        });
      });
    console.log('  회차 ' + rounds + ' · 문항 ' + items + ' · 오개념 ' + Object.keys(used).length + '종');
    assert(rounds >= 40 && items >= 2000, '회차 자료를 제대로 못 읽었다');

    const count = (dict) => Object.keys(used).filter(t => !dict[t]);
    const noOne = count(ONELINE), noCore = count(CORE);
    const hit = ks => ks.reduce((t, k) => t + used[k], 0);
    assert(noOne.length === 0,
      '한 줄 설명(ONELINE)이 없는 개념 ' + noOne.length + '종 · 문항 ' + hit(noOne) +
      '개 — ' + noOne.slice(0, 5).join(' / '));
    assert(noCore.length === 0,
      '핵심 설명(CORE)이 없는 개념 ' + noCore.length + '종 · 문항 ' + hit(noCore) +
      '개 — ' + noCore.slice(0, 5).join(' / '));

    /* 빈 문자열로 채워 검사만 통과시키는 길을 막는다 — 그건 없는 것과 같다. */
    const thin = Object.keys(used).filter(t => String(ONELINE[t] || '').replace(/\*/g, '').trim().length < 15);
    assert(thin.length === 0, '설명이 너무 짧은 개념: ' + thin.slice(0, 5).join(' / '));

    /* 모든 문항에 오개념 이름이 붙어 있어야 '어디서 막혔나' 를 말할 수 있다. */
    const tagged = Object.values(used).reduce((a, b) => a + b, 0);
    assert(tagged === items, '오개념 이름이 없는 문항 ' + (items - tagged) + '개');
  });

  await test('report · 글씨는 눈이 아니라 자로 정한다', async () => {
    const src = fs.readFileSync(path.join(ROOT, 'report.html'), 'utf8');
    const lum = h => { h = h.replace('#',''); const a = [0,2,4].map(i => parseInt(h.slice(i,i+2),16)/255)
      .map(v => v <= 0.03928 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4));
      return 0.2126*a[0] + 0.7152*a[1] + 0.0722*a[2]; };
    const ratio = (a,b) => { const x = lum(a), y = lum(b);
      return (Math.max(x,y)+0.05) / (Math.min(x,y)+0.05); };
    const v = n => (src.match(new RegExp('--' + n + ':(#[0-9A-Fa-f]{6})')) || [])[1];

    /* 재어 보니 9~11px 이 서른여섯 군데였다. 바닥을 정하고 지킨다.
       2026-10-07 — 글자 여섯 단(12·13·15·17·21·30 · 표지 34)으로 모았다. 정보 글자 11.5px 도 없앴다. */
    const sizes = (src.match(/font-size:(\d+(?:\.\d+)?)px/g) || []).map(x => Number(x.replace(/[^\d.]/g, '')));
    const small = sizes.filter(n => n < 12);
    assert(small.length === 0, '12px 미만 글씨 ' + small.length + '개: ' + small.slice(0,6).join(','));
    const offScale = sizes.filter(n => [12, 13, 15, 17, 21, 30, 34].indexOf(n) < 0);
    assert(offScale.length === 0, '여섯 단 밖의 글씨 크기: ' + [...new Set(offScale)].join(','));

    const paper = v('paper'), sub = v('sub'), faint = v('faint');
    /* ⚠ 대비는 **글씨가 실제로 얹히는 바탕** 위에서 재야 한다. 종이색 위에서만
       재면 옅은 옥색·크림 카드 위에서 4.5 를 못 넘기는 것을 놓친다 —
       실제로 그렇게 놓치고 있었다. 바탕은 성적표 팔레트 한 벌(2026-10-07)의 옅은 칸들. */
    const bgs = [paper, '#FFFFFF', v('g1'), v('g0'), v('line2'), v('rustSoft'), v('okSoft'), v('amberSoft'), v('goldSoft')];
    bgs.forEach(bg => {
      assert(ratio(sub, bg) >= 4.5, '--sub 가 ' + bg + ' 위에서 ' + ratio(sub,bg).toFixed(2) + ':1');
      assert(ratio(faint, bg) >= 4.5, '--faint 가 ' + bg + ' 위에서 ' + ratio(faint,bg).toFixed(2) + ':1');
    });
    /* 글자색 토큰은 흰 카드 위 4.5 이상. 금색 선(--goldLine)은 글자에 안 쓴다 — 글자는 goldInk. */
    ['g9', 'g8', 'g6', 'goldInk', 'ink', 'ink2', 'mut', 'ok', 'rust', 'amber'].forEach(k =>
      assert(ratio(v(k), '#FFFFFF') >= 4.5, '--' + k + ' 글자가 흰 바탕 위에서 ' + ratio(v(k), '#FFFFFF').toFixed(2) + ':1'));
    [['ok', 'okSoft'], ['rust', 'rustSoft'], ['amber', 'amberSoft'], ['g8', 'g1']].forEach(([f, b]) =>
      assert(ratio(v(f), v(b)) >= 4.5, '배지 ' + f + '/' + b + ' ' + ratio(v(f), v(b)).toFixed(2) + ':1'));
    assert(ratio('#FFFFFF', v('g8')) >= 4.5, '옥색 바탕에 흰 글씨 ' + ratio('#FFFFFF', v('g8')).toFixed(2) + ':1');
    assert(!/color:var\(--goldLine\)/.test(src), '금색 선 색(--goldLine)을 글자색으로 썼다 — 글자는 --goldInk');
    /* 팔레트는 한 벌 — theme.py 조각 뒤에서 옛 이름을 다시 묶는 #rpt-pal 과 Word(RPT_PAL)가 머리 :root 와 같은 값 */
    const pal = (src.match(/<style id="rpt-pal">[\s\S]*?:root\{([^}]*)\}/) || [])[1] || '';
    assert(pal, '#rpt-pal 이 없다');
    pal.split(';').filter(Boolean).forEach(d => { const [k, val] = d.split(':'); assert(v(k.replace(/^--/, '')) === val, '#rpt-pal 의 ' + k + ' 가 머리 :root 와 다르다: ' + val + ' ≠ ' + v(k.replace(/^--/, ''))); });
    const RP = new Function('return ' + (src.match(/var RPT_PAL=(\{[^}]*\})/) || [])[1])();
    ['g9', 'g8', 'g6', 'g1', 'g0', 'goldInk', 'ink', 'ink2', 'mut', 'line', 'ok', 'okSoft', 'rust', 'rustSoft', 'amber', 'amberSoft'].forEach(k =>
      assert('#' + RP[k] === v(k), 'Word 팔레트(RPT_PAL) ' + k + ' 가 화면과 다르다: #' + RP[k] + ' ≠ ' + v(k)));
    /* 반투명 머리는 밑으로 지나가는 내용에 따라 대비가 달라진다. 늘 같아야 한다. */
    assert(/header\{[^}]*background:var\(--paper\)/.test(src), '머리가 반투명으로 되돌아갔다');
  });

  /* 예전에는 반 평균보다 높고 80점을 넘어야만 석차가 떴다 — 어려워하는 아이의
     학부모는 우리 아이가 어디쯤인지 영영 못 봤다. */
  await test('report · 석차는 잘한 학생만 보는 것이 아니다', async page => {
    await page.goto(BASE + 'report.html');
    await page.waitForTimeout(1500);
    const r = await page.evaluate(() => ({
      low:  showRank({ n: 12, score: 41, avg: 78, per100: 92 }),
      high: showRank({ n: 12, score: 95, avg: 78, per100: 5 }),
      few:  showRank({ n: 3,  score: 95, avg: 78, per100: 5 }),
      msgLow: rankMsg({ score: 41, avg: 78, per100: 92 }),
      msgMid: rankMsg({ score: 70, avg: 78, per100: 62 }),
    }));
    assert(r.low === true, '아래쪽 학생에게 석차를 안 보여 준다');
    assert(r.high === true, '위쪽 학생에게도 보여야 한다');
    /* 다섯 명이 안 되면 '상위 50%' 가 뜻이 없고, 그 말이 곧 누구인지를 가리킨다. */
    assert(r.few === false, '사람이 적은데 석차를 보여 준다');
    /* 상위 92% 인 아이에게 '평균 부근입니다' 는 사실이 아니고, 사실이 아닌 말은
       나머지 문장까지 못 믿게 만든다. */
    /* 2026-10-07 선생님 결정 «전 과목 부드럽게» — 숫자(상위 약 N%)는 사실대로 두고, 자리를 깎는 말
       («아래쪽 · 가운데 아래 · 최상위권 · 상위권»)은 안 쓰고, 문장은 다음에 할 것으로 끝난다. */
    assert(/상위 약 92%/.test(r.msgLow), '아래쪽 학생에게 위치(숫자)를 사실대로 안 적는다: ' + r.msgLow);
    assert(/상위 약 62%/.test(r.msgMid), '중간 학생에게 위치(숫자)를 안 적는다: ' + r.msgMid);
    assert(/평균 부근/.test(r.msgLow) === false, '틀린 말을 적는다: ' + r.msgLow);
    const allMsg = await page.evaluate(() => [1, 5, 10, 20, 30, 40, 50, 60, 70, 80, 95].map(p => rankMsg({ score: 70, avg: 75, per100: p })));
    allMsg.forEach(m => {
      assert(!/아래쪽|가운데 아래|최상위권|상위권|위험|무너지/.test(m), '낙인·겁주기 표현이 남았다: ' + m);
      assert(/(됩니다|줄어듭니다|이어집니다|올라갑니다)\.$/.test(m), '문장이 다음에 할 것으로 끝나지 않는다: ' + m);
    });
    /* 가장 필요한 학생에게서 재시 단추가 사라지면 안 된다. */
    assert(/retakeCTA/.test(await page.evaluate(() => rankCard.toString())), '석차 카드에 재시 단추가 없다');
  });

  /* 석차 낱말은 사실대로 (선생님 결정 2026-12-10) — 서버(rank_)는 «반» 이 아니라 그 과목·그 회차를 본
     시트의 모든 학생으로 센다. 몇 명 중인지 적고, 하지도 않은 «보정» 을 말하지 않는다.
     10명이 안 되면 한 명 차이로 10%p 넘게 움직이니 백분율 대신 세 구간(위·가운데·아래)으로 적는다. */
  await test('report · 석차 카드는 몇 명 중인지 적고 «반»·«보정» 을 말하지 않는다 · 10명 아래는 세 구간', async page => {
    await page.goto(BASE + 'report.html'); await page.waitForTimeout(1500);
    const r = await page.evaluate(() => {
      const tx = h => { const d = document.createElement('div'); d.innerHTML = h; return d.textContent.replace(/\s+/g, ' '); };
      const big = { round: 5, n: 14, per100: 7, avg: 78, score: 95, dist: [0, 0, 0, 0, 0, 1, 3, 4, 4, 2] };
      const s7 = [1, 2, 3, 4, 5, 6, 7].map(k => ({ round: 5, n: 7, per100: Math.max(1, Math.round(k / 7 * 100)), avg: 78, score: 92 - k, dist: [0, 0, 0, 0, 0, 1, 2, 2, 1, 1] }));
      return { big: tx(rankCard(big)), msgBig: rankMsg(big),
               small: s7.map(x => ({ card: tx(rankCard(x)), msg: rankMsg(x), band: (rankBand(x) || {}).name })),
               demo: (document.querySelector('.rankcard') || {}).textContent || '' };
    });
    const BAD = /반 평균|반 전체|반에서|반 점수|보정/;
    assert(/이 회차를 본 학생 14명/.test(r.big) && /상위\s*7\s*%/.test(r.big), '14명 카드에 인원·백분율이 없다: ' + r.big.slice(0, 120));
    assert(!BAD.test(r.big) && !BAD.test(r.msgBig), '«반»·«보정» 이 남았다: ' + ((r.big + r.msgBig).match(BAD) || [''])[0]);
    assert(/14명 가운데 상위 약 7%/.test(r.msgBig), '문장에 몇 명 중인지 없다: ' + r.msgBig);
    assert(r.small.map(x => x.band).join(',') === '위,위,위,가운데,가운데,아래,아래', '7명 세 구간이 틀렸다: ' + r.small.map(x => x.band).join(','));
    r.small.forEach((x, i) => {
      assert(/7명/.test(x.card) && !/상위\s*\d+\s*%/.test(x.card), (i + 1) + '등 카드가 7명인데 백분율을 적었다: ' + x.card.slice(0, 120));
      assert(/구간/.test(x.msg) && !/%/.test(x.msg), (i + 1) + '등 문장이 백분율을 적었다: ' + x.msg);
      assert(!BAD.test(x.card + x.msg), '«반»·«보정» 이 남았다(7명)');
    });
    assert(/22명/.test(r.demo) && !BAD.test(r.demo), '화면(데모 22명) 석차 카드에 인원이 없거나 «반»·«보정» 이 있다');
    /* 좁은 휴대폰(360px)에서도 타일 숫자가 한 줄이다 — «78.0 / 0» 으로 꺾이던 것 */
    await page.setViewportSize({ width: 360, height: 800 }); await page.waitForTimeout(200);
    await page.evaluate(() => document.querySelector('#app').insertAdjacentHTML('afterbegin',
      rankCard({ round: 5, n: 7, per100: 57, avg: 78.4, score: 61.7, dist: [0, 0, 0, 0, 0, 1, 2, 2, 1, 1] })));
    const lines = await page.$$eval('.rankcard .rcell .rv', es => es.map(e => e.getBoundingClientRect().height / (parseFloat(getComputedStyle(e).lineHeight) || parseFloat(getComputedStyle(e).fontSize))));
    assert(lines.length >= 6 && lines.every(x => x < 1.6), '석차 타일 숫자가 두 줄로 꺾였다: ' + lines.map(x => x.toFixed(2)).join(','));
    await assertNoOverflow(page, 'report-rank-360');
  });

  /* ── 성적표 업그레이드(2026-10-07) · 가짜 학생 유형마다 ───────────────────────────────────────────
     화학Ⅰ 심화 여섯 유형(잘하는 · 중간 · 어려워하는 · 재시 여러 번 · 1회 직후 · 마지막 회차) + 화학1만 · 심화만 · 둘 다.
     휴대폰 390 · 데스크톱 1280 에서 가로 넘침 0, «**» 0, 낙인·겁주기 낱말 0, 날짜 원문(…T06:00:00Z) 0, 옛 상호 0.
     화학Ⅰ 심화는 새 절(첫 문단 · 숫자 타일 · ① · 부모님께)이 서고 석차 카드가 없다. 학생 이름은 가짜다. */
  await test('report · 가짜 학생 9유형 — 가로 넘침 0 · «**» 0 · 낙인 낱말 0 · 날짜 원문 0 · 심화반 새 절', async page => {
    const CE = require(path.join(ROOT, 'chemengine.js'));
    const LINK = JSON.parse(fs.readFileSync(path.join(ROOT, 'courses', 'ch1s', 'link_ch1.json'), 'utf8'));
    const RF = (c, n) => JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'round_' + c + '_' + String(n).padStart(2, '0') + '.json'), 'utf8')).jeongsi.items;
    const flip = a => (a === 'O' ? 'X' : 'O');
    const ATT = ['첫 응시', '재시', '재재시', '재재재시'];
    const mk = (K, nm, course, round, attempt, wrong, date, extra) => {
      const items = RF(course, round), units = {};
      items.forEach((it, i) => { const u = units[it.u] || (units[it.u] = { u: it.u, t: 0, w: 0 }); u.t++; if (wrong.indexOf(i) >= 0) u.w++; });
      const score = Math.round(10000 * (items.length - wrong.length) / items.length) / 100;
      return Object.assign({ studentKey: K, name: nm, school: '가상고', year: '2', course, round, attempt, score, pass: score >= 80, date,
        answers: items.map((it, i) => wrong.indexOf(i) >= 0 ? flip(it.a) : it.a).join(''), wrongMis: wrong.map(i => items[i].mis), wrongAxes: {},
        units: Object.keys(units).map(k => units[k]), axes: [], isTest: false }, extra || {});
    };
    const rt = (K, nm, course, round, att, w, miss, date) => { const items = RF(course, round), keys = w.map(i => items[i].a);
      const score = Math.round(10000 * (60 - miss.length * 2) / 60) / 100;
      return mk(K, nm, course, round, att, [], date, { answers: keys.map((a, k) => miss.indexOf(k) >= 0 ? flip(a) : a).join(''), retakeCids: w.map(i => items[i].c).join(','),
        retakeKeys: keys.join(''), retakeUnasked: '', score, pass: score >= 80, wrongMis: miss.map(k => items[w[k]].mis), units: [] }); };
    const pick = (n, r) => { const w = []; for (let i = 0; w.length < n && i < 600; i++) { const k = (i * 7 + r * 3) % 60; if (w.indexOf(k) < 0) w.push(k); } return w; };
    const dS = r => new Date(Date.UTC(2026, 8, 7 + (r - 1) * 7, 1)).toISOString().replace('.000', '');
    const build = (K, nm, spec) => { const rows = []; spec.forEach(sp => { const w = pick(sp.n, sp.r), d = dS(sp.r);
      rows.push(mk(K, nm, 'ch1s', sp.r, '첫 응시', w, d));
      (sp.re || []).forEach((m, i) => rows.push(rt(K, nm, 'ch1s', sp.r, ATT[i + 1], w, Array.from({ length: Math.min(m, w.length) }, (x, k) => k), d.replace('T01', 'T0' + (5 + i))))); }); return rows; };
    const both = (K, nm, c1, c1s) => { const T = ['CH1S-012', 'CH1S-108', 'CH1S-027'], rows = [];
      const wt = (c, r, set, also) => RF(c, r).map((x, i) => i).filter(i => { const x = RF(c, r)[i]; return set.indexOf(c === 'ch1' ? LINK.map[x.c] : x.c) >= 0 || also(i); });
      if (c1) for (let r = 1; r <= 8; r++) { const w = wt('ch1', r, T, i => (i * 7 + r) % 11 === 4), d = '2026-04-' + String(r * 3).padStart(2, '0') + 'T01:00:00Z';
        const f = mk(K, nm, 'ch1', r, '첫 응시', w, d); rows.push(f); if (!f.pass) rows.push(rt(K, nm, 'ch1', r, '재시', w, r % 3 === 0 ? [0, 1] : [], d.replace('T01', 'T05'))); }
      if (c1s) for (let r = 1; r <= 4; r++) { const w = wt('ch1s', r, r <= 2 ? ['CH1S-012'] : [], i => (i * 5 + r) % (r % 2 === 0 ? 4 : 8) === 3), d = dS(r);
        const f = mk(K, nm, 'ch1s', r, '첫 응시', w, d); rows.push(f); if (!f.pass) rows.push(rt(K, nm, 'ch1s', r, '재시', w, r === 4 ? [0, 2, 3, 5, 6] : [1], d.replace('T01', 'T06'))); }
      return rows; };
    const R5 = f => Array.from({ length: 5 }, (x, i) => f(i + 1));
    const LOWRANK = { n: 14, per100: 86, avg: 78.4, score: 61.67, round: 5, dist: [0, 0, 0, 0, 0, 1, 3, 4, 4, 2] };
    const P = {
      '잘하는': { rank: { n: 14, per100: 7, avg: 78.4, score: 95, round: 5, dist: [0, 0, 0, 0, 0, 1, 3, 4, 4, 2] }, rows: K => build(K, '가람', R5(r => ({ r, n: [3, 2, 4, 2, 3][r - 1] }))) },
      '중간': { rows: K => build(K, '나래', R5(r => ({ r, n: [9, 13, 8, 10, 14][r - 1], re: [[], [2], [], [], [3]][r - 1] }))) },
      '어려워하는': { rank: LOWRANK, rows: K => build(K, '다온', R5(r => ({ r, n: [22, 20, 24, 19, 23][r - 1], re: [[8], [6, 0], [9, 4], [5], [9]][r - 1] }))) },
      '재시 여러 번': { rows: K => build(K, '라온', R5(r => ({ r, n: [16, 18, 15, 17, 16][r - 1], re: [[7, 5, 0], [8, 6, 3, 0], [6, 0], [9, 7, 0], [8, 6]][r - 1] }))) },
      '1회 직후': { rows: K => build(K, '마루', [{ r: 1, n: 14 }]) },
      '마지막 회차': { rows: K => build(K, '바다', Array.from({ length: 10 }, (x, i) => ({ r: i + 1, n: [12, 10, 13, 9, 11, 8, 10, 7, 9, 8][i], re: i === 0 ? [0] : (i === 2 ? [2] : []) }))) },
      '화학1만': { rank: LOWRANK, rows: K => both(K, '사랑', true, false) },
      '심화만': { rows: K => both(K, '아라', false, true) },
      '둘 다': { rows: K => both(K, '한빛', true, true) },
    };
    const BAN = /아래쪽|최상위권|상위권|안정권|위험|집중 관리|무너지|빚|Chemistreal|영재관|\d\dT\d\d:\d\d|📝/;
    let rows = null, cur = null, rank = null;
    await page.route('**/macros/s/**', route => {
      const u = new URL(route.request().url()), c = u.searchParams.get('c') || '';
      return route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, student: 'x', rows, excluded: [], cumulative: CE.cumulative(rows, c)[cur], rank, ranks: [], cohort: null, challenges: [] }) });
    });
    const fails = [];
    for (const key of Object.keys(P)) {
      cur = '가상고-' + key; rows = P[key].rows(cur); rank = P[key].rank || null;
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(BASE + 'report.html?student=x');
      await page.waitForSelector('.ladder', { timeout: 30000 });
      await page.waitForLoadState('networkidle'); await page.waitForTimeout(500);
      for (const w of [390, 1280]) {
        await page.setViewportSize({ width: w, height: 900 }); await page.waitForTimeout(150);
        const r = await page.evaluate(() => ({ ovf: document.documentElement.scrollWidth - document.documentElement.clientWidth, txt: document.body.innerText,
          course: latest.course, v2: !!document.querySelector('.v2lede'), tiles: document.querySelectorAll('.v2tile').length, curve: !!document.querySelector('#v2-curve svg'),
          parent: !!document.querySelector('#v2-parent q'), rank: !!document.querySelector('.rankcard'), btn: !document.getElementById('footbtns').hidden,
          zero: [].slice.call(document.querySelectorAll('.v2tile .v')).some(e => /^0(\D|$)/.test(e.textContent)),
          lede: (document.querySelector('.v2lede') || {}).textContent || '',
          mast: (document.querySelector('.v2mast .m') || {}).textContent || '', pub: (document.getElementById('pubdate') || {}).textContent || '' }));
        /* 머리 날짜는 여는 날의 오늘(«발행»)이 아니라 이 회차를 본 날(2026-12-10) · 화학Ⅰ·Ⅱ·일반화학에도 머리가 선다 */
        if (!/\d+회 응시 \d+월 \d+일/.test(r.mast) || /발행|회째/.test(r.mast + r.pub)) fails.push(key + ' 머리 날짜가 응시일이 아니다: ' + r.mast + ' / ' + r.pub);
        if (r.ovf > 0) fails.push(key + ' ' + w + 'px 가로 넘침 ' + r.ovf + 'px');
        if (/\*\*/.test(r.txt)) fails.push(key + ' «**» 가 글자로 보인다');
        const ban = r.txt.match(BAN); if (ban) fails.push(key + ' 금지 표현 «' + ban[0] + '»');
        if (!r.btn) fails.push(key + ' Word·인쇄 단추가 안 섰다');
        if (r.course === 'ch1s') {
          if (!r.v2 || !r.curve || !r.tiles) fails.push(key + ' 심화반 새 절이 없다');
          if (r.rank) fails.push(key + ' 심화반에 석차 카드가 섰다');
          if (r.zero) fails.push(key + ' 0 을 숫자 타일로 세웠다');
          /* 이음꼴 뒤에 마침표만 붙어 «…바로 통과했고.» 로 끊기던 것(심화반 15명 중 14명이 받던 첫 문장) */
          const cut = r.lede.match(/[가-힣]+(했고|이고|중이고)\s*\./);
          if (cut) fails.push(key + ' 첫 문단이 «' + cut[0] + '» 로 끊긴다');
        }
      }
    }
    assert(fails.length === 0, fails.slice(0, 5).join(' / '));
    /* 기록이 없는 화면에는 Word·인쇄 단추가 안 선다 */
    rows = []; cur = '가상고-없음';
    await page.goto(BASE + 'report.html?student=x'); await page.waitForTimeout(1500);
    assert(await page.evaluate(() => document.getElementById('footbtns').hidden), '기록이 없는데 Word·인쇄 단추가 섰다');
  });

  await test('report · 틀린 것 옆에 고칠 자료를 둔다', async page => {
    await page.route('**/materials.json', route => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ courses: [
        { key: 'ch2', name: '화학Ⅱ', rounds: [
          { round: 10, files: {
              munje: { html: 'munje_ch2_round10.html' },
              haeseol: { pdf: 'haeseol_ch2_round10.pdf' },      // HTML 이 없는 회차
              truthbook: { pdf: 'truthbooks/chem2_round10_truthbook_bw.pdf' } } },
          { round: 11, files: { munje: { html: 'munje_ch2_round11.html' } } } ] } ] }) }));
    await page.goto(BASE + 'report.html');                 // 데모(마지막 회차 10회 · ch2)
    await page.waitForTimeout(1800);
    const m = await page.evaluate(() => ({
      head: [].map.call(document.querySelectorAll('h2'), e => e.textContent)
              .filter(t => /이 회차 자료/.test(t))[0] || '',
      links: [].map.call(document.querySelectorAll('.matlink'),
                         e => [e.textContent, e.getAttribute('href')]),
    }));
    assert(/화학Ⅱ 10회/.test(m.head), '어느 회차 자료인지 안 적는다: ' + m.head);
    assert(m.links.length === 3, '자료 링크가 셋이 아니다: ' + JSON.stringify(m.links));
    /* 해설 HTML 이 없는 회차는 PDF 라고 적어야 한다 — 눌러 보고 알게 하지 않는다. */
    assert(/해설 \(PDF\)/.test(m.links[0][0]), '해설이 PDF 인 것을 안 적는다: ' + m.links[0][0]);
    assert(m.links[0][1] === 'haeseol_ch2_round10.pdf', '해설 주소가 틀렸다');
    /* 손가락으로 짚는 자리다. */
    const box = await page.$eval('.matlink', e => e.getBoundingClientRect().height);
    assert(box >= 36, '누를 자리가 좁다: ' + box);
    await assertNoOverflow(page, 'report-mats');
  });

  await test('report · 없는 자료 주소를 지어내지 않는다', async page => {
    /* 화학Ⅱ 는 문제지·OMR 이 18회까지 있는데 해설 HTML 은 7회까지뿐이다.
       회차 번호로 이름을 지어내면 404 로 끝난다 — 목록에 있는 것만 건다. */
    await page.route('**/materials.json', route => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ courses: [ { key: 'ch2', name: '화학Ⅱ', rounds: [
        { round: 10, files: { munje: { html: 'munje_ch2_round10.html' } } } ] } ] }) }));
    await page.goto(BASE + 'report.html');
    await page.waitForTimeout(1800);
    const links = await page.evaluate(() =>
      [].map.call(document.querySelectorAll('.matlink'), e => e.textContent));
    assert(links.length === 1 && /문제지/.test(links[0]), '없는 자료를 걸었다: ' + JSON.stringify(links));
  });

  await test('report · 목록을 못 읽으면 칸을 접는다', async page => {
    /* 빈 링크를 보여 주느니 안 보여 준다. */
    await page.route('**/materials.json', route => route.abort());
    await page.goto(BASE + 'report.html');
    await page.waitForTimeout(1800);
    const n = await page.evaluate(() => document.querySelectorAll('.matlink').length);
    const heads = await page.evaluate(() =>
      [].map.call(document.querySelectorAll('h2'), e => e.textContent).filter(t => /이 회차 자료/.test(t)).length);
    assert(n === 0 && heads === 0, '목록도 없이 칸이 떴다');
    /* 나머지 성적표는 그대로 살아 있어야 한다. */
    assert(await page.$eval('#app', e => e.textContent.length) > 500, '성적표가 통째로 죽었다');
  });

  /* 2026-12-10 점검 — 조건보다 세게 말하던 여섯 군데.
     ① 직전 회차보다 5점만 올라도 «회차마다 올라온다 · 재시로 메우던 몫이 줄었다» ② 1~2회차·통과 전에도 «안정적입니다»
     ③ 바로잡은 개념 0 을 타일로 세우고 «매 회차 약점을 바로잡으며» ④ 100점인데 «아래 취약 개념 하나만»
     ⑤ «「분자 판정」를 비롯해» 처럼 조사가 박힘 ⑥ 마지막 회차에 «다음 회차가 한결 수월해집니다». 가짜 학생(가나중)으로 잰다. */
  await test('report · 조건보다 센 말 여섯 — 한 번 오른 것 · 1~2회차 · 0개 · 100점 · 조사 · 마지막 회차', async page => {
    await page.goto(BASE + 'report.html'); await page.waitForTimeout(1500);
    const r = await page.evaluate(() => {
      const mk = (course, round, score, attempt, wrong) => ({ studentKey: '가상중-가나중', name: '가나중', school: '가상중', year: '2', course, round, attempt: attempt || '첫 응시',
        score, pass: score >= 80, date: new Date(Date.UTC(2026, 8, round, 1)).toISOString(), wrongMis: wrong || [], wrongAxes: {}, units: [{ u: '원자', t: 10, w: 2 }], axes: [], isTest: false });
      const keep = { A, latest, allRows, latestRows, latestWrong, RANK };
      const use = rows => { allRows = rows; const c = ChemEngine.cumulative(rows); A = c[Object.keys(c)[0]]; A.info = { name: '가나중', school: '가상중' };
        latest = A.trend[A.trend.length - 1];
        latestRows = rows.filter(x => x.course === latest.course && x.round === latest.round);
        latestWrong = [].concat.apply([], latestRows.map(x => x.wrongMis)); RANK = null; };
      const tx = h => { const d = document.createElement('div'); d.innerHTML = h; return d.textContent.replace(/\s+/g, ' '); };
      const out = {};
      try {
        /* ① 두 회차 · 70 → 80 · 재시 본 적 없음 */
        use([mk('ch1', 1, 70, '첫 응시', ['원자 모형']), mk('ch1', 1, 85, '재시'), mk('ch1', 2, 80)]);
        use([mk('ch1', 1, 70, '첫 응시', ['원자 모형']), mk('ch1', 2, 80)]);
        out.rising = rxOpeners('rising');
        /* ② 1~2회차 · 통과 전 */
        out.none2 = chronicNoneText();
        use([mk('ch1', 1, 85), mk('ch1', 2, 86), mk('ch1', 3, 70, '첫 응시', ['원자 모형'])]);
        out.noneFail = chronicNoneText();
        /* ③ 첫 응시에 다 통과 · 첫 응시가 내려감(성장 문장 갈래) */
        use([mk('ch1', 1, 90), mk('ch1', 2, 88)]);
        out.growth = tx(render(false)).match(/한 학기 성장[\s\S]*?(?=먼저 챙길 것|근본 원인|이번 회차 · )/);
        out.growth = out.growth ? out.growth[0] : '';
        /* ④ 100점 */
        out.r100 = rankMsg({ score: 100, avg: 78, per100: 5, n: 14 });
        /* ⑤ 조사 */
        out.j1 = rxFill('「{mis}」{을} 비롯해 · 「{mis}」{이} 되풀이', '분자 판정');
        out.j2 = rxFill('「{mis}」{을} 비롯해 · 「{mis}」{이} 되풀이', '이상 기체 가정');
        out.j3 = rxFill('「{mis}」{을} 비롯해 · 「{mis}」{이} 되풀이', '결합 차수');
        /* ⑥ 마지막 회차(화학Ⅱ 18회) · 통과 전 · 재시 단추가 서는 주소 */
        const rows = []; for (let k = 1; k <= 17; k++) rows.push(mk('ch2', k, 85)); rows.push(mk('ch2', 18, 70, '첫 응시', ['반응 속도']));
        use(rows);
        history.replaceState(null, '', location.pathname + '?student=x');
        out.last = tx(render(false)) + ' ' + rankMsg({ score: 70, avg: 72, per100: 45, n: 20 }) + ' ' + tx(retakeCTA());
        history.replaceState(null, '', location.pathname);
      } finally { A = keep.A; latest = keep.latest; allRows = keep.allRows; latestRows = keep.latestRows; latestWrong = keep.latestWrong; RANK = keep.RANK; }
      return out;
    });
    assert(r.rising.length && r.rising.every(t => !/회차마다|거듭할수록|재시로 메우던|잡은 개념/.test(t)), '① 한 번 오른·재시 없는 학생에게 센 말: ' + r.rising.filter(t => /회차마다|거듭할수록|재시로 메우던|잡은 개념/.test(t))[0]);
    assert(r.rising.some(t => /지난 회차보다 6문항 더 맞혔습니다/.test(t)), '① «지난 회차보다 N문항 더» 가 없다');
    assert(/3회차부터/.test(r.none2) && !/안정적/.test(r.none2), '② 2회차 학생에게 «안정적» : ' + r.none2);
    assert(!/안정적/.test(r.noneFail), '② 통과 전 학생에게 «안정적» : ' + r.noneFail);
    assert(r.growth && !/바로잡으며/.test(r.growth) && !/(^|\s)0\s*바로잡은 개념/.test(r.growth), '③ 바로잡은 개념 0 을 세우거나 «바로잡으며» : ' + r.growth.slice(0, 160));
    assert(!/취약 개념/.test(r.r100) && /(됩니다|줄어듭니다|이어집니다|올라갑니다)\.$/.test(r.r100), '④ 100점에 «취약 개념» : ' + r.r100);
    assert(r.j1 === '「분자 판정」을 비롯해 · 「분자 판정」이 되풀이', '⑤ 조사: ' + r.j1);
    assert(r.j2 === '「이상 기체 가정」을 비롯해 · 「이상 기체 가정」이 되풀이', '⑤ 조사: ' + r.j2);
    assert(r.j3 === '「결합 차수」를 비롯해 · 「결합 차수」가 되풀이', '⑤ 조사: ' + r.j3);
    assert(!/다음 회차|다음 시험/.test(r.last), '⑥ 마지막 회차에 «다음 회차» : ' + (r.last.match(/[^.]*다음 (회차|시험)[^.]*\./) || [''])[0]);
    assert(/재시 보기/.test(r.last), '⑥ 시험 자리가 비었다(재시 단추가 안 그려졌다)');
  });

  /* 2026-12-10 점검 dt-report-4 · 11 · pedagogy-6 · 9 — 화학Ⅰ·Ⅱ·일반화학 첫 화면(390×844)에 이름 · 과목·회차 · 통과 여부 ·
     이번 주 할 일 하나 · (통과 전이면) 재시 단추. «지난 회차와 달라진 점» · 지난 회차 목표가 어떻게 됐는지 · 선생님 한마디
     (서버가 줄 때만) · 학생 본인용 보기(&v=me — 석차·부모 안내 없이 학생에게 말하는 차례). 가짜 학생(가나중)으로 잰다. */
  await test('report · 첫 화면에 이름·과목·통과 여부·이번 주 할 일 · 달라진 점 · 선생님 한마디 · 학생 본인용 보기', async page => {
    const CE = require(path.join(ROOT, 'chemengine.js'));
    const RF = (c, n) => JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'round_' + c + '_' + String(n).padStart(2, '0') + '.json'), 'utf8')).jeongsi.items;
    const flip = a => a === 'O' ? 'X' : 'O', K = '가상중-가나중';
    const mk = (round, attempt, wrong, date) => { const items = RF('ch2', round), units = {};
      items.forEach((it, i) => { const u = units[it.u] || (units[it.u] = { u: it.u, t: 0, w: 0 }); u.t++; if (wrong.indexOf(i) >= 0) u.w++; });
      const score = Math.round(1000 * (items.length - wrong.length) / items.length) / 10;
      return { studentKey: K, name: '가나중', school: '가상중', year: '2', course: 'ch2', round, attempt, score, pass: score >= 80, date,
        answers: items.map((it, i) => wrong.indexOf(i) >= 0 ? flip(it.a) : it.a).join(''), wrongMis: wrong.map(i => items[i].mis), wrongAxes: {},
        units: Object.keys(units).map(k => units[k]), axes: [], isTest: false }; };
    const pick = (n, r) => { const w = []; for (let i = 0; w.length < n && i < 600; i++) { const k = (i * 7 + r * 3) % 60; if (w.indexOf(k) < 0) w.push(k); } return w; };
    const rows = [];
    [8, 14, 6, 16].forEach((n, i) => { const r = i + 1, w = pick(n, r), d = new Date(Date.UTC(2026, 8, 1 + r * 7, 1)).toISOString();
      rows.push(mk(r, '첫 응시', w, d)); if (n > 12 && r < 4) rows.push(mk(r, '재시', w.slice(0, 3), d.replace('T01', 'T05'))); });
    let note = null;
    await page.route('**/macros/s/**', route => { const cum = CE.cumulative(rows, '');
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, student: 'x', rows, excluded: [], cumulative: cum[Object.keys(cum)[0]],
        rank: { round: 4, n: 12, per100: 75, avg: 80, score: rows.filter(x => x.round === 4)[0].score, dist: [0, 0, 0, 0, 0, 1, 2, 4, 3, 2] }, ranks: [], cohort: null, challenges: [], teacherNote: note }) }); });
    const open = async q => { await page.goto(BASE + 'report.html?student=x' + (q || '')); await page.waitForSelector('.card.closing, .vback', { timeout: 30000 });
      await page.waitForLoadState('networkidle'); await page.waitForTimeout(300); };
    await open();
    const r = await page.evaluate(() => { const top = s => { const e = document.querySelector(s); return e ? e.getBoundingClientRect().top + scrollY : 1e9; };
      const all = s => [].slice.call(document.querySelectorAll(s));
      return { mast: (document.querySelector('.rmast') || {}).textContent || '', mastTop: top('.rmast'), todoTop: top('.herotodo'), heroTop: top('.hero'), rankTop: top('.rankcard'),
        todo: (document.querySelector('.herotodo') || {}).textContent || '', href: (document.querySelector('a.herotodo') || {}).getAttribute ? document.querySelector('a.herotodo').getAttribute('href') : '',
        thesis: (document.querySelector('.hero .line') || {}).textContent || '', cta: all('.retakebtn').length, ctaHero: all('.hero .retakebtn').length,
        pub: document.getElementById('pubdate').textContent, since: (document.querySelector('.card.since') || {}).textContent || '', last: (document.querySelector('.todolast') || {}).textContent || '',
        tnote: all('.tnote').length, intro: document.querySelector('.wrap>.intro').hidden, card: !!document.getElementById('todo-card') }; });
    assert(/DT 성적표 · 화학Ⅱ 4회/.test(r.mast) && /가나중/.test(r.mast) && /4회 응시 \d+월 \d+일/.test(r.mast), '첫 화면 머리에 과목·회차·이름·응시일이 없다: ' + r.mast);
    assert(r.mastTop < 844 && r.todoTop < 844, '이름·이번 주 할 일이 첫 화면(844px) 밖이다: ' + Math.round(r.mastTop) + ' · ' + Math.round(r.todoTop));
    assert(r.heroTop < r.rankTop, '히어로(통과 여부·할 일)가 석차 카드보다 아래다');
    assert(/재시|통과/.test(r.thesis) && /\d+\/60/.test(r.thesis), '첫 화면에 통과 여부·맞은 문항 수가 없다: ' + r.thesis);
    assert(/이번 주 할 일/.test(r.todo) && r.href === '#todo-card' && r.card, '«이번 주 할 일» 이 카드로 이어지지 않는다: ' + r.todo);
    assert(r.cta === 1 && r.ctaHero === 1, '재시 단추가 첫 화면에 하나가 아니다: ' + r.cta + ' / 히어로 ' + r.ctaHero);
    assert(/^4회 응시 \d+월 \d+일$/.test(r.pub), '머리 날짜가 «발행»(여는 날) 그대로다: ' + r.pub);
    assert(/첫 응시 맞은 문항 · 3회 \d+개 → 4회 \d+개/.test(r.since), '«지난 회차와 달라진 점» 이 없다: ' + r.since.slice(0, 80));
    assert(/지난 3회에 함께 확인한 개념/.test(r.last) && /(맞혔습니다|다시 틀렸습니다|나오지 않았습니다|틀리지 않았습니다)/.test(r.last), '지난 회차 목표의 결과가 없다: ' + r.last);
    assert(r.tnote === 0, '서버가 한마디를 안 줬는데 칸이 섰다');
    assert(r.intro === true, '머리가 섰는데 고정 소개 문장이 첫 화면을 차지한다');
    await assertNoOverflow(page, 'report-first-screen');
    /* 선생님 한마디 — 줄 때만 · 이 과목·회차 것만 · 글자는 글자로 */
    note = { text: '화요일 보충 때 <b>증기압</b> 그래프를 같이 봅니다.', course: 'ch2', round: 4 };
    await open();
    const tn = await page.evaluate(() => { const e = document.querySelector('.tnote'); return e ? { t: e.textContent, b: e.querySelectorAll('b').length, above: e.getBoundingClientRect().top < document.querySelector('.hero').getBoundingClientRect().top } : null; });
    assert(tn && /조준모T 한마디/.test(tn.t) && tn.t.indexOf('<b>증기압</b>') >= 0 && tn.b === 0 && tn.above, '선생님 한마디가 안 서거나 HTML 로 먹혔다: ' + JSON.stringify(tn));
    note = { text: '지난 회차 한마디', course: 'ch2', round: 3 };
    await open();
    assert(!(await page.$('.tnote')), '다른 회차의 한마디가 섰다');
    note = { text: '   ', course: 'ch2', round: 4 };
    await open();
    assert(!(await page.$('.tnote')), '빈 한마디에 칸이 섰다');
    /* 서버(teacherNoteOf_)는 나중에 적은 것부터 목록으로 준다 — 이 과목·회차의 첫 줄 */
    note = [{ text: '화학Ⅰ 쪽 한마디', course: 'ch1', round: 4 }, { text: '이번 4회 한마디', course: 'ch2', round: 4 }, { text: '옛 한마디', course: 'ch2', round: 4 }];
    await open();
    assert(/이번 4회 한마디/.test(await page.$eval('.tnote', e => e.textContent)), '목록에서 이 과목·회차의 가장 최근 줄을 안 골랐다');
    /* 학생 본인용 보기 */
    note = null;
    await open('&v=me');
    await page.waitForSelector('#main-sols .card.sols, #main-sols .sols', { timeout: 20000 }).catch(() => {});
    const me = await page.evaluate(() => ({ t: document.getElementById('app').innerText, rank: !!document.querySelector('.rankcard'), cta: document.querySelectorAll('.retakebtn').length,
      back: (document.querySelector('.vback a') || {}).getAttribute ? document.querySelector('.vback a').getAttribute('href') : '', sols: (document.getElementById('main-sols') || {}).textContent || '' }));
    assert(!me.rank && !/아이에게|부모님|우리 아이/.test(me.t), '학생 본인용에 석차·부모 안내가 남았다');
    assert(/이에요|어요/.test(me.t.split('\n').slice(0, 8).join(' ')), '학생 본인용 첫 문단이 학생에게 말하지 않는다');
    assert(me.cta === 1 && /문항별 정오/.test(me.sols), '학생 본인용에 재시 단추·문항별 정오가 없다');
    assert(/student=x/.test(me.back) && !/v=me/.test(me.back), '학부모용으로 돌아가는 고리가 틀렸다: ' + me.back);
    await assertNoOverflow(page, 'report-me');
  });

  /* 2026-12-10 점검 dt-report-5 — «인쇄 · PDF로 저장»(window.print)은 카카오톡·네이버 앱 안에서 눌러도 아무 일이 없다
     (KMChC 학부모 신고 · kmpdf.js 로 고침). DT 도 같은 길(rptpdf.js): «PDF 파일로 저장» 은 화면을 찍어 파일을 만들고,
     앱 안이면 «인쇄» 를 접고 «다른 브라우저로 열기»(카카오톡) 또는 메뉴 안내 · 주소 복사를 세운다. Word 도 같은 길로 건넨다.
     jsPDF·html2canvas 는 바깥(cdnjs)이라 여기서는 꼴만 같은 가짜로 바꿔 단추 → 쪽 나눔 → 내려받기 길을 잰다. */
  await test('report · 앱 안 브라우저 — 인쇄를 접고 «다른 브라우저로 열기» · PDF 파일 단추가 파일을 낸다 · Word 도 같은 길', async page => {
    await page.goto(BASE + 'report.html'); await page.waitForTimeout(1500);
    const plain = await page.evaluate(() => ({ note: document.getElementById('inappNote').hidden, print: document.getElementById('printBtn').hidden,
      pdf: !!document.getElementById('pdfBtn'), api: !!(window.DTRPTPDF && DTRPTPDF.save && DTRPTPDF.deliver) }));
    assert(plain.note === true && plain.print === false && plain.pdf && plain.api, '보통 브라우저: ' + JSON.stringify(plain));
    /* 가짜 jsPDF·html2canvas — 꼴만 같다 */
    await page.route('**/cdnjs.cloudflare.com/**', route => {
      const u = route.request().url();
      const body = /html2canvas/.test(u)
        ? 'window.html2canvas=function(el,o){ var c=document.createElement("canvas"); c.width=1640; c.height=Math.round(el.scrollHeight*1.0)||6000; return Promise.resolve(c); };'
        : 'window.jspdf={jsPDF:function(){ var n=1; return {addPage:function(){n++;},addImage:function(){},setFontSize:function(){},setTextColor:function(){},text:function(){},setProperties:function(){},output:function(){ return new Blob(["%PDF-1.4 "+n],{type:"application/pdf"}); }}; }};';
      return route.fulfill({ status: 200, contentType: 'text/javascript', body });
    });
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.click('#pdfBtn')]);
    const last = await page.evaluate(() => window.__dtpdfLast || {});
    /* 머리 없는 크로뮴은 한글이 든 download 이름을 «download» 로 바꿔 내려받는다 — 이름은 엔진이 적어 둔 값으로 본다 */
    assert(!!dl && /^DT_성적표_.+_\d+회\.pdf$/.test(last.name || '') && last.pages >= 2, 'PDF 파일 단추가 파일을 안 냈다: ' + JSON.stringify(last));
    assert(!(await page.$('#dtpdfBox')), '보통 브라우저에 앱 안 안내 상자가 섰다');
    const cutsOk = await page.evaluate(() => JSON.stringify(DTRPTPDF._cuts(1000, 400, [300, 700], [350, 650])));
    assert(cutsOk === '[[0,300],[300,700],[700,1000]]', '쪽 나눔이 카드 윗선에서 안 끊는다: ' + cutsOk);
    await page.close();
    /* 카카오톡 앱 안 */
    for (const [uaName, ua, kakao] of [['카카오톡', 'Mozilla/5.0 (Linux; Android 13; SM-S911N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36 KAKAOTALK 10.4.5', true],
                                       ['네이버', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 NAVER(inapp; search; 2000; 12.0.0)', false]]) {
      const ctx = await BROWSER.newContext({ viewport: { width: 390, height: 844 }, userAgent: ua });
      await controlNetwork(ctx);
      const p2 = await ctx.newPage(); const errs = []; p2.on('pageerror', e => errs.push(String(e)));
      await p2.goto(BASE + 'report.html'); await p2.waitForTimeout(1500);
      const r = await p2.evaluate(() => ({ note: document.getElementById('inappNote').hidden, print: document.getElementById('printBtn').hidden,
        ext: document.getElementById('openExt').hidden ? '' : document.getElementById('openExt').getAttribute('href'), how: document.getElementById('inappHow').textContent }));
      assert(r.note === false && r.print === true, uaName + ': 앱 안인데 안내가 없거나 «인쇄» 가 남았다 ' + JSON.stringify(r));
      if (kakao) assert(/^kakaotalk:\/\/web\/openExternal\?url=http/.test(r.ext) && /report\.html/.test(decodeURIComponent(r.ext)), '카카오톡: 다른 브라우저로 여는 고리가 없다: ' + r.ext);
      else assert(r.ext === '' && /메뉴/.test(r.how), uaName + ': 메뉴 안내가 없다: ' + r.how);
      /* Word·PDF 를 건네는 길 — 앱 안이면 «파일 열기» 상자 */
      await p2.evaluate(() => DTRPTPDF.deliver(new Blob(['x'], { type: 'application/pdf' }), 'DT_성적표_가나중.pdf', 't', 'Word'));
      const box = await p2.evaluate(() => { const b = document.getElementById('dtpdfBox'); return b ? b.textContent : ''; });
      assert(/Word 파일을 만들었습니다/.test(box) && /파일 열기/.test(box) && (kakao ? /다른 브라우저로 열기/.test(box) : true), uaName + ': 앱 안 «파일 열기» 상자가 없다: ' + box);
      assert(!errs.length, uaName + ': 페이지 JS 에러 ' + errs[0]);
      await assertNoOverflow(p2, 'report-inapp');
      await ctx.close();
    }
    assert(/DTRPTPDF\.deliver/.test(fs.readFileSync(path.join(ROOT, 'report_docx.js'), 'utf8')), 'Word 저장이 앱 안 길(deliver)을 안 쓴다');
  });

  /* 2026-12-22 dt-report-5 의 남은 몫 — PDF 를 «요약 2쪽» 과 «전체» 로 나눴다. 요약은 첫 문단 · 점수 타일 · 이번 주 할 일 ·
     틀린 문장과 옳은 문장이고, 60문항을 다 틀려도 2쪽을 안 넘는다(넘치면 «나머지 N개는 전체본에 있습니다»).
     가짜 html2canvas 는 진짜처럼 onclone 을 부르고, 찍는 자리의 실제 높이로 쪽을 나눈다. */
  await test('report · PDF 요약 2쪽 — 다 틀려도 2쪽 · 나머지 N개 · 옳은 문장을 «틀린 문장» 이라 안 적는다 · 지난 회차를 펼쳐도 이번 회차 것', async page => {
    const CE = require(path.join(ROOT, 'chemengine.js')), flip = a => a === 'O' ? 'X' : 'O';
    const RF = (c, n) => JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'round_' + c + '_' + String(n).padStart(2, '0') + '.json'), 'utf8')).jeongsi.items;
    const row = (c, r, w) => { const items = RF(c, r), units = {}; items.forEach((it, i) => { const u = units[it.u] || (units[it.u] = { u: it.u, t: 0, w: 0 }); u.t++; if (w.indexOf(i) >= 0) u.w++; });
      const score = Math.round(1000 * (items.length - w.length) / items.length) / 10;
      return { studentKey: '가상중-가나중', name: '가나중', school: '가상중', year: '2', course: c, round: r, attempt: '첫 응시', score, pass: score >= 80, date: new Date(Date.UTC(2026, 8, r * 7, 1)).toISOString(),
        answers: items.map((it, i) => w.indexOf(i) >= 0 ? flip(it.a) : it.a).join(''), wrongMis: w.map(i => items[i].mis), wrongAxes: {}, units: Object.keys(units).map(k => units[k]), axes: [], isTest: false }; };
    let rows = [];
    await page.route('**/macros/s/**', route => { const cum = CE.cumulative(rows, '');
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, student: 'x', rows, excluded: [], cumulative: cum[Object.keys(cum)[0]], rank: null, ranks: [], cohort: null, challenges: [] }) }); });
    await page.route('**/cdnjs.cloudflare.com/**', route => route.fulfill({ status: 200, contentType: 'text/javascript', body: /html2canvas/.test(route.request().url())
      ? 'window.html2canvas=async function(el,o){ if(el.classList.contains("sumdoc")){ await o.onclone(document,el); document.documentElement.classList.remove("dtpdf"); window.__sum={t:el.innerText, h:[].map.call(el.querySelectorAll(".sd-page"),function(p){return [p.offsetHeight,p.scrollHeight];}), w:[].map.call(el.querySelectorAll(".sd-item"),function(p){return p.scrollWidth-p.clientWidth;})}; } var c=document.createElement("canvas"); c.width=Math.round(820*o.scale); c.height=Math.round(el.offsetHeight*o.scale); return c; };'
      : 'window.jspdf={jsPDF:function(){ var n=1; return {addPage:function(){n++;},addImage:function(){},setFontSize:function(){},setTextColor:function(){},text:function(){},setProperties:function(){},output:function(){ return new Blob(["%PDF-1.4 "+n],{type:"application/pdf"}); }}; }};' }));
    const all = c => RF(c, 5).map((x, i) => i), few = [0, 7, 14];
    for (const [c, w, q] of [['ch1', all('ch1'), ''], ['ch1s', all('ch1s'), ''], ['gc', all('gc'), '&v=me'], ['ch2', few, ''], ['ch2n', [], '']]) {
      rows = [row(c, 4, few), row(c, 5, w)];
      const items = RF(c, 5), at = c + (q ? '(본인용)' : '') + ' ' + w.length + '개 틀림: ';
      await page.goto(BASE + 'report.html?student=x' + q); await page.waitForSelector('#main-sols .sols', { timeout: 30000 });
      await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.click('#pdfSumBtn')]);
      const r = await page.evaluate(() => ({ last: window.__dtpdfLast, s: window.__sum, n: window.__sumLast, left: document.querySelectorAll('.sumdoc').length,
        lede: (document.querySelector('#app .v2lede') || document.querySelector('#app .hero .line')).innerText, wb: window.__wrongbook.items.map(x => x.n) }));
      assert(/^DT_성적표_.+_5회_요약\.pdf$/.test(r.last.name || '') && r.last.pages === (w.length > 40 ? 2 : 1) && r.n.pages === r.last.pages, at + '쪽 수나 이름이 다르다 ' + JSON.stringify([r.last, r.n]));
      assert(r.s.h.every(p => p[0] <= 1161 && p[1] <= p[0]) && r.s.w.every(x => x <= 0), at + '쪽 상자 밖으로 글이 넘친다 ' + JSON.stringify(r.s.h));
      assert(r.left === 0, at + '찍은 뒤 요약 상자가 화면에 남았다');
      const flat = r.s.t.replace(/\s+/g, ' ');
      assert(flat.indexOf(r.lede.replace(/\s+/g, ' ').trim()) >= 0, at + '첫 문단이 화면과 다르다');
      assert(/통과한 회차/.test(flat) && /이번 주 할 일/.test(flat) && !/교재/.test(flat), at + '타일이나 이번 주 할 일이 없다');
      assert(r.n.shown + r.n.rest === w.length && (r.n.rest ? r.n.shown >= 15 && flat.indexOf('나머지 ' + r.n.rest + '개는 전체본에 있습니다') >= 0 : !/전체본에 있습니다/.test(flat)), at + '나머지 줄이 틀렸다 ' + JSON.stringify(r.n));
      r.wb.slice(0, r.n.shown).forEach(n => { const it = items[n - 1], sq = x => x.replace(/\s+/g, '');
        assert(sq(flat).indexOf(sq((it.a === 'X' ? '틀린 문장' : '옳은 문장') + it.s)) >= 0 && (it.a !== 'X' || sq(flat).indexOf(sq('옳은 문장' + it.f)) >= 0), at + n + '번 문장이 없거나 옳고 그름이 뒤바뀌었다'); });
      if (q) assert(!/아이에게/.test(flat), at + '학생 본인용 요약이 부모에게 말한다');
      await assertNoOverflow(page, 'report-sum-' + c);
    }
    /* 지난 회차 상세를 펼쳐도 오답 목록은 이번 회차 것 — 예전에는 덮어써서 Word «이번 회차에서 틀린 문항» 이 지난 회차 것이 됐다 */
    rows = [row('ch1', 4, [1, 2, 3, 4, 5]), row('ch1', 5, few)];
    await page.goto(BASE + 'report.html?student=x'); await page.waitForSelector('#main-sols .sols', { timeout: 30000 });
    const kept = await page.evaluate(async () => { await showRoundDetail('ch1', 4); return [__wrongbook.round, __wrongbook.items.length, /틀림 5/.test(document.getElementById('rc-exp-ch1-4').innerText)]; });
    assert(JSON.stringify(kept) === '[5,3,true]', '지난 회차 상세가 이번 회차 오답 목록을 덮었다: ' + JSON.stringify(kept));
    /* 구간 보고서는 한 회차 문서가 아니다 — 요약 단추를 안 세운다 */
    await page.goto(BASE + 'report.html?student=x&c=ch1&seg=4-5'); await page.waitForSelector('.segsec', { timeout: 30000 });
    assert(!(await page.isVisible('#pdfSumBtn')) && await page.isVisible('#pdfBtn'), '구간 보고서의 PDF 단추가 틀렸다');
  });

  /* 2026-12-10 점검 dt-report-9 — 같은 것이 여러 카드에 되풀이돼 회차가 쌓일수록 끝없이 길어졌다(18회차 학생은 «회차별 기록»
     만 6.4화면). 회차별 기록은 최근 3회차만 · 다시 볼 개념은 고질 3개까지만 · 여정의 회차별 마무리는 최근 3회차만 펴고 접는다.
     접은 것은 인쇄할 때 편다. 강의 문·접는 줄은 손가락 높이(44px). */
  await test('report · 회차가 쌓여도 카드가 끝없이 길어지지 않는다 — 최근 3회차 · 고질 3개만 펴고 접는다 · 누를 자리 44px', async page => {
    const CE = require(path.join(ROOT, 'chemengine.js'));
    const RF = (c, n) => JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'round_' + c + '_' + String(n).padStart(2, '0') + '.json'), 'utf8')).jeongsi.items;
    const flip = a => a === 'O' ? 'X' : 'O', K = '가상중-가나중';
    const rows = [];
    for (let r = 1; r <= 8; r++) { const items = RF('ch2', r), w = items.map((x, i) => i).filter(i => (i * 7 + r) % 5 === 0), units = {};
      items.forEach((it, i) => { const u = units[it.u] || (units[it.u] = { u: it.u, t: 0, w: 0 }); u.t++; if (w.indexOf(i) >= 0) u.w++; });
      const score = Math.round(1000 * (60 - w.length) / 60) / 10;
      rows.push({ studentKey: K, name: '가나중', school: '가상중', year: '2', course: 'ch2', round: r, attempt: '첫 응시', score, pass: score >= 80,
        date: new Date(Date.UTC(2026, 8, r * 7, 1)).toISOString(), answers: items.map((it, i) => w.indexOf(i) >= 0 ? flip(it.a) : it.a).join(''),
        wrongMis: w.map(i => items[i].mis), wrongAxes: {}, units: Object.keys(units).map(k => units[k]), axes: [], isTest: false }); }
    await page.route('**/macros/s/**', route => { const cum = CE.cumulative(rows, '');
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, student: 'x', rows, excluded: [], cumulative: cum[Object.keys(cum)[0]], rank: null, ranks: [], cohort: null, challenges: [] }) }); });
    await page.goto(BASE + 'report.html?student=x'); await page.waitForSelector('.card.rounds', { timeout: 30000 }); await page.waitForTimeout(500);
    const r = await page.evaluate(() => {
      const card = document.querySelector('.card.rounds'), fold = card.querySelector('details.rcmore');
      const shown = [].slice.call(card.querySelectorAll('.rcard')).filter(e => !e.closest('details')).length;
      const f = ['가', '나', '다', '라', '마'].reduce(chronicFold, ''), f4 = ['가', '나', '다', '라'].reduce(chronicFold, '');
      const lec = document.querySelector('.leclink'); let hit = null;
      if (lec) { const b = lec.getBoundingClientRect(); lec.scrollIntoView({ block: 'center' }); const b2 = lec.getBoundingClientRect(); const e = document.elementFromPoint(b2.left + b2.width / 2, b2.top - 8); hit = { h: b.height, up: !!(e && e.closest('.leclink')) }; }
      const sums = [].slice.call(document.querySelectorAll('details.morefold>summary, details.oxfold>summary')).map(x => x.getBoundingClientRect().height).filter(h => h > 0);
      window.dispatchEvent(new Event('beforeprint'));
      const printOpen = [].slice.call(document.querySelectorAll('details.morefold')).every(d => d.open);
      window.dispatchEvent(new Event('afterprint'));
      return { shown, fold: fold ? fold.querySelector('summary').textContent : '', folded: fold ? fold.querySelectorAll('.rcard').length : 0, f, f4, hit, sums, printOpen,
        closed: [].slice.call(document.querySelectorAll('details.morefold')).every(d => !d.open) };
    });
    assert(r.shown === 3 && /이전 회차 5개 보기/.test(r.fold) && r.folded === 5, '회차별 기록이 최근 3회차만 펴지 않았다: ' + JSON.stringify([r.shown, r.fold, r.folded]));
    assert(/^가나다<details[^>]*><summary>반복해서 막히는 개념 2개 더 보기<\/summary>라마<\/details>$/.test(r.f), '고질 셋 넘으면 접지 않는다: ' + r.f);
    assert(r.f4 === '가나다라', '하나만 남는데 접었다: ' + r.f4);
    assert(!r.hit || r.hit.up, '강의 문 위 8px 가 손가락 자리가 아니다: ' + JSON.stringify(r.hit));
    assert(r.sums.length && r.sums.every(h => h >= 44), '접는 줄이 44px 보다 낮다: ' + r.sums.join(','));
    assert(r.printOpen && r.closed, '인쇄할 때 접은 것을 안 펴거나, 끝난 뒤 안 접는다');
    await assertNoOverflow(page, 'report-folds');
  });

  /* dt-data-4 — 「다시 볼 개념」 은 개념 이름으로만 이었다. 뒤 회차에 글자 그대로 다시 나온 문장을 또 틀렸으면 «N회와 M회에
     같은 문장을 틀렸습니다» 로 문장까지 잇는다. 틀릴 문장·맞힐 문장을 정해 놓고 잰다. 학생 본인용 · 구간 보고서에도 선다. */
  await test('report · 같은 문장을 또 틀린 곳 — 회차를 건너 문장을 잇고, 뒤에 맞힌 문장은 뺀다', async page => {
    const CE = require(path.join(ROOT, 'chemengine.js'));
    const RF = n => JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'round_ch2_' + String(n).padStart(2, '0') + '.json'), 'utf8')).jeongsi.items;
    const flip = a => a === 'O' ? 'X' : 'O', at = {}, its = [1, 2, 3, 4, 5, 6].map(RF);
    its.forEach((L, r) => L.forEach((x, i) => { const k = CE.norm(x.s); (at[k] = at[k] || []).push([r + 1, i, x]); }));
    const X2 = Object.keys(at).filter(k => at[k].length === 2 && at[k][0][2].a === 'X' && at[k][0][2].f), X3 = Object.keys(at).filter(k => at[k].length === 3);
    assert(X2.length >= 2 && X3.length >= 1, '되풀이되는 문장이 모자란다: ' + X2.length + ' · ' + X3.length);
    const S1 = X2[0], ONCE = X2[1], REC = X3[0];      // 두 번 다 틀림 · 한 번만 틀림 · 두 번 틀리고 세 번째에 맞힘
    const rows = its.map((L, r) => { const w = [], units = {};
      L.forEach((x, i) => { const k = CE.norm(x.s), n = at[k].findIndex(p => p[0] === r + 1); if (k === S1 || (k === ONCE && n === 0) || (k === REC && n < 2)) w.push(i); });
      L.forEach((x, i) => { const u = units[x.u] || (units[x.u] = { u: x.u, t: 0, w: 0 }); u.t++; if (w.indexOf(i) >= 0) u.w++; });
      const score = Math.round(1000 * (L.length - w.length) / L.length) / 10;
      return { studentKey: '가상중-가나중', name: '가나중', school: '가상중', year: '2', course: 'ch2', round: r + 1, attempt: '첫 응시', score, pass: score >= 80,
        date: new Date(Date.UTC(2026, 8, (r + 1) * 4, 1)).toISOString(), answers: L.map((x, i) => w.indexOf(i) >= 0 ? flip(x.a) : x.a).join(''),
        wrongMis: w.map(i => L[i].mis), wrongAxes: {}, units: Object.keys(units).map(k => units[k]), axes: [], isTest: false }; });
    await page.route('**/macros/s/**', route => { const cum = CE.cumulative(rows, '');
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, student: 'x', rows, excluded: [], cumulative: cum[Object.keys(cum)[0]], rank: null, ranks: [], cohort: null, challenges: [] }) }); });
    const both = at[S1].map(p => p[0]), want = both[0] + '회와 ' + both[1] + '회에 같은 문장을 틀렸';
    for (const q of ['', '&v=me']) {
      await page.goto(BASE + 'report.html?student=x' + q); await page.waitForSelector('#again-slot .rxqi', { timeout: 30000 });
      const r = await page.evaluate(() => ({ rows: [].slice.call(document.querySelectorAll('#again-slot .rxqi')).map(e => e.textContent), t: document.getElementById('again-slot').textContent }));
      assert(r.rows.length === 1 && r.rows[0].indexOf(want) === 0 && r.rows[0].indexOf(at[S1][0][2].s) > 0, (q || '학부모용') + ': 두 번 틀린 문장 하나만 서야 한다: ' + JSON.stringify(r.rows).slice(0, 300));
      assert(r.rows[0].indexOf('바르게 고치면 ' + at[S1][0][2].f) > 0, (q || '학부모용') + ': 옳은 문장이 없다: ' + r.rows[0]);
      assert(/뒤 회차에서 맞힌 문장도 1개 있/.test(r.t) && !/%/.test(r.t), (q || '학부모용') + ': 뒤에 맞힌 문장을 갈라 세지 않았거나 비율을 적었다: ' + r.t.slice(-80));
      assert(q ? /틀렸어요/.test(r.t) && !/아이가/.test(r.t) : /틀렸습니다/.test(r.t), (q || '학부모용') + ': 말투가 그 화면의 것이 아니다');
      await assertNoOverflow(page, 'report-again' + (q ? '-me' : ''));
    }
    /* 답 길이가 문항 수와 다르면 그 회차는 통째로 건너뛴다 · 비운 문항은 틀림이 아니다 */
    const pure = await page.evaluate(() => { const it = [{ s: '가 나', a: 'O' }, { s: '다', a: 'X', f: '라' }], g = (a, b) => samePairs([{ round: 2, items: it, ans: b }, { round: 1, items: it, ans: a }]).still.map(x => x.s + x.rounds.join(''));
      return [g('XX', 'XX'), g('XXX', 'XX'), g('--', 'XX'), g('XO', 'OO')]; });
    assert(JSON.stringify(pure) === JSON.stringify([['가 나12'], [], [], ['다12']]), '문장 짝 셈이 다르다: ' + JSON.stringify(pure));
    await page.goto(BASE + 'report.html?student=x&c=ch2&seg=1-6'); await page.waitForSelector('#seg-same', { timeout: 30000 });
    assert((await page.$eval('#seg-same', e => e.textContent)).indexOf(want) > 0, '구간 보고서에 문장 짝이 없다');
  });

  /* 2026-12-10 점검 dt-report-12 — 회차 카드가 div+onclick 이라 키보드·읽기 도구로 안 열렸고, 금빛 바탕 위 금색 작은 글씨가
     4.44:1 로 본문 기준(4.5)에 조금 모자랐고, 이름표 없는 그림이 있었다. 화면에 그린 것을 그대로 잰다(데모 학생). */
  await test('report · 접근성 — 회차 카드는 단추로 열린다 · 작은 안내 글씨 대비 4.5 · 그림마다 이름표', async page => {
    await page.goto(BASE + 'report.html'); await page.waitForSelector('.card.rounds', { timeout: 20000 }); await page.waitForTimeout(800);
    const r = await page.evaluate(() => {
      const lum = c => { const a = c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2]; };
      const rgb = s => { const m = /rgba?\(([^)]+)\)/.exec(s || ''); if (!m) return null; const a = m[1].split(/[,\s/]+/).map(Number); return (a.length > 3 && a[3] === 0) ? null : a.slice(0, 3); };
      const bgOf = el => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c) return c; } return [255, 255, 255]; };
      const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
      const low = [].slice.call(document.querySelectorAll('#app .tlab, #app .dxarc-h, #app .adot, #app .pqlead b, #app .gmuted, #app .rc-mislab'))
        .filter(e => e.getBoundingClientRect().width > 0)
        .map(e => ({ t: e.className + ' «' + e.textContent.trim().slice(0, 12) + '»', r: ratio(rgb(getComputedStyle(e).color), bgOf(e)) }))
        .filter(x => x.r < 4.5);
      const svgs = [].slice.call(document.querySelectorAll('#app svg')).filter(x => !(x.getAttribute('aria-hidden') === 'true' || (x.getAttribute('role') === 'img' && x.getAttribute('aria-label'))) && !x.closest('[aria-hidden="true"]'));
      const cards = document.querySelectorAll('.card.rounds .rcard').length, btns = document.querySelectorAll('.card.rounds .rcard button.rc-open').length;
      return { low: low.map(x => x.t + ' ' + x.r.toFixed(2)), svgs: svgs.map(x => (x.getAttribute('viewBox') || '') + ' ' + (x.parentElement.className || '')), cards, btns };
    });
    assert(r.cards > 0 && r.cards === r.btns, '회차 카드마다 «자세히» 단추가 없다: ' + r.cards + ' / ' + r.btns);
    assert(r.low.length === 0, '안내 글씨 대비가 4.5 아래다: ' + r.low.slice(0, 4).join(' | '));
    assert(r.svgs.length === 0, '이름표 없는 그림: ' + r.svgs.slice(0, 3).join(' | '));
    /* 키보드만으로 연다 · 읽기 도구가 열림을 안다 */
    await page.focus('.card.rounds button.rc-open'); await page.keyboard.press('Enter');
    await page.waitForSelector('.rc-expand.open', { timeout: 10000 });
    assert(await page.$eval('.card.rounds button.rc-open', b => b.getAttribute('aria-expanded')) === 'true', '열었는데 aria-expanded 가 true 가 아니다');
    await page.keyboard.press('Enter'); await page.waitForTimeout(200);
    assert(!(await page.$('.rc-expand.open')), '다시 누르면 닫혀야 한다');
  });

  /* 2026-12-10 점검 pedagogy-7 — 「선행 개념 점검」 은 «먼저 다질 단원» 을 짚기만 하고 눌러서 갈 곳이 없었다. 그 단원에서
     이 학생이 틀린 개념의 강의 문을 단다. 가짜 학생(가나중)이 화학Ⅱ 세 회차에서 «분자간힘» 단원을 다 틀렸다. */
  await test('report · 선행 개념 점검 — «먼저 다질 단원» 에서 그 단원 강의로 간다', async page => {
    const CE = require(path.join(ROOT, 'chemengine.js'));
    const RF = (c, n) => JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'round_' + c + '_' + String(n).padStart(2, '0') + '.json'), 'utf8')).jeongsi.items;
    const flip = a => a === 'O' ? 'X' : 'O', K = '가상중-가나중', rows = [];
    for (let r = 1; r <= 3; r++) { const items = RF('ch2', r), w = items.map((x, i) => i).filter(i => items[i].u === '분자간힘'), units = {};
      items.forEach((it, i) => { const u = units[it.u] || (units[it.u] = { u: it.u, t: 0, w: 0 }); u.t++; if (w.indexOf(i) >= 0) u.w++; });
      const score = Math.round(1000 * (60 - w.length) / 60) / 10;
      rows.push({ studentKey: K, name: '가나중', school: '가상중', year: '2', course: 'ch2', round: r, attempt: '첫 응시', score, pass: score >= 80,
        date: new Date(Date.UTC(2026, 8, r * 7, 1)).toISOString(), answers: items.map((it, i) => w.indexOf(i) >= 0 ? flip(it.a) : it.a).join(''),
        wrongMis: w.map(i => items[i].mis), wrongAxes: {}, units: Object.keys(units).map(k => units[k]), axes: [], isTest: false }); }
    assert(rows.every(x => x.wrongMis.length >= 2), '«분자간힘» 문항이 회차마다 둘 이상이 아니다');
    await page.route('**/macros/s/**', route => { const cum = CE.cumulative(rows, '');
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, student: 'x', rows, excluded: [], cumulative: cum[Object.keys(cum)[0]], rank: null, ranks: [], cohort: null, challenges: [] }) }); });
    await page.goto(BASE + 'report.html?student=x'); await page.waitForSelector('.pqlead', { timeout: 30000 });
    const r = await page.evaluate(() => { const l = document.querySelector('.pqlead'); const a = l.querySelector('a.leclink');
      return { t: l.textContent, href: a ? a.getAttribute('href') : '', mis: (latestRows[0].wrongMis || []) }; });
    assert(/분자간힘/.test(r.t), '먼저 다질 단원이 «분자간힘» 이 아니다: ' + r.t);
    assert(/^https:\/\/chemistreal\.github\.io\/exam\/lec-/.test(r.href) && /from=dt/.test(r.href), '먼저 다질 단원에 강의 문이 없다: ' + r.t.slice(0, 120));
    assert(/틀린 개념 «/.test(r.t) && r.mis.some(m => r.t.indexOf(m) >= 0), '강의 문이 이 학생이 틀린 개념이 아니다: ' + r.t.slice(0, 140));
  });

  /* 2026-12-22 개선 분석 8 — 강의 문이 실제로 열리나. 문을 누르면 서버에 «과목 · 개념 · 강의 번호 · 절 · 자리» 만 보낸다.
     학생 코드 · 이름 · 회차는 안 보낸다. 보내기가 실패해도 강의는 열린다. 미리보기 · 선생님 화면 · 선생님 기기 ·
     시험용 기록에서는 안 보낸다. 가짜 학생(가나중)은 위 장면과 같다 — 화학Ⅱ 세 회차에서 «분자간힘» 을 다 틀렸다. */
  const lecOpenScene = async (page, o) => {
    o = o || {};
    const CE = require(path.join(ROOT, 'chemengine.js'));
    const RF = (c, n) => JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'round_' + c + '_' + String(n).padStart(2, '0') + '.json'), 'utf8')).jeongsi.items;
    const flip = a => a === 'O' ? 'X' : 'O', K = '가상중-가나중', rows = [];
    for (let r = 1; r <= 3; r++) { const items = RF('ch2', r), w = items.map((x, i) => i).filter(i => items[i].u === '분자간힘'), units = {};
      items.forEach((it, i) => { const u = units[it.u] || (units[it.u] = { u: it.u, t: 0, w: 0 }); u.t++; if (w.indexOf(i) >= 0) u.w++; });
      const score = Math.round(1000 * (60 - w.length) / 60) / 10;
      rows.push({ studentKey: K, name: '가나중', school: '가상중', year: '2', course: 'ch2', round: r, attempt: '첫 응시', score, pass: score >= 80,
        date: new Date(Date.UTC(2026, 8, r * 7, 1)).toISOString(), answers: items.map((it, i) => w.indexOf(i) >= 0 ? flip(it.a) : it.a).join(''),
        wrongMis: w.map(i => items[i].mis), wrongAxes: {}, units: Object.keys(units).map(k => units[k]), axes: [], isTest: !!o.isTest }); }
    const hits = [];
    await page.route('**/macros/s/**', route => { const u = route.request().url();
      if (/[?&]action=lecopen(&|$)/.test(u)) { hits.push({ url: u, method: route.request().method() });
        if (o.fail === 'abort') return route.abort();
        if (o.fail === 'hang') return;                                   // 답하지 않는다 — 서버가 멈춘 것처럼
        return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"counted":true}' }); }
      const cum = CE.cumulative(rows, '');
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, student: 'x', rows, excluded: [], cumulative: cum[Object.keys(cum)[0]], rank: null, ranks: [], cohort: null, challenges: [] }) }); });
    /* 강의는 다른 저장소에 있다 — 새 창이 그 주소에 닿는지만 본다. */
    await page.context().route('https://chemistreal.github.io/exam/**', route => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>강의</title><p>강의</p>' }));
    if (o.gate) await page.addInitScript(k => { try { localStorage.setItem(k, k === 'dt_admgate' ? 'ok' : 'k1'); } catch (e) {} }, o.gate);
    await page.goto(BASE + 'report.html' + (o.q == null ? '?student=ab12cd' : o.q)); await page.waitForSelector('a.leclink', { timeout: 30000 });
    const sel = o.sel || '.pqlead a.leclink';
    const door = await page.$eval(sel, a => ({ href: a.getAttribute('href'), c: a.getAttribute('data-lc'), m: a.getAttribute('data-lm'), blank: a.target === '_blank' }));
    const [pop] = await Promise.all([page.waitForEvent('popup', { timeout: 10000 }), page.click(sel)]);
    await pop.waitForLoadState('domcontentloaded', { timeout: 10000 });
    await page.waitForTimeout(400);
    return { hits, door, popUrl: pop.url(), pop };
  };
  await test('성적표 강의 문 세기 · 누르면 한 번 보낸다 — 과목 · 개념 · 강의 번호 · 절 · 자리 · 학생 코드 · 회차(이름 없음)', async page => {
    const r = await lecOpenScene(page);
    assert(r.door.blank && /\/exam\/lec-\d{3}-/.test(r.door.href) && r.door.c === 'ch2' && r.door.m, '강의 문에 과목 · 개념 표가 없다: ' + JSON.stringify(r.door));
    assert(r.hits.length === 1 && r.hits[0].method === 'GET', '한 번 눌렀는데 ' + r.hits.length + '번 보냈다: ' + JSON.stringify(r.hits));
    const u = new URL(r.hits[0].url), q = u.searchParams, lec = /lec-(\d{3})-/.exec(r.door.href)[1], sec = (/#(s\d\d|q)$/.exec(r.door.href) || [])[1] || '';
    assert(q.get('c') === 'ch2' && q.get('m') === r.door.m && q.get('l') === lec && q.get('s') === sec && q.get('v') === 'report-unit', '보낸 값이 문과 다르다: ' + u.search);
    assert(JSON.stringify(Array.from(q.keys()).sort()) === '["action","c","l","m","r","s","u","v"]' && q.get('u') === 'ab12cd' && q.get('r') === '3', '정한 여덟 칸 말고 다른 것을 보냈다: ' + u.search);
    assert(!/가나중|가상중|student|token/.test(decodeURIComponent(u.search)), '학생을 알 수 있는 값이 실렸다: ' + u.search);
    assert(r.popUrl === r.door.href, '새 창이 강의 주소가 아니다: ' + r.popUrl);
    /* 다른 자리의 문은 자리 이름이 다르다 · 두 번 누르면 두 번 */
    const where = await page.evaluate(() => [].slice.call(document.querySelectorAll('a.leclink')).map(a => lecWhere(a)));
    assert(where.indexOf('report-unit') >= 0 && where.every(w => /^[a-z]{2,8}(-[a-z]{2,10})?$/.test(w)), '자리 이름이 서버가 받는 꼴이 아니다: ' + where.join(','));
    const [p2] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('Enter')]);   // 방금 누른 문에 초점이 있다 — 자판으로도 센다
    await p2.waitForLoadState('domcontentloaded'); await page.waitForTimeout(300);
    assert(r.hits.length === 2, '자판(Enter)으로 연 것은 안 셌다: ' + r.hits.length);
  });
  await test('성적표 강의 문 세기 · 보내기가 실패하거나 서버가 답하지 않아도 강의는 열린다', async (page, errs) => {
    const a = await lecOpenScene(page, { fail: 'abort' });
    assert(a.hits.length === 1 && a.popUrl === a.door.href, '보내기가 끊겼을 때 강의가 안 열렸다: ' + a.popUrl);
    await a.pop.close();
    await page.unroute('**/macros/s/**');
    const b = await lecOpenScene(page, { fail: 'hang' });
    assert(b.hits.length === 1 && b.popUrl === b.door.href, '서버가 답하지 않을 때 강의가 안 열렸다: ' + b.popUrl);
    assert(await page.evaluate(() => !!document.querySelector('.pqlead')), '성적표 화면이 그대로 남아 있지 않다');
    assert(errs.length === 0, '보내기 실패가 화면 오류로 올라왔다: ' + errs[0]);
  });
  await test('성적표 강의 문 세기 · 미리보기 · 선생님 화면 · 선생님 기기 · 시험용 기록에서는 안 보낸다', async page => {
    const cases = [['미리보기(학생 없음)', { q: '', sel: 'a.leclink' }], ['선생님 화면 주소(학교-이름-토큰)', { q: '?student=' + encodeURIComponent('가상중-가나중-abcd1234') }],
      ['채점 앱 문을 통과한 기기', { gate: 'dt_admgate' }], ['관리 열쇠를 넣어 둔 기기', { gate: 'dt_admtok' }], ['시험용(isTest) 기록', { isTest: true }]];
    for (const [name, o] of cases) {
      const ctx = await BROWSER.newContext({ viewport: { width: 390, height: 844 } }); await controlNetwork(ctx);
      const pg = await ctx.newPage();
      try { const r = await lecOpenScene(pg, o);
        assert(r.hits.length === 0, name + ' — 세면 안 되는데 보냈다: ' + JSON.stringify(r.hits));
        assert(/\/exam\/lec-\d{3}-/.test(r.popUrl), name + ' — 강의는 열려야 한다: ' + r.popUrl);
      } finally { await ctx.close(); }
    }
  });

  /* 선생님이 보는 자리 — lecture-gap.html 아래쪽 «강의 문이 열렸나». 횟수는 서버(?action=lecopens)가 주고, 화면은
     문이 달린 강의 목록과 맞춰 «한 번도 안 열린 강의» 를 센다. 열쇠가 필요하면 묻고, 옛 판 서버면 그렇다고 적는다. */
  await test('강의 문 세기 · 선생님 화면(lecture-gap) — 최근 30일 표 · 한 번도 안 열린 강의 · 관리 열쇠 · 서버가 아직 모를 때', async page => {
    const L = JSON.parse(fs.readFileSync(path.join(ROOT, 'concept-lecture-dt.json'), 'utf8'));
    const linked = Array.from(new Set(Object.values(L.map).concat(Object.values(L.byUnit)))).sort();
    let mode = 'ok'; const asked = [];
    await page.route('**/macros/s/**', route => { const u = route.request().url(); asked.push(u);
      const body = (mode === 'key' && !/[?&]token=k1(&|$)/.test(u)) ? { ok: false, error: 'auth', needToken: true, msg: '관리 열쇠가 필요합니다.' }
        : mode === 'old' ? { ok: false, error: 'student key required' }
        : mode === 'none' ? { ok: true, days: 30, since: '2026-11-23', from: '', total: 0, all: 0, rows: [], opened: [] }
        : { ok: true, days: 30, since: '2026-11-23', from: '2026-12-01', total: 9, all: 12,
            rows: [{ course: 'ch1', mis: '가짜개념 <b>하나</b>', lec: linked[0], sec: 's02', n: 7, last: '2026-12-22', by: { 'report-todo': 7 } },
                   { course: 'ch2n', mis: '가짜개념둘', lec: linked[1], sec: 'q', n: 2, last: '2026-12-20', by: { 'seg-list': 2 } }],
            opened: [{ lec: linked[0], n: 8 }, { lec: linked[1], n: 2 }, { lec: linked[2], n: 2 }, { lec: '999', n: 1 }] };
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }); });
    const read = () => page.evaluate(() => ({ rows: [].slice.call(document.querySelectorAll('#lo-body tr')).map(tr => tr.textContent), inj: !!document.querySelector('#lo-body b'),
      sum: document.getElementById('lo-sum').textContent, msg: document.getElementById('lo-msg').textContent, tbl: !document.getElementById('lo-tbl').hidden,
      never: document.getElementById('lo-never').hidden ? -1 : document.querySelectorAll('#lo-never-l li').length, neverN: document.getElementById('lo-never-n').textContent,
      key: !!document.getElementById('lo-key'), again: !!document.getElementById('lo-again') }));
    await page.goto(BASE + 'lecture-gap.html'); await page.waitForSelector('#lo-tbl:not([hidden])', { timeout: 15000 });
    let r = await read();
    assert(asked.length === 1 && /[?&]action=lecopens&days=30(&|$)/.test(asked[0]) && !/token=/.test(asked[0]), '읽는 창구를 한 번, 열쇠 없이 불러야 한다: ' + asked.join(' | '));
    assert(r.rows.length === 2 && r.rows[0].indexOf('7') === 0 && r.rows[0].indexOf(linked[0] + '강 ' + L.lectures[linked[0]].title) > 0 && /§02/.test(r.rows[0]) && /화학Ⅰ/.test(r.rows[0]), '첫 줄(횟수 · 강의 · 절 · 과목)이 틀리다: ' + r.rows[0]);
    assert(/확인 문제/.test(r.rows[1]) && /화학Ⅱ 2022/.test(r.rows[1]), '둘째 줄이 틀리다: ' + r.rows[1]);
    assert(!r.inj && /가짜개념 <b>하나<\/b>/.test(r.rows[0]), '개념 이름이 글자가 아니라 꼬리표로 들어갔다');
    assert(/9번/.test(r.sum) && /2편/.test(r.sum) && r.sum.indexOf(linked.length + '편 가운데') > 0, '요약 칸이 틀리다: ' + r.sum);
    assert(r.never === linked.length - 3 && r.neverN === String(linked.length - 3), '한 번도 안 열린 강의 수가 틀리다(표에 없는 강의 번호는 세지 않는다): ' + r.never + ' / ' + (linked.length - 3));
    assert(/2026-12-01/.test(r.msg) && /12번/.test(r.msg), '세기 시작한 날 · 여태 횟수가 없다: ' + r.msg);
    await assertNoOverflow(page, 'lecture-gap 390px');
    mode = 'none'; await page.reload(); await page.waitForFunction(() => /아직 한 번도 세지 않았/.test(document.getElementById('lo-msg').textContent), null, { timeout: 15000 });
    r = await read();
    assert(!r.tbl && r.never === linked.length, '센 것이 없을 때는 표를 숨기고 모든 강의가 «안 열림» 이어야 한다: ' + JSON.stringify([r.tbl, r.never]));
    mode = 'key'; await page.reload(); await page.waitForSelector('#lo-key', { timeout: 15000 });
    r = await read();
    assert(r.key && !r.tbl && /관리 열쇠/.test(r.msg), '열쇠가 필요할 때 표를 숨기고 열쇠 단추를 내야 한다: ' + r.msg);
    await page.evaluate(() => localStorage.setItem('dt_admtok', 'k1')); await page.reload(); await page.waitForSelector('#lo-tbl:not([hidden])', { timeout: 15000 });
    assert(/[?&]token=k1(&|$)/.test(asked[asked.length - 1]), '기억해 둔 열쇠를 실어 보내지 않았다: ' + asked[asked.length - 1]);
    mode = 'old'; await page.reload(); await page.waitForSelector('#lo-again', { timeout: 15000 });
    r = await read();
    assert(!r.tbl && /서버가 아직 이 표를 주지 않/.test(r.msg), '옛 판 서버의 답을 빈 표로 읽었다: ' + r.msg);
    /* 강의가 없는 주제(위쪽)는 그대로다 */
    assert(await page.evaluate(() => /강의가 없는 주제/.test(document.querySelector('header h1').textContent) && !!document.querySelector('.sum')), '위쪽 «강의가 없는 주제» 가 사라졌다');
  });

  /* pedagogy-7 — «먼저 다질 단원» 에 «기초 10문항» 단추. 이 학생에게 내도 되는 lvl 1 문장이 10개가 될 때만 선다.
     고르기(basic.js)는 성적표와 challenge.html 이 같이 쓴다. 먼저 그 규칙을 Node 에서 잰다: 안 배운 개념 · 안 본 회차의
     시험 문장 · 통과 전 회차에서 틀린 개념의 새 문장은 안 나온다. 그다음 단추와 화면, 그리고 저장 요청이 0건인지. */
  await test('기초 10문항 · 고르는 규칙 — 다섯 과목 · 안 배운 것과 안 본 시험 문장을 안 낸다 · 같은 사실을 두 번 안 묻는다', async page => {
    const B = require(path.join(ROOT, 'basic.js')), last = { ch1: 18, ch1s: 10, ch2: 18, ch2n: 18, gc: 10 };
    const src = fs.readFileSync(path.join(ROOT, 'report.html'), 'utf8'), P = JSON.parse(/\nconst PREREQ=(\{.*?\});\n/.exec(src)[1]);
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (const c of Object.keys(last)) {
      const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'basic_' + c + '.json'), 'utf8')), bank = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'forms_' + c + '.json'), 'utf8'));
      const lost = Object.keys(P[c]).filter(u => B.count(d, u, { round: last[c] }) < 10);
      assert(!lost.length, c + ': 다 배우고도 10문항이 안 되는 단원 ' + lost.join(', '));
      const where = {}, first = {};
      for (let r = 1; r <= last[c]; r++) JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'round_' + c + '_' + String(r).padStart(2, '0') + '.json'), 'utf8')).jeongsi.items
        .forEach(x => { (where[B.norm(x.s)] = where[B.norm(x.s)] || []).push(r); if (first[x.c] == null) first[x.c] = r; });
      const R = Math.ceil(last[c] / 2), miss = [R - 1];
      for (const u of Object.keys(P[c])) {
        const all = B.pool(d, u, { round: R }), hold = [...new Set(all.map(x => x.c))].slice(0, 3), o = { round: R, miss, hold };
        const L = B.pick(d, u, o, rnd);
        assert(L.length === (B.count(d, u, o) >= 10 ? 10 : 0), c + '/' + u + ': 10개가 되는데 못 골랐거나 모자란데 냈다 ' + L.length);
        B.pool(d, u, o).forEach(x => {
          assert(first[x.c] <= R, c + '/' + u + ': 아직 안 배운 개념이 나온다 ' + x.c);
          const w = where[B.norm(x.s)];
          if (w) assert(w.some(r => r <= R && miss.indexOf(r) < 0), c + '/' + u + ': 안 본 회차의 시험 문장이 나온다: ' + x.s);
          else assert(hold.indexOf(x.c) < 0, c + '/' + u + ': 재시가 다시 물을 개념의 새 문장이 나온다: ' + x.s);
          const f = bank[x.c].forms.find(y => y.s === x.s);
          assert(f && f.lvl === 1 && f.a === x.a, c + '/' + u + ': 은행의 lvl 1 문장·정답이 아니다: ' + x.s);
        });
        if (L.length) { assert(new Set(L.map(x => B.norm(x.f))).size === 10, c + '/' + u + ': 같은 사실을 두 번 묻는다');
          const nO = L.filter(x => x.a === 'O').length; assert(nO >= 2 && nO <= 8, c + '/' + u + ': O/X 가 한쪽으로 쏠렸다 ' + nO); }
      }
    }
  });
  await test('기초 10문항 · 성적표 단추(10개가 될 때만) → 풀기 → 결과 · 맞은 수 한 줄만 남긴다 · 심화 도전과 안 섞인다', async page => {
    const CE = require(path.join(ROOT, 'chemengine.js'));
    const RF = n => JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'round_ch2_' + String(n).padStart(2, '0') + '.json'), 'utf8')).jeongsi.items;
    const flip = a => a === 'O' ? 'X' : 'O', rows = []; let holds = [];
    for (const r of [1, 2, 4]) { const items = RF(r), w = items.map((x, i) => i).filter(i => items[i].u === '분자간힘' || (r === 4 && i % 4 === 0)), units = {};   // 3회는 안 봤다 · 4회는 통과 전
      items.forEach((it, i) => { const u = units[it.u] || (units[it.u] = { u: it.u, t: 0, w: 0 }); u.t++; if (w.indexOf(i) >= 0) u.w++; });
      const score = r === 4 ? 70 : Math.round(1000 * (60 - w.length) / 60) / 10; if (r === 4) holds = [...new Set(w.map(i => items[i].c))];
      const row = { studentKey: '가상중-가나중', name: '가나중', school: '가상중', year: '2', course: 'ch2', round: r, attempt: '첫 응시', score, pass: r !== 4 && score >= 80,
        date: new Date(Date.UTC(2026, 8, r * 7, 1)).toISOString(), answers: items.map((it, i) => w.indexOf(i) >= 0 ? flip(it.a) : it.a).join(''),
        wrongMis: w.map(i => items[i].mis), wrongAxes: {}, units: Object.keys(units).map(k => units[k]), axes: [], isTest: false };
      rows.push(row); if (!row.pass && r !== 4) rows.push(Object.assign({}, row, { attempt: '재시', score: 95, pass: true, wrongMis: [], answers: 'O'.repeat(20) })); }
    let posts = 0; const acts = [];
    await page.route('**/macros/s/**', route => { if (route.request().method() === 'POST') posts++; const cum = CE.cumulative(rows, ''), au = new URL(route.request().url()).searchParams;
      if (au.get('action') === 'act') { acts.push(Object.fromEntries(au)); return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"saved":true}' }); }
      if (au.get('action') === 'acts') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, base: [{ course: 'ch2', round: 4, unit: '분자간힘', ok: 7, n: 10, tries: 2, at: '1/2' }, { course: 'ch2', round: 1, unit: '옛 단원', ok: 1, n: 10, tries: 1, at: '9/1' }], essay: [] }) });
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, student: 'x', rows, excluded: [], cumulative: cum[Object.keys(cum)[0]], rank: null, ranks: [], cohort: null, challenges: [] }) }); });
    for (const q of ['', '&v=me']) {
      await page.goto(BASE + 'report.html?student=x' + q); await page.waitForSelector('.pqlead .basebtn', { timeout: 30000 });
      const b = await page.evaluate(() => { const a = document.querySelector('.basebtn'), r = a.getBoundingClientRect(); return { href: a.getAttribute('href'), t: a.closest('.pqlead').textContent, h: r.height, lec: !!a.closest('.pqlead').querySelector('a.leclink') }; });
      const sp = new URLSearchParams(b.href.split('?')[1]);
      assert(/^challenge\.html\?mode=base&course=ch2&round=4&/.test(b.href) && sp.get('unit') === '분자간힘' && sp.get('stu') === 'x', '단추 주소가 다르다: ' + b.href);
      assert(sp.get('miss') === '3', '안 본 회차를 안 넘긴다: ' + sp.get('miss'));
      assert(JSON.stringify((sp.get('hold') || '').split(',').sort()) === JSON.stringify(holds.slice().sort()), '통과 전 회차에서 틀린 개념을 안 넘긴다: ' + sp.get('hold'));
      assert(b.lec && b.h >= 44 && /석차에는 들어가지 않/.test(b.t), '강의 문·손가락 높이·«점수·석차에 안 들어간다» 가 없다: ' + JSON.stringify(b));
      await page.waitForSelector('#acts', { timeout: 10000 }); const ac = await page.$eval('#acts', e => e.innerText);
      assert(/분자간힘 기초 10문항/.test(ac) && /7 \/ 10/.test(ac) && /2번째/.test(ac) && !/옛 단원/.test(ac) && /석차에는 들어가지 않/.test(ac), '«스스로 한 공부» 글: ' + ac);
      await assertNoOverflow(page, 'report-base' + (q ? '-me' : ''));
    }
    await page.click('.basebtn'); await page.waitForSelector('.btn', { timeout: 10000 });
    const intro = await page.evaluate(() => document.body.innerText);
    assert(/분자간힘 · 기초부터 다지기/.test(intro) && /4회까지 배운 범위/.test(intro) && /성적표에 한 줄로 남/.test(intro) && /석차에는 들어가지 않아요/.test(intro) && !/A밴드/.test(intro) && !/교재/.test(intro), '기초 첫 화면 글: ' + intro.slice(0, 200));
    await page.click('.btn'); await page.waitForSelector('.q');
    const quiz = await page.evaluate(() => ({ n: S.qs.length, ok: S.qs.every(q => DTBasic.pool(BASE.data, '분자간힘', baseOpt()).some(p => p.s === q.s && p.a === q.a)), key: _keepKey(), dis: document.querySelector('.card .btn').disabled }));
    assert(quiz.n === 10 && quiz.ok && quiz.dis && /^base:분자간힘:/.test(quiz.key), '10문항이 아니거나 규칙 밖 문장·심화와 같은 보관 열쇠다: ' + JSON.stringify(quiz));
    await page.evaluate(() => S.qs.forEach((q, i) => answer(i, i < 3 ? (q.a === 'O' ? 'X' : 'O') : q.a)));
    await page.click('.card .btn'); await page.waitForSelector('.score');
    const res = await page.evaluate(() => ({ t: document.body.innerText, copy: resultText(), save: S.save, pay: S.payload, fix: S.qs.filter((q, i) => q.a === 'X').every(q => document.body.innerText.indexOf('옳은 문장: ' + q.f.replace(/\*\*/g, '')) >= 0), back: (document.querySelector('.backrep') || {}).href || '' }));
    assert(/7 \/ 10/.test(res.t) && /«스스로 한 공부» 에 남습니다/.test(res.t) && res.fix, '결과·옳은 문장이 없다: ' + res.t.slice(0, 200));
    assert(/^기초 10문항 · 화학Ⅱ 분자간힘 · 10문항 중 7 맞음/.test(res.copy) && !/심화/.test(res.copy), '결과 복사 글: ' + res.copy);
    assert(/^(saving|ok)$/.test(res.save) && res.pay === null && /report\.html\?student=x&c=ch2/.test(res.back), '저장 상태가 생겼거나 돌아갈 길이 없다: ' + JSON.stringify([res.save, res.pay, res.back]));
    await assertNoOverflow(page, 'challenge-base');
    await page.click('.btn'); await page.waitForTimeout(100);
    assert(await page.evaluate(() => S.qs.length === 3 && S.view === 'quiz'), '틀린 문항만 다시 풀기가 안 된다');
    await page.waitForTimeout(500);
    assert(acts.length === 1 && acts[0].k === 'base' && acts[0].u === 'x' && acts[0].c === 'ch2' && acts[0].r === '4' && acts[0].i === '분자간힘' && acts[0].p === '7' && acts[0].n === '10', '남긴 한 줄이 다르다(틀린 문항만 다시 풀기는 안 남긴다): ' + JSON.stringify(acts));
    assert(posts === 0, '기초 10문항이 서버로 ' + posts + '건을 보냈다 — 결과 탭·심화 집계에 섞인다');
    /* 심화 도전은 그대로다 — 같은 탭에서 열어도 기초 판이 이어지지 않는다 */
    await page.goto(BASE + 'challenge.html?course=ch2&round=4&stu=x'); await page.waitForTimeout(300);
    assert(await page.evaluate(() => S.view === 'intro' && /A밴드/.test(document.body.innerText)), '심화 도전에 기초 판이 섞였다');
    /* 낼 문장이 9개뿐이면 단추가 없다 · 자료를 못 받아도 없다 */
    for (const body of [JSON.stringify({ units: { 분자간힘: [{ c: 'CH2-001', m: '가', r: 1, x: Array.from({ length: 9 }, (_, i) => ({ a: 'O', s: '문장 ' + i, n: [1] })) }] } }), null]) {
      await page.route('**/appdata/basic_ch2.json', route => body ? route.fulfill({ status: 200, contentType: 'application/json', body }) : route.fulfill({ status: 404, body: '' }));
      await page.goto(BASE + 'report.html?student=x'); await page.waitForSelector('.pqlead', { timeout: 30000 }); await page.waitForLoadState('networkidle'); await page.waitForTimeout(300);
      assert(!(await page.$('.basebtn')), body ? '문장이 9개뿐인데 단추가 섰다' : '자료를 못 받았는데 단추가 섰다');
      await page.unroute('**/appdata/basic_ch2.json');
    }
  });

  /* 2026-12-10 — 점수는 저장할 때 이미 소수 한 자리로 반올림된다(37/60 = 61.67 → 61.7). 둘째 자리(«61.70»)는
     없는 자릿수였다. 한 자리, «.0» 이면 정수. 점수 옆에는 맞은 문항 수, «통과선까지 3.3점» 은 «통과까지 2문항». */
  await test('report · 점수는 소수 한 자리(.0 이면 정수) · 맞은 문항 수 · 통과까지 N문항', async page => {
    await page.goto(BASE + 'report.html'); await page.waitForTimeout(1400);

    // 실제로 신고된 값과, 흔한 경계들
    const got = await page.evaluate(() => [
      pt(0.29999999999999716), pt(85), pt(0), pt(-0.29999999999999716),
      pt(79.995), pt(1 / 3), pt(null), pt(''), pt(61.67), pt(83.3), pt(-0.04),
    ]);
    assert(got[0] === '0.3', '0.2999… → ' + got[0]);
    assert(got[1] === '85', '정수는 정수로 → ' + got[1]);
    assert(got[2] === '0', '0 → ' + got[2]);
    assert(got[3] === '-0.3', '음수 → ' + got[3]);
    assert(got[4] === '80', '79.995 → ' + got[4]);
    assert(got[5] === '0.3', '1/3 → ' + got[5]);
    assert(got[6] === null && got[7] === '', '빈 값은 그대로 둔다');
    assert(got[8] === '61.7' && got[9] === '83.3', '한 자리 → ' + got[8] + ' · ' + got[9]);
    assert(got[10] === '0', '−0 을 «-0» 으로 적는다 → ' + got[10]);
    const q = await page.evaluate(() => [qLab(95, { answers: 'O'.repeat(60) }), qLab(61.7, {}), qLab(83.3, null), qToPass(76.7, {}), qToPass(80, {}), qToPass(61.7, {}), qLab(null, {})]);
    assert(q[0] === '57/60' && q[1] === '37/60' && q[2] === '50/60', '맞은 문항 수: ' + q.slice(0, 3).join(' · '));
    assert(q[3] === 2 && q[4] === 0 && q[5] === 11, '통과까지 문항: ' + q.slice(3, 6).join(' · '));
    assert(q[6] === '', '점수가 없으면 문항 수도 안 적는다');

    /* 화면에 나간 문장을 직접 본다. 본문 전체를 정규식으로 훑으면 SVG 라벨이
       서로 붙어 '0088.0082' 같은 가짜 일치가 생긴다 — 문장을 지목한다. */
    const text = await page.$eval('#app', e => e.textContent);
    const cls = text.match(/평균보다 [^점]*점/);
    if (cls) assert(/^평균보다 -?\d+(\.\d)?점$/.test(cls[0]), '평균 문구: ' + cls[0]);
    assert(!/통과선까지 [\d.]+점/.test(text), '«통과선까지 N점» 이 남았다 — «통과까지 N문항» 으로');
    const near = text.match(/통과까지 [^문]*문항/);
    if (near) assert(/^통과까지 \d+문항$/.test(near[0]), '통과까지 문구: ' + near[0]);
    assert(!/\d+\.\d0점|\d\.\d{2}점/.test(text), '둘째 자리 점수가 남았다: ' + (text.match(/\d+\.\d{2}점/) || [''])[0]);
    assert(/\d+\/60/.test(await page.$eval('.ladder', e => e.textContent)), '이번 회차 칸에 맞은 문항 수가 없다');
    // 어디에도 소수 셋째 자리가 붙은 '…점' 은 없어야 한다
    const junk = (text.match(/\d+\.\d{3,}점/g) || []);
    assert(junk.length === 0, '찌꺼기가 남았다: ' + junk.slice(0, 3).join(', '));

    /* 그래프 안에 찍는 숫자만은 정수다. 점 위에 겹쳐 놓는 자리라 85.00 을
       그대로 쓰면 라벨끼리 붙어 읽히지 않는다. 본문·표는 위처럼 두 자리. */
    const ptc = await page.evaluate(() => [ptc(85), ptc(85.4), ptc(85.6), ptc(0), ptc(null)]);
    assert(ptc[0] === '85' && ptc[1] === '85' && ptc[2] === '86' && ptc[3] === '0',
           '그래프 라벨은 정수 → ' + ptc.join(','));
    assert(ptc[4] === null, '빈 값은 그대로 둔다');
    const svgNums = await page.$$eval('.chartwrap svg text',
      es => es.map(e => e.textContent).filter(t => /\d/.test(t)));
    assert(svgNums.length > 0, '추세 그래프에 숫자 라벨이 없다');
    const dotty = svgNums.filter(t => /\d\.\d/.test(t));
    assert(dotty.length === 0, '그래프 라벨에 소수가 남았다: ' + dotty.slice(0, 3).join(', '));
  });

  /* ── 8. 홈: 타일 링크 무결성 (가리키는 파일이 전부 존재) ── */
  /* ══════════════════════════════════════════════════════════════
     명단 화면: **못 물어본 것**과 **비어 있는 것**은 다른 일이다.

     여태 둘을 같게 봤다 — 서버에 못 물어봐도 기본 명단을 띄우고 "명단 저장을
     누르면 반영됩니다" 라고 안내했다. 그 상태에서 저장을 누르면 시트의 진짜
     명단(세 반 54명)이 기본 명단으로 **덮어써진다.** 한 번 누르면 끝이다.

     실제로 그렇게 배너가 떴다. 서버도 명단도 멀쩡했고, 앱스크립트가 실행을
     한 줄로 세우는 동안 이 화면의 한 번뿐인 요청이 줄에 걸렸을 뿐이다.
     ══════════════════════════════════════════════════════════════ */
  await test('roster · 못 물어봤으면 저장을 막는다', async page => {
    let asked = 0;
    await page.route('**/macros/s/**', route => {
      if (/action=roster/.test(route.request().url()) && route.request().method() === 'GET') {
        asked++; return route.abort();          // 줄에 걸려 실패하는 상황
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
    });
    await page.goto(BASE + 'roster.html');
    await page.waitForTimeout(4500);
    /* 한 번 실패했다고 포기하면 화면이 기본 명단으로 되돌아간다 — 몇 번 더 묻는다. */
    assert(asked >= 2, '한 번만 묻고 포기했다 (' + asked + '회)');
    const st = await page.evaluate(() => ({
      load: state.load,
      disabled: document.getElementById('save').disabled,
      bad: !!document.querySelector('#banner .banner.bad'),
      text: document.getElementById('banner').textContent,
      retry: !!document.getElementById('retry'),
      n: state.classes.length,
    }));
    assert(st.load === 'fail', '상태가 fail 이 아니다: ' + st.load);
    assert(st.disabled, '저장 단추가 안 잠겼다');
    assert(st.bad, '실패 배너가 안 뜬다');
    assert(/지금 물어보지 못했다/.test(st.text), '무엇이 보이는지 안 알려 준다');
    /* 옛 사본을 명단인 척 띄우지 않는다 — 그 화면이 저장 사고의 씨앗이었고,
       그 사본 자체가 공개 저장소에 박힌 아이들 실명이었다(2026-09-02). */
    assert(st.n === 0, '못 물어봤는데 명단이 보인다 (' + st.n + '반)');
    assert(st.retry, '다시 불러오는 길이 없다');

    /* 단추를 막아 뒀지만 스크립트로도 눌린다. 덮어쓰기는 되돌릴 수 없으므로
       문을 두 겹으로 잠근다 — 저장 요청이 **한 건도 나가면 안 된다.** */
    let posted = 0;
    await page.route('**/macros/s/**', route => {
      if (route.request().method() === 'POST') { posted++; }
      return route.abort();
    });
    await page.evaluate(() => save());
    await page.waitForTimeout(600);
    assert(posted === 0, '막아 뒀는데 저장이 나갔다 (' + posted + '건)');
  }, { adminGate: true });

  await test('roster · 서버가 비었다고 답하면 저장할 수 있다', async page => {
    await page.route('**/macros/s/**', route => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, classes: [] }) }));
    await page.goto(BASE + 'roster.html');
    await page.waitForTimeout(1200);
    const st = await page.evaluate(() => ({
      load: state.load,
      disabled: document.getElementById('save').disabled,
      bad: !!document.querySelector('#banner .banner.bad'),
      n: state.classes.length,
      text: document.getElementById('banner').textContent,
    }));
    /* 진짜 첫 설정이다 — 저장은 열어 두되, **명단을 지어내지 않는다.**
       예전에는 여기서 화면에 박아 둔 «기본 명단» 을 띄웠다. 그 명단은
       서버와 어긋난 옛 사본이었고(선생님이 그대로 저장하면 낡은 명단이
       서버에 박힌다), 무엇보다 실제 학생 여든한 명의 이름이 공개 저장소에
       그대로 실려 있었다(2026-09-02). 첫 설정 화면은 비어 있는 것이 맞다. */
    assert(st.load === 'empty', '상태가 empty 가 아니다: ' + st.load);
    assert(!st.disabled, '저장이 잠겨 있다 — 첫 설정을 못 한다');
    assert(!st.bad, '붉은 배너가 뜬다 — 실패가 아닌데');
    assert(st.n === 0, '없는 명단을 지어내 띄웠다 (' + st.n + '반)');
    assert(/아직 없습니다/.test(st.text), '첫 설정이라는 것을 안 알려 준다');
  }, { adminGate: true });

  await test('roster · 서버 명단이 오면 그것을 쓴다', async page => {
    await page.route('**/macros/s/**', route => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, classes: [
        { label: '화학1 일6-10', course: 'ch1', students: ['가나다', '라마바'], round: 7 } ] }) }));
    await page.goto(BASE + 'roster.html');
    await page.waitForTimeout(1200);
    const st = await page.evaluate(() => ({
      load: state.load, n: state.classes.length,
      first: state.classes[0] && state.classes[0].students.length,
      disabled: document.getElementById('save').disabled,
      banner: document.getElementById('banner').textContent.trim(),
    }));
    assert(st.load === 'ok', '상태가 ok 가 아니다: ' + st.load);
    assert(st.n === 1 && st.first === 2, '서버 명단을 안 썼다');
    assert(!st.disabled, '저장이 잠겨 있다');
    assert(st.banner === '', '멀쩡한데 배너가 뜬다: ' + st.banner);
  }, { adminGate: true });

  /* ══════════════════════════════════════════════════════════════
     **못 물어본 것**과 **그리다 넘어진 것**은 다르다 (2026-08-12)

     선생님이 「이번 주 미응시 현황 · 불러오지 못했습니다. (배포/권한 확인)」
     을 만나셨다. 재어 보니 배포도 권한도 멀쩡했다 — Apps Script 가 실행을
     한 줄로 세우는 동안 이 화면의 **한 번뿐인 요청**이 줄에 걸렸을 뿐이다.
     바로 위 «못 물어봤으면 저장을 막는다» 에서 이미 배운 병인데, 미응시
     현황만 맨 `fetch` 를 쓰고 있었다. 있는데 안 걸었다.

     그리고 저 문구는 **두 가지 다른 일에 같이 붙어 있었다.** 답을 잘 받아
     놓고 그리다 넘어져도 «배포/권한 확인» 이 떴다 — 그러면 선생님은 멀쩡한
     배포를 확인하러 가시고, 진짜 원인은 아무 데도 안 남는다.
     ══════════════════════════════════════════════════════════════ */
  {
    /* 앱스크립트가 내보내는 것과 **열 이름이 같은** 답 (computeAbsentees_). */
    const ABS = { ok: true, absentees: { generatedAt: '2026-08-12 09:00', classes: [
      { label: '화학1 목6-10', course: 'ch1', round: 3, absent: ['홍길동'],
        absentWho: [{ name: '홍길동', school: 'ㅇㅇ중' }], present: 4, total: 5 } ] } };

    await test('미응시 · 한 번 밀렸다고 포기하지 않는다', async page => {
      let asked = 0;
      await page.route('**/macros/s/**', route => {
        if (!/action=absentees/.test(route.request().url())) {
          return route.fulfill({ status: 200, contentType: 'application/json',
            body: JSON.stringify({ ok: true, classes: [] }) });
        }
        asked++;
        if (asked <= 2) return route.abort();          // 줄에 걸린 두 번
        return route.fulfill({ status: 200, contentType: 'application/json',
          body: JSON.stringify(ABS) });
      });
      await page.goto(BASE + 'roster.html');
      await page.waitForTimeout(1000);
      await page.evaluate(() => loadAbsentees());
      await page.waitForTimeout(4500);                 // 700 + 1400ms 쉰다
      const t = await page.evaluate(() =>
        document.getElementById('absbox').textContent.replace(/\s+/g, ' ').trim());
      assert(asked >= 3, '한 번만 묻고 포기했다 (' + asked + '회)');
      assert(/홍길동/.test(t), '다시 물어 받아 놓고 안 그렸다: ' + t.slice(0, 80));
      assert(/미응시 1 \/ 5명/.test(t), '숫자가 안 나온다: ' + t.slice(0, 80));
    }, { adminGate: true });

    await test('미응시 · 진짜 못 물어보면 없는 것처럼 말하지 않는다', async page => {
      await page.route('**/macros/s/**', route => {
        if (!/action=absentees/.test(route.request().url())) {
          return route.fulfill({ status: 200, contentType: 'application/json',
            body: JSON.stringify({ ok: true, classes: [] }) });
        }
        return route.abort();
      });
      await page.goto(BASE + 'roster.html');
      await page.waitForTimeout(1000);
      await page.evaluate(() => loadAbsentees());
      await page.waitForTimeout(4500);
      const st = await page.evaluate(() => ({
        t: document.getElementById('absbox').textContent.replace(/\s+/g, ' ').trim(),
        retry: !!document.getElementById('absRetry'),
      }));
      /* 여기서 «미응시 0명» 이나 빈 화면을 보이면 선생님은 «다 봤구나» 로
         읽으신다. 못 물어본 것은 그렇게 읽히면 안 된다. */
      assert(/물어보지 못했습니다/.test(st.t), '무슨 일인지 안 알려 준다: ' + st.t.slice(0, 80));
      assert(/없다는 뜻이 아닙니다/.test(st.t), '없는 것으로 읽힐 수 있다: ' + st.t.slice(0, 80));
      assert(st.retry, '다시 불러오는 길이 없다');
    }, { adminGate: true });

    await test('미응시 · 그리다 넘어진 것을 배포 탓으로 돌리지 않는다', async page => {
      await page.route('**/macros/s/**', route => {
        if (!/action=absentees/.test(route.request().url())) {
          return route.fulfill({ status: 200, contentType: 'application/json',
            body: JSON.stringify({ ok: true, classes: [] }) });
        }
        return route.fulfill({ status: 200, contentType: 'application/json',
          body: JSON.stringify(ABS) });
      });
      await page.goto(BASE + 'roster.html');
      await page.waitForTimeout(1000);
      /* 그리는 자리를 일부러 넘어뜨린다 — 서버는 멀쩡히 답했다. */
      await page.evaluate(() => { window.esc = () => { throw new Error('그리다 넘어짐'); }; });
      /* ⚠ 여기서 `pageerror` 를 세면 안 된다. evaluate 로 부르면 튀어나온
         오류가 **그 약속에 담겨** 넘어오므로 페이지에서는 터지지 않는다.
         재려던 것은 «오류가 살아서 나오는가» 이니 그것을 바로 잡는다. */
      const thrown = await page.evaluate(async () => {
        try { await loadAbsentees(); return ''; } catch (e) { return String(e && e.message || e); }
      });
      const t = await page.evaluate(() =>
        document.getElementById('absbox').textContent.replace(/\s+/g, ' ').trim());
      assert(!/배포/.test(t) && !/권한/.test(t),
        '서버는 답했는데 배포·권한을 확인하라고 한다: ' + t.slice(0, 80));
      assert(/그리다 넘어짐/.test(thrown),
        '그리다 난 오류를 삼켰다 — 아무 데도 안 남는다 (' + (thrown || '아무것도 안 나옴') + ')');
    }, { adminGate: true });
  }

  /* 명단 화면에서 배운 것을 관리자 콘솔에도 건다. 여기도 읽기가 실패하면
     adminRows 를 빈 배열로 덮고 "저장된 실전 응시 0건" 을 띄우고 있었다 —
     선생님이 그것을 '아무도 안 봤다' 로 읽으면 엉뚱한 판단이 따라온다. */
  await test('admin · 못 물어본 것을 없는 것처럼 말하지 않는다', async page => {
    await page.route('**/macros/s/**', route => route.abort());
    await page.goto(BASE + 'admin.html');
    await page.waitForTimeout(4500);   // 세 번 물어보고 700·1400ms 쉰다
    const st = await page.evaluate(() => ({
      load: admLoad,
      rows: adminRows,
      banner: !!document.querySelector('#app .banner'),
      retry: !!document.querySelector('#app .banner button'),
      note: (document.querySelector('#app .note') || {}).textContent || '',
    }));
    assert(st.load === 'fail', '상태가 fail 이 아니다: ' + st.load);
    /* 빈 배열로 덮으면 아래 통계가 전부 0 이 된다. null 로 남겨야 한다. */
    assert(st.rows === null, '실패인데 기록을 빈 배열로 덮었다');
    assert(st.banner, '못 불러왔다는 말이 없다');
    assert(st.retry, '다시 불러오는 길이 없다');
    assert(!/0건/.test(st.note), '"0건" 이라고 말한다: ' + st.note);

    /* 못 읽은 상태의 제외 목록 위에서 저장하면 서버 쪽을 엉뚱하게 덮는다. */
    let posted = 0;
    await page.route('**/macros/s/**', route => {
      if (route.request().method() === 'POST') posted++;
      return route.abort();
    });
    await page.evaluate(() => { adminRound = { course: 'ch1', round: 1 }; toggleExclude('x', false); });
    await page.waitForTimeout(600);
    assert(posted === 0, '막아 뒀는데 저장이 나갔다 (' + posted + '건)');
  }, { adminGate: true });

  /* dt-data-4 — 누적 시험은 앞 회차 문장을 글자 그대로 다시 낸다. 반마다 «두 번 틀린 문장» 을 사람 수로 센다.
     같은 문장이 두 회차에 나오는 자리를 회차 파일에서 직접 찾아, 누가 몇 회에 틀렸는지 정해 놓고 잰다. */
  await test('admin · 두 번 틀린 문장 상위 10 — 문장별 사람 수 · 고른 반만 · 비율을 말하지 않는다', async page => {
    const RF = n => JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'round_ch1_' + String(n).padStart(2, '0') + '.json'), 'utf8')).jeongsi.items;
    const flip = a => a === 'O' ? 'X' : 'O', norm = t => t.replace(/\s+/g, ''), its = [1, 2, 3, 4].map(RF), at = {};
    its.forEach((L, r) => L.forEach((x, i) => { (at[norm(x.s)] = at[norm(x.s)] || []).push([r + 1, i]); }));
    const rep = Object.keys(at).filter(k => at[k].length >= 2);
    assert(rep.length >= 3, '1~4회에 되풀이되는 문장이 셋이 안 된다: ' + rep.length);
    /* 문장 A: 갑·을·병이 두 번 틀림 · 문장 B: 갑만 두 번 · 문장 C: 을이 한 번만(안 나와야 한다) */
    const [A, B, C] = rep, wrongs = { 가상갑: [A, B], 가상을: [A], 가상병: [A] }, once = { 가상을: C };
    const rows = [];
    ['가상갑', '가상을', '가상병', '가나중'].forEach(nm => its.forEach((L, r) => {
      const w = L.map((x, i) => i).filter(i => { const k = norm(L[i].s), n = at[k].findIndex(p => p[0] === r + 1);
        return ((wrongs[nm] || []).indexOf(k) >= 0 && n < 2) || (once[nm] === k && n === 0); });
      rows.push({ studentKey: '가상고-' + nm, name: nm, school: '가상고', course: 'ch1', round: r + 1, attempt: '첫 응시', score: 95, pass: true,
        date: '2026-09-0' + (r + 1) + 'T01:00:00Z', answers: L.map((x, i) => w.indexOf(i) >= 0 ? flip(x.a) : x.a).join(''), isTest: false });
      if (r === 0) rows.push(Object.assign({}, rows[rows.length - 1], { attempt: '재시', answers: 'X'.repeat(30) }));   // 재시는 안 센다
    }));
    await page.route('**/macros/s/**', route => route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, rows, excluded: [], classes: [{ label: '가상반', course: 'ch1', students: ['가상을', '가나중'] }] }) }));
    await page.goto(BASE + 'admin.html'); await page.waitForFunction(() => adminRows !== null, null, { timeout: 10000 });
    await page.evaluate(() => adminPickRound('round_ch1_04.json'));
    await page.waitForSelector('#twiceSlot .qitem', { timeout: 10000 });
    const read = () => page.evaluate(() => [].slice.call(document.querySelectorAll('#twiceSlot .qitem')).map(e => e.textContent));
    const all = await read(), txt = await page.$eval('#twiceSlot', e => e.textContent);
    assert(all.length === 2, '두 번 틀린 문장은 둘인데 ' + all.length + '개다: ' + all.join(' | ').slice(0, 200));
    assert(/^4명 중 3명/.test(all[0]) && norm(all[0]).indexOf(A) >= 0 && /가상갑\(\d·\d회\), 가상을/.test(all[0]), '많은 순이 아니거나 이름·회차가 없다: ' + all[0]);
    assert(/^4명 중 1명/.test(all[1]) && norm(all[1]).indexOf(B) >= 0, '둘째 문장이 다르다: ' + all[1]);
    assert(!/%/.test(txt), '비율(%)을 적었다 — 또 틀린 데에는 문항 난도가 섞여 있다: ' + txt.slice(0, 120));
    await page.evaluate(() => { adminClass = '가상반'; render(); }); await page.waitForTimeout(400);
    const cls = await read();
    assert(cls.length === 1 && /^2명 중 1명/.test(cls[0]) && !/가상갑/.test(cls[0]), '고른 반만 세지 않는다: ' + cls.join(' | ').slice(0, 200));
    await page.evaluate(() => adminPickRound('round_ch1_01.json')); await page.waitForTimeout(400);
    assert((await page.$eval('#twiceSlot', e => e.innerHTML)) === '', '첫 회차에는 견줄 앞 회차가 없는데 칸이 섰다');
    await assertNoOverflow(page, 'admin-twice');
  }, { adminGate: true });

  await test('home · 타일 링크 무결성', async page => {
    await page.goto(BASE + 'home.html'); await page.waitForTimeout(400);
    const hrefs = await page.$$eval('a.tile', as => as.map(a => a.getAttribute('href')));
    assert(hrefs.length >= 8, '타일 수 부족: ' + hrefs.length);
    for (const h of hrefs) {
      const st = await page.evaluate(u => fetch(u, { method: 'HEAD' }).then(r => r.status), BASE + h);
      assert(st === 200, '깨진 타일 링크: ' + h + ' (' + st + ')');
    }
    await assertNoOverflow(page, 'home');
  });

  /* ── 불투명 리포트 코드: 클라이언트(index/exam/hw)·서버(apps-script) 동일 알고리즘 보장 ──
     pubId 는 학교·이름을 추론 불가능한 14자 코드로 바꾼다. 네 파일의 구현이 조금이라도
     어긋나면 발송 링크와 서버 역조회가 맞지 않아 리포트가 안 열린다. 순수 JS 단위 검사. */
  {
    const t0 = Date.now(), name = 'pubId · 클라·서버 코드 일치';
    try {
      const SALT = 'chemistreal::s4lt::9f3Kq2026';
      function extract(file, fn) {
        const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
        const re = new RegExp('function ' + fn + '\\(key\\)\\{[\\s\\S]*?return[\\s\\S]*?\\}', 'm');
        const m = src.match(re);
        assert(m, file + ' 에서 ' + fn + ' 추출 실패');
        // eslint-disable-next-line no-new-func
        return new Function('LINK_SALT', 'linkSalt_', m[0] + '; return ' + fn + ';')(SALT, () => SALT);
      }
      const impls = [
        ['index.html', extract('index.html', 'pubId')],
        ['exam.html', extract('exam.html', 'pubId')],
        ['hw_grader.html', extract('hw_grader.html', 'pubId')],
        ['apps-script.gs', extract('apps-script.gs', 'pubId_')],
      ];
      const keys = ['한별중-성춘향', '과천두레중-이몽룡', '두레중-이몽룡', '대치초-홍길동', '서울고-김철수', ''];
      for (const k of keys) {
        const outs = impls.map(([, f]) => f(k));
        for (let i = 1; i < outs.length; i++) {
          assert(outs[i] === outs[0], impls[i][0] + ' 코드 불일치("' + k + '"): ' + outs[i] + ' ≠ ' + outs[0]);
        }
        if (k) {
          assert(/^[0-9a-z]{14}$/.test(outs[0]), '코드 형식 위반("' + k + '"): ' + outs[0]);
          assert(!/[가-힣]/.test(outs[0]) && outs[0].indexOf('-') < 0, '코드에 한글/하이픈 노출("' + k + '")');
        }
      }
      // 서로 다른 학생·학교는 서로 다른 코드
      const uniq = new Set(keys.filter(Boolean).map(k => impls[0][1](k)));
      assert(uniq.size === keys.filter(Boolean).length, '코드 충돌: 서로 다른 학생이 같은 코드');
      results.push({ name, ok: true, ms: Date.now() - t0 });
      console.log('  PASS  ' + name + ' (' + (Date.now() - t0) + 'ms)');
    } catch (e) {
      results.push({ name, ok: false, ms: Date.now() - t0, err: String(e && e.message || e) });
      console.log('  FAIL  ' + name + ' — ' + String(e && e.message || e).split('\n')[0]);
    }
  }

  /* ── 같은 학생 자동 연결 + 오병합 방지: canonicalKey_ 결정 규칙 (서버 순수 로직 단위 검사) ── */
  {
    const t0 = Date.now(), name = 'canonicalKey · 학생 연결 규칙';
    try {
      const gs = fs.readFileSync(path.join(ROOT, 'apps-script.gs'), 'utf8');
      // function NAME ... { 균형 잡힌 중괄호까지 잘라낸다
      function grab(fn) {
        const at = gs.indexOf('function ' + fn);
        assert(at >= 0, fn + ' 없음');
        let i = gs.indexOf('{', at), depth = 0, j = i;
        for (; j < gs.length; j++) { const c = gs[j]; if (c === '{') depth++; else if (c === '}' && --depth === 0) { j++; break; } }
        return gs.slice(at, j);
      }
      const body = ['cleanName_', 'normSchool_', 'keyOf_', 'schoolCore_', 'schoolType_', 'schoolAkin_', 'canonicalKey_'].map(grab).join('\n');
      // studentIndex_ 는 시트를 읽으므로 테스트가 주입하는 인덱스로 대체
      const make = new Function('INDEX',
        body + '\nfunction studentIndex_(){ return INDEX; }\n' +
        'return { canonicalKey_: canonicalKey_, schoolAkin_: schoolAkin_, keyOf_: keyOf_ };');

      // schoolAkin_ 규칙
      const F = make({});
      assert(F.schoolAkin_('두레중', '과천두레중') === true, '포함관계 학교 미인식');
      assert(F.schoolAkin_('대치중', '청담중') === false, '무관 학교 오인식');
      assert(F.schoolAkin_('중', '과천두레중') === false, '2자 이하 공통 오연결(가드 실패)');
      assert(F.schoolAkin_('두레중', '문원고') === false, '중/고 구분 실패');
      assert(F.schoolAkin_('휘문', '휘문중') === true, '학교종류 접미 유무만 다른 경우 미인식(휘문/휘문중)');
      assert(F.schoolAkin_('휘문중', '휘문고') === false, '동일 지역명 다른 학교종류 오인식(휘문중/휘문고)');

      // 기존: 두레중-이몽룡 한 명. 과천두레중으로 다시 오면 그 키로 연결
      const idxOne = { '두레중-이몽룡': { name: '이몽룡', schools: ['두레중'] } };
      const A = make(idxOne);
      assert(A.canonicalKey_('이몽룡', '과천두레중') === '두레중-이몽룡', '포함관계 학생 자동 연결 실패');
      assert(A.canonicalKey_('이몽룡', '두레중') === '두레중-이몽룡', '동일 학교 연결 실패');
      assert(A.canonicalKey_('임꺽정', '두레중') === '두레중-임꺽정', '동명이 아닌 신규가 잘못 연결됨');
      assert(A.canonicalKey_('이몽룡', '단대부중') === '단대부중-이몽룡', '무관 학교인데 잘못 연결됨');

      // 오병합 방지: 같은 이름 이몽룡이 서로 다른(둘 다 포함관계) 학교로 이미 2명 → 연결하지 않음
      const idxAmb = {
        '동두레중-이몽룡': { name: '이몽룡', schools: ['동두레중'] },
        '서두레중-이몽룡': { name: '이몽룡', schools: ['서두레중'] },
      };
      const B = make(idxAmb);
      assert(B.canonicalKey_('이몽룡', '두레중') === '두레중-이몽룡', '모호(2명+)한데 임의 연결됨 — 분리 유지 실패');

      results.push({ name, ok: true, ms: Date.now() - t0 });
      console.log('  PASS  ' + name + ' (' + (Date.now() - t0) + 'ms)');
    } catch (e) {
      results.push({ name, ok: false, ms: Date.now() - t0, err: String(e && e.message || e) });
      console.log('  FAIL  ' + name + ' — ' + String(e && e.message || e).split('\n')[0]);
    }
  }

  /* ── 레거시 salt 하위호환: 빈 salt로 만든 옛 링크도 속성 설정 후 계속 열려야 한다 ── */
  {
    const t0 = Date.now(), name = 'salt · 레거시(빈) 링크 하위호환';
    try {
      const gs = fs.readFileSync(path.join(ROOT, 'apps-script.gs'), 'utf8');
      function grab(fn) {
        const at = gs.indexOf('function ' + fn);
        assert(at >= 0, fn + ' 없음');
        let i = gs.indexOf('{', at), depth = 0, j = i;
        for (; j < gs.length; j++) { const c = gs[j]; if (c === '{') depth++; else if (c === '}' && --depth === 0) { j++; break; } }
        return gs.slice(at, j);
      }
      const body = ['saltList_', 'pubIdS_', 'tokenForS_', 'pubMatch_', 'tokenOk_'].map(grab).join('\n');
      /* 빈 씨앗으로 열리면 서버가 그 횟수를 센다(emptySaltHit_ · 점검 security-4). 여기서는 세는 것은 흉내만 둔다. */
      const make = new Function('SALT', body + '\nfunction linkSalt_(){ return SALT; }\nfunction emptySaltHit_(){}\n' +
        'return { pubIdS_: pubIdS_, tokenForS_: tokenForS_, pubMatch_: pubMatch_, tokenOk_: tokenOk_ };');
      const SALT = 'chemistreal::s4lt::9f3Kq2026';
      const S = make(SALT);
      const key = '한별중-성춘향';
      // 빈 salt(레거시)로 만든 코드/토큰이, 속성이 채워진 상태에서도 해석돼야 한다
      assert(S.pubMatch_(key, S.pubIdS_(key, '')) === true, '레거시(빈 salt) 코드가 안 열림');
      assert(S.pubMatch_(key, S.pubIdS_(key, SALT)) === true, '기본 salt 코드가 안 열림');
      assert(S.pubMatch_(key, 'zzzzzzzzzzzzzz') === false, '아무 코드나 열림(보안 구멍)');
      assert(S.tokenOk_(key, S.tokenForS_(key, '')) === true, '레거시 토큰이 안 열림');
      assert(S.tokenOk_(key, S.tokenForS_(key, SALT)) === true, '기본 토큰이 안 열림');
      assert(S.tokenOk_(key, 'zzzzzzzz') === false, '아무 토큰이나 열림(보안 구멍)');
      results.push({ name, ok: true, ms: Date.now() - t0 });
      console.log('  PASS  ' + name + ' (' + (Date.now() - t0) + 'ms)');
    } catch (e) {
      results.push({ name, ok: false, ms: Date.now() - t0, err: String(e && e.message || e) });
      console.log('  FAIL  ' + name + ' — ' + String(e && e.message || e).split('\n')[0]);
    }
  }

  /* ── 채점 흐름: 회차 → 학생 → 시험지 → 채점 ──────────────────────
     수업은 회차 단위로 돈다 — 한 회차를 정해 놓고 학생을 차례로 채점한다.
     예전에는 학생부터 물어서, 학생마다 회차를 다시 골라야 했다.

     여기서 지키는 것:
     - 첫 화면이 회차다(학생 이름 없이도 고를 수 있다)
     - 회차를 고르면 학생, 학생을 넣으면 시험지, 그다음 채점
     - 둘째 학생부터는 시험지 화면을 건너뛴다(같은 회차를 또 볼 이유가 없다)
     - **이미 나간 응시 링크 모양이 그대로다**(학생에게 보낸 주소가 깨지면 안 된다) */
  await test('채점 흐름 · 회차 먼저 → 학생 나중', async (page) => {
    await page.goto(BASE + 'index.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof S !== 'undefined' && S && S.view, null, { timeout: 20000 });
    assert(await page.evaluate(() => S.view) === 'select', '첫 화면이 회차가 아니다');
    assert(await page.evaluate(() => document.querySelector('#steps .step .lb').textContent) === '회차',
           '걸음 표시 첫 칸이 회차가 아니다');
    // 학생을 모르는 채로도 회차를 고를 수 있어야 한다
    assert(await page.evaluate(() => document.querySelectorAll('.rgrid .rchip').length) > 0, '회차 칩이 없다');

    await page.evaluate(() => document.querySelector('.rgrid .rchip').click());
    await page.waitForFunction(() => S.view === 'id', null, { timeout: 20000 });
    assert(await page.evaluate(() => /고른 회차/.test(document.querySelector('#app').textContent)),
           '학생 화면에 고른 회차가 안 보인다');

    await page.fill('#f_name', '흐름테스트'); await page.fill('#f_school', '테스트중');
    await page.evaluate(() => saveId());
    await page.waitForFunction(() => S.view === 'pdf', null, { timeout: 20000 });
    /* 이 주소는 학생에게 이미 나갔다. 모양이 바뀌면 받은 링크가 깨진다. */
    const link = await page.evaluate(() => document.getElementById('examUrl').textContent.trim());
    assert(/exam\.html\?c=[a-z0-9]+&r=\d+$/.test(link), '응시 링크 모양이 바뀌었다: ' + link);

    // 둘째 학생: 같은 회차 시험지를 또 보여 주지 않는다
    await page.evaluate(() => { S.name = ''; S.school = ''; go('id'); });
    await page.fill('#f_name', '둘째'); await page.fill('#f_school', '테스트중');
    await page.evaluate(() => saveId());
    await page.waitForFunction(() => S.view === 'grade', null, { timeout: 20000 });
  }, { adminGate: true, viewport: { width: 900, height: 900 } });

  /* ── 구간 종합 보고서 (?seg=1-4) ────────────────────────────────
     구간을 자를 때 가장 흔한 거짓말 둘을 기계가 막는다.
     ① 미응시를 지우지 않는다 — 세 회차만 본 학생의 문서가 «넉 달 다 봤다»
        로 읽히면 안 된다.
     ② 구간 밖 회차를 끌어오지 않는다 — 5회 기록이 1~4회 종합에 섞이면
        학부모는 어느 숫자가 무엇인지 알 수 없다. */
  {
    const t0 = Date.now(), name = '구간 종합 · 미응시를 지우지 않고 구간 밖을 안 섞는다';
    try {
      const src = fs.readFileSync(path.join(ROOT, 'report.html'), 'utf8');
      const a = src.indexOf('function segStates(');
      const b = src.indexOf('async function segLedger(');
      assert(a > 0 && b > a, 'segStates 를 못 찾았다');
      const ctx = new Function('ORD',
        src.slice(a, b) + '\nreturn { segStates: segStates };'
      )(new Proxy({}, { get: (_o, k) => (String(k).match(/재/g) || []).length }));

      const R = (round, attempt, pass) => ({ course: 'ch1', round, attempt, pass, score: pass ? 90 : 60 });
      const rows = [
        R(1, '첫 응시', false), R(1, '재시', true),   // 재시로 통과
        R(2, '첫 응시', true),                        // 첫 응시 통과
        // 3회 없음 → 미응시
        R(4, '첫 응시', false),                       // 미달 · 재시 안 봄
        R(5, '첫 응시', true),                        // 구간 밖 — 섞이면 안 된다
      ];
      const st = ctx.segStates(rows, 'ch1', 1, 4);
      assert(st.length === 4, '구간 밖 회차가 섞였다: ' + st.length + '칸');
      assert(st.map(x => x.round).join(',') === '1,2,3,4', '회차가 어긋났다: ' + st.map(x => x.round));
      const got = st.map(x => x.state).join(',');
      assert(got === 'repass,pass,miss,need', '상태가 어긋났다: ' + got);
      /* 안 본 회차가 목록에서 빠지면(=3칸만 나오면) 위 length 검사가 잡는다.
         여기서는 그 칸이 'miss' 로 **남아 있는지**를 한 번 더 못 박는다. */
      assert(st[2].state === 'miss', '미응시 회차가 사라졌다');
      results.push({ name, ok: true, ms: Date.now() - t0 });
      console.log('  PASS  ' + name + ' (' + (Date.now() - t0) + 'ms)');
    } catch (e) {
      results.push({ name, ok: false, ms: Date.now() - t0, err: String(e && e.message || e) });
      console.log('  FAIL  ' + name + ' — ' + String(e && e.message || e).split('\n')[0]);
    }
  }

  /* ── 구간 클리닉이 같은 말을 세 번 하지 않는다 ───────────────────────
     같은 개념을 세 회차에서 틀린 학생은 같은 오개념 문장을 세 줄 연달아
     읽고 있었다. 「몇 번 걸렸나」가 안 보이고, 그 개념이 무엇인지 제대로
     설명해 주는 자리도 없었다(CORE 사전 867개가 놀고 있었다).

     여기서 못 박는 것:
     · 개념 이름은 묶음마다 **한 번만** 나온다
     · 그 개념의 설명(CORE)도 **한 번만** 나온다
     · 그런데 문항 줄은 **틀린 수만큼** 다 나온다 — 묶었다고 감추면 안 된다
     · 몇 번 걸렸는지, 어느 회차였는지가 적힌다 */
  {
    const t0 = Date.now(), name = '구간 클리닉 · 개념은 한 번, 문항은 다, 시험에 나온 문장 그대로';
    try {
      const src = fs.readFileSync(path.join(ROOT, 'report.html'), 'utf8');
      const grab = (fn) => {
        const at = src.indexOf('function ' + fn + '(');
        assert(at > 0, fn + ' 를 못 찾았다');
        let i = src.indexOf('{', at), d = 0, j = i;
        for (; j < src.length; j++) {
          const c = src[j];
          if (c === '{') d++; else if (c === '}' && --d === 0) { j++; break; }
        }
        return src.slice(at, j);
      };
      const CORE = { '한계 반응물': '계수로 나눈 몫이 **가장 작은** 쪽이 먼저 떨어진다.' };
      /* 개념마다 강의 문을 하나 단다 — 문항마다 걸면 같은 문이 세 개 나란히 선다.
         여기서는 문이 붙는 **자리**만 보고, 어느 강의로 가는지는 lec_link.py 가 지킨다. */
      let lecCalls = 0;
      const ctx = new Function('rEsc', 'segNo', 'CORE', 'ONELINE', 'md', 'lecLinkHTML',
        grab('oneOf') + '\n' + grab('coreOf') + '\n' + grab('segClinicSec') + '\nreturn { segClinicSec: segClinicSec };'   // 한 줄 정리·핵심은 과목을 보는 oneOf·coreOf 로 찾는다(7단계 2차)
      )(x => String(x), n => String(n), CORE, {}, x => String(x),
        () => { lecCalls++; return '<a class="leclink">▶ 개념 강의 보기 ↗</a>'; });

      const q = (round, n, mis, fixed) => ({
        round, n, u: '양적관계', c: 'CH1-041', mis, key: 'O', got: 'X',
        ok: false, fixed: !!fixed, s: '문항 ' + round + '-' + n, f: '', w: '',
      });
      const J = { Q: [q(1, 3, '한계 반응물'), q(2, 7, '한계 반응물'), q(3, 5, '한계 반응물')] };
      const html = ctx.segClinicSec(J);

      const count = (needle) => html.split(needle).length - 1;
      assert(count('한계 반응물') === 1,
        '개념 이름이 ' + count('한계 반응물') + '번 나온다 — 한 번이어야 한다');
      assert(count('계수로 나눈 몫이') === 1,
        '개념 설명이 ' + count('계수로 나눈 몫이') + '번 나온다 — 한 번이어야 한다');
      assert(count('segqw') === 3, '문항 줄이 3개가 아니다: ' + count('segqw'));
      assert(html.indexOf('3문항') > 0, '몇 번 걸렸는지가 없다');
      assert(html.indexOf('1·2·3회') > 0, '어느 회차였는지가 없다');
      assert(lecCalls === 1, '강의 문을 개념당 한 번이 아니라 ' + lecCalls + '번 달았다');
      assert((html.split('class="leclink"').length - 1) === 1, '강의 문이 하나가 아니다');
      /* 설명이 아예 없는 개념도 조용히 서야 한다 — CORE 에 없으면 빈 칸을 안 만든다. */
      const J2 = { Q: [q(1, 1, '없는개념')] };
      const h2 = ctx.segClinicSec(J2);
      assert(h2.indexOf('segcore') < 0, '설명이 없는데 빈 설명 칸을 만들었다');
      assert(h2.indexOf('없는개념') > 0, '개념 이름이 빠졌다');

      /* O/X 시험이라 정답이 X 인 문항은 s 가 «틀린 문장», f 가 «바르게 고친 문장» 이다.
         회차 자료 2,760문항 가운데 1,025문항이 그렇다. f 만 보여 주면 학생은
         **시험에 없던 문장**을 문제인 줄 알고 읽는다 — 자기가 뭘 틀렸는지 알아볼 수 없다. */
      const qx = Object.assign(q(1, 9, '분자 종류'), {
        s: 'HCl은 일원자분자이다.', f: 'HCl은 이원자분자이다.', key: 'X', got: 'O',
      });
      const h3 = ctx.segClinicSec({ Q: [qx] });
      assert(h3.indexOf('HCl은 일원자분자이다.') > 0, '시험에 나온 문장이 빠졌다');
      assert(h3.indexOf('HCl은 이원자분자이다.') > 0, '고친 문장이 빠졌다');
      assert(h3.indexOf('바르게 고치면') > 0, '고친 문장에 이름표가 없다');
      assert(h3.indexOf('HCl은 일원자분자이다.') < h3.indexOf('HCl은 이원자분자이다.'),
        '고친 문장이 시험 문장보다 먼저 나온다');
      /* 참인 문장(정답 O)은 s 와 f 가 같다 — 같은 문장을 두 번 싣지 않는다. */
      const qo = Object.assign(q(1, 2, '분자 종류'), { s: '같은 문장', f: '같은 문장', key: 'O' });
      const h4 = ctx.segClinicSec({ Q: [qo] });
      assert(h4.split('같은 문장').length - 1 === 1, '같은 문장을 두 번 실었다');
      assert(h4.indexOf('바르게 고치면') < 0, '고칠 것이 없는데 고침 칸을 만들었다');

      results.push({ name, ok: true, ms: Date.now() - t0 });
      console.log('  PASS  ' + name + ' (' + (Date.now() - t0) + 'ms)');
    } catch (e) {
      results.push({ name, ok: false, ms: Date.now() - t0, err: String(e && e.message || e) });
      console.log('  FAIL  ' + name + ' — ' + String(e && e.message || e).split('\n')[0]);
    }
  }

  /* ── 구간 「재시에서 고침」 은 자리번호가 아니라 개념으로 맞댄다 ────────────
     재시는 **다른 문장**을 묻는다(buildRetake). 예전 segJoin 은 마지막 시도의 k번째 답을
     첫 응시 k번째 문항의 정답과 맞대서, 재시 k번째가 다른 문항인데도 절반은 우연히
     「고침」 이 됐다. 이제 재시 행이 같이 적어 둔 문항 서명(retakeCids·retakeKeys)으로
     개념 단위로 맞댄다.
       · 서명이 없는 옛 행: fixed 는 늘 false — 화면 어디에도 「재시에서 고침」 이 안 선다.
       · 서명이 있으면: 그 개념의 재시 문항이 **전부** 맞았을 때만 첫 응시 문항들에 fixed.
         하나라도 틀리면 아니다. 재시가 묻지 못한 개념(retakeUnasked)은 「재시에서 확인 못 함」. */
  {
    const src = fs.readFileSync(path.join(ROOT, 'report.html'), 'utf8');
    const grabFn = (fn) => {
      const at = src.indexOf('function ' + fn + '(');
      assert(at > 0, fn + ' 를 못 찾았다');
      const isAsync = src.slice(Math.max(0, at - 6), at) === 'async ';
      let i = src.indexOf('{', at), d = 0, j = i;
      for (; j < src.length; j++) { const c = src[j]; if (c === '{') d++; else if (c === '}' && --d === 0) { j++; break; } }
      return (isAsync ? 'async ' : '') + src.slice(at, j);
    };
    /* 첫 응시 6문항 · 개념 셋(A·B·C 두 문항씩). 정답 O X O X O X. */
    const ITEMS = [
      { n: '1-01', u: '단원', c: 'A', mis: '개념A', a: 'O', s: 'A1', f: 'A1', lvl: 1 },
      { n: '1-02', u: '단원', c: 'A', mis: '개념A', a: 'X', s: 'A2', f: 'A2고침', lvl: 2 },
      { n: '1-03', u: '단원', c: 'B', mis: '개념B', a: 'O', s: 'B1', f: 'B1', lvl: 1 },
      { n: '1-04', u: '단원', c: 'B', mis: '개념B', a: 'X', s: 'B2', f: 'B2고침', lvl: 3 },
      { n: '1-05', u: '단원', c: 'C', mis: '개념C', a: 'O', s: 'C1', f: 'C1', lvl: 1 },
      { n: '1-06', u: '단원', c: 'C', mis: '개념C', a: 'X', s: 'C2', f: 'C2고침', lvl: 2 },
    ];
    const mk = () => new Function('loadRoundItems', 'rptEstRates', 'seedSliceFor', 'rEsc', 'segNo', 'CORE', 'ONELINE', 'md', 'lecLinkHTML',
      grabFn('segJoin') + '\n' + grabFn('oneOf') + '\n' + grabFn('coreOf') + '\n' + grabFn('segClinicSec') + '\n' + grabFn('segTableSec')
      + '\nreturn { segJoin: segJoin, segClinicSec: segClinicSec, segTableSec: segTableSec };'
    )(async () => ITEMS.map(x => Object.assign({}, x)), () => [], () => null,
      x => String(x), n => String(n), {}, {}, x => String(x), () => '');
    const FIRST = { attempt: '첫 응시', answers: 'XXXXXX' };          // 1·3·5번(정답 O) 틀림 → A·B·C 한 문항씩
    const between = (html, a, b) => { const i = html.indexOf(a), j = html.indexOf(b); return (i >= 0 && j > i) ? html.slice(i, j) : null; };

    {
      const t0 = Date.now(), name = '구간 고침 · 옛 재시 행(문항 칸 없음)에는 「재시에서 고침」 이 아예 안 선다';
      try {
        const X = mk();
        /* 마지막 시도의 답이 자리마다 첫 응시 정답과 우연히 같다 — 예전 규칙이면 셋 다 「고침」 이 됐다. */
        const OLD = { attempt: '재시', answers: 'OXOXOX' };
        const J = await X.segJoin([{ round: 1, state: 'retry', first: FIRST, last: OLD, atts: [FIRST, OLD] }], 'ch1');
        assert(J.Q.length === 6, '문항이 6개가 아니다: ' + J.Q.length);
        assert(J.Q.every(q => q.fixed === false), '서명이 없는데 fixed 가 섰다: ' + JSON.stringify(J.Q.map(q => q.fixed)));
        assert(J.Q.every(q => q.unasked === false), 'retakeUnasked 가 없는데 unasked 가 섰다');
        assert(J.rounds[0].fixed.every(v => v === false), 'rounds[].fixed 가 섰다');
        const clinic = X.segClinicSec(J, 'ch1');
        assert(clinic.indexOf('재시에서 고침') < 0, '클리닉에 「재시에서 고침」 이 섰다');
        assert(clinic.indexOf('재시에서 확인 못 함') < 0, '클리닉에 「재시에서 확인 못 함」 이 섰다');
        assert(clinic.indexOf('바로잡았습니다') < 0, '클리닉 머리말이 「바로잡았습니다」 라고 한다');
        const table = X.segTableSec(J);
        assert(table.indexOf('재시에서 고침') < 0, '정오표 범례에 「재시에서 고침」 이 섰다');
        assert(table.indexOf('segcell fx') < 0, '정오표에 고침 칸이 있다');
        /* 서명이 있어도 답안 길이와 안 맞으면 옛 행과 같다 */
        const BAD = { attempt: '재시', answers: 'OXOXO', retakeCids: 'A,A,B,B,C', retakeKeys: 'OXOX' };
        const J2 = await X.segJoin([{ round: 1, state: 'retry', first: FIRST, last: BAD, atts: [FIRST, BAD] }], 'ch1');
        assert(J2.Q.every(q => q.fixed === false), '서명 길이가 안 맞는데 fixed 가 섰다');
        results.push({ name, ok: true, ms: Date.now() - t0 });
        console.log('  PASS  ' + name + ' (' + (Date.now() - t0) + 'ms)');
      } catch (e) {
        results.push({ name, ok: false, ms: Date.now() - t0, err: String(e && e.message || e) });
        console.log('  FAIL  ' + name + ' — ' + String(e && e.message || e).split('\n')[0]);
      }
    }

    {
      const t0 = Date.now(), name = '구간 고침 · 재시 서명이 있으면 개념 단위로 — 전부 맞아야 고침, 못 물었으면 확인 못 함';
      try {
        const X = mk();
        /* 재시 5문항: A A B B D(채움) · 정답 O X O X O · 답 O X O O O
           → A 는 둘 다 맞음(고침) · B 는 4번째가 틀림(아님) · C 는 안 물음(retakeUnasked). */
        const NEW = { attempt: '재시', answers: 'OXOOO', retakeCids: 'A,A,B,B,D', retakeKeys: 'OXOXO', retakeUnasked: '개념C' };
        const J = await X.segJoin([{ round: 1, state: 'retry', first: FIRST, last: NEW, atts: [FIRST, NEW] }], 'ch1');
        const byC = {}; J.Q.forEach(q => { (byC[q.c] = byC[q.c] || []).push(q); });
        assert(byC.A.every(q => q.fixed === true), 'A 의 재시 문항이 전부 맞았는데 첫 응시 A 문항에 fixed 가 없다');
        assert(byC.B.every(q => q.fixed === false), 'B 의 재시 문항 하나가 틀렸는데 fixed 가 섰다');
        assert(byC.C.every(q => q.fixed === false && q.unasked === true), 'C 는 재시가 못 물었는데 unasked 가 아니다');
        assert(byC.A.every(q => q.unasked === false) && byC.B.every(q => q.unasked === false), '물어본 개념에 unasked 가 섰다');
        assert(J.rounds[0].fixed.join(',') === 'true,true,false,false,false,false', 'rounds[].fixed 가 개념 단위가 아니다: ' + J.rounds[0].fixed.join(','));
        const clinic = X.segClinicSec(J, 'ch1');
        const secA = between(clinic, '개념A', '개념B'), secB = between(clinic, '개념B', '개념C'), secC = clinic.slice(clinic.indexOf('개념C'));
        assert(secA && secA.indexOf('재시에서 고침') > 0, 'A 묶음에 「재시에서 고침」 이 없다');
        assert(secB && secB.indexOf('재시에서 고침') < 0 && secB.indexOf('확인 못 함') < 0, 'B 묶음에 고침·확인 못 함이 섰다');
        assert(secC.indexOf('재시에서 확인 못 함') > 0 && secC.indexOf('재시에서 고침') < 0, 'C 묶음에 「재시에서 확인 못 함」 이 없다');
        assert(/<b>1문항<\/b>은 같은 회차 재시에서 바로잡았습니다/.test(clinic), '머리말의 고침 수가 1 이 아니다');
        const table = X.segTableSec(J);
        /* 문항 칸에만 title(단원)이 있다 — 범례 칸은 안 센다. */
        const cells = table.match(/<span class="segcell (ok|fx|no)" title=/g) || [];
        const cls = cells.map(c => c.match(/segcell (\w+)/)[1]).join(',');
        assert(cls === 'fx,ok,no,ok,no,ok', '정오표 칸이 개념 단위가 아니다: ' + cls);
        assert(table.indexOf('재시에서 고침') > 0, '고침 칸이 있는데 범례에 「재시에서 고침」 이 없다');
        results.push({ name, ok: true, ms: Date.now() - t0 });
        console.log('  PASS  ' + name + ' (' + (Date.now() - t0) + 'ms)');
      } catch (e) {
        results.push({ name, ok: false, ms: Date.now() - t0, err: String(e && e.message || e) });
        console.log('  FAIL  ' + name + ' — ' + String(e && e.message || e).split('\n')[0]);
      }
    }

    /* 재재시까지 본 학생 — 재시에서 맞힌 개념은 재재시에 다시 안 실린다(buildRetake 는 직전 시도
       오답만 다시 묻는다). 마지막 시도만 보면 그 개념이 「고침」 에서 빠진다. 개념마다 그것을
       마지막으로 물은 시도가 판정이고, 어느 시도에서도 안 물었을 때만 「확인 못 함」 이다. */
    {
      const t0 = Date.now(), name = '구간 고침 · 재재시까지 봤어도 재시에서 고친 개념은 「고침」, 판정은 마지막으로 물은 시도';
      try {
        const X = mk();
        /* 재시:   A A B B D · 정답 O X O X O · 답 O X O O O → A 고침 · B 아직 · C 못 물음
           재재시: B B C C   · 정답 O X O X   · 답 O X O O   → B 고침 · C 물었는데 틀림 */
        const R1 = { attempt: '재시', answers: 'OXOOO', retakeCids: 'A,A,B,B,D', retakeKeys: 'OXOXO', retakeUnasked: '개념C' };
        const R2 = { attempt: '재재시', answers: 'OXOO', retakeCids: 'B,B,C,C', retakeKeys: 'OXOX', retakeUnasked: '' };
        const J = await X.segJoin([{ round: 1, state: 'retry', first: FIRST, last: R2, atts: [FIRST, R1, R2] }], 'ch1');
        const byC = {}; J.Q.forEach(q => { (byC[q.c] = byC[q.c] || []).push(q); });
        assert(byC.A.every(q => q.fixed === true), '재시에서 고친 A 가 재재시 뒤에 「고침」 에서 빠졌다');
        assert(byC.B.every(q => q.fixed === true), '재재시에서 고친 B 가 「고침」 이 아니다');
        assert(byC.C.every(q => q.fixed === false && q.unasked === false), 'C 는 재재시가 물어서 틀렸는데 고침·확인 못 함이 섰다');
        assert(J.rounds[0].fixed.join(',') === 'true,true,true,true,false,false', 'rounds[].fixed 가 시도 전부를 안 본다: ' + J.rounds[0].fixed.join(','));
        const clinic = X.segClinicSec(J, 'ch1');
        const secA = between(clinic, '개념A', '개념B'), secC = clinic.slice(clinic.indexOf('개념C'));
        assert(secA && secA.indexOf('재시에서 고침') > 0, 'A 묶음에 「재시에서 고침」 이 없다');
        assert(secC.indexOf('확인 못 함') < 0 && secC.indexOf('재시에서 고침') < 0, 'C 묶음에 고침·확인 못 함이 섰다');
        /* 재시가 못 물은 C 를 재재시가 물어 맞히면 고침 — 「확인 못 함」 은 그 시도의 결과에 밀린다 */
        const R2b = { attempt: '재재시', answers: 'OXOX', retakeCids: 'B,B,C,C', retakeKeys: 'OXOX' };
        const J2 = await X.segJoin([{ round: 1, state: 'retry', first: FIRST, last: R2b, atts: [FIRST, R1, R2b] }], 'ch1');
        const byC2 = {}; J2.Q.forEach(q => { (byC2[q.c] = byC2[q.c] || []).push(q); });
        assert(byC2.C.every(q => q.fixed === true && q.unasked === false), '재재시에서 맞힌 C 가 고침이 아니거나 확인 못 함이 남았다');
        /* 재시에서 맞혔던 A 를 재재시가 다시 물어 틀리면 마지막 시도가 판정 — 고침이 아니다 */
        const R2c = { attempt: '재재시', answers: 'XXOX', retakeCids: 'A,A,C,C', retakeKeys: 'OXOX' };
        const J3 = await X.segJoin([{ round: 1, state: 'retry', first: FIRST, last: R2c, atts: [FIRST, R1, R2c] }], 'ch1');
        const byC3 = {}; J3.Q.forEach(q => { (byC3[q.c] = byC3[q.c] || []).push(q); });
        assert(byC3.A.every(q => q.fixed === false), '재재시에서 다시 틀린 A 가 「고침」 으로 남았다');
        assert(byC3.B.every(q => q.fixed === false && q.unasked === false), 'B 는 재시에서 틀린 채 재재시가 안 물었다 — 아직 틀림이어야 한다');
        assert(byC3.C.every(q => q.fixed === true), '재재시에서 맞힌 C 가 고침이 아니다');
        /* atts 없이 last 만 주는 옛 호출도 된다(마지막 시도만 본다) */
        const J4 = await X.segJoin([{ round: 1, state: 'retry', first: FIRST, last: R1 }], 'ch1');
        const byC4 = {}; J4.Q.forEach(q => { (byC4[q.c] = byC4[q.c] || []).push(q); });
        assert(byC4.A.every(q => q.fixed === true) && byC4.C.every(q => q.unasked === true), 'atts 없는 호출에서 last 를 안 본다');
        results.push({ name, ok: true, ms: Date.now() - t0 });
        console.log('  PASS  ' + name + ' (' + (Date.now() - t0) + 'ms)');
      } catch (e) {
        results.push({ name, ok: false, ms: Date.now() - t0, err: String(e && e.message || e) });
        console.log('  FAIL  ' + name + ' — ' + String(e && e.message || e).split('\n')[0]);
      }
    }
  }

  /* ── 구간 석차는 구간 안의, 응시한, 사람이 충분한 회차만 ────────────────
     서버가 회차마다의 석차를 보내 준다(ranks). 구간 보고서는 그중에서
     ① 이 구간(from~to) 안이고 ② 이 학생이 응시했고 ③ 서버가 실제로 보낸
     회차만 실어야 한다. 사람이 다섯 명이 안 되는 회차는 서버가 아예 안 보내는데,
     그걸 빈칸으로 그리면 「0명 중 상위 —%」 같은 것이 학부모 화면에 나간다.
     또 옛 서버는 ranks 칸을 안 보낸다 — 그때는 절이 조용히 서지 않아야 한다. */
  {
    const t0 = Date.now(), name = '구간 석차 · 구간 안·응시한·인원이 찬 회차만 싣는다';
    try {
      const src = fs.readFileSync(path.join(ROOT, 'report.html'), 'utf8');
      const at = src.indexOf('function segRankSec(');
      assert(at > 0, 'segRankSec 을 못 찾았다');
      let i = src.indexOf('{', at), d = 0, j = i;
      for (; j < src.length; j++) { const c = src[j]; if (c === '{') d++; else if (c === '}' && --d === 0) { j++; break; } }
      const body = src.slice(at, j);
      const make = (RANKS) => new Function('RANKS', 'pt',
        body + '\nreturn { segRankSec: segRankSec };')(RANKS, v => String(v));

      const R = (round, per100, score, avg, n) => ({ course: 'ch1', round, per100, score, avg, n, sd: 10, dist: [] });
      const states = [
        { round: 5, state: 'pass' }, { round: 6, state: 'repass' },
        { round: 7, state: 'miss' }, { round: 8, state: 'need' },
      ];
      // 5·6·8 은 인원이 찼고, 7 은 미응시, 9 는 구간 밖
      const ctx = make([R(5, 40, 70, 68, 20), R(6, 30, 78, 70, 21), R(8, 18, 85, 71, 22), R(9, 12, 90, 72, 22)]);
      const html = ctx.segRankSec(states, 'ch1', 5, 8);
      const nCells = html.split('class="segrk"').length - 1;
      assert(nCells === 3, '회차 칸이 3개가 아니다: ' + nCells);
      assert(html.indexOf('>9회<') < 0 && html.indexOf('<b>9회</b>') < 0, '구간 밖 9회가 섞였다');
      assert(html.indexOf('<b>7회</b>') < 0, '미응시 7회를 실었다');
      assert(/40% → 18%/.test(html) || html.indexOf('40') > 0, '구간 안 이동을 안 적었다');
      assert(/22%p 올라왔습니다/.test(html), '올라온 폭을 안 적었다: ' + (html.match(/[0-9]+%p[^<]*/) || [''])[0]);

      // 인원이 모자라 서버가 안 보낸 회차 — 빈칸을 그리지 않고 글로 적는다
      const ctx2 = make([R(5, 40, 70, 68, 20), R(8, 18, 85, 71, 22)]);
      const h2 = ctx2.segRankSec([{ round: 5, state: 'pass' }, { round: 6, state: 'pass' },
                                  { round: 7, state: 'pass' }, { round: 8, state: 'pass' }], 'ch1', 5, 8);
      assert((h2.split('class="segrk"').length - 1) === 2, '없는 회차를 칸으로 그렸다');
      assert(/6·7회는 응시 인원이 적어/.test(h2), '빠진 회차를 글로 안 적었다');

      // 옛 서버(ranks 없음) — 절이 아예 서지 않는다
      assert(make([]).segRankSec(states, 'ch1', 5, 8) === '', 'ranks 가 없는데 절을 세웠다');
      assert(make(null).segRankSec(states, 'ch1', 5, 8) === '', 'ranks 가 null 인데 절을 세웠다');

      results.push({ name, ok: true, ms: Date.now() - t0 });
      console.log('  PASS  ' + name + ' (' + (Date.now() - t0) + 'ms)');
    } catch (e) {
      results.push({ name, ok: false, ms: Date.now() - t0, err: String(e && e.message || e) });
      console.log('  FAIL  ' + name + ' — ' + String(e && e.message || e).split('\n')[0]);
    }
  }

  /* ── 구간 자료는 응시한 회차만 건다 ─────────────────────────────────
     안 본 회차의 해설을 걸어 두면 «봤는데 안 고쳤다» 로 읽힌다.
     그리고 평소 리포트의 자료 칸(matsCardHTML)은 latest.round 한 회차만 본다 —
     구간 보고서가 그걸 그대로 쓰면 네 회차 문서에 한 회차 링크만 실린다. */
  {
    const t0 = Date.now(), name = '구간 자료 · 응시한 회차만, 그리고 한 회차가 아니라 전부';
    try {
      const src = fs.readFileSync(path.join(ROOT, 'report.html'), 'utf8');
      const at = src.indexOf('function segMatsSec(');
      assert(at > 0, 'segMatsSec 을 못 찾았다');
      let i = src.indexOf('{', at), d = 0, j = i;
      for (; j < src.length; j++) { const c = src[j]; if (c === '{') d++; else if (c === '}' && --d === 0) { j++; break; } }
      const MATS = { courses: [{ key: 'ch1', rounds: [1, 2, 3, 4].map(r => ({ round: r, files: {
        haeseol: { html: 'h' + r + '.html' }, munje: { html: 'm' + r + '.html' },
        truthbook: { pdf: 't' + r + '.pdf' } } })) }] };
      const matsFor = (course, round) => {
        const c = MATS.courses.filter(x => x.key === course)[0]; if (!c) return null;
        const r = c.rounds.filter(x => Number(x.round) === Number(round))[0];
        return r ? r.files : null;
      };
      const ctx = new Function('rEsc', 'MATS', 'matsFor',
        src.slice(at, j) + '\nreturn { segMatsSec: segMatsSec };'
      )(x => String(x), MATS, matsFor);

      const states = [
        { round: 1, state: 'pass' }, { round: 2, state: 'repass' },
        { round: 3, state: 'miss' }, { round: 4, state: 'need' },
      ];
      const html = ctx.segMatsSec(states, 'ch1');
      assert(html.indexOf('h1.html') > 0 && html.indexOf('h2.html') > 0 && html.indexOf('h4.html') > 0,
        '응시한 회차의 해설이 빠졌다');
      assert(html.indexOf('h3.html') < 0, '미응시 회차(3회)의 자료를 걸었다');
      const nRows = html.split('class="segmat"').length - 1;
      assert(nRows === 3, '회차 줄이 3개가 아니다: ' + nRows);
      assert(html.indexOf('3개 회차') > 0, '몇 회차분인지 안 적었다');
      assert(ctx.segMatsSec([{ round: 9, state: 'pass' }], 'ch1') === '',
        '자료가 없는 회차인데 빈 칸을 세웠다');
      results.push({ name, ok: true, ms: Date.now() - t0 });
      console.log('  PASS  ' + name + ' (' + (Date.now() - t0) + 'ms)');
    } catch (e) {
      results.push({ name, ok: false, ms: Date.now() - t0, err: String(e && e.message || e) });
      console.log('  FAIL  ' + name + ' — ' + String(e && e.message || e).split('\n')[0]);
    }
  }

  /* ── 뿌리 진단은 문항이 아니라 개념을 센다 ───────────────────────────
     같은 개념을 네 번 틀린 것은 «약점 네 개» 가 아니라 하나다. 문항으로 세면
     「오답 20개가 뿌리 둘로」 같은 문장이 부풀려진다.
     그리고 개념코드(c)가 없으면 이 절은 아예 서면 안 된다 — 회차 파일에
     개념코드가 없는 옛 회차가 있고, 그때 「CH1-034」 같은 코드가 학부모
     화면에 나가면 안 된다. */
  {
    const t0 = Date.now(), name = '뿌리 진단 · 개념 수로 세고, 개념코드가 없으면 서지 않는다';
    try {
      const src = fs.readFileSync(path.join(ROOT, 'report.html'), 'utf8');
      const at = src.indexOf('function segRootSec(');
      assert(at > 0, 'segRootSec 을 못 찾았다');
      let i = src.indexOf('{', at), d = 0, j = i;
      for (; j < src.length; j++) { const c = src[j]; if (c === '{') d++; else if (c === '}' && --d === 0) { j++; break; } }
      let seen = null;
      const ctx = new Function('rEsc', 'dxDeepHTML',
        src.slice(at, j) + '\nreturn { segRootSec: segRootSec };'
      )(x => String(x), (nm, dx) => { seen = dx.wrongConcepts; return '<div id="dx"></div>'; });

      const q = (c, mis) => ({ ok: false, c, u: '양적관계', mis });
      // 같은 개념 넷 + 다른 개념 둘 = 개념 3개
      const J = { Q: [q('A', 'a'), q('A', 'a'), q('A', 'a'), q('A', 'a'), q('B', 'b'), q('C', 'c')] };
      const html = ctx.segRootSec(J, '학생');
      assert(seen && seen.length === 3, '개념이 아니라 문항으로 셌다: ' + (seen ? seen.length : 'null'));
      assert(html.indexOf('개념 <b>3개</b>') > 0, '화면에 적힌 수가 개념 수가 아니다');
      // mis 가 비어도 개념코드를 화면에 내보내지 않는다
      seen = null;
      ctx.segRootSec({ Q: [q('CH1-034', ''), q('B', 'b'), q('C', 'c')] }, '학생');
      assert(seen[0].mis === '양적관계', 'mis 가 비었을 때 단원 이름으로 안 채웠다: ' + seen[0].mis);
      // 개념코드가 아예 없으면 절을 안 세운다
      const none = ctx.segRootSec({ Q: [{ ok: false, u: 'x', mis: 'y' }] }, '학생');
      assert(none === '', '개념코드가 없는데 절을 세웠다');

      results.push({ name, ok: true, ms: Date.now() - t0 });
      console.log('  PASS  ' + name + ' (' + (Date.now() - t0) + 'ms)');
    } catch (e) {
      results.push({ name, ok: false, ms: Date.now() - t0, err: String(e && e.message || e) });
      console.log('  FAIL  ' + name + ' — ' + String(e && e.message || e).split('\n')[0]);
    }
  }

  /* ── 첫 응시 라벨 ────────────────────────────────────────────────
     시트에 실제로 저장되는 첫 응시 라벨은 '첫 응시' 다(exam.html:822,
     index.html:305). 그런데 report.html 안에 인라인된 엔진이 한때 '정시'
     한 글자로만 찾아서, 학부모가 회차 카드를 눌러 여는 「N회 시점 상세
     리포트」의 첫 응시 점수가 통째로 null 이었다.

     ⚠ 이 검사가 있어야 하는 진짜 까닭: 그 화면의 데모 데이터(SYN)는 옛
       라벨 '정시' 라서, 데모로 도는 검사는 전부 초록불이고 **실제 학부모만
       깨진 문서를 받았다.** 그래서 여기서는 시트에 실제로 들어 있는 라벨로
       잰다. 세 라벨이 같은 값을 내야 한다. */
  {
    const t0 = Date.now(), name = "첫 응시 라벨 세 가지를 다 알아본다 ('첫 응시'·'정시'·'첫번째시험')";
    try {
      const src = fs.readFileSync(path.join(ROOT, 'report.html'), 'utf8');
      const a = src.indexOf('(function (root) {');
      const b = src.indexOf('root.ChemEngine = api;', a);
      assert(a > 0 && b > a, 'report.html 안에서 엔진을 못 찾았다');
      const code = src.slice(a, b) + 'root.ChemEngine = api; })(shim);';
      const shim = {};
      new Function('shim', code)(shim);
      const CE = shim.ChemEngine;
      assert(CE && CE.cumulative, 'ChemEngine.cumulative 가 없다');

      const rows = lab => ([
        { studentKey: '가상중-검사', course: 'ch1', round: 1, attempt: lab, score: 70, pass: false, wrongMis: [], units: [], date: '2026-08-01' },
        { studentKey: '가상중-검사', course: 'ch1', round: 1, attempt: '재시', score: 85, pass: true, wrongMis: [], units: [], date: '2026-08-02' },
        { studentKey: '가상중-검사', course: 'ch1', round: 2, attempt: lab, score: 90, pass: true, wrongMis: [], units: [], date: '2026-08-08' },
      ]);
      const first = lab => {
        const c = CE.cumulative(rows(lab));
        const A = c['가상중-검사'];
        assert(A && A.trend && A.trend.length === 2, lab + ': 회차가 2개로 안 잡혔다');
        return A.trend.slice().sort((x, y) => x.round - y.round).map(t => t.jeongsiScore);
      };
      const real = first('첫 응시'), legacy = first('정시'), old2 = first('첫번째시험');
      assert(real[0] === 70 && real[1] === 90,
             "'첫 응시' 로 저장된 점수를 못 읽는다 → " + JSON.stringify(real));
      assert(JSON.stringify(real) === JSON.stringify(legacy),
             "'첫 응시' 와 '정시' 가 다른 값을 낸다 → " + JSON.stringify(real) + ' vs ' + JSON.stringify(legacy));
      assert(JSON.stringify(real) === JSON.stringify(old2),
             "'첫번째시험' 이 다른 값을 낸다 → " + JSON.stringify(old2));
      results.push({ name, ok: true, ms: Date.now() - t0 });
      console.log('  PASS  ' + name + ' (' + (Date.now() - t0) + 'ms)');
    } catch (e) {
      results.push({ name, ok: false, ms: Date.now() - t0, err: String(e && e.message || e) });
      console.log('  FAIL  ' + name + ' — ' + String(e && e.message || e).split('\n')[0]);
    }
  }

  /* ── 같은 엔진이 두 벌 있다 ─────────────────────────────────────
     위 검사는 **report.html 안에 박힌 사본**만 잰다. 그런데 엔진은 두 벌이다 —
     `chemengine.js` 는 index.html 이 불러 쓰고, 학생이 재시를 끝내면 그 자리에서
     보여 주는 리포트가 이것으로 계산된다. 2026-08-29 에 report.html 만 고쳐서
     이쪽은 '정시' 한 글자로 남아 있었고, 재시 직후 화면의 첫 응시 점수가
     통째로 null 이었다. **두 벌이면 두 벌 다 잰다.** */
  {
    const t0 = Date.now(), name = '공용 엔진(chemengine.js)도 첫 응시 라벨을 알아본다';
    try {
      delete require.cache[require.resolve(path.join(ROOT, 'chemengine.js'))];
      const CE = require(path.join(ROOT, 'chemengine.js'));
      assert(CE && CE.cumulative, 'chemengine.js 에 cumulative 가 없다');
      const rows = lab => ([
        { studentKey: '가상중-검사', course: 'ch1', round: 1, attempt: lab, score: 70, pass: false, wrongMis: [], units: [], date: '2026-08-01' },
        { studentKey: '가상중-검사', course: 'ch1', round: 1, attempt: '재시', score: 85, pass: true, wrongMis: [], units: [], date: '2026-08-02' },
      ]);
      const first = lab => {
        const A = CE.cumulative(rows(lab))['가상중-검사'];
        assert(A && A.trend && A.trend.length === 1, lab + ': 회차가 안 잡혔다');
        return A.trend[0].jeongsiScore;
      };
      assert(first('첫 응시') === 70, "'첫 응시' 점수를 못 읽는다 → " + first('첫 응시'));
      assert(first('정시') === 70, "'정시' 점수를 못 읽는다 → " + first('정시'));
      assert(first('첫번째시험') === 70, "'첫번째시험' 점수를 못 읽는다 → " + first('첫번째시험'));
      results.push({ name, ok: true, ms: Date.now() - t0 });
      console.log('  PASS  ' + name + ' (' + (Date.now() - t0) + 'ms)');
    } catch (e) {
      results.push({ name, ok: false, ms: Date.now() - t0, err: String(e && e.message || e) });
      console.log('  FAIL  ' + name + ' — ' + String(e && e.message || e).split('\n')[0]);
    }
  }

  /* ── 화학1 기록을 화학1 심화로 잇는다(carryOver) ───────────────────
     학생 키는 과목과 무관해서 화학1 행이 같은 학생 기록에 이미 있다. 이름은 13개만 겹쳐서
     개념 코드 대응표(courses/ch1s/link_ch1.json)로 옮긴다. 실제 화학1 회차 파일로 가상 학생을 만들어
     ① 답안 자리 → 화학1 코드 → 심화 코드로 틀린 회차가 세어지는지 ② 세 회차 연속이면 고질로 넘어오는지
     ③ 재시 서명으로 «고침» 이 잡히는지 ④ 본 문장·틀린 문장이 넘어오는지 ⑤ 다른 과목 행은 안 섞이는지
     ⑥ 답안이 없는 옛 행은 오개념 이름으로 옮겨지는지 본다. */
  {
    const t0 = Date.now(), name = '화학1 기록이 화학1 심화 개념으로 이어진다(carryOver)';
    try {
      delete require.cache[require.resolve(path.join(ROOT, 'chemengine.js'))];
      const CE = require(path.join(ROOT, 'chemengine.js'));
      const link = JSON.parse(fs.readFileSync(path.join(ROOT, 'courses/ch1s/link_ch1.json'), 'utf8'));
      const R = {};
      [5, 6, 7].forEach(r => { R['ch1#' + r] = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata/round_ch1_0' + r + '.json'), 'utf8')).jeongsi.items; });
      // 세 회차 모두에 나오는 심화 개념 하나
      const tsets = [5, 6, 7].map(r => new Set(R['ch1#' + r].map(x => link.map[x.c]).filter(Boolean)));
      const T = [...tsets[0]].find(t => tsets[1].has(t) && tsets[2].has(t));
      assert(T, '세 회차에 걸친 심화 개념이 없다');
      const ans = r => R['ch1#' + r].map(x => link.map[x.c] === T ? (x.a === 'O' ? 'X' : 'O') : x.a).join('');
      const K = '가상중-연결';
      const rows = [5, 6, 7].map(r => ({ studentKey: K, course: 'ch1', round: r, attempt: '첫 응시', answers: ans(r), wrongMis: [] }));
      const codes7 = R['ch1#7'].filter(x => link.map[x.c] === T).map(x => x.c);
      rows.push({ studentKey: K, course: 'ch1', round: 7, attempt: '재시', answers: codes7.map(() => 'O').join(''),
                  retakeCids: codes7.join(','), retakeKeys: codes7.map(() => 'O').join('') });
      rows.push({ studentKey: K, course: 'ch2', round: 5, attempt: '첫 응시', answers: 'X'.repeat(60), wrongMis: [] });
      rows.push({ studentKey: K, course: 'ch1s', round: 1, attempt: '첫 응시', answers: 'X'.repeat(60), wrongMis: [] });
      const out = CE.carryOver(rows, R, link);
      const o = out.concepts[T];
      assert(o && o.asked === 3 && o.wrong === 3, '틀린 회차 수가 안 맞다 → ' + JSON.stringify(o));
      assert(out.chronic.indexOf(T) >= 0, '세 회차 연속 틀린 개념이 고질로 안 넘어왔다');
      assert(o.fixed === true, '7회 재시에서 다 맞혔는데 고침이 아니다');
      assert(out.rounds.join() === '5,6,7', '다른 과목 행이 섞였다 → ' + out.rounds);
      const others = Object.values(out.concepts).filter(x => x.c !== T && x.wrong > 0);
      assert(!others.length, '맞힌 개념이 틀림으로 잡혔다 → ' + others.map(x => x.c));
      const wrongS = R['ch1#5'].find(x => link.map[x.c] === T).s;
      assert(out.seen[CE.norm(R['ch1#5'][0].s)] && out.wrongStmts[CE.norm(wrongS)], '본 문장·틀린 문장이 안 넘어왔다');
      const wrongSet = new Set([5, 6, 7].flatMap(r => R['ch1#' + r].filter(x => link.map[x.c] === T).map(x => CE.norm(x.s))));
      assert(Object.keys(out.wrongStmts).length === wrongSet.size, '틀린 문장 수가 다르다');   // 복습 칸은 같은 문장을 다시 낸다 — 서로 다른 문장으로 센다
      // 답안이 없는 옛 행: 오개념 이름으로
      const nm = Object.keys(link.mis)[0];
      const old = CE.carryOver([{ studentKey: K, course: 'ch1', round: 3, attempt: '정시', answers: '', wrongMis: [nm] }], {}, link);
      assert(old.concepts[link.mis[nm]] && old.concepts[link.mis[nm]].wrong === 1, '옛 행의 오개념 이름이 안 옮겨졌다');
      // 대응표 없음 → 빈 결과
      assert(Object.keys(CE.carryOver(rows, R, {}).concepts).length === 0, '대응표 없이도 무언가 넘어왔다');
      results.push({ name, ok: true, ms: Date.now() - t0 });
      console.log('  PASS  ' + name + ' (' + (Date.now() - t0) + 'ms)');
    } catch (e) {
      results.push({ name, ok: false, ms: Date.now() - t0, err: String(e && e.message || e) });
      console.log('  FAIL  ' + name + ' — ' + String(e && e.message || e).split('\n')[0]);
    }
  }

  /* ── 문자에 실리는 이름 ──────────────────────────────────────────
     명단·시트의 이름 칸에 `홍길동 청운중` 처럼 학교가 붙어 있을 수 있다
     (명단에 두 명을 넣을 방법이 없던 때의 흔적). 그대로 실려 학부모에게
     "홍길동 청운중 학생" 이라고 나갔다 — 선생님이 받은 실물이 그랬다.
     문구를 짓는 **마지막 자리**에서 막는다. 여기가 마지막 관문이라 어디를
     거쳐 왔든 안 샌다. */
  {
    const t0 = Date.now(), name = '문자에는 이름까지만 (학교를 안 싣는다)';
    try {
      const src = fs.readFileSync(path.join(ROOT, 'pending.html'), 'utf8');
      const code = src.slice(src.indexOf('var SCHOOL_TAIL'), src.indexOf('function markSent'));
      /* 이 파일은 strict 라 with 를 못 쓴다. 함수 몸통만 떼어 새 함수로 만든다. */
      const ctx = new Function('COURSE',
        code + '\nreturn { justName:justName, shareMsg:shareMsg, passMsg:passMsg, absentMsg:absentMsg };'
      )({ ch1: '화학Ⅰ', ch2: '화학Ⅱ', gc: '일반화학' });
      const L = 'https://x/exam.html?c=ch1&r=7';
      const outs = [
        ctx.absentMsg({ name: '홍길동 청운중', course: 'ch1', round: 7, link: L }, '1'),
        ctx.absentMsg({ name: '홍길동 청운중', course: 'ch1', round: 7, link: L }, '2'),
        ctx.shareMsg({ name: '홍길동 백운중', course: 'ch1', round: 7, att: '정시',
                       score: 62, next: '재시', link: '' }, '1'),
        ctx.passMsg({ name: '홍길동(청운중)', course: 'ch1', round: 7, att: '정시',
                      score: 92, tries: 1, link: '' }),
      ];
      const dirty = outs.filter(o => /(내정|대청)/.test(o));
      assert(!dirty.length, '학교가 문구에 실렸다: ' + (dirty[0] || '').split('\n')[0]);
      assert(outs.every(o => o.indexOf('홍길동 학생') >= 0),
             "'홍길동 학생' 이 없다: " + outs.map(o => o.split('\n')[0]).join(' / '));
      /* 붙여 쓴 이름은 안 가른다 — 멀쩡한 이름이 잘리면 더 나쁘다. */
      assert(ctx.justName('홍길동청운중') === '홍길동청운중', '붙여 쓴 이름을 갈랐다');
      assert(ctx.justName('김 지완') === '김 지완', '짧은 이름을 갈랐다');
      results.push({ name, ok: true, ms: Date.now() - t0 });
      console.log('  PASS  ' + name + ' (' + (Date.now() - t0) + 'ms)');
    } catch (e) {
      results.push({ name, ok: false, ms: Date.now() - t0, err: String(e && e.message || e) });
      console.log('  FAIL  ' + name + ' — ' + String(e && e.message || e).split('\n')[0]);
    }
  }

  /* ── 성적표 · 틀린 문장 옆에 옳은 문장과 개념 설명이 있고, 그 카드가 위에 온다 ──
     학생은 성적표에서 자기가 틀린 문장을 맨 아래 한 곳에서만 봤고, 거기서도
     정답이 X 인 문항의 옳은 문장(f)과 개념 설명(CORE)이 안 찍혔다. 구간 보고서
     클리닉(segClinicSec)은 진작에 둘 다 찍고 있었다 — 같은 파일 안의 그 모양을
     평소 성적표(buildSolutions)로 가져온 것을 여기서 지킨다.

     답안이 저장된 학생을 시트 대신 흉내 낸다(rows 모킹 · handoff.js 와 같은 식).
     누적(cumulative)은 손으로 안 짓고 저장소의 chemengine 으로 계산한다 —
     화면이 실제로 받는 모양 그대로다. 문항은 저장소의 회차 파일에서 온다. */
  await test('report · 오개념 정리에 옳은 문장·개념 설명, 정오 카드는 단원별 정답률보다 위', async page => {
    const CE = require(path.join(ROOT, 'chemengine.js'));
    const src = fs.readFileSync(path.join(ROOT, 'report.html'), 'utf8');
    const loadItems = r => JSON.parse(fs.readFileSync(
      path.join(ROOT, 'appdata', 'round_ch1_0' + r + '.json'), 'utf8')).jeongsi.items;
    /* 고질은 «출제 3회 이상 · 절반 이상 틀림»(2026-09-28) — 세 회차를 보고 1회·3회에서 틀린다(2회는 물었지만 다 맞음).
       이번 회차(최근)는 3회다. I2 는 그 3회 문항이다. */
    const I1 = loadItems(1), IM = loadItems(2), I2 = loadItems(3);
    const hasCore = m => src.indexOf('"' + m + '": "') > 0;          // CORE 사전의 키 모양
    const isFix = it => it.a === 'X' && !!it.f && it.f !== it.s;   // 정답 X · 고친 문장 있음
    /* 세 회차에 다 나오는 개념 하나를 고른다 — 3회 쪽은 정답 X 에 고친 문장·설명이
       있는 문항이어야 (a) 를 잴 수 있다. 세 번 물어 두 번 틀리면 반복 오개념이다. */
    const in1 = {}; I1.forEach((it, i) => { (in1[it.mis] = in1[it.mis] || []).push(i); });
    const inM = {}; IM.forEach(it => { inM[CE.misCanon(it.mis)] = 1; });
    let c2 = -1;
    I2.forEach((it, i) => { if (c2 < 0 && isFix(it) && hasCore(it.mis) && in1[it.mis] && inM[it.mis] && CE.misCanon(it.mis) === it.mis) c2 = i; });
    assert(c2 >= 0, '세 회차에 같이 나오는 개념을 못 골랐다');
    const chronic = I2[c2].mis;
    const w1 = [in1[chronic][0]];
    I1.forEach((it, i) => { if (w1.length < 3 && isFix(it) && w1.indexOf(i) < 0) w1.push(i); });
    const w2 = [c2];
    I2.forEach((it, i) => { if (w2.length < 3 && isFix(it) && hasCore(it.mis) && w2.indexOf(i) < 0) w2.push(i); });
    const mkRow = (round, items, wrong) => {
      const ans = items.map((it, i) => wrong.indexOf(i) >= 0 ? (it.a === 'O' ? 'X' : 'O') : it.a).join('');
      const units = {};
      items.forEach((it, i) => { const u = units[it.u] || (units[it.u] = { u: it.u, t: 0, w: 0 }); u.t++; if (wrong.indexOf(i) >= 0) u.w++; });
      const score = Math.round(10000 * (items.length - wrong.length) / items.length) / 100;
      return { name: '정오점검', school: 'ㅇㅇ중', year: '2026', course: 'ch1', round: round, attempt: '첫 응시',
               score: score, pass: score >= 80, date: '2026-09-0' + round, answers: ans,
               wrongMis: wrong.map(i => items[i].mis), wrongAxes: {},
               units: Object.keys(units).map(k => units[k]), axes: [] };
    };
    const rows = [mkRow(1, I1, w1), mkRow(2, IM, []), mkRow(3, I2, w2)];
    const cum = CE.cumulative(rows); const A = cum[Object.keys(cum)[0]];
    assert((A.chronicMis || []).some(m => m.mis === chronic), '반복 오개념이 안 만들어졌다');
    await page.route('**/macros/s/**', route => route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, student: 'x', rows: rows, excluded: [], cumulative: A, rank: null, cohort: null }) }));
    await page.goto(BASE + 'report.html?student=x');
    await page.waitForSelector('.card.sols .misgrp', { timeout: 20000 });

    /* (a) 오개념 정리: 개념마다 설명 한 번 · 정답 X 문항마다 「바르게 고치면 f」 · 예전 것도 그대로 */
    const xIt = I2[c2];
    const corePlain = await page.evaluate(m => (CORE[m] || '').replace(/\*\*/g, ''), chronic);
    assert(corePlain, 'CORE 에 없는 개념을 골랐다: ' + chronic);
    const sol = await page.evaluate(m => {
      const card = document.querySelector('.card.sols');
      const grp = [].slice.call(card.querySelectorAll('.misgrp')).find(g => g.querySelector('.misgrp-t').textContent === m);
      return {
        text: card.textContent,
        grpCores: grp ? [].slice.call(grp.querySelectorAll('.segcore')).map(e => e.textContent) : null,
        grpFix: grp ? [].slice.call(grp.querySelectorAll('.segqf')).map(e => e.textContent) : null,
        fold: (function () { const d = card.querySelector('details.oxfold'); return d ? { open: d.open, cells: d.querySelectorAll('.oxtable td').length } : null; })(),
        solh2InFold: !!card.querySelector('details .solh2'),
      };
    }, chronic);
    assert(sol.grpCores, '개념 묶음이 없다: ' + chronic);
    assert(sol.grpCores.length === 1, '개념 설명이 ' + sol.grpCores.length + '번 — 한 번이어야 한다');
    assert(sol.grpCores[0] === corePlain, '개념 설명이 CORE 와 다르다: ' + sol.grpCores[0].slice(0, 40));
    assert(sol.grpFix.some(t => t.indexOf('바르게 고치면') === 0 && t.indexOf(xIt.f) > 0), '「바르게 고치면 f」 가 없다');
    assert(sol.text.indexOf(xIt.s) > 0, '시험에 나온 문장(s)이 빠졌다');
    assert(sol.text.indexOf(xIt.s) < sol.text.indexOf(xIt.f), '고친 문장이 시험 문장보다 먼저 나온다');
    assert(/정답 X · 내 답 O/.test(sol.text.replace(/\s+/g, ' ')), '정답·내 답 줄이 빠졌다');
    assert(sol.text.indexOf('해설') > 0, '해설이 빠졌다');
    /* 답안이 있으면 1~60 격자는 접혀 있고, 오개념 정리는 접히지 않는다 */
    assert(sol.fold && !sol.fold.open && sol.fold.cells >= 60 * 3, '정답표가 접혀 있지 않다: ' + JSON.stringify(sol.fold));
    assert(!sol.solh2InFold, '오개념 정리가 접힘 안에 들어갔다');

    /* (b) 문항별 정오 카드가 「단원별 정답률」 카드보다 앞에 온다 */
    const order = await page.evaluate(() => {
      const sols = document.querySelector('.card.sols');
      const unit = [].slice.call(document.querySelectorAll('.card > h2')).filter(h => /단원별 정답률/.test(h.textContent))[0];
      const todo = document.querySelector('.card.todo');
      if (!sols || !unit) return { sols: !!sols, unit: !!unit };
      return { ok: true,
        beforeUnit: !!(sols.compareDocumentPosition(unit) & Node.DOCUMENT_POSITION_FOLLOWING),
        afterTodo: !todo || !!(todo.compareDocumentPosition(sols) & Node.DOCUMENT_POSITION_FOLLOWING) };
    });
    assert(order.ok, '카드를 못 찾았다: ' + JSON.stringify(order));
    assert(order.beforeUnit, '문항별 정오 카드가 단원별 정답률보다 뒤에 있다');
    assert(order.afterTodo, '문항별 정오 카드가 이번 주 확인할 개념보다 앞에 있다');

    /* 「다시 볼 개념」: 반복 오개념 아래 이번 회차에서 틀린 문장(O/X · X 면 f) */
    /* 「다음 단계 · 한 겹 더」 도 같은 개념 이름으로 .rx 를 세운다 — 카드를 먼저 고른다. */
    const rx = await page.evaluate(m => {
      const card = [].slice.call(document.querySelectorAll('.card')).filter(c => /다시 볼 개념/.test((c.querySelector('h2') || {}).textContent || ''))[0];
      const box = card ? [].slice.call(card.querySelectorAll('.rx')).filter(r => (r.querySelector('.nm') || {}).textContent === m)[0] : null;
      return box ? [].slice.call(box.querySelectorAll('.rxqi')).map(e => e.textContent) : null;
    }, chronic);
    assert(rx && rx.length >= 1 && rx.length <= 2, '다시 볼 개념에 틀린 문장이 없다: ' + JSON.stringify(rx));
    assert(rx[0].indexOf('정답 X') === 0 && rx[0].indexOf(xIt.s) > 0 && rx[0].indexOf('바르게 고치면') > 0 && rx[0].indexOf(xIt.f) > 0,
      '다시 볼 개념의 문장에 O/X·고친 문장이 없다: ' + rx[0].slice(0, 60));

    /* 「먼저 잡을 문항」 이 섰으면 줄마다 정답 O/X 가 있다 */
    const qp = await page.$$eval('.qprow', es => es.map(e => e.textContent));
    assert(qp.every(t => /· 정답 [OX]/.test(t)), '먼저 잡을 문항에 정답 O/X 가 없다');
    /* 이 시험은 cohort:null(반 응시 전)이다 — 그때 줄마다 서는 것은 「반 정답률 N%」 가 아니라
       출제 난이도 이름(기본·표준·심화)이다. 반 자료가 있을 때의 문구는 그대로다. */
    assert(qp.every(t => /출제 난이도 (기본|표준|심화)/.test(t)), '반 응시 전인데 줄에 출제 난이도 이름이 없다');
    assert(qp.every(t => !/반 정답률/.test(t)), '반 응시 전인데 「반 정답률」 이 섰다');

    /* Word 쪽(report_docx.js)이 읽는 자료: 기존 이름은 그대로, f · lvl · core 와 cores 가 더 실린다 */
    const wb = await page.evaluate(() => window.__wrongbook || null);
    assert(wb && wb.items.length === 3, '__wrongbook 이 화면과 다르다: ' + (wb ? wb.items.length : '없음'));
    wb.items.forEach(it => { ['n', 'mis', 's', 'a', 'mine', 'w', 'f', 'lvl', 'core'].forEach(k => assert(k in it, '__wrongbook 에 ' + k + ' 가 없다')); });
    const wbx = wb.items.filter(it => it.n === c2 + 1)[0];
    assert(wbx && wbx.f === xIt.f && wbx.a === 'X' && wbx.mine === 'O' && wbx.lvl === xIt.lvl, '__wrongbook 의 f·lvl 이 다르다');
    assert(wbx.core === corePlain && wb.cores && wb.cores[chronic] === corePlain, '__wrongbook 의 core 가 CORE 맨글과 다르다');
    assert(wb.items.every(it => it.a === 'X' ? it.f === (I2[it.n - 1].f !== I2[it.n - 1].s ? I2[it.n - 1].f : '') : it.f === ''), 'f 는 정답 X 문항에만 실려야 한다');
    /* (c) 자료에 기대는 표시 셋 — 회차 파일에 있는 것을 성적표가 쓴다.
       ① 난이도 뱃지: 오답 묶음의 문항 줄에 출제 난이도 이름(기본·표준·심화). 문항의 lvl 그대로. */
    const LV = { 1: '기본', 2: '표준', 3: '심화' };
    /* 출제 난이도는 판정이 아니라 빨간 «오답» 알약(.freq) 대신 중립 알약(.lvb)이다(2026-10-07). */
    const badges = await page.evaluate(() => [].slice.call(document.querySelectorAll('.card.sols .sol .sol-h .lvb')).map(e => e.textContent));
    assert(badges.length === 3 && badges.every(t => /^(기본|표준|심화)$/.test(t)), '오답 문항 줄의 난이도 뱃지가 3개가 아니거나 이름이 아니다: ' + JSON.stringify(badges));
    const xBadge = await page.evaluate(s => {
      const row = [].slice.call(document.querySelectorAll('.card.sols .sol')).filter(e => (e.querySelector('.sol-s') || {}).textContent === s)[0];
      return row ? (row.querySelector('.sol-h .lvb') || {}).textContent : null;
    }, xIt.s);
    assert(xBadge === LV[xIt.lvl], '뱃지가 문항의 lvl 과 다르다: ' + xBadge + ' ≠ ' + LV[xIt.lvl]);
    /* ② 고질 분모: 「출제 M회 중 N회 틀림」 — 같은 개념이 1·2·3회 다 나오고 1·3회에서 틀렸으니 3회 중 2회.
          집계가 asked 를 같이 주면 그대로 쓰고, 없을 때만 회차 파일을 받아 센다(fillChronicDenom). */
    const M = [I1, IM, I2].filter(its => its.some(it => CE.misCanon(it.mis) === chronic)).length;
    assert(A.chronicMis.filter(m => m.mis === chronic)[0].asked === M, '집계의 asked 가 회차 파일로 센 분모와 다르다');
    const N = A.chronicMis.filter(m => m.mis === chronic)[0].rounds;
    await page.waitForFunction(m => { const e = document.querySelector('.rx .freq[data-mis="' + m + '"]'); return !!e && /출제 \d+회 중/.test(e.textContent); }, chronic, { timeout: 15000 });
    const freq = await page.$eval('.rx .freq[data-mis="' + chronic + '"]', e => e.textContent);
    assert(freq === '출제 ' + M + '회 중 ' + N + '회 틀림', '고질 분모가 다르다: ' + freq + ' (M=' + M + ', N=' + N + ')');
    assert(M >= N, '분모가 분자보다 작다: ' + M + ' < ' + N);
    /* ③ 복습 시점: 항목마다 이번 회차(3회) 문항에 그 개념이 실제로 나왔는지를 가른다. */
    const rv = await page.evaluate(() => [].slice.call(document.querySelectorAll('.rvrow')).map(e => ({ m: e.querySelector('.rvm').textContent, g: e.querySelector('.rvg').textContent })));
    const in2 = {}; I2.forEach(it => { in2[it.mis] = 1; });
    rv.forEach(r => {
      const want = in2[r.m] ? '이번 회차에 나옴' : '이번 회차엔 안 나옴 · 그래도 복습';
      assert(r.g.indexOf(want) > 0, '복습 시점 「' + r.m + '」 의 표시가 사실과 다르다: ' + r.g + ' (기대: ' + want + ')');
      assert(!(in2[r.m] && /안 나옴/.test(r.g)) && !(!in2[r.m] && /회차에 나옴/.test(r.g)), '나옴/안 나옴이 뒤집혔다: ' + r.g);
    });
    await assertNoOverflow(page, 'report-sols');
  });

  /* ── 갈린 이름의 고질 — 집계는 대표 이름으로 오는데 회차 파일은 원래 이름이다 ──
     chemengine.js 의 cumulative 는 '옥텟규칙' 을 대표 이름 '옥텟 규칙' 으로 세어 chronicMis 에
     '옥텟 규칙' 을 준다. 회차 파일의 문항은 여전히 '옥텟규칙' 이다. 이름을 글자로 맞대면
     「다시 볼 개념」 의 틀린 문장, 「이번 주 확인할 개념」 의 앵커 문장, 고질 분모가 그 개념에서만
     조용히 빈다 — 같은 화면의 「오개념 정리」 에는 그 문항이 서 있는데. 전부 misSame·misKeyIn
     으로 맞댄다. 지금 서버 집계(apps-script)는 이름을 안 바꿔 운영에서는 안 드러나고, 엔진 사본을
     합치는 날 드러난다 — 그 날을 위해 미리 잰다. */
  await test('report · 갈린 이름의 고질(옥텟규칙→옥텟 규칙)에도 틀린 문장·앵커·분모가 붙는다', async page => {
    const CE = require(path.join(ROOT, 'chemengine.js'));
    const loadItems = r => JSON.parse(fs.readFileSync(
      path.join(ROOT, 'appdata', 'round_ch1_0' + r + '.json'), 'utf8')).jeongsi.items;
    /* 고질은 «출제 3회 이상 · 절반 이상 틀림»(2026-09-28). 1·2·3회 모두 '옥텟규칙' 을 묻는다 — 1·3회에서 틀리고
       2회는 다 맞힌다. 이번 회차(최근)는 3회이고 I2 가 그 문항이다. */
    const I1 = loadItems(1), IM = loadItems(2), I2 = loadItems(3);
    const ALIAS = '옥텟규칙', CANON = CE.misCanon(ALIAS);
    assert(CANON !== ALIAS, '별칭이 아니다: ' + ALIAS);
    const idx = its => its.map((it, i) => it.mis === ALIAS ? i : -1).filter(i => i >= 0);
    const w1 = idx(I1), w2 = idx(I2);
    assert(w1.length && w2.length && idx(IM).length, '1·2·3회에 ' + ALIAS + ' 문항이 없다');
    const mkRow = (round, items, wrong) => {
      const ans = items.map((it, i) => wrong.indexOf(i) >= 0 ? (it.a === 'O' ? 'X' : 'O') : it.a).join('');
      const units = {};
      items.forEach((it, i) => { const u = units[it.u] || (units[it.u] = { u: it.u, t: 0, w: 0 }); u.t++; if (wrong.indexOf(i) >= 0) u.w++; });
      const score = Math.round(10000 * (items.length - wrong.length) / items.length) / 100;
      return { name: '별칭점검', school: 'ㅇㅇ중', year: '2026', course: 'ch1', round: round, attempt: '첫 응시',
               score: score, pass: score >= 80, date: '2026-09-0' + round, answers: ans,
               wrongMis: wrong.map(i => items[i].mis), wrongAxes: {},
               units: Object.keys(units).map(k => units[k]), axes: [] };
    };
    const rows = [mkRow(1, I1, w1), mkRow(2, IM, []), mkRow(3, I2, w2)];
    const cum = CE.cumulative(rows); const A = cum[Object.keys(cum)[0]];
    assert(A.chronicMis.length === 1 && A.chronicMis[0].mis === CANON, '집계가 대표 이름 하나로 오지 않았다: ' + JSON.stringify(A.chronicMis));
    await page.route('**/macros/s/**', route => route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, student: 'x', rows: rows, excluded: [], cumulative: A, rank: null, cohort: null }) }));
    await page.goto(BASE + 'report.html?student=x');
    await page.waitForSelector('.ladder', { timeout: 20000 });
    /* 박힌 엔진 사본도 대표 이름 표를 내보낸다(tools/engine_sync.py --check 가 chemengine.js 와 같은지 잰다) */
    const eng = await page.evaluate(a => ({ has: !!(window.ChemEngine && ChemEngine.misCanon), canon: ChemEngine.misCanon(a) }), ALIAS);
    assert(eng.has && eng.canon === CANON, '성적표 안 엔진 사본에 misCanon 이 없거나 다르다: ' + JSON.stringify(eng));
    /* 「다시 볼 개념」: 이름은 대표 이름, 아래에 3회(이번 회차)에서 틀린 '옥텟규칙' 문장이 붙는다 */
    const rx = await page.evaluate(m => {
      const card = [].slice.call(document.querySelectorAll('.card')).filter(c => /다시 볼 개념/.test((c.querySelector('h2') || {}).textContent || ''))[0];
      const box = card ? [].slice.call(card.querySelectorAll('.rx')).filter(r => (r.querySelector('.nm') || {}).textContent === m)[0] : null;
      return box ? [].slice.call(box.querySelectorAll('.rxqi')).map(e => e.textContent) : null;
    }, CANON);
    assert(rx, '다시 볼 개념에 「' + CANON + '」 카드가 없다');
    assert(rx.length >= 1 && rx.some(t => t.indexOf(I2[w2[0]].s) > 0), '갈린 이름이라 틀린 문장이 안 붙었다: ' + JSON.stringify(rx));
    /* 「이번 주 확인할 개념」: 앵커 문장이 CORE 폴백이 아니라 3회 문항의 문장이다 */
    const a0 = I2[w2[0]];
    const todo = await page.evaluate(() => (document.querySelector('.card.todo') || {}).textContent || '');
    assert(todo.indexOf(a0.f || a0.s) >= 0, '갈린 이름이라 확인할 개념의 앵커가 회차 문장이 아니다');
    /* 고질 분모: 1·2·3회 모두 '옥텟규칙' 을 물었고 1·3회에서 틀렸다 → 출제 3회 중 2회 */
    await page.waitForFunction(m => { const e = document.querySelector('.rx .freq[data-mis="' + m + '"]'); return !!e && /출제 \d+회 중/.test(e.textContent); }, CANON, { timeout: 15000 });
    const freq = await page.$eval('.rx .freq[data-mis="' + CANON + '"]', e => e.textContent);
    assert(freq === '출제 3회 중 2회 틀림', '갈린 이름이라 고질 분모가 안 세졌다: ' + freq);
    /* 「한 겹 더」 의 ONELINE 폴백이 쓰는 첫 문장 떼기 — 소수점에서 안 자르고, 마침표 종류·나머지는 원문 그대로 */
    const rest = await page.evaluate(() => [restAfterFirst('몰농도 0.5 M 로 계산한다. 다음 문장. 끝'), restAfterFirst('마침표 없음'), restAfterFirst('가。나。다')]);
    assert(rest[0] === ' 다음 문장. 끝' && rest[1] === '마침표 없음' && rest[2] === '나。다', 'restAfterFirst 가 다르다: ' + JSON.stringify(rest));
  });

  /* ── 대표 이름으로 합쳐진 고질에도 강의 문이 남는다 (2026-09-11) ──
     서버 cumulative_ 와 엔진 cumulative·spacedReview 는 고질을 대표 이름(misCanon)으로 내는데, 강의 표
     (LECMAP·LECUNIT)는 회차 자료의 원본 이름으로 짜여 있다 — '결합 에너지 적용'·'결합 에너지로 ΔH' 는
     표에 있고 대표 이름 '결합 에너지' 는 없다. 서버가 이름을 합치기 시작한 날 「반복해서 막히는 곳」·
     「이번 주 확인할 개념」 의 「▶ 개념 강의 보기」 가 그 개념에서만 조용히 사라졌다. lecFor 가 대표 이름을
     표의 역방향(그 대표로 합쳐진 원본 이름)으로 되짚는다. 여기서 못 박는 것:
     · 표본 — 대표 이름은 표에 없고 원본 이름은 있는 개념으로 고질을 만들어 두 카드에 강의 문이 선다
       (그런 개념이 표에 다 들어가 하나도 안 남는 날엔 표에 있는 대표 이름으로 같은 화면을 잰다)
     · 전수 — 원본 이름 중 하나라도 강의가 있는 대표 이름은 어느 과목에서든 강의가 있고,
       어느 이름에도 강의가 없는 대표 이름에는 강의를 지어내지 않는다 */
  await test('report · 대표 이름으로 합쳐진 고질도 강의 링크가 남는다', async page => {
    const CE = require(path.join(ROOT, 'chemengine.js'));
    const src = fs.readFileSync(path.join(ROOT, 'report.html'), 'utf8');
    const LECMAP = JSON.parse(src.match(/\nconst LECMAP=(\{[^\n]*\});\n/)[1]);
    const reps = {};
    Object.keys(CE.MIS_CANON).forEach(k => { (reps[CE.MIS_CANON[k]] = reps[CE.MIS_CANON[k]] || []).push(k); });
    const merged = Object.keys(reps).filter(r => reps[r].some(k => LECMAP[k]));
    /* 대표 이름이 단원 키(LECUNIT «ch1/엔탈피|결합 에너지»)로 따로 이어져 있으면 화면은 그 강의·절로 간다 — 그런 이름은 픽스처로 안 쓴다 */
    const LECUNIT = JSON.parse(src.match(/\nconst LECUNIT=(\{[^\n]*\});\n/)[1]);
    const ownUnit = r => Object.keys(LECUNIT).some(k => k.slice(k.indexOf('|') + 1) === r);
    const rep = merged.find(r => !LECMAP[r] && !ownUnit(r)) || merged.find(r => LECMAP[r]);
    assert(rep, '원본 이름에 강의가 있는 대표 이름이 하나도 없다');
    const keys = reps[rep].filter(k => LECMAP[k]);
    const want = LECMAP[rep] || LECMAP[keys[0]];
    const K = '가상중-합침';
    const R = (round, mis) => ({ studentKey: K, name: '합침', school: '가상중', year: '2026', course: 'ch1', round, attempt: '첫 응시',
      score: 70, pass: false, date: '2026-08-0' + round, wrongMis: [mis], wrongAxes: {}, units: [], axes: [] });
    /* 고질은 «출제 3회 이상 · 절반 이상 틀림»(2026-09-28) — 세 회차에서 원본 이름을 번갈아 틀린다 */
    /* 마지막 회차는 통과로 둔다 — 통과 전이면 「이번 주 확인할 개념」 은 고질이 아니라 재시가 다시 묻는
       개념(원본 이름)을 가리킨다(선생님 결정 2026-09-28 · weekTarget). 여기서 재는 것은 고질의 강의 문이다. */
    const rows = [R(1, keys[0]), R(2, keys[keys.length - 1]), Object.assign(R(3, keys[0]), { score: 85, pass: true })];
    const A = CE.cumulative(rows)[K];
    assert(A.chronicMis.length === 1 && A.chronicMis[0].mis === rep, '집계가 대표 이름 하나로 오지 않았다: ' + JSON.stringify(A.chronicMis));
    await page.route('**/macros/s/**', route => route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, student: 'x', rows: rows, excluded: [], cumulative: A, rank: null, cohort: null }) }));
    await page.goto(BASE + 'report.html?student=x');
    await page.waitForSelector('.ladder', { timeout: 20000 });
    /* (1) 「반복해서 막히는 곳」 카드 — 이름은 대표 이름, 강의 문은 원본 이름의 강의 */
    const rx = await page.evaluate(m => {
      const box = [].slice.call(document.querySelectorAll('.rx')).filter(r => (r.querySelector('.nm') || {}).textContent === m)[0];
      const a = box && box.querySelector('a.leclink');
      return { has: !!box, href: a ? a.getAttribute('href') : null, target: a ? a.getAttribute('target') : null };
    }, rep);
    assert(rx.has, '반복해서 막히는 곳에 「' + rep + '」 카드가 없다');
    /* 문 주소는 표의 주소에 ?from=dt&c=과목&r=최신 회차 를 #절 앞에 끼운 것이다(강의 쪽 띠 · 2026-09-28). */
    const wi = want.indexOf('#'), wantHref = (wi < 0 ? want : want.slice(0, wi)) + '?from=dt&c=ch1&r=3' + (wi < 0 ? '' : want.slice(wi));
    assert(rx.href === wantHref && rx.target === '_blank', '대표 이름으로 합쳐지자 강의 문이 사라졌다: ' + JSON.stringify(rx) + ' (기대 ' + wantHref + ')');
    /* (2) 「이번 주 확인할 개념」 도 같은 이름·같은 강의 */
    const todo = await page.evaluate(() => { const t = document.querySelector('.card.todo'); if (!t) return null;
      const a = t.querySelector('.todohead a.leclink'); return { mis: (t.querySelector('.todomis') || {}).textContent, href: a ? a.getAttribute('href') : null }; });
    assert(todo && todo.mis === rep && todo.href === wantHref, '확인할 개념의 강의 문이 없거나 다르다: ' + JSON.stringify(todo));
    /* (3) 전수 — 화면의 lecFor 로 모든 대표 이름을 잰다 */
    const all = await page.evaluate(rs => rs.map(r => [r, lecFor(r, 'ch1', ''), lecFor(r, 'ch2', '')]), Object.keys(reps));
    const missing = all.filter(x => merged.indexOf(x[0]) >= 0 && (!x[1] || !x[2])).map(x => x[0]);
    assert(!missing.length, '원본 이름엔 강의가 있는데 대표 이름엔 없다: ' + JSON.stringify(missing));
    const invented = all.filter(x => merged.indexOf(x[0]) < 0 && !LECMAP[x[0]] && (x[1] || x[2])).map(x => x[0]);
    assert(!invented.length, '어느 이름에도 강의가 없는 대표 이름에 강의를 지어냈다: ' + JSON.stringify(invented));
  });

  /* ── 성적표 문구 두 가지 ──
     ① latestWrong 은 그 회차에서 틀린 개념의 합집합이다. 통과 전에는 아직 잡은 게
        아니므로 「이번 회차에서 틀린 개념」 이라고 적는다. 통과했을 때만 「바로잡은 개념」.
     ② 반 자료가 없으면(cohort:null · 반 응시 전) 4분면의 가로축은 반 정답률이 아니라
        출제 난이도 prior 다. 그때 「반 대부분이 맞힌」 「반 정답률 N%」 가 서면 없는
        자료를 있다고 말하는 것이다. */
  {
    const CE = require(path.join(ROOT, 'chemengine.js'));
    const I1 = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'round_ch1_01.json'), 'utf8')).jeongsi.items;
    const firstN = n => I1.map((_, i) => i).slice(0, n);
    const mkRow = (attempt, wrong) => {
      const ans = I1.map((it, i) => wrong.indexOf(i) >= 0 ? (it.a === 'O' ? 'X' : 'O') : it.a).join('');
      const units = {};
      I1.forEach((it, i) => { const u = units[it.u] || (units[it.u] = { u: it.u, t: 0, w: 0 }); u.t++; if (wrong.indexOf(i) >= 0) u.w++; });
      const score = Math.round(10000 * (I1.length - wrong.length) / I1.length) / 100;
      return { name: '문구점검', school: 'ㅇㅇ중', year: '2026', course: 'ch1', round: 1, attempt: attempt,
               score: score, pass: score >= 80, date: '2026-09-01', answers: ans,
               wrongMis: wrong.map(i => I1[i].mis), wrongAxes: {},
               units: Object.keys(units).map(k => units[k]), axes: [] };
    };
    /* 같은 페이지에서 자료를 바꿔 다시 연다 — 경로는 한 번만 걸고 rows 만 갈아 끼운다. */
    let cur = [];
    const mockReport = page => page.route('**/macros/s/**', route => {
      const cum = CE.cumulative(cur); const A = cum[Object.keys(cum)[0]];
      return route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, student: 'x', rows: cur, excluded: [], cumulative: A, rank: null, cohort: null }) });
    });
    const openReport = async page => {
      await page.goto(BASE + 'report.html?student=x');
      await page.waitForSelector('.ladder', { timeout: 20000 });
      return page.$eval('#app', e => e.textContent);
    };

    await test('report · 통과 못 한 회차는 「바로잡은 개념」 이 아니라 「틀린 개념」', async page => {
      await mockReport(page);
      cur = [mkRow('첫 응시', firstN(15))];                      // 45/60 = 75점 · 통과 전
      let txt = await openReport(page);
      assert(/통과 전/.test(txt), '통과 전 회차가 아니다');
      assert(/이번 회차에서 틀린 개념/.test(txt), '통과 전인데 「이번 회차에서 틀린 개념」 이 없다');
      assert(!/이번 회차에서 바로잡은 개념/.test(txt), '통과 전인데 「바로잡은 개념」 이라고 한다');
      /* 재시로 통과하면 지금 문구 그대로 */
      cur = [mkRow('첫 응시', firstN(15)), mkRow('재시', firstN(3))];  // 재시 95점 · 통과
      txt = await openReport(page);
      assert(/이번 회차에서 바로잡은 개념/.test(txt), '통과했는데 「바로잡은 개념」 이 없다');
      assert(!/이번 회차에서 틀린 개념/.test(txt), '통과했는데 「틀린 개념」 이라고 한다');
      /* 「바로잡은 개념」 은 첫 응시에서 틀렸고 통과한 재시에서는 안 틀린 것뿐이다 — 통과선이 80 이라
         통과한 시도에도 오답이 있고(여기서는 3문항), 그 개념은 바로잡은 것이 아니다. */
      const chipsOf = () => page.evaluate(() => {
        const lab = [].slice.call(document.querySelectorAll('.muted')).filter(e => /이번 회차에서 (바로잡은|틀린) 개념/.test(e.textContent))[0];
        return lab ? [].slice.call(lab.parentNode.querySelectorAll('span')).map(e => e.textContent) : null;
      });
      const uniq = a => a.filter((m, i) => a.indexOf(m) === i);
      const still = cur[1].wrongMis;
      let exp = uniq(cur[0].wrongMis).filter(m => still.indexOf(m) < 0);
      let chips = await chipsOf();
      assert(exp.length > 0 && chips && chips.join('|') === exp.join('|'), '바로잡은 개념이 「첫 응시 오답 − 통과 시도 오답」 이 아니다:\n  ' + (chips || []).join('|') + '\n  ' + exp.join('|'));
      assert(chips.every(m => still.indexOf(m) < 0), '통과한 재시에서도 틀린 개념이 「바로잡은」 에 들어 있다');
      /* 통과한 재시가 못 물은 개념(retakeUnasked)도 바로잡은 것이 아니다 */
      const un = uniq(cur[0].wrongMis).slice(0, 2);
      cur = [mkRow('첫 응시', firstN(15)), Object.assign(mkRow('재시', []), { retakeUnasked: un.join('|') })];   // 재시 100점
      txt = await openReport(page);
      exp = uniq(cur[0].wrongMis).filter(m => un.indexOf(m) < 0);
      chips = await chipsOf();
      assert(chips && chips.join('|') === exp.join('|'), '못 물은 개념이 「바로잡은」 에서 안 빠졌다:\n  ' + (chips || []).join('|') + '\n  ' + exp.join('|'));
      /* 첫 응시에서 바로 통과하면 앞 시도가 없다 — 그 오답을 「바로잡은 개념」 이라 부르지 않는다(칸 없음).
         그 오답은 「오개념 정리」 에 그대로 있다. */
      cur = [mkRow('첫 응시', firstN(5))];                        // 55/60 = 91.67 · 첫 응시 통과
      txt = await openReport(page);
      assert(/통과/.test(txt) && !/통과 전/.test(txt), '첫 응시 통과가 아니다');
      assert(!/이번 회차에서 바로잡은 개념/.test(txt) && !/이번 회차에서 틀린 개념/.test(txt), '첫 응시 통과인데 오답을 바로잡은·틀린 개념으로 적었다');
      await page.waitForSelector('.card.sols .misgrp', { timeout: 20000 });
      const sols = await page.$eval('.card.sols', e => e.textContent);
      assert(cur[0].wrongMis.every(m => sols.indexOf(m) >= 0), '첫 응시 통과의 오답이 오개념 정리에 없다');
    });

    await test('report · 반 응시 전(코호트 없음)에는 4분면이 반을 말하지 않는다', async page => {
      await mockReport(page);
      cur = [mkRow('첫 응시', firstN(15))];
      const txt = await openReport(page);
      await page.waitForSelector('.quad', { timeout: 20000 });
      assert(!/반 대부분이 맞힌/.test(txt), '반 자료가 없는데 「반 대부분이 맞힌」 이 섰다');
      assert(!/반 정답률/.test(txt), '반 자료가 없는데 「반 정답률」 이 섰다');
      const card = await page.evaluate(() => document.querySelector('.quad').closest('.card').textContent);
      assert(/반 응시 전/.test(card) && /출제 난이도/.test(card), '4분면 카드가 출제 난이도 기준이라고 말하지 않는다');
      const qs = await page.$$eval('.quad .qs', es => es.map(e => e.textContent));
      assert(qs.length === 4 && /^출제 난이도/.test(qs[0]) && /^출제 난이도/.test(qs[1]),
             '「틀림」 두 칸이 출제 난이도로 말하지 않는다: ' + qs.join(' | '));
      const qp = await page.$$eval('.qprow', es => es.map(e => e.textContent));
      assert(qp.length > 0 && qp.every(x => /출제 난이도 (기본|표준|심화)/.test(x)), '먼저 잡을 문항 줄에 출제 난이도 이름이 없다');
    });

    /* ── 「바로잡은 개념」 누적(ccum) 은 회차마다 「이번 회차」 카드와 같은 셈법이다 ──
       예전엔 회차마다 «첫 응시 오답 개념 수» 를 더했다 — 통과한 재시에서도 틀린 개념, 재시가 못 물은
       개념, 첫 응시에서 바로 통과해 고칠 기회가 없었던 회차의 오답까지 「바로잡았다」 고 셌다.
       이제 회차마다 fixedListOf(통과한 시도보다 앞 시도에서 틀렸고, 통과한 시도에서는 틀리지도
       못 묻지도 않은 개념)의 수를 더한다. 첫 응시 통과·통과 전 회차는 0. 0 이면 「N개 개념을
       바로잡았습니다」 문장·누적 그래프를 내지 않는다(0개를 바로잡았다고 쓰지 않는다). */
    await test('report · 「바로잡은 개념」 누적은 이번 회차 카드와 같은 셈법 · 0 이면 문장을 내지 않는다', async page => {
      await mockReport(page);
      const uniq = a => a.filter((m, i) => a.indexOf(m) === i);
      const journeyN = () => page.evaluate(() => {
        const m = (document.getElementById('app').textContent || '').match(/지금까지 (\d+)개 개념을 바로잡았습니다/);
        return m ? +m[1] : null;
      });
      const chipN = () => page.evaluate(() => {
        const lab = [].slice.call(document.querySelectorAll('.muted')).filter(e => /이번 회차에서 바로잡은 개념/.test(e.textContent))[0];
        return lab ? lab.parentNode.querySelectorAll('span').length : 0;
      });
      const cumSvg = () => page.$('svg[aria-label="바로잡은 개념 누적"]');
      /* ① 첫 응시 실패(오답 15) → 재시 통과(오답 3 · 그중 2는 첫 응시에도 틀림) */
      const RW = [0, 5, 20];                                                // 0·5 는 첫 응시(0~14)에도 틀림 · 20 은 재시에서만
      /* 재시가 못 물은 개념(retakeUnasked · '|' 구분) 하나 — 첫 응시에서 틀렸고 재시에선 안 틀렸지만
         「고침」 이 아니다(안 물었으니). 이번 회차 카드처럼 누적에서도 빠져야 한다. */
      const first = mkRow('첫 응시', firstN(15));
      const ru = uniq(first.wrongMis).filter(m => mkRow('재시', RW).wrongMis.indexOf(m) < 0)[0];
      const mkRetake = () => Object.assign(mkRow('재시', RW), { retakeUnasked: ru });   // 재시 57/60 = 95점 · 통과
      cur = [first, mkRetake()];
      let txt = await openReport(page);
      const still = cur[1].wrongMis, bad = still.concat([ru]);
      const same = (a, b) => CE.misCanon(a) === CE.misCanon(b);            // 화면의 misKeyIn 과 같은 맞대기
      const expNoRU = uniq(cur[0].wrongMis).filter(m => !still.some(b => same(b, m)));   // 첫 응시 오답 중 재시에서 안 틀린 개념
      const exp = uniq(cur[0].wrongMis).filter(m => !bad.some(b => same(b, m)));         // … 그중 재시가 물은 개념만
      assert(ru && exp.length > 0 && exp.length < expNoRU.length && expNoRU.length < uniq(cur[0].wrongMis).length && exp.length < cur[0].wrongMis.length,
             '검사 자료가 옛 셈법(첫 응시 오답 수)·못 물은 개념을 안 빼는 셈법·새 셈법을 가르지 못한다');
      let n = await journeyN();
      assert(n === exp.length, '여정 카드의 누적이 「첫 응시 오답 − 통과 시도 오답」 이 아니다: ' + n + ' (기대 ' + exp.length + ')');
      assert((await chipN()) === n, '이번 회차 카드의 바로잡은 개념 수와 누적이 어긋난다: ' + (await chipN()) + ' vs ' + n);
      assert(await cumSvg(), '바로잡은 개념 누적 그래프가 없다');
      /* ② 첫 응시 통과만 있는 학생 → 고칠 기회가 없었다 · 「바로잡았습니다」 문장이 없다 */
      cur = [mkRow('첫 응시', firstN(5))];                                    // 91.67점 · 첫 응시 통과
      txt = await openReport(page);
      assert(/통과/.test(txt) && !/통과 전/.test(txt), '첫 응시 통과가 아니다');
      assert(!/개념을 바로잡았/.test(txt), '첫 응시 통과뿐인데 「개념을 바로잡았습니다」 라고 한다');
      assert(!(await cumSvg()), '바로잡은 것이 없는데 누적 그래프가 있다');
      /* ③ 통과 못 한 회차 → 0 */
      cur = [mkRow('첫 응시', firstN(15))];                                   // 75점 · 통과 전
      txt = await openReport(page);
      assert(/통과 전/.test(txt) && !/개념을 바로잡았/.test(txt), '통과 전인데 「개념을 바로잡았습니다」 라고 한다');
      /* ④ 두 회차(1회 첫 응시 통과 · 2회 재시 통과) → 성장 카드의 「바로잡은 개념」 은 2회의 것만 · 라벨은 원래 말 */
      const asRound2 = rows => rows.map(r => Object.assign({}, r, { round: 2, date: '2026-09-08' }));
      cur = [mkRow('첫 응시', firstN(5))].concat(asRound2([mkRow('첫 응시', firstN(15)), mkRetake()]));
      txt = await openReport(page);
      const g = await page.evaluate(() => {
        const c = document.querySelector('.card.growth .gcell');
        return c ? { v: c.querySelector('.gv').textContent.trim(), l: c.querySelector('.gl').textContent.trim() } : null;
      });
      assert(g && g.l === '바로잡은 개념', '성장 카드 라벨이 「바로잡은 개념」 이 아니다: ' + JSON.stringify(g));
      assert(g.v === String(exp.length), '성장 카드의 바로잡은 개념 수가 2회에서 바로잡은 수(' + exp.length + ')가 아니다: ' + g.v);
      n = await journeyN();
      assert(n === exp.length && (await chipN()) === n, '두 회차 누적이 이번 회차 카드와 어긋난다: ' + n);
    });

    /* ── 근본 원인 진단 · 우연 기준선 ──
       deepDiagnose 는 뿌리 하나에 하류 오답 2개면 「토대 하나」 를 켠다. 그런데 회차 문항의
       개념 배치만으로도 이 정도 겹침은 흔해서, 무작위 오답 12개(통과선)에 81~97% 굵은 논제가
       떴다 — 학생이 실제로 그런지와 무관하게. 이제 같은 회차에서 무작위로 200번 뽑은 기준선
       (DX_CHANCE_Q 분위)을 넘을 때만 굵게 적는다.
       (a) 회차 파일에서 무작위 12개를 틀린 학생 → <b> 논제·수렴 캡션·사고 습관 글이 없고
           「단정하지 않습니다」 로 낮춰 적는다. 뿌리 막대(사실)는 남는다.
       (b) 뿌리 개념 + 그 하류 5개(ENGINE 의 pre 그래프로 고른다)를 틀린 학생 → 굵은 논제.
       둘 다 시드가 고정이라(학생키+회차) 새로고침·재실행에 같은 문장이 난다. 무작위 12개도
       고정 시드(1)로 섞어 뽑는다 — 1회차 문항 60개는 개념 32개라 12개를 뽑으면 하류 겹침의
       90% 분위가 8~9 이고, 이 뽑기의 관찰값은 5 라 어떤 시드로도 안 넘는다. */
    const ENG = (() => {
      const src = fs.readFileSync(path.join(ROOT, 'report.html'), 'utf8');
      const a = src.indexOf('const ENGINE='); assert(a > 0, 'ENGINE 을 못 찾았다');
      return new Function(src.slice(a, src.indexOf('\n', a)) + '\nreturn ENGINE;')();
    })();
    const dxSection = page => page.evaluate(() => {
      const r = document.querySelector('.dxroot'); if (!r) return null;
      const th = r.querySelector('.dxthesis');
      return { thesis: th ? th.textContent : '', bold: !!(th && th.querySelector('b')),
               cap: !!r.querySelector('.dxcap'), arc: !!r.querySelector('.dxarc'), bars: !!r.querySelector('.dxbars') };
    });

    await test('report · 근본 원인 진단 (a) 무작위 오답 12개는 굵은 논제를 내지 않는다', async page => {
      await mockReport(page);
      const rnd = (a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; })(1);
      const idx = I1.map((_, i) => i);
      for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = idx[i]; idx[i] = idx[j]; idx[j] = t; }
      const wrong = idx.slice(0, 12).sort((x, y) => x - y);
      cur = [mkRow('첫 응시', wrong)];                                   // 48/60 = 80점
      await openReport(page);
      const dx = await dxSection(page);
      assert(dx, '근본 원인 진단 절이 없다');
      assert(!dx.bold, '무작위 오답인데 굵은 논제가 섰다: ' + dx.thesis);
      assert(/단정하지 않습니다/.test(dx.thesis), '낮춘 문구가 아니다: ' + dx.thesis);
      assert(/\d+번 중 \d+번/.test(dx.thesis), '우연 기준선 횟수(200번 중 K번)가 없다: ' + dx.thesis);
      assert(!/흩어진 (부주의|약점)가 아닙니다|흩어진 약점이 아니라/.test(dx.thesis), '단정 문구가 남아 있다: ' + dx.thesis);
      assert(!dx.cap, '기준선을 못 넘었는데 수렴 캡션이 있다');
      assert(!dx.arc, '기준선을 못 넘었는데 사고 습관 고정 글이 있다');
      assert(dx.bars, '뿌리 막대(사실)는 남아야 한다');
      /* 같은 자료로 다시 열어도 같은 문장 — 시드가 고정이다 */
      await openReport(page);
      const dx2 = await dxSection(page);
      assert(dx2 && dx2.thesis === dx.thesis, '새로고침에 문장이 달라졌다:\n' + dx.thesis + '\n' + dx2.thesis);
    });

    await test('report · 근본 원인 진단 (b) 뿌리 하나 + 하류 5개는 굵은 논제를 낸다', async page => {
      await mockReport(page);
      /* ENGINE 의 pre 그래프를 뒤집어 하류(deps)를 만들고, 1회차 안에서 하류가 5개 이상 되는 뿌리를 고른다. */
      const deps = {}; Object.keys(ENG).forEach(id => { deps[id] = []; });
      Object.keys(ENG).forEach(id => (ENG[id].pre || []).forEach(p => { if (deps[p]) deps[p].push(id); }));
      const down = id => { const s = new Set(), st = (deps[id] || []).slice(); while (st.length) { const x = st.pop(); if (s.has(x)) continue; s.add(x); (deps[x] || []).forEach(y => st.push(y)); } return s; };
      const inR = {}; I1.forEach((it, i) => { if (it.c && inR[it.c] == null) inR[it.c] = i; });
      let best = null;
      Object.keys(inR).forEach(c => { if (!ENG[c]) return; const dn = [...down(c)].filter(x => inR[x] != null); if (dn.length >= 5 && (!best || dn.length > best.dn.length)) best = { c, dn }; });
      assert(best, '1회차 안에 하류 5개 이상인 뿌리가 없다');
      const wrong = [best.c].concat(best.dn.slice(0, 5)).map(c => inR[c]);
      cur = [mkRow('첫 응시', wrong)];                                   // 54/60 = 90점
      await openReport(page);
      const dx = await dxSection(page);
      assert(dx, '근본 원인 진단 절이 없다');
      assert(dx.bold && /토대 하나/.test(dx.thesis), '뿌리+하류 5개인데 굵은 「토대 하나」 논제가 없다: ' + dx.thesis);
      assert(dx.thesis.indexOf(I1[inR[best.c]].mis) >= 0, '굵은 논제가 고른 뿌리를 가리키지 않는다: ' + dx.thesis);
      assert(!/단정하지 않습니다/.test(dx.thesis), '기준선을 넘었는데 낮춘 문구가 붙었다: ' + dx.thesis);
      assert(dx.cap && dx.arc && dx.bars, '기준선을 넘었는데 수렴 캡션·사고 습관 글·막대가 다 있지 않다');
    });
  }

  /* ── 재재시까지 떨어진 학생도 그냥 «재시 필요» ──
     예전에는 앱이 재재시 뒤 «강의록 복습 · 선생님과 1:1» 로 보냈고, 미응시 현황도 그 학생을
     «선생님과 1:1» 로 따로 묶었다. 선생님이 재시를 통과할 때까지 계속 내기로 했다(2026-09-28) —
     그 학생의 다음 시도는 재시 3차(시트 라벨 재재재시)이고, 다른 재시 필요 학생과 같은 줄에 선다. */
  await test('pending · 재재시까지 실패한 학생도 «재시 필요» 에 · 1:1 묶음 없음', async page => {
    await page.goto(BASE + 'pending.html?demo'); await page.waitForTimeout(500);
    const heads = await page.$$eval('.sec-h', es => es.map(e => e.textContent));
    assert(!heads.some(h => /1:1/.test(h)), '1:1 묶음 머리가 남아 있다: ' + heads.join(' | '));
    assert(!(await page.$('.stat.one')), '1:1 통계 칸이 남아 있다');
    const where = await page.evaluate(() => {
      const out = {}; let cur = '';
      [].slice.call(document.querySelectorAll('.sec-h, .row')).forEach(el => {
        if (el.classList.contains('sec-h')) { cur = el.textContent; return; }
        if (/데모학생/.test(el.textContent)) out.sec = cur, out.need = (el.querySelector('.rneed') || {}).textContent;
      });
      return out;
    });
    assert(/재시 필요/.test(where.sec || ''), '재재시 실패 학생이 «재시 필요» 아래에 없다: ' + where.sec);
    assert(where.need === '재시 3차 미응시', '다음 시도가 «재시 3차 미응시» 로 안 적혔다: ' + where.need);
    const act = await page.$eval('.stat.act .n', e => e.textContent);
    assert(act === '5', '재시 필요 수가 active 전원(5)이 아니다: ' + act);
    const body = await page.evaluate(() => document.body.innerText);
    assert(!/선생님과 1:1/.test(body), '화면에 «선생님과 1:1» 이 남아 있다');
    await assertNoOverflow(page, 'pending-no1on1');
  });

  /* ── 재시 링크 재진입 ────────────────────────────────────────────────
     enterRetake 는 시트에서 **첫 응시 행만** 읽고 attemptNo=1 로 두었다. 재시에
     떨어진 학생이 성적표 링크로 다시 들어오면 같은 게이트·같은 재시 문제지가
     다시 나오고(buildRetake 는 난수를 안 쓴다), 저장은 이전 재시 행을 덮어썼다.
     서버가 바쁘면 빈 catch 가 rows=[] 로 만들어 «기록을 찾지 못했습니다» 가 떴다.

     여기서는 시트 응답을 꾸며 넣고 화면이 어디로 가는지 본다. 재시 문항의 서명
     (retakeCids·retakeKeys)은 앱과 같은 엔진으로 미리 계산한다 — 같은 입력이면
     같은 결과라는 것이 이 복원의 전제다. */
  {
    const CE = require(path.join(ROOT, 'chemengine.js'));
    const FORMS = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'forms_bank.json'), 'utf8'));
    const RD = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'round_ch2_03.json'), 'utf8'));
    const flip = a => (a === 'O' ? 'X' : 'O');
    const items = RD.jeongsi.items;
    const ans1 = items.map((it, i) => (i % 3 === 0 ? flip(it.a) : it.a));          // 20개 틀림 → 66.7 미달
    const g1 = CE.gradeAttempt(ans1, items, RD.scoring), dx1 = CE.diagnose(g1, FORMS);
    const seen = {}, ws = {};
    items.forEach(it => { seen[CE.norm(it.s)] = 1; });
    g1.perItem.forEach((p, i) => { if (!p.ok) ws[CE.norm(items[i].s)] = 1; });
    CE.buildGate(dx1.wrongConcepts, FORMS, seen);                                   // 앱과 같은 차례: 게이트가 seen 을 먼저 쓴다
    const rt2 = CE.buildRetake(2, RD.retakeC, dx1.wrongConcepts.map(w => w.c).filter(Boolean), FORMS, seen, ws, CE.lvlOn(RD.course, RD.round) ? items : false);   // 앱과 같이: 새 회차만 정시 lvl 기준으로 쉬운 문장부터
    const sig = its => ({ cids: its.map(x => x.c || '').join(','), keys: its.map(x => (String(x.a).toUpperCase() === 'O' ? 'O' : 'X')).join('') });
    const s2 = sig(rt2.items);
    const ans2 = rt2.items.map((x, i) => (i % 4 === 0 ? flip(x.a) : x.a));          // 15개 틀림 → 75 미달
    const g2 = CE.gradeAttempt(ans2, rt2.items, RD.scoring), dx2 = CE.diagnose(g2, FORMS);
    g2.perItem.forEach((p, i) => { if (!p.ok) ws[CE.norm(rt2.items[i].s)] = 1; });
    CE.buildGate(dx2.wrongConcepts, FORMS, seen);
    const rt3 = CE.buildRetake(3, RD.retakeC, dx2.wrongConcepts.map(w => w.c).filter(Boolean), FORMS, seen, ws, CE.lvlOn(RD.course, RD.round) ? items : false);   // 앱과 같이: 새 회차만 정시 lvl 기준으로 쉬운 문장부터
    const s3 = sig(rt3.items);
    const ans3 = rt3.items.map((x, i) => (i % 5 === 0 ? flip(x.a) : x.a));          // 12개 틀림 → 80 … 통과선이라 하나 더
    ans3[1] = flip(rt3.items[1].a);                                                  // 13개 틀림 → 78.3 미달
    const g3 = CE.gradeAttempt(ans3, rt3.items, RD.scoring);
    assert(!g1.pass && !g2.pass && !g3.pass, '픽스처가 셋 다 미달이어야 한다: ' + [g1.score, g2.score, g3.score]);
    const KEY = '가상중-검사', LINK = 'https://example.test/report.html?student=abc';
    const row = (attempt, a, g, extra) => Object.assign({ name: '검사', reportLink: LINK, date: '2026-09-0' + (1 + (attempt.match(/재/g) || []).length) + 'T01:00:00Z',
      score: g.score, pass: g.pass, studentKey: KEY, school: '가상중', year: '2', course: 'ch2', round: 3, attempt,
      wrongMis: [], wrongAxes: {}, isTest: false, units: [], axes: [], answers: a.join('') }, extra || {});
    const FIRST = row('첫 응시', ans1, g1);
    const RETAKE = row('재시', ans2, g2, { retakeCids: s2.cids, retakeKeys: s2.keys, retakeUnasked: '' });
    const RERETAKE = row('재재시', ans3, g3, { retakeCids: s3.cids, retakeKeys: s3.keys, retakeUnasked: '' });
    const URL = BASE + 'index.html?retake=abcdef0123456&c=ch2&r=3';
    const mockRows = (page, rowsFn) => page.route('**/script.google.com/**', route => {
      const u = route.request().url();
      if (u.includes('student=')) {
        const rows = rowsFn();
        if (rows === null) return route.abort();
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, student: KEY, rows, excluded: [], cumulative: null, rank: null, cohort: null }) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, updated: false, reportLink: LINK }) });
    });
    const waitView = (page, v) => page.waitForFunction(x => typeof S !== 'undefined' && S && S.view === x, v, { timeout: 20000 });

    /* (a) 첫 응시 실패 + 재시 실패 → 다음은 재재시. 재시 문항을 다시 만들어 대조가 맞으면 재시 답안을 채점해 게이트를 세운다. */
    await test('재시 링크 · 재시 실패 뒤 다시 들어오면 재재시 (문항 복원)', async page => {
      const logs = [];
      page.on('console', m => { if (m.type() === 'info') logs.push(m.text()); });
      await mockRows(page, () => [FIRST, RETAKE]);
      await page.goto(URL); await waitView(page, 'gate');
      const st = await page.evaluate(() => ({ no: S.attemptNo, att: S.attempts.map(a => a.attempt), score: S.graded.score, n: S.keyItems.length, seen: Object.keys(S.seen).length }));
      assert(st.no === 2, '다음 시도 번호가 2(재재시)가 아니다: ' + st.no);
      assert(st.att.join(',') === '첫 응시,재시', '시도가 복원되지 않았다: ' + st.att);
      assert(st.score === g2.score, '게이트가 재시 기준이 아니다(점수 ' + st.score + ' ≠ ' + g2.score + ')');
      assert(st.n === 60, '재시 문항 60개가 복원되지 않았다: ' + st.n);
      assert(st.seen > 60, 'seen 이 정시 문항에 머물러 있다: ' + st.seen);
      assert(logs.some(t => /복원 첫 응시·재시/.test(t)), '무엇을 복원했는지 console.info 가 없다: ' + logs.join(' | '));
      const txt = await page.evaluate(() => document.body.innerText);
      assert(/강의록 확인/.test(txt) && !/강의록 복습/.test(txt), '재시 실패인데 복습 모드다');
      /* 게이트를 다 풀면 단추가 «재재시 시작» 이어야 한다 — «재시 시작» 이면 재방송이다. */
      await page.evaluate(() => { S.gate.gates.forEach(g => { g._unlocked = true; }); render(); });
      const btn = await page.$$eval('.btnrow button', bs => bs.map(b => b.textContent));
      assert(btn.some(t => /재재시 시작/.test(t)), '단추가 재재시가 아니다: ' + btn.join(' / '));
      assert(!btn.some(t => /^재시 시작$/.test(t)), '재시 재방송 단추가 있다');
    });

    /* (a′) 옛 행(retakeCids 없음)·대조 불일치면 문항은 못 되살리지만, 다음은 그래도 재재시다. */
    await test('재시 링크 · 옛 재시 행(문항 칸 없음)도 다음은 재재시', async page => {
      const logs = [];
      page.on('console', m => { if (m.type() === 'info') logs.push(m.text()); });
      const OLD = Object.assign({}, RETAKE); delete OLD.retakeCids; delete OLD.retakeKeys; delete OLD.retakeUnasked;
      await mockRows(page, () => [FIRST, OLD]);
      await page.goto(URL); await waitView(page, 'gate');
      const st = await page.evaluate(() => ({ no: S.attemptNo, att: S.attempts.map(a => a.attempt), score: S.graded.score, seen: Object.keys(S.seen).length }));
      assert(st.no === 2, '다음 시도 번호가 2 가 아니다: ' + st.no);
      assert(st.att.join(',') === '첫 응시,재시', '시도가 복원되지 않았다: ' + st.att);
      assert(st.score === g1.score, '옛 행인데 게이트가 정시 기준이 아니다');
      assert(logs.some(t => /못 함 재시\(옛 행/.test(t)), '못 되살린 것을 console.info 에 안 적었다: ' + logs.join(' | '));
      assert(logs.some(t => /재시 문장 미확보/.test(t)), '재시 문장을 못 확보했다고 console.info 에 안 적었다: ' + logs.join(' | '));
      /* 문항은 못 되살려도, 같은 엔진이면 같은 문항이라 다시 만든 재시 문장은 seen 에 들어가야 한다 —
         안 그러면 재재시가 틀린 개념 자리에 그 재시 문장을 글자까지 그대로 다시 낸다. */
      const sig2 = rt2.items.map(x => x.s);
      const chk = await page.evaluate(sig => {
        const N = ChemEngine.norm, inRt = {}; sig.forEach(x => { inRt[N(x)] = 1; });
        const allSeen = sig.every(x => !!S.seen[N(x)]);
        const seenBefore = Object.assign({}, S.seen);
        S.gate.gates.forEach(g => { g._unlocked = true; }); startRetake();
        const usedNow = {}; S.keyItems.forEach(x => { usedNow[N(x.s)] = 1; });
        /* 재시 문장이 다시 나온 자리는, 그 개념에 아직 안 본 form 이 남아 있었으면 안 된다(form 소진일 때만 허용) */
        const bad = S.keyItems.filter(x => inRt[N(x.s)] && FORMS[x.c] && (FORMS[x.c].forms || []).some(fm => !seenBefore[N(fm.s)] && !S.wrongStmts[N(fm.s)] && !usedNow[N(fm.s)]));
        const same = S.keyItems.filter(x => inRt[N(x.s)]).length;
        return { allSeen, bad: bad.map(x => x.c), same, no: S.attemptNo, view: S.view, txt: document.body.innerText };
      }, sig2);
      assert(chk.allSeen, '다시 만든 재시 문장이 seen 에 없다');
      assert(chk.no === 3 && chk.view === 'retake', '재재시 화면이 아니다: ' + JSON.stringify([chk.no, chk.view]));
      assert(chk.bad.length === 0, 'form 이 남았는데 재시 문장을 그대로 다시 낸 자리: ' + chk.bad.join(','));
      assert(chk.same < sig2.length / 4, '재재시가 재시 문장을 ' + chk.same + '/' + sig2.length + ' 그대로 다시 낸다');
      assert(/일부는 겹칠 수 있습니다/.test(chk.txt) && !/다른 문장으로 나옵니다/.test(chk.txt), '재시 문항을 못 확보했는데 «다른 문장으로 나옵니다» 를 약속한다');
      /* 같은 기기로 다시 들어오면 이제 «풀던 재시 · 이어서 풀기» 를 먼저 묻는다(점검 dt-student-2) — 여기서는 기기 기록 없이 들어온 판을 본다. */
      await page.evaluate(() => { S.view = 'done'; localStorage.clear(); });   // pagehide 가 재시 화면을 다시 적지 않게 화면부터 떠난다
      await mockRows(page, () => [FIRST, OLD]);
      await page.goto(URL); await waitView(page, 'gate');
      await page.evaluate(() => { S.gate.gates.forEach(g => { g._unlocked = true; }); render(); });
      const btn = await page.$$eval('.btnrow button', bs => bs.map(b => b.textContent));
      assert(btn.some(t => /재재시 시작/.test(t)), '단추가 재재시가 아니다: ' + btn.join(' / '));
      /* 대조 불일치도 같은 길 */
      const BAD = Object.assign({}, RETAKE, { retakeKeys: RETAKE.retakeKeys.split('').reverse().join('') });
      await mockRows(page, () => [FIRST, BAD]);
      await page.goto(URL); await waitView(page, 'gate');
      const st2 = await page.evaluate(() => ({ no: S.attemptNo, score: S.graded.score }));
      assert(st2.no === 2 && st2.score === g1.score, '대조 불일치인데 재시 기준으로 세웠다: ' + JSON.stringify(st2));
    });

    /* (b) 재재시까지 실패 → 다음은 재시 3차(시트 라벨 재재재시). 재시는 통과할 때까지 끝이 없다(선생님 결정
       2026-09-28) — 예전에는 여기서 «강의록 복습 · 선생님과 1:1» 로 끝냈다. 저장되는 라벨까지 본다. */
    const mockRowsPost = (page, rowsFn, posted) => page.route('**/script.google.com/**', route => {
      const req = route.request();
      if (req.method() === 'POST') { try { posted.push(JSON.parse(req.postData() || '{}')); } catch (e) {} return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, updated: false, reportLink: LINK }) }); }
      /* 저장 뒤 확인 조회(peek=1)는 방금 보낸 행을 돌려준다 — 진짜 시트처럼. 안 그러면 «저장 확인 안 됨» 으로 자동 재전송이 돈다. */
      if (req.url().includes('student=')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, student: KEY, rows: rowsFn().concat(req.url().includes('peek=1') ? posted : []), excluded: [], cumulative: null, rank: null, cohort: null }) });
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
    });
    const waitPosts = (page, posted, n) => (async () => { for (let i = 0; i < 100 && posted.length < n; i++) await page.waitForTimeout(100); })();
    await test('재시 링크 · 재재시 실패 뒤 다시 들어오면 재시 3차 (재재재시로 저장)', async page => {
      const posted = [];
      await mockRowsPost(page, () => [FIRST, RETAKE, RERETAKE], posted);
      await page.goto(URL); await waitView(page, 'gate');
      const st = await page.evaluate(() => ({ no: S.attemptNo, att: S.attempts.map(a => a.attempt), score: S.graded.score }));
      assert(st.no === 3, '시도 번호가 3 이 아니다: ' + st.no);
      assert(st.att.join(',') === '첫 응시,재시,재재시', '시도가 복원되지 않았다: ' + st.att);
      assert(st.score === g3.score, '게이트가 재재시 기준이 아니다: ' + st.score + ' ≠ ' + g3.score);
      const txt = await page.evaluate(() => document.body.innerText);
      assert(/강의록 확인/.test(txt) && !/강의록 복습/.test(txt), '재재시 실패인데 게이트가 아니라 복습 모드다');
      assert(!/1:1/.test(txt), '«선생님과 1:1» 안내가 남아 있다');
      await page.evaluate(() => { S.gate.gates.forEach(g => { g._unlocked = true; }); render(); });
      const btn = await page.$$eval('.btnrow button', bs => bs.map(b => b.textContent));
      assert(btn.some(t => /재시 3차 시작/.test(t)), '단추가 «재시 3차 시작» 이 아니다: ' + btn.join(' / '));
      assert(!btn.some(t => /복습 마치기/.test(t)), '복습 마치기 단추가 남아 있다');
      const rt = await page.evaluate(() => {
        startRetake();
        const N = ChemEngine.norm;
        return { no: S.attemptNo, view: S.view, n: S.keyItems.length, head: document.body.innerText,
                 bad: S.keyItems.filter(x => S.wrongStmts[N(x.s)] && !x.reusedWrong).length };
      });
      assert(rt.no === 4 && rt.view === 'retake', '재시 3차 화면이 아니다: ' + JSON.stringify([rt.no, rt.view]));
      assert(rt.n === 60, '재시 3차 문항이 60개가 아니다: ' + rt.n);
      assert(/재시 3차/.test(rt.head) && !/재재재시/.test(rt.head), '화면이 «재시 3차» 로 부르지 않는다');
      assert(rt.bad === 0, '틀렸던 문장을 표시 없이 다시 냈다: ' + rt.bad);
      await page.evaluate(() => { S.answers = S.keyItems.map(x => x.a); render(); });
      await page.evaluate(() => doGrade());
      await waitPosts(page, posted, 1);
      const last = posted[posted.length - 1] || {};
      assert(last.attempt === '재재재시', '저장 라벨이 재재재시가 아니다: ' + last.attempt);
      assert(last.retakeCids && last.retakeKeys, '재시 3차 행에 문항 서명이 없다');
      const done = await page.evaluate(() => ({ att: S.attempts.map(a => a.attempt).join(','), txt: document.body.innerText }));
      assert(done.att === '첫 응시,재시,재재시,재재재시', '시도 기록이 이상하다: ' + done.att);
      assert(/재시 3차/.test(done.txt), '성적 화면이 «재시 3차» 로 부르지 않는다');
      await assertNoOverflow(page, 'retake-3rd');
    });

    /* (b′) 앱 안 흐름 — 재시에서 이어 재재시를 보고 또 떨어져도 게이트를 거쳐 재시 3차, 또 떨어지면 재시 4차.
       재시 판(retakeC)은 셋뿐이라 재시 4차는 첫 판으로 돌아간다 — 그래도 문항 60개가 나온다. */
    await test('앱 안 흐름 · 재재시에 떨어져도 게이트 → 재시 3차 → 재시 4차', async page => {
      const posted = [];
      await mockRowsPost(page, () => [FIRST, RETAKE], posted);
      await page.goto(URL); await waitView(page, 'gate');
      const flip = a => (a === 'O' ? 'X' : 'O');
      const failOnce = async (expectNo, expectLabel) => {
        const r = await page.evaluate(() => { S.gate.gates.forEach(g => { g._unlocked = true; }); startRetake(); return { no: S.attemptNo, view: S.view, n: S.keyItems.length }; });
        assert(r.no === expectNo && r.view === 'retake' && r.n === 60, '재시 화면이 아니다: ' + JSON.stringify(r));
        const before = posted.length;
        await page.evaluate(() => { S.answers = S.keyItems.map((x, i) => (i % 3 === 0 ? (x.a === 'O' ? 'X' : 'O') : x.a)); render(); });
        await page.evaluate(() => doGrade());
        await waitPosts(page, posted, before + 1);
        const p = posted[posted.length - 1] || {};
        assert(p.attempt === expectLabel && p.pass === false, '저장 라벨·결과가 이상하다: ' + JSON.stringify([p.attempt, p.pass]));
        await page.evaluate(() => afterReport()); await waitView(page, 'gate');
        const txt = await page.evaluate(() => document.body.innerText);
        assert(!/1:1/.test(txt) && !/강의록 복습/.test(txt), expectLabel + ' 실패 뒤 복습 모드·1:1 로 끝났다');
      };
      await failOnce(3, '재재시');
      await page.evaluate(() => { S.gate.gates.forEach(g => { g._unlocked = true; }); render(); });
      let btn = await page.$$eval('.btnrow button', bs => bs.map(b => b.textContent));
      assert(btn.some(t => /재시 3차 시작/.test(t)), '재재시 실패 뒤 단추가 «재시 3차 시작» 이 아니다: ' + btn.join(' / '));
      await failOnce(4, '재재재시');
      await page.evaluate(() => { S.gate.gates.forEach(g => { g._unlocked = true; }); render(); });
      btn = await page.$$eval('.btnrow button', bs => bs.map(b => b.textContent));
      assert(btn.some(t => /재시 4차 시작/.test(t)), '재시 3차 실패 뒤 단추가 «재시 4차 시작» 이 아니다: ' + btn.join(' / '));
      const r5 = await page.evaluate(() => { startRetake(); return { no: S.attemptNo, n: S.keyItems.length, head: document.body.innerText }; });
      assert(r5.no === 5 && r5.n === 60 && /재시 4차/.test(r5.head), '재시 4차가 안 나온다: ' + JSON.stringify([r5.no, r5.n]));
    });

    /* (c) 서버가 바쁘면 «기록이 없다» 가 아니라 «못 물어봤다» 고 하고, 다시 시도할 자리를 준다 */
    await test('재시 링크 · 서버가 바쁘면 다시 시도할 자리를 준다', async page => {
      let dead = true, asked = 0;
      await mockRows(page, () => { asked++; return dead ? null : [FIRST]; });
      await page.goto(URL); await waitView(page, 'retakebusy');
      const txt = await page.evaluate(() => document.body.innerText);
      assert(/서버나 네트워크 사정으로/.test(txt), '서버·네트워크 탓에 못 불러왔다는 말이 없다');
      assert(!/서버가 바빠/.test(txt), '원인을 «서버가 바쁘다» 로 단정한다(학생 기기가 오프라인이어도 같은 화면이다)');
      assert(!/기록을 찾지 못했습니다/.test(txt), '못 물어봤는데 «기록이 없다» 고 한다');
      const btn = await page.$$eval('button', bs => bs.map(b => b.textContent));
      assert(btn.some(t => /다시 시도/.test(t)), '다시 시도 단추가 없다: ' + btn.join(' / '));
      const before = asked; dead = false;
      await page.click('.btnrow button'); await waitView(page, 'gate');
      assert(asked > before, '다시 눌러도 안 물어본다');
      const st = await page.evaluate(() => ({ no: S.attemptNo, att: S.attempts.length }));
      assert(st.no === 1 && st.att === 1, '재시 행이 없으면 예전과 같아야 한다: ' + JSON.stringify(st));
      await assertNoOverflow(page, 'retake-busy');
    });

    /* (c′) 기록이 정말 없을 때만 «찾지 못했습니다» */
    await test('재시 링크 · 기록이 정말 없으면 찾지 못했다고 한다', async page => {
      await mockRows(page, () => []);
      await page.goto(URL); await waitView(page, 'retakefail');
      const txt = await page.evaluate(() => document.body.innerText);
      assert(/기록을 찾지 못했습니다/.test(txt), '기록이 없다는 말이 없다');
      assert(!/서버나 네트워크/.test(txt), '기록이 없는데 서버 탓을 한다');
    });

    /* (d) 통과한 재시 행이 있으면 «이미 통과» — 서버도 저장을 거부한다 */
    await test('재시 링크 · 이미 통과한 회차는 재시를 내지 않는다', async page => {
      const PASSED = Object.assign({}, RETAKE, { score: 90, pass: true });
      await mockRows(page, () => [FIRST, PASSED]);
      await page.goto(URL); await waitView(page, 'retakepassed');
      const txt = await page.evaluate(() => document.body.innerText);
      assert(/이미 통과한 회차/.test(txt), '이미 통과했다는 말이 없다');
      /* 점수 표기는 성적표와 같은 자 — 소수 한 자리, .0 이면 정수(2026-12-10 · 예전엔 90.00) */
      assert(/\b90점 통과/.test(txt.replace(/\s+/g, ' ').replace(/90\s*점/, '90점')) && !/90\.00/.test(txt), '통과 점수가 성적표와 같은 꼴(90)로 안 적혔다');
      const href = await page.$eval('a[href*="report.html"]', a => a.getAttribute('href'));
      assert(href === LINK, '성적표로 돌아가는 링크가 시트의 링크가 아니다: ' + href);
      assert(!(await page.$('.gate')), '통과했는데 게이트를 세웠다');
      await assertNoOverflow(page, 'retake-passed');
    });

    /* (e) 서버가 저장을 거부하면(attempt_regress) 조용히 «저장됨» 으로 넘기지 않고, 무한 재시도도 안 한다 */
    await test('저장 거부(attempt_regress)를 화면에 알리고 재시도하지 않는다', async page => {
      let posts = 0;
      await page.route('**/script.google.com/**', route => {
        if (route.request().method() === 'POST') { posts++; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'attempt_regress', msg: '이미 더 나중 시도가 저장돼 있어 이 시도는 저장하지 않았습니다.' }) }); }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, rows: [] }) });
      });
      await page.goto(BASE + 'index.html?test=1'); await page.waitForTimeout(900);
      await page.click('.rchip');
      await page.waitForFunction(() => typeof S !== 'undefined' && S.round && S.round.jeongsi, null, { timeout: 8000 });
      await page.fill('#f_name', '회귀테스트'); await page.fill('#f_school', '테스트중');
      await page.click('.btnrow button:last-child'); await page.waitForTimeout(400);
      await page.click('.btnrow button:last-child'); await page.waitForTimeout(300);
      await page.evaluate(() => { S.answers = S.answers.map(() => 'O'); render(); });
      await page.evaluate(() => doGrade());
      await page.waitForFunction(() => typeof SAVE_STATE !== 'undefined' && SAVE_STATE && SAVE_STATE !== 'saving', null, { timeout: 10000 });
      await page.waitForTimeout(1500);
      const line = await page.$eval('#saveStatusLine', e => e.textContent);
      assert(/저장되지 않았습니다/.test(line) && /더 나중 시도/.test(line), '거부를 화면에 안 알린다: ' + line);
      assert(!/저장됨/.test(line), '거부됐는데 «저장됨» 이라고 한다');
      assert(!(await page.$('#saveStatusLine button')), '재시도해도 같은 답인데 재시도 단추가 있다');
      assert(posts === 1, '저장을 ' + posts + '번 보냈다(무한 재시도?)');
    }, { adminGate: true });

    /* (e′) 그 밖의 ok:false(doPost 의 catch — 시트 잠금 같은 일과성 예외)는 거부가 아니라 실패다:
       재시도 단추가 남고, 날것의 예외 문자열은 학생 화면에 안 실린다. */
    await test('서버 예외(ok:false·기타)는 «저장 실패 · 재시도» 로 두고 날것 오류는 안 보인다', async page => {
      let posts = 0;
      await page.route('**/script.google.com/**', route => {
        if (route.request().method() === 'POST') { posts++; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Exception: Lock timeout: another process was holding the lock' }) }); }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, rows: [] }) });
      });
      await page.goto(BASE + 'index.html?test=1'); await page.waitForTimeout(900);
      await page.click('.rchip');
      await page.waitForFunction(() => typeof S !== 'undefined' && S.round && S.round.jeongsi, null, { timeout: 8000 });
      await page.fill('#f_name', '회귀테스트'); await page.fill('#f_school', '테스트중');
      await page.click('.btnrow button:last-child'); await page.waitForTimeout(400);
      await page.click('.btnrow button:last-child'); await page.waitForTimeout(300);
      await page.evaluate(() => { S.answers = S.answers.map(() => 'O'); render(); });
      await page.evaluate(() => doGrade());
      await page.waitForFunction(() => typeof SAVE_STATE !== 'undefined' && SAVE_STATE && SAVE_STATE !== 'saving', null, { timeout: 10000 });
      await page.waitForTimeout(1500);
      const line = await page.$eval('#saveStatusLine', e => e.textContent);
      assert(/저장 실패/.test(line) && /재시도/.test(line), '일과성 서버 오류를 실패로 안 알린다: ' + line);
      assert(!/저장됨/.test(line), '서버 오류인데 «저장됨» 이라고 한다');
      assert(!/Lock timeout|Exception/.test(line), '날것의 예외 문자열이 학생 화면에 실린다: ' + line);
      assert(await page.$('#saveStatusLine button'), '다시 보내면 될 수 있는데 재시도 단추가 없다');
      assert(posts === 1, '저장을 ' + posts + '번 보냈다(자동 재시도?)');
      await page.click('#saveStatusLine button');
      await page.waitForFunction(n => typeof SAVE_STATE !== 'undefined' && SAVE_STATE && SAVE_STATE !== 'saving', null, { timeout: 10000 });
      await page.waitForTimeout(600);
      assert(posts === 2, '손으로 재시도해도 안 보낸다: ' + posts);
    }, { adminGate: true });

    /* (e″) 재시 입력 페이지(retake_entry.html)도 같은 판단이다. 서버가 attempt_regress 로 거부하면 서버의 말을
       statusline 에 그대로 싣고 거기서 멈춘다 — «저장 확인» GET 으로 흘러가 «저장 확인 실패 · 네트워크·배포를 확인»
       이라고 엉뚱한 곳을 가리키지 않는다. 학생·회차 자료는 위 픽스처(FIRST)를 그대로 쓴다. */
    await test('재시 입력 · 저장 거부(attempt_regress)는 서버의 말을 싣고 확인 GET 을 안 보낸다', async page => {
      let posts = 0, getsAfterPost = 0;
      await page.route('**/script.google.com/**', route => {
        const u = route.request().url();
        if (route.request().method() === 'POST') { posts++; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'attempt_regress', msg: '이미 더 나중 시도가 저장돼 있어 이 시도는 저장하지 않았습니다.' }) }); }
        if (u.includes('student=')) { if (posts) getsAfterPost++; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, student: KEY, rows: [FIRST], excluded: [], cumulative: null, rank: null, cohort: null }) }); }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, classes: [] }) });
      });
      await page.goto(BASE + 'retake_entry.html');
      await page.waitForFunction(() => document.querySelectorAll('#rd option').length > 0, null, { timeout: 10000 });
      await page.selectOption('#rd', 'ch2|3'); await page.selectOption('#att', '2');
      await page.evaluate(() => manualStudent());
      await page.fill('#mNm', FIRST.name); await page.fill('#mSc', FIRST.school);
      await page.evaluate(() => loadForManual());
      await page.waitForFunction(() => typeof ITEMS !== 'undefined' && ITEMS && ITEMS.length > 0, null, { timeout: 15000 });
      const n = await page.evaluate(() => { OX = KEYARR.slice(); renderGrid(); refreshBar(); return ITEMS.length; });
      assert(n > 0, '재시 문항이 만들어지지 않았다');
      await page.evaluate(() => gradeAndSave());
      await page.waitForFunction(() => typeof SAVING !== 'undefined' && !SAVING && !/저장 중/.test(document.getElementById('statusline').textContent) && document.getElementById('statusline').textContent.trim() !== '', null, { timeout: 15000 });
      await page.waitForTimeout(600);
      const line = await page.$eval('#statusline', e => e.textContent);
      assert(/시트에 저장되지 않았습니다/.test(line) && /더 나중 시도/.test(line), '거부를 서버의 말로 안 알린다: ' + line);
      assert(!/저장 확인 실패|네트워크·배포/.test(line), '거부를 네트워크·배포 탓으로 돌린다: ' + line);
      assert(!/시트 저장 확인/.test(line), '거부됐는데 «저장 확인» 이라고 한다: ' + line);
      assert(posts === 1, '저장을 ' + posts + '번 보냈다');
      assert(getsAfterPost === 0, '거부 뒤에 확인 GET 을 ' + getsAfterPost + '번 보냈다');
      assert((await page.$$eval('#loglist .logrow', r => r.length)) === 0, '거부됐는데 저장 기록 줄이 생겼다');
      assert(!(await page.$eval('#saveBtn', b => b.disabled)), '거부 뒤 단추가 잠겨 다시 저장할 수 없다');
    }, { adminGate: true });

    /* (f) 게이트 단계 이름: 폴백 확인 문제(옳은 문장 O · 틀린 문장 원래 정답)는 «개념 확인 / 적용» 이 아니다 */
    await test('게이트 · 폴백 확인 문제에는 «개념 확인 / 적용» 단계 이름을 안 붙인다', async page => {
      await mockRows(page, () => [FIRST]);
      await page.goto(URL); await waitView(page, 'gate');
      const r = await page.evaluate(() => {
        const g = S.gate.gates[0]; const out = {};
        const lab = () => document.querySelector('.gate .cqstage').textContent.trim();
        g._unlocked = false; g._wrong = false;
        g.checks = [{ s: '옳은 문장', a: 'O', f: '옳은 문장', w: '', fallback: true }, { s: '학생이 틀린 문장', a: 'X', f: '옳은 문장', w: '', fallback: true }]; g.check = g.checks[0];
        g._stage = 0; render(); out.f0 = lab(); g._stage = 1; render(); out.f1 = lab();
        g.checks = [{ s: '새 form 하나', a: 'O', f: '', w: '' }, { s: '새 form 둘', a: 'X', f: '', w: '' }]; g.check = g.checks[0];
        g._stage = 0; render(); out.n0 = lab(); g._stage = 1; render(); out.n1 = lab();
        g.checks = [{ s: '새 form 하나', a: 'O', f: '', w: '' }, { s: '학생이 틀린 문장', a: 'X', f: '', w: '', fallback: true }]; g.check = g.checks[0];
        g._stage = 1; render(); out.m1 = lab();
        g.checks = [{ s: '학생이 틀린 문장', a: 'X', f: '', w: '', fallback: true }]; g.check = g.checks[0]; g._stage = 0; render(); out.one = lab();
        out.lede = document.querySelector('.card .lede').textContent;
        return out;
      });
      assert(r.f0 === '1단계 · 확인' && r.f1 === '2단계 · 확인', '폴백 둘의 단계 이름: ' + JSON.stringify([r.f0, r.f1]));
      assert(r.n0 === '1단계 · 개념 확인' && r.n1 === '2단계 · 적용', 'form 확인 문제의 단계 이름(기존): ' + JSON.stringify([r.n0, r.n1]));
      assert(r.m1 === '2단계 · 확인', 'form + 폴백 섞인 게이트의 2단계: ' + r.m1);
      assert(r.one === '확인', '확인 문제 하나짜리: ' + r.one);
      assert(!/개념 → 적용/.test(r.lede) && /1~2문제/.test(r.lede), '게이트 안내가 폴백에도 «개념 → 적용» 을 약속한다: ' + r.lede);
    });
  }

  /* ── 회차 상세·구간 재계산의 대표 시도 ────────────────────────────
     운영 성적표의 누적(A)은 서버(apps-script.gs cumulative_)가 계산해 보낸다 — 회차의 대표
     점수(finalScore)는 «처음 통과한 시도, 없으면 마지막». 그런데 학부모가 회차 카드를 눌러 여는
     「N회 시점 상세」(renderRoundEmbed)와 구간 종합(?seg=)은 **브라우저 안 엔진 사본**으로 다시
     센다. 2026-09-11 까지 그 사본은 «마지막 시도» 였다 — 재시로 통과한 뒤 또 본 행이 있으면 같은
     학생이 같은 화면에서 두 숫자를 받았다. 이제 사본은 chemengine.js 그대로다(tools/engine_sync.py).
     여기서는 화면이 실제로 그 규칙으로 그리는지 본다. */
  await test('report · 회차 상세·구간 재계산의 finalScore 가 서버 규칙(처음 통과한 시도)과 같다', async page => {
    const CE = require(path.join(ROOT, 'chemengine.js'));
    const K = '가상중-검사';
    const R = (round, attempt, score, pass, date) => ({ studentKey: K, name: '검사', school: '가상중', year: '2026', course: 'ch1',
      round, attempt, score, pass, date, wrongMis: [], wrongAxes: {}, units: [], axes: [] });
    const rows = [
      R(1, '첫 응시', 70, false, '2026-08-01'),
      R(1, '재시', 85, true, '2026-08-02'),      // 처음 통과한 시도 → 대표
      R(1, '재재시', 60, false, '2026-08-03'),   // 통과한 뒤 또 본 행 — 마지막 시도 규칙이면 이것이 뜬다
      R(2, '첫 응시', 90, true, '2026-08-08'),
    ];
    const A = CE.cumulative(rows)[K];                               // 서버와 같은 규칙(repr)
    assert(A.trend[0].finalScore === 85 && A.trend[0].finalAttempt === '재시', '기준이 서버 규칙이 아니다: ' + JSON.stringify(A.trend[0]));
    const want = A.trend.map(t => [t.round, t.finalScore, t.finalAttempt]);
    await page.route('**/macros/s/**', route => route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, student: 'x', rows: rows, excluded: [], cumulative: A, rank: null, cohort: null }) }));
    await page.goto(BASE + 'report.html?student=x');
    await page.waitForSelector('.rcard', { timeout: 20000 });
    /* (1) 화면 안 엔진 사본이 같은 답을 낸다 */
    const got = await page.evaluate(([rows, K]) => ChemEngine.cumulative(rows)[K].trend.map(t => [t.round, t.finalScore, t.finalAttempt]), [rows, K]);
    assert(JSON.stringify(got) === JSON.stringify(want), '화면 안 엔진 사본의 대표 시도가 서버와 다르다: ' + JSON.stringify(got) + ' vs ' + JSON.stringify(want));
    /* (2) 「1회 시점 상세」 — 1회까지의 기록으로 다시 그린 점수 추이의 최종 점수가 85 (60 아님) */
    await page.evaluate(() => showRoundDetail('ch1', 1));
    await page.waitForSelector('.round-embed svg', { timeout: 20000 });
    const finals = await page.evaluate(() => {
      const card = [].slice.call(document.querySelectorAll('.round-embed .card')).filter(c => /점수 추이/.test((c.querySelector('h2') || {}).textContent || ''))[0];
      return card ? [].slice.call(card.querySelectorAll('svg text[font-weight="700"]')).map(e => e.textContent.trim()) : null;
    });
    assert(finals && finals.indexOf('85') >= 0 && finals.indexOf('60') < 0, '회차 상세의 최종 점수가 서버 규칙과 다르다: ' + JSON.stringify(finals));
    /* (3) 구간 종합(1~2회) — 「재시까지 반영 평균」 = (85 + 90) / 2. 마지막 시도 규칙이면 (60 + 90) / 2 */
    await page.goto(BASE + 'report.html?student=x&seg=1-2&c=ch1');
    await page.waitForSelector('.segstat', { timeout: 20000 });
    const avg = await page.evaluate(() => {
      const el = [].slice.call(document.querySelectorAll('.segstat')).filter(e => /재시까지 반영 평균/.test(e.textContent))[0];
      return el ? el.querySelector('b').textContent.trim() : null;
    });
    /* 화면 점수 표기(pt)는 소수 한 자리 · .0 이면 정수(2026-12-10) */
    const wantAvg = (v => { const r = Math.round(v * 10) / 10; return Math.round(r) === r ? String(r) : r.toFixed(1); })(want.reduce((s, t) => s + t[1], 0) / want.length);
    assert(avg === wantAvg, '구간 재계산의 재시까지 반영 평균이 서버 규칙과 다르다: ' + avg + ' (기대 ' + wantAvg + ')');
  });

  /* ── 일반화학 오답노트(2026-12-22) ─────────────────────────────────
     다섯 과목 가운데 일반화학에만 회차별 오답노트가 없었다 — 성적표의 「이 구간 자료」는 «해설·문제지·오답노트입니다» 라고
     적으면서 일반화학 학생에게는 해설과 문제지만 걸었다. 여기서는 목록(materials.json)을 흉내 내지 않고 저장소의 것 그대로 본다. */
  await test('gc · 오답노트: 자료 목록 10회에 다 걸리고 성적표 «이 회차 · 이 구간 자료» 가 회차마다 그 권을 건다', async page => {
    const MAT = JSON.parse(fs.readFileSync(path.join(ROOT, 'materials.json'), 'utf8'));
    const mc = MAT.courses.filter(c => c.key === 'gc')[0];
    const book = r => 'truthbooks/chemgc_round' + String(r).padStart(2, '0') + '_truthbook_bw.pdf';
    assert(mc && mc.rounds.length === 10 && mc.rounds.every(r => r.files.munje && r.files.haeseol && r.files.omr && r.files.truthbook), '자료 목록에 gc 문제지·해설지·OMR·오답노트가 다 안 걸렸다');
    mc.rounds.forEach(r => assert(r.files.truthbook.pdf === book(r.round) && fs.existsSync(path.join(ROOT, book(r.round))), r.round + '회 오답노트 파일이 없다: ' + r.files.truthbook.pdf));
    const CE = require(path.join(ROOT, 'chemengine.js'));
    const K = '가상중-테스트갑';
    /* 1·2·4회만 본 학생 — 안 본 3회의 자료는 안 걸려야 한다 */
    const rows = [1, 2, 4].map(round => {
      const items = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'round_gc_' + String(round).padStart(2, '0') + '.json'), 'utf8')).jeongsi.items;
      const wrong = i => i % 10 === 3;
      return { studentKey: K, name: '테스트갑', school: '가상중', year: '2026', course: 'gc', round, attempt: '첫 응시', score: 90, pass: true, date: '2026-09-0' + round,
        answers: items.map((it, i) => (wrong(i) ? (it.a === 'O' ? 'X' : 'O') : it.a)).join(''), wrongMis: items.filter((it, i) => wrong(i)).map(it => it.mis), wrongAxes: {}, units: [], axes: [] };
    });
    await page.route('**/macros/s/**', route => route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, student: 'x', rows, excluded: [], cumulative: CE.cumulative(rows)[K], rank: null, cohort: null }) }));
    await page.goto(BASE + 'report.html?student=x&c=gc');
    await page.waitForSelector('.matlink', { timeout: 20000 });
    const one = await page.evaluate(() => [].map.call(document.querySelectorAll('.matlink'), e => [e.textContent, e.getAttribute('href')]));
    assert(one.some(x => x[0] === '오답노트 (PDF)' && x[1] === book(4)), '「이 회차 자료」에 4회 오답노트가 없다: ' + JSON.stringify(one));
    await page.goto(BASE + 'report.html?student=x&c=gc&seg=1-4');
    await page.waitForSelector('.segmat', { timeout: 20000 });
    const seg = await page.evaluate(() => [].map.call(document.querySelectorAll('.segmat'), e => [e.querySelector('b').textContent,
      ([].slice.call(e.querySelectorAll('a')).filter(a => a.textContent === '오답노트')[0] || { getAttribute: () => null }).getAttribute('href')]));
    assert(JSON.stringify(seg) === JSON.stringify([1, 2, 4].map(r => [r + '회', book(r)])), '「이 구간 자료」의 오답노트가 어긋난다: ' + JSON.stringify(seg));
    const st = await page.evaluate(async u => { const r = await fetch(u); return [r.status, (await r.arrayBuffer()).byteLength]; }, book(4));
    assert(st[0] === 200 && st[1] > 100000, '걸린 주소에서 PDF 가 안 열린다: ' + JSON.stringify(st));
    await assertNoOverflow(page, 'gc-segmats');
  });

  /* ── 선생님 결정 2026-09-28 · 성적표 첫 화면·이번 주 목표·근본 원인·오개념 뱃지·심화 카드 ──
     화학Ⅰ 1~3회 회차 파일로 기록을 지어 서버 응답을 흉내 낸다. 학생 이름은 가짜다. */
  {
    const CE = require(path.join(ROOT, 'chemengine.js'));
    const IT = r => JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'round_ch1_' + String(r).padStart(2, '0') + '.json'), 'utf8')).jeongsi.items;
    const I = { 1: IT(1), 2: IT(2), 3: IT(3) };
    const DEEPN = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'deep_notes.json'), 'utf8'));
    /* 2026-12-21 — 나머지 화학Ⅰ·Ⅱ 546개 글(appdata/deep_more.json)도 성적표가 그리기 전에 받아 DEEP 에 더한다. */
    Object.assign(DEEPN, Object.assign(JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'deep_more.json'), 'utf8')), DEEPN));
    const K = '가상중-주간점검';
    const flip = a => a === 'O' ? 'X' : 'O';
    /* 첫 응시 행: wrong 은 틀린 문항 자리(0부터). */
    const first = (round, wrong, extra) => {
      const items = I[round];
      const ans = items.map((it, i) => wrong.indexOf(i) >= 0 ? flip(it.a) : it.a).join('');
      const units = {};
      items.forEach((it, i) => { const u = units[it.u] || (units[it.u] = { u: it.u, t: 0, w: 0 }); u.t++; if (wrong.indexOf(i) >= 0) u.w++; });
      const score = Math.round(10000 * (items.length - wrong.length) / items.length) / 100;
      return Object.assign({ studentKey: K, name: '주간점검', school: '가상중', year: '2026', course: 'ch1', round, attempt: '첫 응시',
        score, pass: score >= 80, date: '2026-09-0' + round, answers: ans, wrongMis: wrong.map(i => items[i].mis), wrongAxes: {},
        units: Object.keys(units).map(k => units[k]), axes: [] }, extra || {});
    };
    /* 재시 행(서명 있음): asked = [{c, ok}] — 재시가 물은 문항의 개념코드와 맞았는지. */
    const retake = (round, attempt, asked, wrongMis, unasked, score) => {
      const keys = asked.map((q, k) => (k % 2 ? 'O' : 'X')).join('');
      const ans = asked.map((q, k) => q.ok ? keys.charAt(k) : flip(keys.charAt(k))).join('');
      return { studentKey: K, name: '주간점검', school: '가상중', year: '2026', course: 'ch1', round, attempt,
        score, pass: score >= 80, date: '2026-09-1' + round, answers: ans, retakeCids: asked.map(q => q.c).join(','),
        retakeKeys: keys, retakeUnasked: (unasked || []).join('|'), wrongMis: wrongMis, wrongAxes: {}, units: [], axes: [] };
    };
    const idxOf = (round, mis) => I[round].map((it, i) => it.mis === mis ? i : -1).filter(i => i >= 0);
    const codeOf = (round, mis) => I[round][idxOf(round, mis)[0]].c;
    const serve = async (page, rows, more) => {
      const A = CE.cumulative(rows)[K];
      await page.route('**/macros/s/**', route => route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify(Object.assign({ ok: true, student: 'x', rows, excluded: [], cumulative: A, rank: null, cohort: null }, more || {})) }));
      await page.goto(BASE + 'report.html?student=x');
      await page.waitForSelector('.ladder', { timeout: 20000 });
      return A;
    };
    const X = '분자 종류', Y = '루이스 전자점식', Z = '결합 기초', W = '물질 분류 판정';
    const wrong1 = [].concat(idxOf(1, X), idxOf(1, Y), idxOf(1, Z), idxOf(1, W));   // 13문항 → 통과 전

    /* C · A · B — 통과 전이면 이번 주 목표는 재시가 다시 묻는 개념(마지막 시도의 오답)이고, 처방 코멘트 ·
       「위험」 카드의 안내가 같은 개념을 말한다. 첫 화면 판정 셋에는 이름표(추이·이번 회차·위험)가 붙는다.
       아이에게 건넬 말은 부모에게 하는 말 안에 따옴표로 들어간다. */
    await test('report · 이번 주 목표 하나 — 통과 전이면 재시가 묻는 개념 · 판정 이름표 · 부모에게 하는 말', async page => {
      assert(wrong1.length === 13, '고른 문항 수가 다르다: ' + wrong1.length);
      const r2 = retake(1, '재시', [{ c: codeOf(1, Y), ok: false }, { c: codeOf(1, Y), ok: false }, { c: codeOf(1, W), ok: false }, { c: codeOf(1, X), ok: true }],
        [Y, Y, W], [Z], 75);
      await serve(page, [first(1, wrong1), r2]);
      const got = await page.evaluate(() => ({
        todo: (document.querySelector('.card.todo .todomis') || {}).textContent,
        tlab: (document.querySelector('.card.todo .todohome .tlab') || {}).textContent,
        q: (document.querySelector('.card.todo .todohome') || {}).textContent,
        rx: [].slice.call(document.querySelectorAll('.card')).filter(c => /처방 코멘트/.test((c.querySelector('h2') || {}).textContent || '')).map(c => c.textContent)[0] || '',
        warn: (document.querySelector('.card.warn') || {}).textContent || '',
        chip: (document.querySelector('.verdict5 .vlab') || {}).textContent,
        band: (document.querySelector('.qbadge .vlab') || {}).textContent,
        warnLab: (document.querySelector('.card.warn h2 .vlab') || {}).textContent,
        app: document.getElementById('app').textContent }));
      assert(got.todo === Y, '통과 전인데 목표가 재시가 묻는 개념(가장 많이 틀린 「' + Y + '」)이 아니다: ' + got.todo);
      assert(got.rx.indexOf('「' + Y + '」') >= 0, '처방 코멘트가 같은 개념을 말하지 않는다: ' + got.rx.slice(0, 200));
      assert(/이번 주 확인할 개념/.test(got.rx), '처방 코멘트가 카드 이름을 말하지 않는다');
      assert(got.warn.indexOf('「이번 주 확인할 개념」 카드(「' + Y + '」)') >= 0, '「먼저 챙길 것」 카드의 안내가 카드를 가리키지 않는다: ' + got.warn);
      assert(!/이번 주 처방을 우선 진행해 주세요/.test(got.app), '어느 카드인지 모르는 옛 문장이 남았다');
      /* 2026-10-07 «전 과목 부드럽게» — 「위험 · 지금 살펴볼 신호」 → 「이번 주 · 먼저 챙길 것」 */
      assert(got.chip === '추이' && got.band === '이번 회차' && got.warnLab === '이번 주', '판정 이름표가 없다: ' + JSON.stringify([got.chip, got.band, got.warnLab]));
      assert(!/위험|집중 관리|무너지/.test(got.app), '겁주는 낱말이 남았다');
      assert(got.tlab === '아이에게 이렇게 물어봐 주세요', '질문 칸 이름이 부모에게 하는 말이 아니다: ' + got.tlab);
      const q = got.q.slice(got.tlab.length);
      assert(q.charAt(0) === '“' && q.charAt(q.length - 1) === '”', '아이에게 건넬 말이 따옴표 안에 있지 않다: ' + q);
      assert(!/(네가|볼래\?|해 봐)/.test(got.app.replace(/“[^”]*”/g, '')), '따옴표 밖에 아이에게 하는 말이 남았다');
      /* 통과했고 고질이 없으면 이번 회차 오답의 첫째 — 처방 코멘트도 같은 개념 */
      await page.unroute('**/macros/s/**');
      const r2p = retake(1, '재시', [{ c: codeOf(1, Y), ok: true }], [], [Z, W], 95);
      await serve(page, [first(1, wrong1), r2p]);
      const p2 = await page.evaluate(() => ({ todo: (document.querySelector('.card.todo .todomis') || {}).textContent,
        rx: [].slice.call(document.querySelectorAll('.card')).filter(c => /처방 코멘트/.test((c.querySelector('h2') || {}).textContent || '')).map(c => c.textContent)[0] || '' }));
      assert(p2.todo === X, '통과했고 고질이 없으면 이번 회차 오답의 첫째여야 한다: ' + p2.todo);
      assert(p2.rx.indexOf('「' + X + '」') >= 0, '통과 뒤 처방 코멘트가 같은 개념을 말하지 않는다');
    });

    /* E — 오개념 뱃지. 재시가 다시 물어 또 틀림 → 확인됨, 물어 맞힘 → 바로잡음, 안 물음 → 미확인.
       서명 없는 옛 재시 행은 wrongMis 에 있으면 확인됨, 없으면 미확인(물었는지 모른다). */
    await test('report · 오개념 뱃지(아직 남음·재시에서 고침·재시 확인 전)는 재시가 다시 물었는지로 정한다', async page => {
      const r2 = retake(1, '재시', [{ c: codeOf(1, X), ok: false }, { c: codeOf(1, X), ok: true }, { c: codeOf(1, Y), ok: true }, { c: codeOf(1, Y), ok: true }],
        [X], [Z, W], 90);
      await serve(page, [first(1, wrong1), r2]);
      await page.waitForSelector('#main-sols .misgrp', { timeout: 15000 });
      const b = await page.evaluate(() => {
        const o = {}; [].slice.call(document.querySelectorAll('#main-sols .misgrp-h')).forEach(h => {
          o[h.querySelector('.misgrp-t').textContent] = (h.querySelector('.misst') || {}).textContent; });
        return { o, legend: !!document.querySelector('#main-sols .mslegend'),
          rv: [].slice.call(document.querySelectorAll('.rvrow')).map(e => [e.querySelector('.rvm').textContent, (e.querySelector('.misst') || {}).textContent]) };
      });
      /* 이름 바꿈(2026-10-07): 확인됨 → ✕ 아직 남음(재시에서도 틀림) · 바로잡음 → ◐ 재시에서 고침 · 미확인 → ◇ 재시 확인 전 */
      const want = {}; want[X] = '✕ 아직 남음'; want[Y] = '◐ 재시에서 고침'; want[Z] = '◇ 재시 확인 전'; want[W] = '◇ 재시 확인 전';
      Object.keys(want).forEach(m => assert(b.o[m] === want[m], '「' + m + '」 뱃지가 ' + want[m] + ' 이 아니다: ' + b.o[m]));
      assert(b.legend, '뱃지 뜻풀이 한 줄이 없다');
      /* 「다시 볼 개념」 의 복습 목록에도 같은 뱃지 */
      b.rv.forEach(r => { if (want[r[0]]) assert(r[1] === want[r[0]], '다시 볼 개념의 「' + r[0] + '」 뱃지가 다르다: ' + r[1]); });
      /* 옛 재시 행 · 문항을 못 받은 때 — 이름만으로 */
      const old = await page.evaluate(() => {
        const atts = [{ attempt: '첫 응시', wrongMis: ['갑', '을'] }, { attempt: '재시', wrongMis: ['갑'] }];
        return [misRetakeStatus(atts, '갑', null), misRetakeStatus(atts, '을', null), misRetakeStatus([atts[0]], '갑', null)];
      });
      assert(JSON.stringify(old) === JSON.stringify(['no', 'un', 'un']), '옛 재시 행의 판정이 다르다: ' + JSON.stringify(old));
    });

    /* D — 근본 원인 진단은 최근 3회차 첫 응시 오답을 합쳐 판정하고, 우연 기준선도 같은 3회차 문항에서 뽑는다. */
    await test('report · 근본 원인 진단은 최근 3회차 오답을 합친다(우연 기준선도 같은 회차들에서)', async page => {
      const w = { 1: [0, 5, 9, 14, 21, 33, 40], 2: [2, 7, 12, 19, 26, 31], 3: [3, 6, 11, 18, 25, 30, 44] };
      const rows = [first(1, w[1]), first(2, w[2]), first(3, w[3])];
      await serve(page, rows);
      const src = fs.readFileSync(path.join(ROOT, 'report.html'), 'utf8');
      const a = src.indexOf('const ENGINE=');
      const ENG = new Function(src.slice(a, src.indexOf('\n', a)) + '\nreturn ENGINE;')();
      const codes = new Set(); [1, 2, 3].forEach(r => w[r].forEach(i => { const c = I[r][i].c; if (c && ENG[c]) codes.add(c); }));
      const only3 = new Set(w[3].map(i => I[3][i].c).filter(c => c && ENG[c]));
      assert(codes.size > only3.size, '픽스처가 합치기를 못 잰다');
      const dx = await page.evaluate(() => ({ th: (document.querySelector('.dxroot .dxthesis') || {}).textContent || '',
        eb: (document.querySelector('.dxroot .dxeyebrow') || {}).textContent || '',
        pool: window._dxRecent && window._dxRecent.pool ? window._dxRecent.pool.items.length : -1, rounds: window._dxRecent ? window._dxRecent.rounds : 0 }));
      assert(dx.th.indexOf('최근 3회차 오답 ' + codes.size + '개를 합쳐 보면') === 0, '합친 회차·개수를 말하지 않는다: ' + dx.th);
      assert(/최근 3회차 합산/.test(dx.eb), '절 머리에 합산이 없다: ' + dx.eb);
      const nItems = [1, 2, 3].reduce((s, r) => s + I[r].filter(x => x.c).length, 0);
      assert(dx.rounds === 3 && dx.pool === nItems, '우연 기준선의 모집단이 3회차 문항 전체가 아니다: ' + dx.pool + ' / ' + nItems);
      if (/단정하지 않습니다/.test(dx.th)) assert(/같은 3회차 문항에서 오답 \d+개를 무작위로 뽑아도/.test(dx.th), '기준선 문장이 합친 회차를 말하지 않는다: ' + dx.th);
      await page.reload(); await page.waitForSelector('.dxroot', { timeout: 20000 });
      const th2 = await page.evaluate(() => document.querySelector('.dxroot .dxthesis').textContent);
      assert(th2 === dx.th, '새로고침에 문장이 달라졌다');
    });

    /* G · F — 심화 카드: 통과 전이어도 최근 3회차 기본·표준 정답률 90% 이상이면 선다. 도전 링크는 약한 개념
       (&mis=)과 학생 코드(&stu=)를 같이 넘기고, 서버가 준 심화 기록을 한 줄로 적는다. 「한 겹 더」 글은
       deep_notes.json 에 있는 개념만 — 없는 개념은 이름과 강의 링크만. */
    await test('report · 심화 카드 문턱(기본·표준 90%) · 도전 링크의 mis·stu · 도전 기록 · 한 겹 더 글', async page => {
      const lv12 = I[3].map((x, i) => (x.lvl === 1 || x.lvl === 2) ? i : -1).filter(i => i >= 0);
      const w3 = lv12.slice(0, 14);
      const rows = [first(1, []), first(2, []), first(3, w3)];
      assert(!rows[2].pass, '3회가 통과 전이어야 한다');
      const challenges = [{ date: '2026-09-20T10:00:00Z', course: 'ch1', round: 3, n: 12, ok: 9, weakN: 6, weakOk: 4, linkN: 2, linkOk: 1 },
                          { date: '2026-09-12T10:00:00Z', course: 'ch1', round: 2, n: 12, ok: 5, weakN: 6, weakOk: 2, linkN: 2, linkOk: 0 }];
      await serve(page, rows, { challenges });
      const card = await page.evaluate(() => {
        const c = [].slice.call(document.querySelectorAll('.card')).filter(e => /한 겹 더/.test((e.querySelector('h2') || {}).textContent || ''))[0];
        if (!c) return null;
        return { text: c.textContent, href: c.querySelector('a.cbtn').getAttribute('href'),
          rec: (c.querySelector('.chrec') || {}).textContent || '',
          rx: [].slice.call(c.querySelectorAll('.rx')).map(r => ({ nm: r.querySelector('.nm').textContent, ol: (r.querySelector('.ol') || {}).textContent || null })) };
      });
      assert(card, '기본·표준 정답률이 90% 이상인데 심화 카드가 없다');
      const tot = [1, 2, 3].reduce((s, r) => s + I[r].filter(x => x.lvl === 1 || x.lvl === 2).length, 0);
      assert(card.text.indexOf(Math.round(100 * (tot - 14) / tot) + '%') >= 0, '문턱 문장에 정답률이 없다');
      const u = new URL(card.href, BASE);
      assert(u.searchParams.get('course') === 'ch1' && u.searchParams.get('round') === '3', '회차를 안 넘긴다: ' + card.href);
      assert(u.searchParams.get('stu') === 'x', '&stu= 가 성적표의 ?student= 와 다르다: ' + card.href);
      const mis = (u.searchParams.get('mis') || '').split('|');
      const lw = []; w3.forEach(i => { if (lw.indexOf(I[3][i].mis) < 0) lw.push(I[3][i].mis); });
      assert(mis.length === Math.min(12, lw.length) && mis.every((m, k) => m === lw[k]), '&mis= 가 이번 회차 오답 개념(고질 먼저 · 12개까지)이 아니다: ' + mis.join('|'));
      assert(card.rec === '심화 도전 기록 · 최근 2회 · 마지막 12문항 중 9 맞음', '심화 도전 기록 줄이 다르다: ' + card.rec);
      assert(card.rx.length >= 1, '「한 겹 더」 개념이 없다');
      card.rx.forEach(r => {
        const note = DEEPN[r.nm] || DEEPN[CE.misCanon(r.nm)] || null;
        if (note) assert(r.ol && r.ol.indexOf(note) >= 0, '「' + r.nm + '」 는 글이 있는데 안 실렸다');
        else assert(r.ol === null, '「' + r.nm + '」 는 글이 없는데 무언가를 실었다(CORE 나머지?): ' + r.ol);
      });
      /* 화학Ⅰ 오개념은 이제 모두 글이 있다(deep_more · 2026-12-21) — «글 없음» 길은 글이 빠진 이름이 남아 있을 때만 잰다. */
      const allHave = card.rx.every(r => DEEPN[r.nm] || DEEPN[CE.misCanon(r.nm)]);
      assert(card.rx.some(r => r.ol) && (allHave || card.rx.some(r => !r.ol)), '픽스처가 글 있음·없음을 둘 다 재지 않는다');
      /* 기본·표준 정답률이 90% 아래면(통과 전) 카드가 없다 · 기록이 없으면 기록 줄도 없다 */
      await page.unroute('**/macros/s/**');
      await serve(page, [first(1, []), first(2, []), first(3, lv12.slice(0, 20))]);
      const none = await page.evaluate(() => [].slice.call(document.querySelectorAll('.card h2')).some(h => /한 겹 더/.test(h.textContent)));
      assert(!none, '기본·표준 정답률이 90% 아래이고 통과 전인데 심화 카드가 섰다');
    });
  }

  /* ══════════════════════════════════════════════════════════════
     화학Ⅱ 2022 개정(ch2n) — 2026-12-21 앱에 과목을 넣었다(설계 7단계). 회차 파일 appdata/round_ch2n_NN.json ·
     문장 은행 appdata/forms_bank.json 의 CH2N- 항목(원본 courses/ch2n/forms_bank_ch2n.json).
     옛 화학Ⅱ(ch2) 이름을 그대로 쓴 개념이 많다 — 글은 개념 코드로 찾아야 옛 과정 글이 안 뜬다.
     개념 강의는 8단계(2026-12-21), 심화 도전은 9단계(2026-12-21)에 켰다.
     ══════════════════════════════════════════════════════════════ */
  {
    const CE = require(path.join(ROOT, 'chemengine.js'));
    const RD = n => JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'round_ch2n_' + String(n).padStart(2, '0') + '.json'), 'utf8'));
    const R1 = RD(1), R6 = RD(6);
    const BANK = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'forms_bank.json'), 'utf8'));
    const SRC = JSON.parse(fs.readFileSync(path.join(ROOT, 'courses', 'ch2n', 'forms_bank_ch2n.json'), 'utf8'));
    const DEEPN = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'deep_notes.json'), 'utf8'));
    const DEEPS = JSON.parse(fs.readFileSync(path.join(ROOT, 'courses', 'ch2n', 'deep_ch2n.json'), 'utf8'));
    const flip = a => (a === 'O' ? 'X' : 'O');
    const nrm = x => CE.norm(x);

    await test('ch2n · 자료 자리: 목록·은행·자료 화면이 다른 과목과 같은 곳을 본다', async () => {
      const M = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'app_manifest.json'), 'utf8'));
      const ms = M.rounds.filter(r => r.course === 'ch2n');
      assert(ms.length === 18, '목록의 ch2n 회차가 ' + ms.length);
      ms.forEach(m => {
        ['data', 'munje_pdf', 'haeseol_pdf'].forEach(k => {
          const f = k === 'data' ? path.join(ROOT, 'appdata', m[k]) : path.join(ROOT, m[k]);
          assert(fs.existsSync(f), m.round + '회 ' + k + ' 파일이 없다: ' + m[k]);
        });
      });
      const codes = Object.keys(SRC);
      assert(codes.length === 359 && codes.every(c => JSON.stringify(BANK[c]) === JSON.stringify(SRC[c])), '앱 은행의 CH2N- 항목이 원본과 다르다');
      assert(Object.keys(BANK).filter(c => /^CH2-/.test(c)).length === 477, '옛 화학Ⅱ 은행(CH2-)이 줄었다');
      const MAT = JSON.parse(fs.readFileSync(path.join(ROOT, 'materials.json'), 'utf8'));
      const mc = MAT.courses.filter(c => c.key === 'ch2n')[0];
      assert(mc && mc.rounds.length === 18 && mc.rounds.every(r => r.files.munje && r.files.haeseol && r.files.omr && r.files.truthbook), '자료 화면에 ch2n 문제지·해설지·OMR·선수노트가 다 안 걸렸다');
      const old = MAT.courses.filter(c => c.key === 'ch2')[0];
      assert(old && old.rounds.every(r => !/ch2n|chem2n/.test(JSON.stringify(r.files))), '옛 화학Ⅱ 자료에 새 과정 파일이 섞였다');
    });

    await test('ch2n · 엔진: 코드 → 과목 · 난이도 순서와 재재시 정시 막기를 1회부터', async () => {
      assert(CE.lvlOn('ch2n', 1) && CE.REEXP_FROM.ch2n === 1, 'ch2n 은 처음부터 lvl 이 붙어 나왔다 — 1회부터 켠다');
      assert(CE.COURSE_ORDER.join(',') === 'ch1,ch1s,ch2,ch2n,gc', '과목 순서: ' + CE.COURSE_ORDER.join(','));
      /* CH2N- 문항으로 재재시를 만들면 그 회차 정시 문장이 안 나온다(코드 머리가 CH2- 로 잘못 읽히면 막기가 꺼진다) */
      const items = R1.jeongsi.items, wrong = items.filter((x, i) => i % 4 === 0).map(x => x.c);
      const rt = CE.buildRetake(3, R1.retakeC, wrong, BANK, {}, {}, items, {}).items;
      const js = {}; items.forEach(x => { js[nrm(x.s)] = 1; });
      assert(rt.length === 60 && rt.every(x => /^CH2N-\d{3}$/.test(x.c)), '재재시에 다른 과목 개념: ' + rt.filter(x => !/^CH2N-/.test(x.c)).length);
      assert(rt.filter(x => js[nrm(x.s)]).length === 0, '재재시에 1회 정시 문장이 다시 나왔다');
    });

    await test('ch2n · 응시(exam) 1회를 불러 채점하고 과목 ch2n 으로 저장한다', async page => {
      const posted = [];
      await page.route('**/macros/s/**', route => {
        const req = route.request();
        if (req.method() === 'POST') { try { posted.push(JSON.parse(req.postData() || '{}')); } catch (e) {} }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, updated: false, reportLink: 'https://example.test/report.html?student=abc', rows: [] }) });
      });
      await page.goto(BASE + 'exam.html?c=ch2n&r=1'); await page.waitForTimeout(900);
      const h1 = await page.$eval('h1', e => e.textContent);
      assert(/화학2\(2022\).*1회/.test(h1), '회차 제목: ' + h1);
      await page.fill('#nm', '가상갑'); await page.fill('#sc', '가상중');
      await page.evaluate(() => startExam());
      const key = R1.jeongsi.items.map(x => x.a);
      const got = await page.evaluate(k => { A = k.map((a, i) => (i < 6 ? (a === 'O' ? 'X' : 'O') : a)); submitExam(); return { score: RESULT.g.score, pass: RESULT.g.pass, n: R.jeongsi.items.length, course: R.course }; }, key);
      assert(got.n === 60 && got.course === 'ch2n', '회차 파일이 아니다: ' + JSON.stringify(got));
      assert(got.score === 90 && got.pass === true, '6개 틀리면 90점 통과여야 한다: ' + JSON.stringify(got));
      for (let i = 0; i < 50 && !posted.length; i++) await page.waitForTimeout(100);
      const p = posted[0] || {};
      assert(p.course === 'ch2n' && Number(p.round) === 1 && p.answers && p.answers.length === 60, '저장이 ch2n 1회가 아니다: ' + JSON.stringify([p.course, p.round]));
    });

    await test('ch2n · 앱 안 흐름: 채점 → 게이트 → 재시가 retakeC·은행에서 (정시 문장 재노출 0 · 옛 화학Ⅱ 개념 0)', async page => {
      await page.goto(BASE + 'index.html?test=1'); await page.waitForTimeout(900);
      await page.evaluate(() => { courseTab = 'ch2n'; render(); });
      await page.click('.rchip');
      await page.waitForFunction(() => typeof S !== 'undefined' && S.round && S.round.course === 'ch2n' && S.round.jeongsi, null, { timeout: 8000 });
      await page.fill('#f_name', '가상을'); await page.fill('#f_school', '가상중'); await page.fill('#f_grade', '2');
      await page.click('.btnrow button:last-child'); await page.waitForTimeout(400);
      await page.click('.btnrow button:last-child'); await page.waitForTimeout(300);
      await page.evaluate(() => { S.answers = S.keyItems.map((x, i) => (i % 3 === 0 ? (x.a === 'O' ? 'X' : 'O') : x.a)); render(); });
      await page.evaluate(() => doGrade());
      await page.waitForFunction(() => typeof S !== 'undefined' && !!S.graded, null, { timeout: 10000 });
      await page.evaluate(() => afterReport());
      await page.waitForFunction(() => S.view === 'gate', null, { timeout: 10000 });
      const gate = await page.evaluate(() => ({ score: S.graded.score, n: S.gate.gates.length,
        checks: S.gate.gates.map(g => ({ c: g.c, ss: g.checks.map(x => x.s), fb: g.checks.every(x => !!x.fallback) })),
        wrong: S.dx.wrongConcepts.map(w => w.c) }));
      assert(gate.score < 80 && gate.n >= 1, '게이트가 안 섰다: ' + JSON.stringify([gate.score, gate.n]));
      assert(gate.wrong.every(c => /^CH2N-\d{3}$/.test(c)), '틀린 개념 코드가 CH2N 이 아니다');
      assert(gate.checks.filter(g => g.fb).length === 0, '은행 문장이 아닌 대체 확인 문제가 있다');
      gate.checks.forEach(g => g.ss.forEach(st => assert((BANK[g.c].forms || []).some(f => nrm(f.s) === nrm(st)), g.c + ' 확인 문장이 은행에 없다: ' + st)));
      await page.evaluate(() => { S.gate.gates.forEach(g => { g._unlocked = true; }); startRetake(); });
      const rt = await page.evaluate(() => ({ view: S.view, items: S.keyItems.map(x => ({ c: x.c, s: x.s, a: x.a })) }));
      assert(rt.view === 'retake' && rt.items.length === 60, '재시 화면이 아니다: ' + rt.view + ' · ' + rt.items.length);
      const js = {}; R1.jeongsi.items.forEach(x => { js[nrm(x.s)] = 1; });
      assert(rt.items.filter(x => js[nrm(x.s)]).length === 0, '재시에 정시 문장이 다시 나왔다');
      const pool = {}; R1.retakeC.forEach(v => v.items.forEach(x => { pool[nrm(x.s)] = 1; }));
      Object.keys(SRC).forEach(c => SRC[c].forms.forEach(f => { pool[nrm(f.s)] = 1; }));
      assert(rt.items.filter(x => !pool[nrm(x.s)]).length === 0, 'retakeC·은행 밖 문장이 있다');
      assert(rt.items.every(x => /^CH2N-\d{3}$/.test(x.c)), '재시에 다른 과목(옛 화학Ⅱ 등) 개념이 섞였다');
      const asked = {}; rt.items.forEach(x => { asked[x.c] = 1; });
      assert(gate.wrong.filter(c => !asked[c]).length === 0, '틀린 개념이 재시에서 빠졌다');
      await assertNoOverflow(page, 'ch2n-retake');
    }, { adminGate: true });

    const K = '가상중-가상병';
    const row = (course, R, round, wrong, date) => {
      const items = R.jeongsi.items;
      const ans = items.map((it, i) => wrong.indexOf(i) >= 0 ? flip(it.a) : it.a).join('');
      const units = {};
      items.forEach((it, i) => { const u = units[it.u] || (units[it.u] = { u: it.u, t: 0, w: 0 }); u.t++; if (wrong.indexOf(i) >= 0) u.w++; });
      const score = Math.round(10000 * (items.length - wrong.length) / items.length) / 100;
      return { studentKey: K, name: '가상병', school: '가상중', year: '2026', course, round, attempt: '첫 응시',
        score, pass: score >= 80, date, answers: ans, wrongMis: wrong.map(i => items[i].mis), wrongAxes: {},
        units: Object.keys(units).map(k => units[k]), axes: [] };
    };
    /* 6회: 헤스 법칙(50·51) · 결합 에너지(55)는 옛 화학Ⅱ DEEP(이름 키)에도 같은 이름이 있다. */
    const W6 = [50, 51, 55, 3, 12];

    /* 설계 8단계(2026-12-21) — 새 화학Ⅱ 개념은 «ch2n/단원|이름» 과목 키로만 강의에 잇는다(tools/lec_link.py SCOPED).
       개념 200여 개가 옛 화학Ⅱ 에서 왔고 이름이 같아, 이름 키(LECMAP)로 내려가면 옛 화학Ⅱ 강의·절로 샌다. 여기서 못 박는 것:
       · 화면의 강의 문마다 주소가 표의 그 개념 과목 키 강의·절이고 꼬리가 ?from=dt&c=ch2n&r=6 (#절 앞)
       · 옛 화학Ⅱ 와 이름이 같은데 자리가 다른 개념(헤스 법칙: 옛 067 머리 · 새 067#s01)은 과목대로 갈린다
       · 개념 코드·단원으로도 같은 키 · 표에 없는 개념은 문을 안 단다
       (2026-12-21 강의 보강 뒤: 부분 적합 한 줄이 모두 걷히고 «강의 없음» 이던 계의 종류도 064#s01 로 이어졌다 —
        한 줄이 남아 있으면 그 줄이 뜨는지, 없으면 안 뜨는지를 본다) */
    await test('ch2n · 성적표: 이름표 · 한 겹 더는 코드로(옛 화학Ⅱ 글 아님) · 강의 문은 새 과정 표로 · 도전 링크 하나(course=ch2n)', async page => {
      const rows = [row('ch2n', R6, 6, W6, '2026-12-20')];
      const A = CE.cumulative(rows)[K];
      await page.route('**/macros/s/**', route => route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, student: 'x', rows, excluded: [], cumulative: A, rank: null, cohort: null }) }));
      await page.goto(BASE + 'report.html?student=x');
      await page.waitForSelector('.ladder', { timeout: 20000 });
      await page.waitForTimeout(600);
      const r = await page.evaluate(() => {
        const card = [].slice.call(document.querySelectorAll('.card')).filter(e => /한 겹 더/.test((e.querySelector('h2') || {}).textContent || ''))[0];
        return { text: document.body.innerText, lec: document.querySelectorAll('a.leclink').length,
          links: [].slice.call(document.querySelectorAll('.rx')).filter(x => x.querySelector('a.leclink'))
            .map(x => ({ nm: x.querySelector('.nm').textContent, href: x.querySelector('a.leclink').getAttribute('href') })),
          hess: lecFor('헤스 법칙', 'ch2n', ''), hessOld: lecFor('헤스 법칙', 'ch2', ''),
          hessCode: lecFor(codeOfName('헤스 법칙', 'ch2n'), 'ch2n', ''), hessUnit: lecFor('헤스 법칙', 'ch2n', 'Ⅲ-1'),
          hessNote: lecLinkHTML('헤스 법칙', 'ch2n', 'Ⅲ-1', 6),
          sys: lecFor('계의 종류', 'ch2n', ''), sysHtml: lecLinkHTML('계의 종류', 'ch2n', 'Ⅲ-2', 6),
          none: lecFor('표에 없는 개념 이름', 'ch2n', ''), noneHtml: lecLinkHTML('표에 없는 개념 이름', 'ch2n', 'Ⅲ-2', 6),
          /* «먼저 다질 단원» 의 기초 10문항(mode=base)도 같은 화면이지만 심화 도전이 아니다 — 심화 링크만 센다(2026-12-22) */
          chal: [].slice.call(document.querySelectorAll('a')).filter(a => /challenge\.html/.test(a.getAttribute('href') || '') && !/mode=base/.test(a.getAttribute('href'))).length,
          chalHref: ([].slice.call(document.querySelectorAll('a')).filter(a => /challenge\.html/.test(a.getAttribute('href') || ''))[0] || { getAttribute: () => '' }).getAttribute('href'),
          rx: card ? [].slice.call(card.querySelectorAll('.rx')).map(x => ({ nm: x.querySelector('.nm').textContent, ol: (x.querySelector('.ol') || {}).textContent || '' })) : null,
          prereq: !!(typeof PREREQ !== 'undefined' && PREREQ.ch2n), eng: typeof ENGINE !== 'undefined' && !!ENGINE['CH2N-001'] };
      });
      assert(/화학Ⅱ\(2022\)/.test(r.text), '과목 이름표에 「화학Ⅱ(2022)」 가 없다');
      const lec = JSON.parse(fs.readFileSync(path.join(ROOT, 'concept-lecture-dt.json'), 'utf8'));
      const keyOf = nm => Object.keys(lec.byUnit).filter(k => k.indexOf('ch2n/') === 0 && k.slice(k.indexOf('|') + 1) === nm)[0];
      const url = k => lec.base + lec.lectures[lec.byUnit[k]].file;
      const tail = k => lec.sec[k] ? (lec.sec[k] === 'q' ? '#q' : '#s' + lec.sec[k]) : '';
      assert(r.lec >= 1 && r.links.length >= 1, 'ch2n 성적표에 개념 강의 문이 없다 — ' + r.lec);
      r.links.forEach(x => {
        const k = keyOf(x.nm);
        assert(k, '「' + x.nm + '」 가 새 화학Ⅱ 과목 키로 표에 없는데 강의 문이 섰다');
        const want = url(k) + '?from=dt&c=ch2n&r=6' + tail(k);
        assert(x.href === want, '「' + x.nm + '」 강의 주소가 표와 다르다: ' + x.href + ' (기대 ' + want + ')');
      });
      const kH = keyOf('헤스 법칙');
      assert(kH === 'ch2n/Ⅲ-1|헤스 법칙' && r.hess === url(kH) + tail(kH) && /#s01$/.test(r.hess), '새 화학Ⅱ 「헤스 법칙」 이 새 과정 절로 안 간다: ' + r.hess);
      assert(r.hessOld === lec.base + lec.lectures[lec.map['헤스 법칙']].file, '옛 화학Ⅱ 「헤스 법칙」 이 바뀌었다: ' + r.hessOld);
      assert(r.hessCode === r.hess && r.hessUnit === r.hess, '개념 코드·단원으로 찾은 강의가 이름으로 찾은 것과 다르다: ' + r.hessCode + ' · ' + r.hessUnit);
      if (lec.note[kH]) assert(r.hessNote.indexOf('§01 참고 · ' + lec.note[kH]) > 0, '부분 적합 한 줄이 새 과정 키로 안 뜬다: ' + r.hessNote);
      else assert(r.hessNote.indexOf(r.hess.replace(/#.*/, '')) >= 0 && r.hessNote.indexOf('참고 · ') < 0, '한 줄이 걷혔는데 「참고」 줄이 떴다: ' + r.hessNote);
      const kS = keyOf('계의 종류');
      assert(kS && !lec.unmapped[kS] && r.sys === url(kS) + tail(kS) && r.sysHtml.indexOf(lec.lectures[lec.byUnit[kS]].file) >= 0,
        '보강으로 이어진 「계의 종류」 가 표의 강의·절로 안 간다: ' + r.sys);
      assert(r.none === '' && r.noneHtml === '', '표에 없는 새 화학Ⅱ 개념에 문이 섰다: ' + r.none);
      assert(r.chal === 1 && /^challenge\.html\?course=ch2n&round=6(&|$)/.test(r.chalHref), 'ch2n 심화 도전 링크가 하나(course=ch2n&round=6)가 아니다 — ' + r.chal + ' ' + r.chalHref);
      assert(r.rx && r.rx.length >= 1, '통과했는데 「한 겹 더」 카드가 없다');
      const byName = {}; Object.keys(SRC).forEach(c => { byName[SRC[c].m] = c; });
      r.rx.forEach(x => {
        const c = byName[x.nm];
        assert(c, '「' + x.nm + '」 가 새 화학Ⅱ 개념 이름이 아니다');
        assert(x.ol.indexOf(DEEPS[c]) >= 0, '「' + x.nm + '」 의 한 겹 더가 ' + c + ' 글이 아니다');
        if (DEEPN[x.nm]) assert(x.ol.indexOf(DEEPN[x.nm]) < 0, '「' + x.nm + '」 에 옛 화학Ⅱ 글(이름 키)이 붙었다');
      });
      assert(r.rx.some(x => DEEPN[x.nm]), '픽스처가 옛 화학Ⅱ 와 이름이 같은 개념을 재지 않는다');
      assert(r.prereq && r.eng, '선수 단원(PREREQ.ch2n)·개념 그래프(ENGINE CH2N-)가 없다');
      await assertNoOverflow(page, 'report-ch2n');
    });

    /* 설계 9단계(2026-12-21) — 심화 도전을 ch2n 에서 켰다(화학Ⅰ 심화 9단계와 같은 «반반»).
       · 엮기 원본 courses/ch2n/challenge_link_ch2n.json(359 · 개념마다 하나)이 앱 연결 파일의 CH2N- 항목과 같고 맨 뒤에 모였다
       · 성적표 도전 링크를 따라가 40판: 12문항 · 약한 개념 6 · 엮기 6 · 모두 CH2N- · 다른 과목 문장 0 ·
         약한·채움 문장은 그 개념의 정시 lvl3 이나 은행 lvl3(n·from 없음) · 6회까지 배운 개념 · 엮기는 first_round ≤ 6
       · 기록 POST 가 course ch2n · round 6 · 개념 id 모두 CH2N- · 1회 범위는 1회 개념만
       · 채점 앱 통과 화면에도 challenge.html?course=ch2n&round=N 단추 */
    await test('ch2n · 심화 도전: 성적표 링크 → 약한 개념 lvl3 + 엮기 반반 · 6회까지 · 다른 과목 문장 0 · 기록 course ch2n', async page => {
      const LK = JSON.parse(fs.readFileSync(path.join(ROOT, 'courses', 'ch2n', 'challenge_link_ch2n.json'), 'utf8'));
      const APPLK = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'challenge_link.json'), 'utf8'));
      const own = APPLK.filter(e => /^CH2N-/.test(e.c));
      assert(LK.length === 359 && JSON.stringify(own) === JSON.stringify(LK) && JSON.stringify(APPLK.slice(-359)) === JSON.stringify(LK),
        '앱 연결 파일의 CH2N- 항목이 원본(359)과 다르거나 맨 뒤에 없다');
      assert(new Set(LK.map(e => e.c)).size === 359, '엮기 문장이 개념마다 하나가 아니다');
      const first = {}, lvl3 = {};
      for (let n = 1; n <= 18; n++) RD(n).jeongsi.items.forEach(it => {
        if (!(first[it.c] <= n)) first[it.c] = n;
        if (it.lvl === 3) (lvl3[it.c] = lvl3[it.c] || {})[it.s] = 1;
      });
      Object.keys(SRC).forEach(c => SRC[c].forms.forEach(f => { if (f.lvl === 3 && !('n' in f) && !('from' in f)) (lvl3[c] = lvl3[c] || {})[f.s] = 1; }));
      const linkOk = {}; LK.forEach(e => { linkOk[e.s] = e; });
      /* 1) 성적표 도전 링크 — 6회 오답 8개(헤스 법칙 · 생성 엔탈피 · 결합 에너지로 ΔH · 간이 열량계 · 라울 법칙 ·
            ΔT = K·m · 보일 법칙 · 물의 높은 녹는점). 모두 lvl3 문장이 있는 개념이다. */
      const WC = [50, 52, 56, 47, 21, 22, 3, 12];
      const rows = [row('ch2n', R6, 6, WC, '2026-12-20')];
      const A = CE.cumulative(rows)[K];
      await page.route('**/macros/s/**', route => route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, student: 'x', rows, excluded: [], cumulative: A, rank: null, cohort: null }) }));
      await page.goto(BASE + 'report.html?student=x');
      await page.waitForSelector('.ladder', { timeout: 20000 });
      await page.waitForTimeout(500);
      const href = await page.evaluate(() => {
        const card = [].slice.call(document.querySelectorAll('.card')).filter(e => /한 겹 더/.test((e.querySelector('h2') || {}).textContent || ''))[0];
        const a = card && card.querySelector('a.cbtn'); return a ? a.getAttribute('href') : null;
      });
      assert(href, 'ch2n 성적표에 심화 도전 링크가 없다');
      const u = new URL(href, BASE);
      assert(u.searchParams.get('course') === 'ch2n' && u.searchParams.get('round') === '6' && u.searchParams.get('stu') === 'x', '도전 링크가 과목·회차·학생을 안 넘긴다: ' + href);
      const mis = (u.searchParams.get('mis') || '').split('|').filter(Boolean);
      assert(mis.length >= 6, '&mis= 에 이번 회차 오답 개념이 모자란다: ' + mis.join('|'));
      /* 2) 그 링크로 도전 화면 — 기록 POST 를 받는다 */
      const posts = [];
      await page.unroute('**/macros/s/**');
      await page.route('**/macros/s/**', route => {
        const req = route.request();
        if (req.method() === 'POST') posts.push(JSON.parse(req.postData() || '{}'));
        return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
      });
      await page.goto(BASE + 'challenge.html' + u.search); await page.waitForTimeout(400);
      const pre = await page.evaluate(names => ({ h1: document.querySelector('h1').textContent, start: !!document.querySelector('button.btn'),
        bank: (CHALLENGE_BANK.CH2N || []).length, hit: names.map(m => CHALLENGE_MIS[misKey(m)] || []) }), mis);
      assert(pre.start && !/준비 중/.test(pre.h1) && pre.bank > 0, '«준비 중» 이거나 시작 단추가 없다: ' + pre.h1);
      const weakSet = {}; pre.hit.forEach(l => l.forEach(c => { if (/^CH2N-/.test(c) && first[c] <= 6 && lvl3[c]) weakSet[c] = 1; }));
      assert([].concat.apply([], pre.hit).some(c => !/^CH2N-/.test(c)), '검사 전제: 넘겨받은 이름 가운데 다른 과목 개념에도 걸리는 것이 있어야 샌 것을 잰다');
      const wantWeak = Math.min(6, Object.keys(weakSet).length);
      assert(wantWeak === 6, '검사 전제: 약한 개념이 은행에 6개 이상 있어야 한다 ' + JSON.stringify(Object.keys(weakSet)));
      const runs = await page.evaluate(() => {
        const out = [];
        for (let t = 0; t < 40; t++) { start(); out.push(S.qs.map(q => ({ c: q.c, c2: q.c2 || null, s: q.s, a: q.a, kind: q.kind }))); }
        return out;
      });
      const other = await page.evaluate(() => {
        const o = {};
        ['CH1', 'CH1S', 'CH2', 'GC'].forEach(p => (CHALLENGE_BANK[p] || []).forEach(c => c.forms.forEach(f => { o[f.s] = 1; })));
        CHALLENGE_LINK.forEach(e => { if (!/^CH2N-/.test(e.c)) o[e.s] = 1; });
        return o;
      });
      runs.forEach(qs => {
        const k = x => qs.filter(q => q.kind === x).length;
        assert(qs.length === 12, '12문항이 아니다: ' + qs.length);
        assert(k('weak') === wantWeak && k('link') === 6, '약한 개념 ' + wantWeak + ' · 엮기 6 이 아니다: ' + k('weak') + ' · ' + k('link'));
        qs.forEach(q => {
          assert(/^CH2N-\d{3}$/.test(q.c) && (!q.c2 || /^CH2N-\d{3}$/.test(q.c2)), '새 화학Ⅱ 밖 개념: ' + q.c + ' ' + q.c2);
          assert(!other[q.s], '다른 과목 문장이 섞였다: ' + q.s);
          if (q.kind === 'link') {
            const e = linkOk[q.s];
            assert(e && e.c === q.c && e.c2 === q.c2 && e.a === q.a && e.first_round <= 6 && first[q.c] <= 6 && first[q.c2] <= 6, '엮기 문장이 원본과 다르거나 6회 뒤 것이다: ' + q.s);
          } else {
            assert(first[q.c] <= 6, '6회까지 안 배운 개념: ' + q.c + ' (' + first[q.c] + '회)');
            assert(lvl3[q.c] && lvl3[q.c][q.s], q.c + ' 의 정시 lvl3·은행 lvl3 문장이 아니다: ' + q.s);
            if (q.kind === 'weak') assert(weakSet[q.c], '넘겨받지 않은 개념을 약한 개념이라 셌다: ' + q.c);
          }
        });
      });
      /* 3) 다 풀면 기록은 course ch2n */
      await page.evaluate(() => { start(); S.ans = S.qs.map((q, i) => i % 3 === 0 ? (q.a === 'O' ? 'X' : 'O') : q.a); submit(); });
      await page.waitForFunction(() => /저장됨/.test((document.getElementById('savest') || {}).textContent || ''), null, { timeout: 5000 });
      assert(posts.length === 1, '기록을 한 번 보내야 한다: ' + posts.length);
      const p = posts[0];
      assert(p.kind === 'challenge' && p.course === 'ch2n' && p.round === 6 && p.stu === 'x' && p.n === 12 && p.linkN === 6 && p.weakN === wantWeak, '보낸 꼴이 틀리다: ' + JSON.stringify(p));
      assert(p.concepts.length === 12 && p.concepts.every(c => /^CH2N-\d{3}(\+CH2N-\d{3})?$/.test(c)), '기록한 개념 id 가 새 화학Ⅱ 것이 아니다: ' + p.concepts.join(','));
      await assertNoOverflow(page, 'challenge-ch2n');
      /* 4) 1회 범위는 1회 개념만 */
      await page.goto(BASE + 'challenge.html?course=ch2n&round=1'); await page.waitForTimeout(300);
      const r1 = await page.evaluate(() => { const o = []; for (let t = 0; t < 20; t++) { start(); o.push(S.qs.map(q => ({ c: q.c, c2: q.c2 || null, kind: q.kind }))); } return o; });
      r1.forEach(qs => qs.forEach(q => assert(first[q.c] === 1 && (!q.c2 || first[q.c2] === 1), '1회 범위 밖: ' + q.c + ' ' + q.c2)));
    });

    await test('ch2n · 채점 앱 통과 화면에 심화 도전 단추 (course=ch2n&round=N)', async page => {
      await page.goto(BASE + 'index.html?test=1'); await page.waitForTimeout(900);
      await page.evaluate(() => { courseTab = 'ch2n'; render(); });
      await page.click('.rchip');
      await page.waitForFunction(() => typeof S !== 'undefined' && S.round && S.round.course === 'ch2n' && S.round.jeongsi, null, { timeout: 8000 });
      const h = await page.evaluate(() => { S.name = '가상갑'; S.attempts = [{ attempt: '정시', score: 95, pass: true }]; S.view = 'done'; render();
        const a = document.querySelector('a.challengebtn'); return a ? a.getAttribute('href') : null; });
      const rd = await page.evaluate(() => S.round.round);
      assert(h === 'challenge.html?course=ch2n&round=' + rd, '통과 화면 도전 단추가 없거나 주소가 다르다: ' + h);
    }, { adminGate: true });

    await test('ch2n · 명단: 화학2 반은 과정을 고른다 — 있던 반은 옛 과정 · 새 반은 2022 개정', async page => {
      const saved = [];
      const classes = [{ label: '화학2 토1:30-5:30', kind: 'dt', course: 'ch2', students: ['가상갑'], round: null, roundAt: '', pauseUntil: '' },
        { label: '화학1 일6-10', kind: 'dt', course: 'ch1', students: ['가상을'], round: null, roundAt: '', pauseUntil: '' }];
      await page.route('**/macros/s/**', route => {
        const req = route.request();
        if (req.method() === 'POST') { const d = JSON.parse(req.postData() || '{}'); if (d.action === 'roster') saved.push(d); return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'stale' }) }); }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, classes, fp: 'x' }) });
      });
      await page.addInitScript(() => { try { localStorage.setItem('dt_admtok', 'x'); localStorage.setItem('dt_admgate', 'ok'); } catch (e) {} });
      await page.goto(BASE + 'roster.html'); await page.waitForSelector('.clscard', { timeout: 10000 });
      const b0 = await page.$$eval('.clscard', cs => cs.map(c => ({ badge: (c.querySelector('.cbadge') || {}).textContent, sel: (c.querySelector('select.crs') || {}).value || null })));
      assert(b0[0].badge === '화학Ⅱ' && b0[0].sel === 'ch2', '있던 화학2 반이 옛 과정으로 안 보인다: ' + JSON.stringify(b0[0]));
      assert(b0[1].badge === '화학Ⅰ' && b0[1].sel === null, '화학1 반에 과정 칸이 생겼다');
      await page.click('#addC'); await page.fill('.clscard:last-child .lab', '화학2 수7-10'); await page.click('h2');
      await page.evaluate(() => renderClasses());
      const b1 = await page.$eval('.clscard:last-child', c => ({ badge: (c.querySelector('.cbadge') || {}).textContent, sel: (c.querySelector('select.crs') || {}).value || null }));
      assert(b1.badge === '화학Ⅱ(2022)' && b1.sel === 'ch2n', '새 화학2 반이 새 과정이 아니다: ' + JSON.stringify(b1));
      await page.selectOption('.clscard:first-child select.crs', 'ch2n');
      await page.evaluate(() => saveOnce(false, 0));
      for (let i = 0; i < 30 && !saved.length; i++) await page.waitForTimeout(100);
      const sent = (saved[0] || {}).classes || [];
      assert(sent.length === 3 && sent[0].course === 'ch2n' && sent[1].course === '' && sent[2].course === '', '보낸 과정: ' + JSON.stringify(sent.map(k => [k.label, k.course])));
    });
  }

  /* ══════════════════════════════════════════════════════════════
     화학Ⅰ 심화(ch1s) — 2026-10-03 앱에 과목을 넣었다. 회차 파일 appdata/round_ch1s_NN.json ·
     문장 은행 appdata/forms_bank.json 의 CH1S- 항목(원본 courses/ch1s/forms_bank_ch1s.json).
     응시 → 채점 → 게이트 → 재시, 성적표(혼자 · 화학Ⅰ 행과 함께)가 다른 과목처럼 도는지 본다.
     ══════════════════════════════════════════════════════════════ */
  {
    const CE = require(path.join(ROOT, 'chemengine.js'));
    const RD = n => JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'round_ch1s_' + String(n).padStart(2, '0') + '.json'), 'utf8'));
    const R1 = RD(1), R5 = RD(5);
    const BANK = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'forms_bank.json'), 'utf8'));
    const SRC = JSON.parse(fs.readFileSync(path.join(ROOT, 'courses', 'ch1s', 'forms_bank_ch1s.json'), 'utf8'));
    const DEEPN = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'deep_notes.json'), 'utf8'));
    const DEEPS = JSON.parse(fs.readFileSync(path.join(ROOT, 'courses', 'ch1s', 'deep_ch1s.json'), 'utf8'));
    const flip = a => (a === 'O' ? 'X' : 'O');
    const nrm = x => CE.norm(x);

    await test('ch1s · 자료 자리: 목록·은행·자료 화면이 다른 과목과 같은 곳을 본다', async () => {
      const M = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'app_manifest.json'), 'utf8'));
      const ms = M.rounds.filter(r => r.course === 'ch1s');
      assert(ms.length === 10, '목록의 ch1s 회차가 ' + ms.length);
      assert(M.rounds.map(r => r.course).filter((c, i, a) => a.indexOf(c) === i).join(',') === 'ch1,ch1s,ch2,ch2n,gc', '과목 순서가 ch1 → ch1s → ch2 → ch2n → gc 가 아니다');
      ms.forEach(m => {
        ['data', 'munje_pdf', 'haeseol_pdf'].forEach(k => {
          const f = k === 'data' ? path.join(ROOT, 'appdata', m[k]) : path.join(ROOT, m[k]);
          assert(fs.existsSync(f), m.round + '회 ' + k + ' 파일이 없다: ' + m[k]);
        });
      });
      const codes = Object.keys(SRC);
      assert(codes.length === 211 && codes.every(c => JSON.stringify(BANK[c]) === JSON.stringify(SRC[c])), '앱 은행의 CH1S- 항목이 원본과 다르다');
      const MAT = JSON.parse(fs.readFileSync(path.join(ROOT, 'materials.json'), 'utf8'));
      const mc = MAT.courses.filter(c => c.key === 'ch1s')[0];
      assert(mc && mc.rounds.length === 10 && mc.rounds.every(r => r.files.munje && r.files.haeseol && r.files.truthbook), '자료 화면에 ch1s 문제지·해설지·선수노트가 다 안 걸렸다');
    });

    await test('ch1s · 응시(exam) 1회를 불러 채점하고 과목 ch1s 로 저장한다', async page => {
      const posted = [];
      await page.route('**/macros/s/**', route => {
        const req = route.request();
        if (req.method() === 'POST') { try { posted.push(JSON.parse(req.postData() || '{}')); } catch (e) {} }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, updated: false, reportLink: 'https://example.test/report.html?student=abc', rows: [] }) });
      });
      await page.goto(BASE + 'exam.html?c=ch1s&r=1'); await page.waitForTimeout(900);
      const h1 = await page.$eval('h1', e => e.textContent);
      assert(/화학1 심화.*1회/.test(h1), '회차 제목: ' + h1);
      await page.fill('#nm', '심화테스트'); await page.fill('#sc', '테스트중');
      await page.evaluate(() => startExam());
      const key = R1.jeongsi.items.map(x => x.a);
      const got = await page.evaluate(k => { A = k.map((a, i) => (i < 6 ? (a === 'O' ? 'X' : 'O') : a)); submitExam(); return { score: RESULT.g.score, pass: RESULT.g.pass, n: R.jeongsi.items.length, course: R.course }; }, key);
      assert(got.n === 60 && got.course === 'ch1s', '회차 파일이 아니다: ' + JSON.stringify(got));
      assert(got.score === 90 && got.pass === true, '6개 틀리면 90점 통과여야 한다: ' + JSON.stringify(got));
      for (let i = 0; i < 50 && !posted.length; i++) await page.waitForTimeout(100);
      const p = posted[0] || {};
      assert(p.course === 'ch1s' && Number(p.round) === 1 && p.answers && p.answers.length === 60, '저장이 ch1s 1회가 아니다: ' + JSON.stringify([p.course, p.round]));
      assert((p.wrongMis || []).length >= 1 && p.wrongMis.every(m => R1.jeongsi.items.some(x => x.mis === m)), '오개념 이름이 회차 파일과 다르다');
    });

    await test('ch1s · 앱 안 흐름: 채점 → 게이트 → 재시가 retakeC·은행에서 (정시 문장 재노출 0)', async page => {
      await page.goto(BASE + 'index.html?test=1'); await page.waitForTimeout(900);
      const tabs = await page.$$eval('.tabs button', bs => bs.map(b => b.textContent));
      assert(tabs.join(',').indexOf('화학Ⅰ,화학Ⅰ 심화,화학Ⅱ,화학Ⅱ(2022),일반화학') === 0, '과목 탭 순서: ' + tabs.join(','));
      await page.evaluate(() => { courseTab = 'ch1s'; render(); });
      await page.click('.rchip');
      await page.waitForFunction(() => typeof S !== 'undefined' && S.round && S.round.course === 'ch1s' && S.round.jeongsi, null, { timeout: 8000 });
      await page.fill('#f_name', '심화테스트'); await page.fill('#f_school', '테스트중'); await page.fill('#f_grade', '2');
      await page.click('.btnrow button:last-child'); await page.waitForTimeout(400);
      await page.click('.btnrow button:last-child'); await page.waitForTimeout(300);
      await page.evaluate(() => { S.answers = S.keyItems.map((x, i) => (i % 3 === 0 ? (x.a === 'O' ? 'X' : 'O') : x.a)); render(); });
      await page.evaluate(() => doGrade());
      await page.waitForFunction(() => typeof S !== 'undefined' && !!S.graded, null, { timeout: 10000 });
      await page.evaluate(() => afterReport());
      await page.waitForFunction(() => S.view === 'gate', null, { timeout: 10000 });
      const gate = await page.evaluate(() => ({ score: S.graded.score, n: S.gate.gates.length,
        checks: S.gate.gates.map(g => ({ c: g.c, ss: g.checks.map(x => x.s), fb: g.checks.every(x => !!x.fallback) })),
        wrong: S.dx.wrongConcepts.map(w => w.c) }));
      assert(gate.score < 80 && gate.n >= 1, '게이트가 안 섰다: ' + JSON.stringify([gate.score, gate.n]));
      assert(gate.wrong.every(c => /^CH1S-\d{3}$/.test(c)), '틀린 개념 코드가 CH1S 가 아니다');
      const fallback = gate.checks.filter(g => g.fb).length;
      assert(fallback === 0, '은행 문장이 아닌 대체 확인 문제가 ' + fallback + '개');
      gate.checks.forEach(g => g.ss.forEach(st => assert((BANK[g.c].forms || []).some(f => nrm(f.s) === nrm(st)), g.c + ' 확인 문장이 은행에 없다: ' + st)));
      await page.evaluate(() => { S.gate.gates.forEach(g => { g._unlocked = true; }); startRetake(); });
      const rt = await page.evaluate(() => ({ view: S.view, items: S.keyItems.map(x => ({ c: x.c, s: x.s, a: x.a })) }));
      assert(rt.view === 'retake' && rt.items.length === 60, '재시 화면이 아니다: ' + rt.view + ' · ' + rt.items.length);
      const js = {}; R1.jeongsi.items.forEach(x => { js[nrm(x.s)] = 1; });
      const again = rt.items.filter(x => js[nrm(x.s)]);
      assert(again.length === 0, '재시에 정시 문장이 다시 나왔다 ' + again.length + '개: ' + again.slice(0, 2).map(x => x.s).join(' / '));
      const pool = {}; R1.retakeC.forEach(v => v.items.forEach(x => { pool[nrm(x.s)] = 1; }));
      Object.keys(SRC).forEach(c => SRC[c].forms.forEach(f => { pool[nrm(f.s)] = 1; }));
      const stray = rt.items.filter(x => !pool[nrm(x.s)]);
      assert(stray.length === 0, 'retakeC·은행 밖 문장 ' + stray.length + '개');
      assert(rt.items.every(x => /^CH1S-\d{3}$/.test(x.c)), '재시에 다른 과목 개념이 섞였다');
      const asked = {}; rt.items.forEach(x => { asked[x.c] = 1; });
      const miss = gate.wrong.filter(c => !asked[c]);
      assert(miss.length === 0, '틀린 개념이 재시에서 빠졌다: ' + miss.join(','));
      await assertNoOverflow(page, 'ch1s-retake');
    }, { adminGate: true });

    /* 성적표 픽스처 — 심화반 회차 행 */
    const K = '가상중-심화반';
    const row = (course, R, round, wrong, date) => {
      const items = R.jeongsi.items;
      const ans = items.map((it, i) => wrong.indexOf(i) >= 0 ? flip(it.a) : it.a).join('');
      const units = {};
      items.forEach((it, i) => { const u = units[it.u] || (units[it.u] = { u: it.u, t: 0, w: 0 }); u.t++; if (wrong.indexOf(i) >= 0) u.w++; });
      const score = Math.round(10000 * (items.length - wrong.length) / items.length) / 100;
      return { studentKey: K, name: '심화반', school: '가상중', year: '2026', course, round, attempt: '첫 응시',
        score, pass: score >= 80, date, answers: ans, wrongMis: wrong.map(i => items[i].mis), wrongAxes: {},
        units: Object.keys(units).map(k => units[k]), axes: [] };
    };
    const serveRows = async (page, rows) => {
      const A = CE.cumulative(rows)[K];
      await page.route('**/macros/s/**', route => route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, student: 'x', rows, excluded: [], cumulative: A, rank: null, cohort: null }) }));
      await page.goto(BASE + 'report.html?student=x');
      await page.waitForSelector('.ladder', { timeout: 20000 });
      await page.waitForTimeout(600);
    };
    /* 5회: 격자 에너지(38) · 이온화 에너지 주기성(25) · 전기음성도(28) 는 화학Ⅰ DEEP 에도 같은 이름이 있다. */
    const W5 = [38, 25, 28, 3, 12];

    await test('ch1s · 성적표: 심화반 행만으로 그려지고 · 한 겹 더는 코드로 · 강의 문과 도전 링크를 단다', async page => {
      await serveRows(page, [row('ch1s', R5, 5, W5, '2026-09-20')]);
      const r = await page.evaluate(() => {
        const card = [].slice.call(document.querySelectorAll('.card')).filter(e => /한 겹 더/.test((e.querySelector('h2') || {}).textContent || ''))[0];
        return { text: document.body.innerText, lec: document.querySelectorAll('a.leclink').length,
          cbtn: card ? card.querySelectorAll('a.cbtn').length : -1,
          rx: card ? [].slice.call(card.querySelectorAll('.rx')).map(x => ({ nm: x.querySelector('.nm').textContent, ol: (x.querySelector('.ol') || {}).textContent || '' })) : null,
          prereq: !!(typeof PREREQ !== 'undefined' && PREREQ.ch1s), eng: typeof ENGINE !== 'undefined' && !!ENGINE['CH1S-001'] };
      });
      assert(/화학 ?(I|Ⅰ) 심화/.test(r.text), '과목 이름표에 「화학Ⅰ 심화」 가 없다');
      assert(r.lec >= 1, 'ch1s 에 개념 강의 문이 하나도 없다(강의 연결은 8단계에서 켰다)');
      assert(r.rx && r.rx.length >= 1, '통과했는데 「한 겹 더」 카드가 없다');
      assert(r.cbtn === 1, 'ch1s 에 심화 도전 링크가 없다(9단계에 켰다)');
      const byName = {}; Object.keys(SRC).forEach(c => { byName[SRC[c].m] = c; });
      r.rx.forEach(x => {
        const c = byName[x.nm];
        assert(c, '「' + x.nm + '」 가 심화반 개념 이름이 아니다');
        assert(x.ol.indexOf(DEEPS[c]) >= 0, '「' + x.nm + '」 의 한 겹 더가 ' + c + ' 글이 아니다');
        if (DEEPN[x.nm]) assert(x.ol.indexOf(DEEPN[x.nm]) < 0, '「' + x.nm + '」 에 화학Ⅰ 글(이름 키)이 붙었다');
      });
      assert(r.rx.some(x => DEEPN[x.nm]), '픽스처가 화학Ⅰ 과 이름이 같은 개념을 재지 않는다');
      assert(r.prereq && r.eng, '선수 단원(PREREQ.ch1s)·개념 그래프(ENGINE CH1S-)가 없다');
      await assertNoOverflow(page, 'report-ch1s');
    });

    /* 설계 8단계(2026-10-03) — 심화반 개념은 «ch1s/단원|이름» 과목 키로만 강의에 잇는다(tools/lec_link.py SCOPED).
       심화 개념 18개가 화학Ⅰ 과 이름이 같아, 이름 키(LECMAP)로 내려가면 화학Ⅰ 강의·절로 샌다. 여기서 못 박는 것:
       · 화면의 강의 문마다 주소가 표의 그 개념 과목 키 강의·절이고, 꼬리가 ?from=dt&c=ch1s&r=5 (#절 앞)
       · 화학Ⅰ 과 이름이 같은데 절이 다른 개념(분자량·화학식량: 화학Ⅰ 036#s02 · 심화 036#s03)은 과목대로 갈린다
       · 집계의 대표 이름(«동위원소»)·개념 코드(CH1S-025)도 심화반 키로 찾는다 · 강의가 없는 개념은 문을 안 단다 */
    await test('ch1s · 성적표: 개념 강의 문이 심화반 표(과목 키)의 강의·절로 간다', async page => {
      await serveRows(page, [row('ch1s', R5, 5, W5, '2026-09-20')]);
      const lec = JSON.parse(fs.readFileSync(path.join(ROOT, 'concept-lecture-dt.json'), 'utf8'));
      const keyOf = nm => Object.keys(lec.byUnit).filter(k => k.indexOf('ch1s/') === 0 && k.slice(k.indexOf('|') + 1) === nm)[0];
      const url = k => lec.base + lec.lectures[lec.byUnit[k]].file;
      const tail = k => lec.sec[k] ? (lec.sec[k] === 'q' ? '#q' : '#s' + lec.sec[k]) : '';
      const r = await page.evaluate(() => ({
        links: [].slice.call(document.querySelectorAll('.rx')).filter(x => x.querySelector('a.leclink'))
          .map(x => ({ nm: x.querySelector('.nm').textContent, href: x.querySelector('a.leclink').getAttribute('href') })),
        shared: lecFor('분자량·화학식량', 'ch1s', ''), sharedCh1: lecFor('분자량·화학식량', 'ch1', ''),
        code: lecFor('CH1S-025', 'ch1s', ''), canon: lecFor(ChemEngine.misCanon('동위원소 정의'), 'ch1s', ''),
        unit: lecFor('격자 에너지', 'ch1s', 'Ⅲ-1'), none: lecFor('표에 없는 개념', 'ch1s', ''),
        noneHtml: lecLinkHTML('표에 없는 개념', 'ch1s', 'Ⅰ-2', 5),
        note: lecLinkHTML('시성식은 없음', 'ch1s', '', 5) + '|' + (LECNOTE['ch1s/Ⅰ-2|화학식 네 가지'] = '시험용 한 줄', lecLinkHTML('화학식 네 가지', 'ch1s', '', 5))
      }));
      assert(r.links.length >= 1, '심화반 성적표에 강의 문이 붙은 개념이 없다');
      r.links.forEach(x => {
        const k = keyOf(x.nm);
        assert(k, '「' + x.nm + '」 가 심화반 과목 키로 표에 없는데 강의 문이 섰다');
        const want = url(k) + '?from=dt&c=ch1s&r=5' + tail(k);
        assert(x.href === want, '「' + x.nm + '」 강의 주소가 표와 다르다: ' + x.href + ' (기대 ' + want + ')');
      });
      const kS = keyOf('분자량·화학식량');
      assert(r.shared === url(kS) + tail(kS) && /#s03$/.test(r.shared), '심화 「분자량·화학식량」 이 심화반 절로 안 간다: ' + r.shared);
      assert(r.sharedCh1 === lec.base + lec.lectures[lec.map['분자량·화학식량']].file + '#s02', '화학Ⅰ 「분자량·화학식량」 이 바뀌었다: ' + r.sharedCh1);
      assert(r.code === r.shared, '개념 코드로 찾은 강의가 이름으로 찾은 것과 다르다: ' + r.code);
      const kI = keyOf('동위원소 정의');
      assert(r.canon === url(kI) + tail(kI), '대표 이름으로 심화반 강의를 못 찾는다: ' + r.canon);
      const kL = keyOf('격자 에너지');
      assert(kL.indexOf('ch1s/Ⅲ-1|') === 0 && r.unit === url(kL) + tail(kL), '단원을 준 심화반 키가 틀리다: ' + r.unit);
      assert(r.none === '' && r.noneHtml === '', '강의가 없는 심화 개념에 문이 섰다: ' + r.none);
      assert(keyOf('화학식 네 가지') === 'ch1s/Ⅰ-2|화학식 네 가지' && r.note.split('|')[0] === '' && r.note.indexOf('§04 참고 · 시험용 한 줄') > 0, '부분 적합 한 줄이 심화반 키로 안 뜬다: ' + r.note);
    });

    await test('ch1s · 성적표: 화학Ⅰ 행과 함께 있어도 깨지지 않는다', async page => {
      const C1 = n => JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'round_ch1_' + String(n).padStart(2, '0') + '.json'), 'utf8'));
      const rows = [row('ch1', C1(1), 1, [1, 2, 3], '2026-03-01'), row('ch1', C1(2), 2, [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16], '2026-03-08'),
                    row('ch1s', R1, 1, [0, 1, 2, 3], '2026-09-06'), row('ch1s', R5, 5, W5, '2026-09-20')];
      await serveRows(page, rows);
      const txt = await page.evaluate(() => document.body.innerText);
      assert(/화학 ?(I|Ⅰ) 심화/.test(txt), '심화반 이름표가 없다');
      await assertNoOverflow(page, 'report-ch1-ch1s');
    });

    /* 설계 9단계(2026-10-03) — 심화 도전을 켰다. 은행은 심화반 정시 lvl3 문장(회차 파일에서 자동)과
       «두 개념 엮기» 문장(courses/ch1s/challenge_link_ch1s.json → appdata/challenge_link.json → 생성기 → 화면).
       성적표 도전 링크를 그대로 따라가 한 판을 짠다. 여기서 못 박는 것:
       · 성적표 「한 겹 더」 카드에 ch1s 도전 링크가 course=ch1s&round=5&mis=…&stu= 로 선다
       · 한 판 = 약한 개념(넘겨받은 이름의 CH1S 개념 lvl3) + 엮기 6 — 화학Ⅰ 과 같은 이름(격자 에너지 등)이어도 CH1- 로 안 샌다
       · 낸 문장은 모두 심화반 것(화학Ⅰ·Ⅱ·일반화학 은행·엮기 문장 0) · 5회까지 배운 개념 · 엮기는 first_round ≤ 5
       · 기록은 kind:challenge · course ch1s · round 5 · 개념 id 모두 CH1S-
       · 과목 단추에 「화학Ⅰ 심화」 · «준비 중» 화면 없음 · 복습 칩의 강의는 심화반 과목 키(«분자량·화학식량» #s03)
       · 채점 앱 통과 화면(index.html done)에도 ch1s 도전 단추 */
    await test('ch1s · 심화 도전: 성적표 링크 → 약한 개념 lvl3 + 엮기 반반 · 5회까지 · 화학Ⅰ 문장 0 · 기록 course ch1s', async page => {
      const LK = JSON.parse(fs.readFileSync(path.join(ROOT, 'courses', 'ch1s', 'challenge_link_ch1s.json'), 'utf8'));
      const APPLK = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'challenge_link.json'), 'utf8'));
      assert(LK.length === 211 && JSON.stringify(APPLK.filter(e => /^CH1S-/.test(e.c))) === JSON.stringify(LK), '앱 연결 파일의 CH1S- 항목이 원본(211)과 다르다');
      /* 회차 파일에서 따로 센다: 개념이 처음 나온 회차 · 개념별 lvl3 정시 문장 */
      const first = {}, lvl3 = {};
      for (let n = 1; n <= 10; n++) RD(n).jeongsi.items.forEach(it => {
        if (!(first[it.c] <= n)) first[it.c] = n;
        if (it.lvl === 3) (lvl3[it.c] = lvl3[it.c] || {})[it.s] = 1;
      });
      /* 은행 lvl3 확인 문장(n·from 없음)도 심화반 은행에 든다(선생님 결정 2026-10-03) — 정시 lvl3 뒤에 */
      const jsL3 = {}; Object.keys(lvl3).forEach(c => { jsL3[c] = 1; });
      const bankL3 = {};
      Object.keys(SRC).forEach(c => SRC[c].forms.forEach(f => { if (f.lvl === 3 && !('n' in f) && !('from' in f)) { (bankL3[c] = bankL3[c] || {})[f.s] = 1; (lvl3[c] = lvl3[c] || {})[f.s] = 1; } }));
      const linkOk = {}; LK.forEach(e => { linkOk[e.s] = e; });
      /* 1) 성적표의 도전 링크. 5회 오답 7개 — 은행에 lvl3 문장이 있는 개념만 골랐다(심화 개념 211개 중 95개만
            lvl3 문장이 있다). 격자 에너지·순차 이온화 에너지(화학Ⅰ)·배위 결합(일반화학)은 다른 과목과 이름이 같고,
            «분자 결정 녹는점» 은 대표 이름이 «분자 결정» 이다. */
      const WC = [38, 27, 47, 54, 5, 15, 24];
      await serveRows(page, [row('ch1s', R5, 5, WC, '2026-09-20')]);
      const href = await page.evaluate(() => {
        const card = [].slice.call(document.querySelectorAll('.card')).filter(e => /한 겹 더/.test((e.querySelector('h2') || {}).textContent || ''))[0];
        const a = card && card.querySelector('a.cbtn'); return a ? a.getAttribute('href') : null;
      });
      assert(href, 'ch1s 성적표에 심화 도전 링크가 없다');
      const u = new URL(href, BASE);
      assert(u.searchParams.get('course') === 'ch1s' && u.searchParams.get('round') === '5' && u.searchParams.get('stu') === 'x', '도전 링크가 과목·회차·학생을 안 넘긴다: ' + href);
      const mis = (u.searchParams.get('mis') || '').split('|').filter(Boolean);
      assert(mis.length >= 3, '&mis= 에 이번 회차 오답 개념이 없다: ' + mis.join('|'));
      /* 2) 그 링크로 도전 화면 — 기록 POST 를 받는다 */
      const posts = [];
      await page.unroute('**/macros/s/**');
      await page.route('**/macros/s/**', route => {
        const req = route.request();
        if (req.method() === 'POST') posts.push(JSON.parse(req.postData() || '{}'));
        return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
      });
      await page.goto(BASE + 'challenge.html' + u.search); await page.waitForTimeout(400);
      const pre = await page.evaluate(names => {
        const k = names.map(m => misKey(m));
        return { h1: document.querySelector('h1').textContent, start: !!document.querySelector('button.btn'),
          ch1sBank: (CHALLENGE_BANK.CH1S || []).length,
          /* 넘겨받은 이름이 CHALLENGE_MIS 에서 닿는 개념 — 과목을 안 거르면 CH1- 도 걸린다(검사 전제) */
          hit: k.map(m => CHALLENGE_MIS[m] || []),
          shared: ['격자 에너지', '순차 이온화 에너지', '배위 결합'].map(m => CHALLENGE_MIS[m] || []) };
      }, mis);
      assert(pre.start && !/준비 중/.test(pre.h1) && pre.ch1sBank > 0, '«준비 중» 이거나 시작 단추가 없다: ' + pre.h1);
      pre.shared.forEach(l => assert(l.some(c => !/^CH1S-/.test(c)) && l.some(c => /^CH1S-/.test(c)), '검사 전제: 같은 이름이 심화반·다른 과목 개념에 함께 걸려야 한다 ' + JSON.stringify(pre.shared)));
      const weakSet = {}; pre.hit.forEach(l => l.forEach(c => { if (/^CH1S-/.test(c) && first[c] <= 5 && lvl3[c]) weakSet[c] = 1; }));
      const leak = [].concat.apply([], pre.hit).filter(c => !/^CH1S-/.test(c));
      assert(leak.length >= 1, '검사 전제: 넘겨받은 이름 가운데 화학Ⅰ 개념에도 걸리는 것이 있어야 샌 것을 잰다');
      const wantWeak = Math.min(6, Object.keys(weakSet).length);
      assert(wantWeak === 6, '검사 전제: 약한 개념이 은행에 6개 이상 있어야 한다 ' + JSON.stringify(Object.keys(weakSet)));
      const runs = await page.evaluate(() => {
        const out = [];
        for (let t = 0; t < 40; t++) { start(); out.push(S.qs.map(q => ({ c: q.c, c2: q.c2 || null, s: q.s, a: q.a, kind: q.kind }))); }
        return out;
      });
      const other = await page.evaluate(() => {
        const o = {};
        ['CH1', 'CH2', 'GC'].forEach(p => (CHALLENGE_BANK[p] || []).forEach(c => c.forms.forEach(f => { o[f.s] = 1; })));
        CHALLENGE_LINK.forEach(e => { if (!/^CH1S-/.test(e.c)) o[e.s] = 1; });
        return o;
      });
      runs.forEach(qs => {
        const k = x => qs.filter(q => q.kind === x).length;
        assert(qs.length === 12, '12문항이 아니다: ' + qs.length);
        assert(k('weak') === wantWeak && k('link') === 6, '약한 개념 ' + wantWeak + ' · 엮기 6 이 아니다: ' + k('weak') + ' · ' + k('link'));
        qs.forEach(q => {
          assert(/^CH1S-\d{3}$/.test(q.c) && (!q.c2 || /^CH1S-\d{3}$/.test(q.c2)), '심화반 밖 개념: ' + q.c + ' ' + q.c2);
          assert(!other[q.s], '다른 과목 문장이 섞였다: ' + q.s);
          if (q.kind === 'link') {
            const e = linkOk[q.s];
            assert(e && e.c === q.c && e.c2 === q.c2 && e.a === q.a && e.first_round <= 5 && first[q.c] <= 5 && first[q.c2] <= 5, '엮기 문장이 원본과 다르거나 5회 뒤 것이다: ' + q.s);
          } else {
            assert(first[q.c] <= 5, '5회까지 안 배운 개념: ' + q.c + ' (' + first[q.c] + '회)');
            assert(lvl3[q.c] && lvl3[q.c][q.s], q.c + ' 의 정시 lvl3·은행 lvl3 문장이 아니다: ' + q.s);
            if (q.kind === 'weak') assert(weakSet[q.c], '넘겨받지 않은 개념을 약한 개념이라 셌다: ' + q.c);
          }
        });
      });
      /* 2-1) 정시 lvl3 이 없는 개념도 은행 lvl3 확인 문장으로 «약한 개념» 에 나온다 */
      const noJs = Object.keys(bankL3).filter(c => !jsL3[c] && first[c] <= 5).slice(0, 4);
      assert(noJs.length === 4, '검사 전제: 5회까지 정시 lvl3 이 없고 은행 lvl3 만 있는 개념이 4개 있어야 한다');
      await page.goto(BASE + 'challenge.html?course=ch1s&round=5&mis=' + encodeURIComponent(noJs.map(c => SRC[c].m).join('|'))); await page.waitForTimeout(300);
      const wk = await page.evaluate(() => { const o = []; for (let t = 0; t < 10; t++) { start(); o.push(S.qs.filter(q => q.kind === 'weak').map(q => ({ c: q.c, s: q.s }))); } return o; });
      wk.forEach(w => {
        assert(w.length === 4, '정시 lvl3 이 없는 약한 개념 4개가 다 안 나왔다: ' + JSON.stringify(w));
        w.forEach(q => assert(noJs.indexOf(q.c) >= 0 && bankL3[q.c][q.s], '은행 lvl3 확인 문장이 아니다: ' + q.c + ' ' + q.s));
      });
      await page.goto(BASE + 'challenge.html' + u.search); await page.waitForTimeout(300);
      /* 3) 다 풀면 기록은 course ch1s */
      await page.evaluate(() => { start(); S.ans = S.qs.map((q, i) => i % 3 === 0 ? (q.a === 'O' ? 'X' : 'O') : q.a); submit(); });
      await page.waitForFunction(() => /저장됨/.test((document.getElementById('savest') || {}).textContent || ''), null, { timeout: 5000 });
      assert(posts.length === 1, '기록을 한 번 보내야 한다: ' + posts.length);
      const p = posts[0];
      assert(p.kind === 'challenge' && p.course === 'ch1s' && p.round === 5 && p.stu === 'x' && p.n === 12 && p.linkN === 6 && p.weakN === wantWeak, '보낸 꼴이 틀리다: ' + JSON.stringify(p));
      assert(p.concepts.length === 12 && p.concepts.every(c => /^CH1S-\d{3}(\+CH1S-\d{3})?$/.test(c)), '기록한 개념 id 가 심화반 것이 아니다: ' + p.concepts.join(','));
      await assertNoOverflow(page, 'challenge-ch1s');
      /* 4) 복습 칩의 강의 — 심화반 과목 키(화학Ⅰ 과 이름이 같아도) */
      const lec = JSON.parse(fs.readFileSync(path.join(ROOT, 'concept-lecture-dt.json'), 'utf8'));
      await page.waitForFunction(() => LEC != null, null, { timeout: 5000 });
      const lf = await page.evaluate(() => ({ s: lecFor('분자량·화학식량'), none: lecFor('표에 없는 개념') }));
      const kS = Object.keys(lec.byUnit).filter(k => /^ch1s\//.test(k) && k.slice(k.indexOf('|') + 1) === '분자량·화학식량')[0];
      assert(kS && lf.s === lec.base + lec.lectures[lec.byUnit[kS]].file + '#s' + lec.sec[kS] && /#s03$/.test(lf.s), '심화 「분자량·화학식량」 강의가 심화반 절이 아니다: ' + lf.s);
      assert(lf.none === '', '강의가 없는 심화 개념에 강의가 붙었다: ' + lf.none);
      await page.goto(BASE + 'challenge.html?course=ch1&round=18'); await page.waitForTimeout(300);
      await page.evaluate(() => start());
      await page.waitForFunction(() => LEC != null, null, { timeout: 5000 });
      const l1 = await page.evaluate(() => lecFor('분자량·화학식량'));
      assert(/#s02$/.test(l1), '화학Ⅰ 「분자량·화학식량」 강의가 바뀌었다: ' + l1);
      /* 5) 과목 단추 */
      await page.goto(BASE + 'challenge.html'); await page.waitForTimeout(400);
      const picks = await page.$$eval('.rpick', bs => bs.map(b => b.textContent));
      assert(picks.join(',') === '화학Ⅰ,화학Ⅰ 심화,화학Ⅱ,화학Ⅱ(2022),일반화학', '과목 단추: ' + picks.join(','));
      /* 6) 엮기가 아직 없는 회차(1회)도 배운 개념만 — 1회 엮기 문장 42개 가운데서 */
      await page.goto(BASE + 'challenge.html?course=ch1s&round=1'); await page.waitForTimeout(300);
      const r1 = await page.evaluate(() => { const o = []; for (let t = 0; t < 20; t++) { start(); o.push(S.qs.map(q => ({ c: q.c, c2: q.c2 || null, kind: q.kind }))); } return o; });
      r1.forEach(qs => qs.forEach(q => assert(first[q.c] === 1 && (!q.c2 || first[q.c2] === 1), '1회 범위 밖: ' + q.c + ' ' + q.c2)));
    });

    await test('ch1s · 채점 앱 통과 화면에 심화 도전 단추 (course=ch1s&round=N)', async page => {
      await page.goto(BASE + 'index.html?test=1'); await page.waitForTimeout(900);
      await page.evaluate(() => { courseTab = 'ch1s'; render(); });
      await page.click('.rchip');
      await page.waitForFunction(() => typeof S !== 'undefined' && S.round && S.round.course === 'ch1s' && S.round.jeongsi, null, { timeout: 8000 });
      const h = await page.evaluate(() => { S.name = '심화테스트'; S.attempts = [{ attempt: '정시', score: 95, pass: true }]; S.view = 'done'; render();
        const a = document.querySelector('a.challengebtn'); return a ? a.getAttribute('href') : null; });
      const rd = await page.evaluate(() => S.round.round);
      assert(h === 'challenge.html?course=ch1s&round=' + rd, '통과 화면 도전 단추가 없거나 주소가 다르다: ' + h);
    }, { adminGate: true });
  }

  /* ══════════════════════════════════════════════════════════════
     7단계(2차) — 화학1 기록을 심화반에 잇고, 과목이 섞이는 곳을 고쳤다 (2026-10-03)
     학생은 과목과 무관하게 «학교-이름» 키 하나라 성적표·재시는 그 학생의 모든 과목 행을 함께 받는다.
       (i)   ch1+ch1s 학생 성적표에 「화학1에서 이어 온 기록」이 맞는 심화 개념으로 뜬다
       (ii)  ch1s 재시가 화학1에서 본 문장을 피하고 틀린 문장을 안 낸다 — 같은 입력이면 같은 재시
       (iii) 한 과목 학생(ch1 · ch2)의 성적표·재시는 고치기 전과 글자까지 같다(tests/fixtures/single_course_snapshot.json)
       (iv)  ch1+ch2 학생은 보고 있는 과목 하나로 정리된다 — 복습 시점·이번 회차·단원 누적이 과목별로 갈린다
     ══════════════════════════════════════════════════════════════ */
  {
    const CE = require(path.join(ROOT, 'chemengine.js'));
    const LINK = JSON.parse(fs.readFileSync(path.join(ROOT, 'courses', 'ch1s', 'link_ch1.json'), 'utf8'));
    const BANK = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'forms_bank.json'), 'utf8'));
    const RF = (c, n) => JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'round_' + c + '_' + String(n).padStart(2, '0') + '.json'), 'utf8'));
    const flip = a => (a === 'O' ? 'X' : 'O');
    const SNAP = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'single_course_snapshot.json'), 'utf8'));
    const mk = (K, course, round, attempt, wrong, date, extra) => {
      const items = RF(course, round).jeongsi.items;
      const ans = items.map((it, i) => wrong.indexOf(i) >= 0 ? flip(it.a) : it.a).join('');
      const units = {};
      items.forEach((it, i) => { const u = units[it.u] || (units[it.u] = { u: it.u, t: 0, w: 0 }); u.t++; if (wrong.indexOf(i) >= 0) u.w++; });
      const score = Math.round(10000 * (items.length - wrong.length) / items.length) / 100;
      return Object.assign({ studentKey: K, name: '이음', school: '가상고', year: '2', course, round, attempt, score, pass: score >= 80, date,
        answers: ans, wrongMis: wrong.map(i => items[i].mis), wrongAxes: {}, units: Object.keys(units).map(k => units[k]), axes: [], isTest: false }, extra || {});
    };
    /* 성적표 창구 흉내 — 서버처럼 ?c= 를 받아 그 과목으로 정리한다(cumulative 는 저장소 엔진). 받은 주소를 모은다. */
    const serve = async (page, rows, K, opts) => {
      opts = opts || {};
      const got = [];
      page.on('request', rq => { const u = rq.url(); if (u.startsWith(BASE)) got.push(u.slice(BASE.length).split('?')[0]); });
      await page.route('**/macros/s/**', route => {
        const u = new URL(route.request().url()), c = u.searchParams.get('c') || '';
        const A = opts.oldServer ? CE.cumulative(rows.map(r => Object.assign({}, r, { course: r.course })))[K] : CE.cumulative(rows, c)[K];
        if (opts.oldServer) { delete A.course; delete A.courses; }
        return route.fulfill({ status: 200, contentType: 'application/json',
          body: JSON.stringify({ ok: true, student: 'x', rows, excluded: [], cumulative: A, rank: opts.rank || null, cohort: null, sameName: !!opts.sameName }) });
      });
      await page.goto(BASE + 'report.html?student=x' + (opts.c ? '&c=' + opts.c : ''));
      await page.waitForSelector('.ladder', { timeout: 20000 });
      await page.waitForLoadState('networkidle'); await page.waitForTimeout(400);
      return got;
    };

    /* ── (i) 화학1 → 심화 · 성적표 ── */
    const K1 = '가상고-이음';
    const C1T = ['CH1S-012', 'CH1S-108', 'CH1S-027'];       // 동위원소 정의 · 루이스 구조·전자쌍 · 몰 질량
    const wrongTo = (course, round, set, also) => RF(course, round).jeongsi.items.map((x, i) => i).filter(i => {
      const x = RF(course, round).jeongsi.items[i]; return set.indexOf(course === 'ch1' ? LINK.map[x.c] : x.c) >= 0 || (also && also(i));
    });
    const molCh1 = RF('ch1', 6).jeongsi.items.filter(x => LINK.map[x.c] === 'CH1S-027').map(x => x.c);
    const ROWS1 = [];
    for (let r = 1; r <= 6; r++) ROWS1.push(mk(K1, 'ch1', r, '첫 응시', wrongTo('ch1', r, C1T, i => i % 9 === 4), '2026-03-0' + r + 'T01:00:00Z'));
    /* 6회 재시: 몰 질량 자리(화학1 코드)를 다 맞혔다 — 재시 서명(retakeCids · retakeKeys)으로 «재시에서 고침» */
    ROWS1.push(Object.assign(mk(K1, 'ch1', 6, '재시', [], '2026-03-07T01:00:00Z'),
      { answers: molCh1.map(() => 'O').join(''), retakeCids: molCh1.join(','), retakeKeys: molCh1.map(() => 'O').join(''), wrongMis: [] }));
    ROWS1.push(mk(K1, 'ch1s', 1, '첫 응시', wrongTo('ch1s', 1, ['CH1S-012'], i => i % 7 === 3), '2026-09-07T01:00:00Z'));
    ROWS1.push(mk(K1, 'ch1s', 2, '첫 응시', wrongTo('ch1s', 2, [], i => i % 6 === 1), '2026-09-14T01:00:00Z'));

    /* 동명이인(선생님 2026-11-16): 서버가 sameName 을 주면 머리말 이름 옆에 학교를 붙인다. 아니면 그대로. */
    await test('성적표 · 동명이인이면 이름(학교) 학생', async page => {
      const rows = [mk('가상고-이음', 'ch1', 1, '첫 응시', [1, 2], '2026-03-01T01:00:00Z')];
      await serve(page, rows, '가상고-이음', { sameName: true });
      const head = await page.evaluate(() => (document.querySelector('header .m') || document.querySelector('.who') || {}).innerText || '');
      assert(/이음\(가상고\)/.test(head) && (head.match(/가상고/g) || []).length === 1, '머리말에 학교가 안 붙었거나 두 번 나온다: ' + head);
    });
    await test('성적표 · 동명이인이 아니면 이름만', async page => {
      const rows = [mk('가상고-이음', 'ch1', 1, '첫 응시', [1, 2], '2026-03-01T01:00:00Z')];
      await serve(page, rows, '가상고-이음', {});
      const head = await page.evaluate(() => (document.querySelector('header .m') || document.querySelector('.who') || {}).innerText || '');
      assert(/이음/.test(head) && !/이음\(/.test(head), '동명이인이 아닌데 학교가 붙었다: ' + head);
    });

    await test('7단계 2차 (i) · ch1+ch1s 학생 성적표에 「화학1에서 이어 온 기록」 — 맞는 심화 개념 · 심화반에서 다시 물었는지', async page => {
      const got = await serve(page, ROWS1, K1);
      const its = {}; for (let r = 1; r <= 6; r++) its['ch1#' + r] = RF('ch1', r).jeongsi.items;
      const co = CE.carryOver(ROWS1, its, LINK), cv = CE.carryView(ROWS1, co, 'ch1s');
      const r = await page.evaluate(() => ({
        text: document.getElementById('app').innerText,
        cv: typeof CARRYV !== 'undefined' ? CARRYV : null, latest: latest.course + '#' + latest.round,
        tabs: [].slice.call(document.querySelectorAll('nav.crstabs a')).map(a => (a.getAttribute('aria-current') ? '*' : '') + a.textContent),
        c1rx: [].slice.call(document.querySelectorAll('.rx.c1')).map(x => ({ nm: x.querySelector('.nm').textContent, tag: (x.querySelector('.c1tag') || {}).textContent, line: (x.querySelector('.c1line') || {}).textContent, ol: (x.querySelector('.ol') || {}).textContent || '' })),
      }));
      assert(r.latest === 'ch1s#2', '이번 회차가 심화반 2회가 아니다: ' + r.latest);
      assert(r.tabs.join(',') === '화학Ⅰ,*화학Ⅰ 심화', '과목 고르기: ' + r.tabs.join(','));   // 과목 이름 통일(2026-10-07)
      assert(r.text.indexOf('화학1에서 이어 온 기록') >= 0, '「화학1에서 이어 온 기록」 이 없다');
      assert(JSON.stringify(r.cv) === JSON.stringify(cv), '화면의 이어 온 기록이 엔진(carryOver·carryView)과 다르다');
      const nm = c => LINK.names[c];
      const byNm = {}; r.c1rx.forEach(x => { byNm[x.nm] = x; });
      C1T.forEach(c => assert(byNm[nm(c)], '「' + nm(c) + '」(' + c + ') 이 화학1 기록 합산 고질로 안 섰다: ' + Object.keys(byNm).join(',')));
      r.c1rx.forEach(x => assert(x.tag === '화학1 기록 합산', x.nm + ' 꼬리표: ' + x.tag));
      assert(/심화반에서는 아직 안 물음/.test(byNm[nm('CH1S-108')].line), '루이스 구조: 심화반에서 안 물은 것을 말하지 않는다: ' + byNm[nm('CH1S-108')].line);
      assert(/심화반 1회에서 다시 물어 또 틀림/.test(byNm[nm('CH1S-012')].line), '동위원소 정의: 심화반에서 또 틀린 것을 말하지 않는다: ' + byNm[nm('CH1S-012')].line);
      assert(/재시에서 고침/.test(byNm[nm('CH1S-027')].line) && /다시 물어 맞힘/.test(byNm[nm('CH1S-027')].line), '몰 질량: 화학1 재시에서 고침 · 심화반에서 맞힘: ' + byNm[nm('CH1S-027')].line);
      /* 핵심 글은 심화반 글(코드로 찾는다) — 이름이 같은 화학1 글이 아니다 */
      const SRCN = JSON.parse(fs.readFileSync(path.join(ROOT, 'courses', 'ch1s', 'forms_bank_ch1s.json'), 'utf8'));
      const ol12 = (SRCN['CH1S-012'].reading || {}).oneline || '';
      if (ol12) assert(byNm[nm('CH1S-012')].ol.indexOf(ol12.replace(/\*\*/g, '').slice(0, 12)) >= 0, '동위원소 정의 핵심이 심화반 글이 아니다: ' + byNm[nm('CH1S-012')].ol);
      /* 필요한 것만 받았다: 대응표 하나 + 답안 있는 화학1 회차 6개 */
      assert(got.filter(u => u === 'courses/ch1s/link_ch1.json').length === 1, '대응표를 안 받았다(또는 여러 번): ' + got.filter(u => /link_/.test(u)).length);
      const r1 = got.filter(u => /^appdata\/round_ch1_\d\d\.json$/.test(u)).filter((u, i, a) => a.indexOf(u) === i).sort();
      assert(r1.join(',') === [1, 2, 3, 4, 5, 6].map(n => 'appdata/round_ch1_0' + n + '.json').join(','), '화학1 회차 파일: ' + r1.join(','));
      await assertNoOverflow(page, 'report-carry');
    });

    await test('7단계 2차 (i) · 심화반에서 세 번 이상 물으면 심화반 기록이 우선 · 화학1 행이 없으면 아무것도 안 받는다', async page => {
      /* 엔진: 같은 개념을 심화반 3회에서 물어 다 맞혔으면 이어 온 고질이 판단에서 빠진다(own3) */
      const t = 'CH1S-001', name = LINK.names[t];
      const carry = { from: 'ch1', rounds: [1, 2, 3], concepts: {}, chronic: [t], weak: [t] };
      carry.concepts[t] = { c: t, m: name, asked: 3, wrong: 3, rounds: [1, 2, 3], wrongRounds: [1, 2, 3], fixed: false };
      const askR = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].filter(r => CE.roundMisOf('ch1s', r).indexOf(CE.misCanon(name)) >= 0);
      assert(askR.length >= 3, name + ' 을 묻는 심화반 회차가 셋이 안 된다');
      const own = n => askR.slice(0, n).map(r => ({ course: 'ch1s', round: r, attempt: '첫 응시', wrongMis: [] }));
      const v2 = CE.carryView(own(2), carry, 'ch1s').list[0], v3 = CE.carryView(own(3), carry, 'ch1s').list[0];
      assert(v2.chronic && !v2.own3 && v2.own.asked === 2 && v2.own.last === 'ok', '두 번 물어 맞혔으면 아직 합산(3/5 → 고질): ' + JSON.stringify(v2));
      assert(!v3.chronic && v3.own3, '세 번 물으면 심화반 기록만(이어 온 고질은 빠진다): ' + JSON.stringify(v3));
      /* 화면: 심화반 행만 있는 학생은 대응표·화학1 회차를 하나도 안 받는다 */
      const only = ROWS1.filter(x => x.course === 'ch1s');
      const got = await serve(page, only, K1);
      assert(!got.some(u => /link_ch1|round_ch1_/.test(u)), '화학1 행이 없는데 받았다: ' + got.filter(u => /link_ch1|round_ch1_/.test(u)).join(','));
      const txt = await page.evaluate(() => document.getElementById('app').innerText);
      assert(txt.indexOf('화학1에서 이어 온 기록') < 0 && !(await page.$('nav.crstabs')), '한 과목인데 이어 온 기록·과목 고르기가 섰다');
    });

    /* ── (ii) 재시 · 게이트가 화학1에서 본 문장을 피한다 ── */
    const K2 = '가상고-재시이음';
    const ROWS2 = [];
    for (let r = 1; r <= 6; r++) ROWS2.push(mk(K2, 'ch1', r, '첫 응시', RF('ch1', r).jeongsi.items.map((x, i) => i).filter(i => i % 5 === 0), '2026-03-0' + r + 'T01:00:00Z'));
    const S1 = RF('ch1s', 1);
    ROWS2.push(mk(K2, 'ch1s', 1, '첫 응시', S1.jeongsi.items.map((x, i) => i).filter(i => i % 3 === 0), '2026-09-07T01:00:00Z'));
    const its2 = {}; for (let r = 1; r <= 6; r++) its2['ch1#' + r] = RF('ch1', r).jeongsi.items;
    const CO2 = CE.carryOver(ROWS2, its2, LINK);
    /* bal: 정답 O/X 반반(2026-12-10) — 앱 안 흐름은 첫 응시가 «지금» 이라 ChemEngine.balanceOn(지금) 을 따른다.
       재시 링크는 그 행의 날짜(이 픽스처는 옛 날짜 → 꺼짐)를 따른다. */
    const engineRetake = (withCarry, bal) => {
      const items = S1.jeongsi.items, first = ROWS2[ROWS2.length - 1];
      const g = CE.gradeAttempt(first.answers.split(''), items, S1.scoring), dx = CE.diagnose(g, BANK), seen = {}, ws = {};
      items.forEach(x => { seen[CE.norm(x.s)] = 1; }); g.perItem.forEach((p, i) => { if (!p.ok) ws[CE.norm(items[i].s)] = 1; });
      if (withCarry) { Object.keys(CO2.seen).forEach(k => { seen[k] = 1; }); Object.keys(CO2.wrongStmts).forEach(k => { ws[k] = 1; }); }
      const gate = CE.buildGate(dx.wrongConcepts, BANK, seen, { balance: !!bal });
      const rt = CE.buildRetake(2, S1.retakeC, dx.wrongConcepts.map(w => w.c).filter(Boolean), BANK, seen, ws, CE.lvlOn('ch1s', 1) ? items : false, { balance: !!bal, review: [] });
      return { gate: gate.gates.map(x => x.checks.map(c => c.s)), retake: rt.items.map(x => (x.c || '') + '|' + x.s + '=' + x.a) };
    };
    const hits = st => ({ seen: st.filter(s => CO2.seen[CE.norm(s)]).length, wrong: st.filter(s => CO2.wrongStmts[CE.norm(s)]).length });
    const stmts = o => [].concat.apply([], o.gate).concat(o.retake.map(x => x.split('|')[1].replace(/=[OX]$/, '')));
    /* 게이트는 화면이 뿌리 차례로 다시 늘어놓는다(applyRootOrder) — 확인 문장 묶음을 차례 없이 맞대고, 재시는 차례까지 맞댄다. */
    const same = (x, y) => JSON.stringify(x.retake) === JSON.stringify(y.retake)
      && JSON.stringify(x.gate.map(g => g.join('|')).sort()) === JSON.stringify(y.gate.map(g => g.join('|')).sort());

    await test('7단계 2차 (ii) · ch1s 재시·게이트가 화학1에서 본 문장을 피하고 틀린 문장을 안 낸다 · 같은 입력이면 같은 재시', async page => {
      const noC = engineRetake(false), wC = engineRetake(true);
      const h0 = hits(stmts(noC)), h1 = hits(stmts(wC));
      assert(h0.seen + h0.wrong > 0, '픽스처가 화학1 문장을 재지 않는다(이을 것이 없어도 같은 재시): ' + JSON.stringify(h0));
      assert(h1.seen === 0 && h1.wrong === 0, '화학1에서 본 문장이 남았다: ' + JSON.stringify(h1));
      const mock = p => p.route('**/script.google.com/**', route => {
        const u = route.request().url();
        if (u.includes('student=')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, student: K2, rows: ROWS2, excluded: [], cumulative: null, rank: null, cohort: null }) });
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, updated: false, reportLink: 'https://example.test/r' }) });
      });
      await mock(page);
      const one = async () => {
        await page.goto(BASE + 'index.html?retake=abcdef0123456&c=ch1s&r=1');
        await page.waitForFunction(() => typeof S !== 'undefined' && S && S.view === 'gate', null, { timeout: 20000 });
        return page.evaluate(() => { const gate = S.gate.gates.map(g => g.checks.map(c => c.s)); startRetake(); return { gate, retake: S.keyItems.map(x => (x.c || '') + '|' + x.s + '=' + x.a) }; });
      };
      const a = await one(), b = await one();
      assert(JSON.stringify(a) === JSON.stringify(b), '같은 입력에 다른 게이트·재시가 나왔다');
      assert(same(a, wC) && !same(a, noC), '재시 링크의 게이트·재시가 엔진(화학1 문장 더함)과 다르다');
      /* 종이 재시(retakegen.js)도 같은 규칙 — 화학1에서 본·틀린 문장 0, 두 번 만들어도 같다 */
      await page.goto(BASE + 'retake_entry.html');
      await page.waitForFunction(() => !!window.DTRetake, null, { timeout: 20000 });
      const paper = await page.evaluate(async rows => {
        const x = await DTRetake.items({ key: 'k', course: 'ch1s', round: 1, attemptNo: 2, rows }), y = await DTRetake.items({ key: 'k', course: 'ch1s', round: 1, attemptNo: 2, rows });
        return { a: x.items.map(i => i.s), same: JSON.stringify(x.items) === JSON.stringify(y.items), carried: x.carried };
      }, ROWS2);
      assert(paper.same && paper.carried === 6, '종이 재시: 같은 입력 같은 결과 · 화학1 6개 회차: ' + JSON.stringify([paper.same, paper.carried]));
      const hp = hits(paper.a);
      assert(hp.seen === 0 && hp.wrong === 0, '종이 재시에 화학1에서 본 문장: ' + JSON.stringify(hp));
    });

    await test('7단계 2차 (ii) · 앱 안 흐름(채점 → 게이트)도 같은 재시 · 학생 기록을 못 받으면 지금처럼', async page => {
      let fail = false;
      await page.route('**/script.google.com/**', route => {
        const u = route.request().url();
        if (u.includes('student=')) { if (fail) return route.abort(); return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, rows: ROWS2 }) }); }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, updated: false, reportLink: 'https://example.test/r' }) });
      });
      const inApp = async () => {
        await page.goto(BASE + 'index.html?test=1'); await page.waitForTimeout(600);
        await page.evaluate(async ans => {
          const m = MANIFEST.rounds.find(x => x.course === 'ch1s' && x.round === 1);
          S = blank(); S.name = '재시이음'; S.school = '가상고'; S.grade = '2'; S.round = await loadRound(m.data); S.roundId = m.data;
          S.keyItems = S.round.jeongsi.items; S.answers = ans.split(''); S.attemptNo = 1;
          await doGrade(); await afterReport();
        }, ROWS2[ROWS2.length - 1].answers);
        await page.waitForFunction(() => S.view === 'gate', null, { timeout: 15000 });
        return page.evaluate(() => { const gate = S.gate.gates.map(g => g.checks.map(c => c.s)); startRetake(); return { gate, retake: S.keyItems.map(x => (x.c || '') + '|' + x.s + '=' + x.a) }; });
      };
      const a = await inApp();
      const NOWBAL = CE.balanceOn(new Date());
      assert(same(a, engineRetake(true, NOWBAL)), '앱 안 흐름의 게이트·재시가 재시 링크(화학1 문장 더함)와 다르다');
      fail = true;
      const b = await inApp();
      assert(same(b, engineRetake(false, NOWBAL)), '학생 기록을 못 받았는데 지금과 다른 재시가 나왔다');
    }, { adminGate: true });

    /* ── (iii) 한 과목 학생은 글자까지 그대로 ── */
    for (const id of Object.keys(SNAP.students)) {
      await test('7단계 2차 (iii) · ' + id + ' 만 듣는 학생 — 성적표 글·재시·종이 재시·누적이 고치기 전과 같다', async page => {
        const S0 = SNAP.students[id], rows = S0.rows, key = rows[0].studentKey;
        const A = CE.cumulative(rows)[key];
        assert(JSON.stringify(A) === JSON.stringify(S0.A), '엔진 누적이 달라졌다');
        await page.route('**/script.google.com/**', route => {
          const u = route.request().url();
          const body = u.includes('student=') ? { ok: true, student: key, rows, excluded: [], cumulative: A, rank: S0.rank, ranks: [], cohort: null, challenges: [] } : { ok: true };
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
        });
        /* 서술형 연습(2026-10-13)은 기준 글이 찍힌 뒤 생긴 구역이고, 그 글은 은행 문구에 따라 바뀐다 — 여기서는 빼고 맞댄다
           (서술형은 아래 «서술형 연습» 시험들이 따로 잰다) */
        await page.route('**/appdata/essay_*.json', route => route.fulfill({ status: 404, body: 'no' }));
        await page.goto(BASE + 'report.html?student=x');
        await page.waitForSelector('.card.sols', { timeout: 30000 });
        await page.waitForLoadState('networkidle'); await page.waitForTimeout(800);
        /* «다시 묻기»(선생님 결정 C1 · 2027-01)도 기준 글 뒤에 생긴 구역이라 떼고 맞댄다 — 따로 재는 시험이 있다 */
        await page.evaluate(() => { const k = document.getElementById('ask'); if (k) k.remove(); });
        const rep = await page.evaluate(() => document.getElementById('app').innerText);
        /* SNAP_UPDATE=1 — 문항 원문을 고친 뒤(교정) 기준 글을 새로 받는다. 받은 뒤 tools 쪽에서 «띄어쓰기·부호만
           달라졌는지» 따로 대조한다(2026-10-11 화학Ⅰ·Ⅱ·일반화학 전수 교정). */
        const UPD = process.env.SNAP_UPDATE === '1';
        if (UPD) S0.report = rep;
        if (rep !== S0.report) {
          const a = rep.split('\n'), b = S0.report.split('\n'); let i = 0; while (i < a.length && a[i] === b[i]) i++;
          throw new Error('성적표 글이 달라졌다 — ' + (i + 1) + '번째 줄: «' + (a[i] || '') + '» ≠ «' + (b[i] || '') + '»');
        }
        await page.goto(BASE + 'index.html?retake=abcdef0123456&c=' + rows[0].course + '&r=4');
        await page.waitForFunction(() => typeof S !== 'undefined' && S && S.view === 'gate', null, { timeout: 30000 });
        const gate = await page.evaluate(() => S.gate.gates.map(g => (g.c || g.mis || '') + '|' + g.checks.map(c => c.s + '=' + c.a).join(' / ')));
        const retake = await page.evaluate(() => { startRetake(); return S.keyItems.map(x => (x.c || '') + '|' + x.s + '=' + x.a); });
        if (UPD) { S0.gate = gate; S0.retake = retake; }
        assert(JSON.stringify(gate) === JSON.stringify(S0.gate), '재시 링크 게이트가 달라졌다');
        assert(JSON.stringify(retake) === JSON.stringify(S0.retake), '재시 문항이 달라졌다');
        await page.goto(BASE + 'retake_entry.html');
        await page.waitForFunction(() => !!window.DTRetake, null, { timeout: 30000 });
        const paper = await page.evaluate(async a => { const r = await DTRetake.items({ key: a.key, course: a.course, round: 4, attemptNo: 2, rows: a.rows }); return r.items.map(x => (x.c || '') + '|' + x.s + '=' + x.a); }, { key, course: rows[0].course, rows });
        if (UPD) { S0.paper = paper; fs.writeFileSync(path.join(ROOT, 'tests', 'fixtures', 'single_course_snapshot.json'), JSON.stringify(SNAP)); }
        assert(JSON.stringify(paper) === JSON.stringify(S0.paper), '종이 재시가 달라졌다');
      });
    }

    /* ── (iv) ch1+ch2 학생 — 과목별로 갈린다 ── */
    const K4 = '가상고-두과목';
    const ROWS4 = [];
    [1, 2, 3].forEach(r => ROWS4.push(mk(K4, 'ch1', r, '첫 응시', RF('ch1', r).jeongsi.items.map((x, i) => i).filter(i => i % 4 === 0), '2026-03-0' + r + 'T01:00:00Z')));
    [1, 2, 3].forEach(r => ROWS4.push(mk(K4, 'ch2', r, '첫 응시', RF('ch2', r).jeongsi.items.map((x, i) => i).filter(i => i % 5 === 1), '2026-09-0' + r + 'T01:00:00Z')));
    const unitsOf = c => { const u = {}; [1, 2, 3].forEach(r => RF(c, r).jeongsi.items.forEach(x => { u[x.u] = 1; })); return u; };

    await test('7단계 2차 (iv) · ch1+ch2 학생 — 엔진: spacedReview·latest·고질이 과목별로 갈린다', async () => {
      /* 예전: spacedReview 가 회차 번호만으로 묶어 ch1 3회와 ch2 3회를 한 회차로 섞었다 */
      const sr = CE.spacedReview(ROWS4, 3), sr1 = CE.spacedReview(ROWS4, 3, 'ch1'), sr2 = CE.spacedReview(ROWS4, 3, 'ch2');
      const misOf = c => { const m = {}; ROWS4.filter(r => r.course === c).forEach(r => r.wrongMis.forEach(x => { m[CE.misCanon(x)] = 1; })); return m; };
      const m1 = misOf('ch1'), m2 = misOf('ch2');
      assert(sr.length && sr.every(x => m2[x.mis]), '과목을 안 주면 가장 최근 과목(ch2)만: ' + sr.map(x => x.mis).join(','));
      assert(JSON.stringify(sr) === JSON.stringify(sr2), '과목을 안 주면 ch2 를 준 것과 같아야 한다');
      assert(sr1.length && sr1.every(x => m1[x.mis]), 'ch1 을 주면 ch1 개념만: ' + sr1.map(x => x.mis).join(','));
      const one = CE.spacedReview(ROWS4.filter(r => r.course === 'ch2'), 3);
      assert(JSON.stringify(one) === JSON.stringify(sr2), '한 과목 행만 줬을 때와 같아야 한다');
      const A = CE.cumulative(ROWS4)[K4], A1 = CE.cumulative(ROWS4, 'ch1')[K4];
      assert(A.course === 'ch2' && A.trend.every(t => t.course === 'ch2') && A.trend.length === 3 && A.coverageRound === 3, 'latest 가 가장 최근 과목(ch2)이 아니다');
      assert(A1.course === 'ch1' && A1.trend.every(t => t.course === 'ch1'), '?c=ch1 이 화학1로 정리되지 않았다');
      assert(JSON.stringify(A.courses) === '["ch1","ch2"]', '과목 목록: ' + JSON.stringify(A.courses));
      /* 날짜가 없으면 예전 순서(글자순 마지막) */
      const nd = ROWS4.map(r => Object.assign({}, r, { date: '' }));
      assert(CE.cumulative(nd)[K4].course === 'ch2' && CE.focusCourse(nd.slice().reverse()).course === 'ch2', '날짜가 없을 때 예전 순서가 아니다');
      /* 화학1 을 나중에 봤으면 화학1 */
      const late1 = ROWS4.map(r => Object.assign({}, r, { date: r.course === 'ch1' ? '2026-10-0' + r.round : r.date }));
      assert(CE.cumulative(late1)[K4].course === 'ch1', '가장 최근 날짜의 과목이 아니다');
    });

    await test('7단계 2차 (iv) · ch1+ch2 학생 성적표 — 이번 회차·복습 시점·단원 누적이 보고 있는 과목만 · 과목 고르기', async page => {
      await serve(page, ROWS4, K4);
      const read = () => page.evaluate(() => ({
        latest: latest.course + '#' + latest.round, who: (document.querySelector('.hero .who') || {}).textContent || '',
        units: [].slice.call(document.querySelectorAll('.heatrow')).map(e => e.textContent),
        aggUnits: aggFromRows().units.map(u => u.u),
        rv: [].slice.call(document.querySelectorAll('.rvrow .rvm')).map(e => e.textContent),
        trendN: A.trend.length, rows: allRows.map(r => r.course).filter((c, i, a) => a.indexOf(c) === i),
        tabs: [].slice.call(document.querySelectorAll('nav.crstabs a')).map(a => (a.getAttribute('aria-current') ? '*' : '') + a.getAttribute('href')),
      }));
      const u1 = unitsOf('ch1'), u2 = unitsOf('ch2');
      let r = await read();
      assert(r.latest === 'ch2#3' && /화학 ?(II|Ⅱ)/.test(r.who), '이번 회차가 화학Ⅱ 3회가 아니다: ' + r.latest + ' ' + r.who);
      assert(r.trendN === 3 && r.rows.join(',') === 'ch2', '누적·행이 화학Ⅱ 만이 아니다: ' + r.trendN + ' ' + r.rows);
      assert(r.aggUnits.length && r.aggUnits.every(u => u2[u] && !u1[u]), '단원 누적에 화학Ⅰ 단원이 섞였다: ' + r.aggUnits.join(','));
      const m2 = {}; ROWS4.filter(x => x.course === 'ch2').forEach(x => x.wrongMis.forEach(m => { m2[CE.misCanon(m)] = 1; }));
      assert(r.rv.every(m => m2[m]), '복습 시점에 다른 과목 개념: ' + r.rv.join(','));
      assert(r.tabs.length === 2 && /c=ch1/.test(r.tabs[0]) && /^\*.*c=ch2/.test(r.tabs[1]), '과목 고르기: ' + r.tabs.join(' | '));
      /* 화학Ⅰ 단추 → 화학Ⅰ 로 정리(서버가 ?c= 를 받는다) */
      await page.goto(BASE + 'report.html?student=x&c=ch1'); await page.waitForSelector('.ladder', { timeout: 20000 }); await page.waitForTimeout(500);
      r = await read();
      assert(r.latest === 'ch1#3' && /화학 ?(I|Ⅰ) /.test(r.who + ' ') && r.rows.join(',') === 'ch1', '?c=ch1 이 화학Ⅰ 이 아니다: ' + r.latest + ' ' + r.rows);
      assert(r.aggUnits.every(u => u1[u] && !u2[u]), '화학Ⅰ 단원 누적에 화학Ⅱ 단원: ' + r.aggUnits.join(','));
      assert(/^\*.*c=ch1/.test(r.tabs[0]), '화학Ⅰ 단추가 눌린 상태가 아니다');
      await assertNoOverflow(page, 'report-two-courses');
    });

    await test('7단계 2차 (iv) · 옛 서버(과목을 안 고른 누적)를 받아도 화면이 보고 있는 과목으로 다시 센다', async page => {
      await serve(page, ROWS4, K4, { oldServer: true, rank: { round: 3, avg: 70, score: 80, per100: 30, n: 9, sd: 8, dist: [0, 0, 0, 0, 0, 1, 3, 3, 2, 0] } });
      const r = await page.evaluate(() => ({ latest: latest.course + '#' + latest.round, trend: A.trend.map(t => t.course).join(','), rank: !!document.querySelector('.rankcard') }));
      assert(r.latest === 'ch2#3' && r.trend === 'ch2,ch2,ch2', '옛 서버 누적을 다시 세지 않았다: ' + JSON.stringify(r));
      assert(!r.rank, '어느 과목 것인지 모르는 석차를 실었다');
    });
  }

  /* ── 설문 「화학1 돌아보기」(2026-10-04) ── 시험이 아니다: 정답·점수·맞고 틀림이 화면에 안 나온다 */
  {
    const SVD = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'survey_ch1.json'), 'utf8'));
    const BAD = /정답|점수|채점|오답|맞았|틀렸|틀림|맞음|오개념|정답률|등수|석차|신호/;
    /* 소개 글의 «정답도 점수도 없어요» 같은 안심 말은 뺀다(부정으로만 쓰였는지 따로 본다) */
    /* 문항 글(선생님이 쓴 설문 문장, 예: «시험 점수보다 이해가…»)도 뺀다 — 여기서 잡는 것은 화면이 덧붙인 말이다 */
    const scrub = t => [SVD.intro].concat(SVD.items.map(x => x.s)).reduce((acc, q) => acc.split(q).join(''), t);
    await test('survey · 100문항 답하고 제출하면 보내는 몸이 맞고 화면에 정답·점수 낱말이 없다', async page => {
      let body = null, posts = 0;
      await page.route('**/script.google.com/**', route => {
        if (route.request().method() === 'POST') { posts++; body = JSON.parse(route.request().postData() || '{}'); }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, updated: false, code: 'abc123' }) });
      });
      await page.goto(BASE + 'survey.html'); await page.waitForSelector('#nm');
      assert(!/정답|점수/.test(SVD.intro) || /없어요/.test(SVD.intro), '소개 글이 정답·점수를 «없다» 말고 다르게 쓴다');
      await page.fill('#nm', '테스트학생'); await page.fill('#sc', '가상중학교'); await page.fill('#gr', '중2');
      await page.click('#start');
      const seen = [];
      const want = [];
      for (let p = 0; p < 10; p++) {
        await page.waitForSelector('#q' + (p * 10));
        /* 다 안 고르면 다음 쪽으로 못 간다 */
        if (p === 0) { await page.click('#next'); assert(await page.$('#q0'), '빈 칸이 있는데 다음 쪽으로 넘어갔다'); }
        for (let i = p * 10; i < p * 10 + 10; i++) {
          const v = 1 + ((i * 7) % 5); want.push(String(v));
          await page.click('#q' + i + ' .ch button:nth-child(' + v + ')');
        }
        seen.push(await page.evaluate(() => document.body.innerText));
        if (p === 3) { await page.reload(); await page.waitForSelector('#q30'); const sel = await page.$$eval('#q30 .ch button.sel', b => b.length); assert(sel === 1, '새로고침하면 답이 사라진다'); }
        await page.click('#next');
      }
      await page.waitForFunction(() => /고마워요/.test(document.body.innerText), null, { timeout: 5000 });
      seen.push(await page.evaluate(() => document.body.innerText));
      assert(posts === 1 && body, 'POST 가 한 번 나가지 않았다: ' + posts);
      assert(body.kind === 'survey' && body.survey === SVD.id && body.name === '테스트학생' && body.school === '가상중학교' && body.year === '중2'
        && body.studentKey === '가상중-테스트학생' && body.isTest === false, '보내는 몸: ' + JSON.stringify(Object.assign({}, body, { ans: undefined })));
      assert(body.ans === want.join('') && /^[1-5]{100}$/.test(body.ans), '답 문자열이 고른 것과 다르다');
      assert(typeof body.ms === 'number' && body.ms >= 0, '걸린 시간 없음');
      seen.forEach((t, i) => { const m = scrub(t).match(BAD); assert(!m, (i + 1) + '번째 화면에 «' + (m && m[0]) + '»'); });
      /* 문항 파일의 화면 밖 칸(개념 코드·오개념 이름)이 화면에 새지 않는다 */
      const all = seen.join('\n');
      const shown = SVD.items.map(x => x.s).join('\n') + SVD.title + SVD.intro + SVD.scale.join('');
      SVD.items.forEach(x => (x.codes || []).concat(x.m || []).forEach(c => { if (c && shown.indexOf(c) < 0) assert(all.indexOf(c) < 0, '화면에 숨길 칸이 나왔다: ' + c); }));
      assert(!/CH1-\d/.test(all), '화면에 개념 코드가 나왔다');
      await assertNoOverflow(page, 'survey');
    });
    /* 결과 화면: 가짜 학생 둘(1회를 다 맞힌 학생 · 다 못 맞힌 학생), 개념은 모두 «매우 그렇다», 생각 문항은 서로 반대.
       기대값은 엔진을 부르지 않고 회차 파일에서 직접 센다. */
    const RR = []; for (let rd = 1; rd <= 18; rd++) { const f = path.join(ROOT, 'appdata', 'round_ch1_' + String(rd).padStart(2, '0') + '.json'); if (fs.existsSync(f)) RR.push([rd, JSON.parse(fs.readFileSync(f, 'utf8')).jeongsi.items]); }
    const n1 = {}; RR.forEach(([, its]) => its.forEach(x => { n1[x.c] = (n1[x.c] || 0) + 1; }));
    const enough = it => (it.codes || []).reduce((a, c) => a + (n1[c] || 0), 0) >= 3;
    const ansA = SVD.items.map(x => x.type === 'concept' ? '1' : x.type === 'belief' ? (x.mis === false ? '1' : '5') : '3').join('');
    const ansB = SVD.items.map(x => x.type === 'concept' ? '1' : x.type === 'belief' ? (x.mis === false ? '5' : '1') : '3').join('');
    const flip = a => a === 'O' ? 'X' : 'O';
    const FAKE = {
      survey: [
        { date: '2026-10-04', studentKey: '가상중-학생가', name: '학생가', school: '가상중', year: '2', survey: SVD.id, ans: ansA, ms: 600000, isTest: false, src: 'web', code: 'codea1' },
        { date: '2026-10-04', studentKey: '가상중-학생나', name: '학생나', school: '가상중', year: '2', survey: SVD.id, ans: ansB, ms: 0, isTest: false, src: 'paper', code: 'codeb2' },
        { date: '2026-10-04', studentKey: '가상중-시험행', name: '시험행', school: '가상중', year: '2', survey: SVD.id, ans: ansA, ms: 0, isTest: true, src: 'web', code: 'codet3' },
      ],
      /* 행은 «2개» 학생이 회차마다 한 줄 — 학생가는 다 맞힘, 학생나는 다 못 맞힘 */
      all: [].concat(...RR.map(([rd, its]) => [
        { studentKey: '가상중-학생가', name: '학생가', school: '가상중', course: 'ch1', round: rd, attempt: '정시', answers: its.map(x => x.a).join(''), isTest: false },
        { studentKey: '가상중-학생나', name: '학생나', school: '가상중', course: 'ch1', round: rd, attempt: '정시', answers: its.map(x => flip(x.a)).join(''), isTest: false },
      ])),
    };
    const mockAdmin = async page => page.route('**/script.google.com/**', route => {
      const u = route.request().url();
      const body = u.includes('action=survey') ? { ok: true, rows: FAKE.survey } : u.includes('all=1') ? { ok: true, rows: FAKE.all, excluded: [] } : { ok: true };
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    });
    await test('survey_admin · 가짜 학생 2명으로 판정을 맞게 센다 · 테스트 행은 토글로만 · 링크 복사', async page => {
      await mockAdmin(page);
      await page.goto(BASE + 'survey_admin.html'); await page.waitForSelector('#conTable', { timeout: 15000 });
      const expStrong = SVD.items.filter(x => x.type === 'concept' && enough(x)).length;
      /* 학생나는 오개념 직관(mis)엔 «매우 그렇다», 맞는 직관엔 «전혀 아니다» — 둘 다 신호 + 기록 약함 = 남은 오개념 */
      const expRemain = SVD.items.filter(x => x.type === 'belief' && enough(x)).length;
      assert(expStrong > 0 && expRemain > 0, '시험 자료가 회차 파일에서 개념을 못 찾았다');
      const head = await page.evaluate(() => document.body.innerText);
      assert(/학생 2명/.test(head), '학생 수(테스트 행 빼고 2명)가 아니다');
      const cls = await page.$$eval('#conTable tr', trs => trs.slice(1).map(tr => [].slice.call(tr.cells, 1, 6).map(td => Number(td.textContent))));
      const sum = i => cls.reduce((a, r) => a + r[i], 0);
      assert(sum(0) === expStrong && sum(2) === expStrong, '반 요약 과신·강점 합: ' + sum(0) + '/' + sum(2) + ' 기대 ' + expStrong);
      const bels = await page.$$eval('#belTable tr', trs => trs.slice(1).map(tr => [].slice.call(tr.cells, 1, 4).map(td => Number(td.textContent))));
      assert(bels.reduce((a, r) => a + r[0], 0) === expRemain, '남은 오개념 합: ' + bels.reduce((a, r) => a + r[0], 0) + ' 기대 ' + expRemain);
      await page.click('.tabs button:nth-child(2)'); await page.waitForSelector('#stuTable');
      const stu = await page.$$eval('#stuTable tr', trs => trs.slice(1).filter(tr => tr.cells.length > 2).map(tr => [tr.cells[0].textContent].concat([].slice.call(tr.cells, 1, 6).map(td => Number(td.textContent)))));
      const A = stu.find(r => /학생가/.test(r[0])), B = stu.find(r => /학생나/.test(r[0]));
      assert(stu.length === 2 && A && B, '학생 표(테스트 빼고 둘): ' + JSON.stringify(stu));
      assert(A[1] === expStrong && A[2] === 0 && A[5] === 0, '학생가(다 맞힘·자신 있음) = 강점 ' + expStrong + ': ' + JSON.stringify(A));
      assert(B[1] === 0 && B[2] === expStrong && B[5] === expRemain, '학생나(다 못 맞힘·자신 있음) = 과신 ' + expStrong + ' · 남은 오개념 ' + expRemain + ': ' + JSON.stringify(B));
      assert(/종이/.test(B[0]), '종이 응답 표시가 없다');
      await page.check('#tt'); await page.waitForTimeout(100);
      assert((await page.$$eval('#stuTable tr', trs => trs.filter(tr => /시험행/.test(tr.textContent)).length)) === 1, '테스트 포함을 켜도 테스트 행이 안 나온다');
      await page.uncheck('#tt');
      const copied = await page.evaluate(async () => { let got = ''; navigator.clipboard.writeText = t => { got = t; return Promise.resolve(); }; window.alert = () => {}; await copyLink(0); return got; });
      assert(/survey_report\.html\?student=code(a1|b2)$/.test(copied), '링크 복사: ' + copied);
      await page.setViewportSize({ width: 360, height: 740 }); await page.waitForTimeout(100);
      await assertNoOverflow(page, 'survey_admin');
    });
    await test('survey_report · 코드로 그 학생 것만 · 점수·정답률·«틀림» 없음 · 성적표 조회(열람 기록)를 안 부른다', async page => {
      const urls = [];
      const R = FAKE.all.filter(r => r.studentKey === '가상중-학생나');
      await page.route('**/script.google.com/**', route => {
        const u = route.request().url(); urls.push(u);
        const body = u.includes('action=surveyOne') ? { ok: true, rows: [{ date: '2026-10-04', name: '학생나', survey: SVD.id, ans: ansB, isTest: false }], ch1: R } : { ok: false };
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
      });
      await page.goto(BASE + 'survey_report.html?student=codeb2'); await page.waitForFunction(() => /돌아보기/.test((document.querySelector('h1') || {}).textContent || ''), null, { timeout: 15000 });
      const txt = await page.evaluate(() => document.body.innerText);
      assert(urls.length === 1 && /action=surveyOne/.test(urls[0]) && /student=codeb2/.test(urls[0]), '부른 창구: ' + urls.join(' | '));
      assert(/학생나/.test(txt), '이름이 없다');
      const docText = SVD.items.map(x => [x.s, x.label, x.truth, (x.note || '').replace(/\*\*/g, '')].filter(Boolean).join('\n')).join('\n') + SVD.title;
      const chrome = docText.split('\n').filter(Boolean).reduce((a, q) => a.split(q).join(''), txt);
      const m = chrome.match(/점수|정답률|정답|등수|석차|틀림|틀렸|오답|오개념|신호|과신|\d+\s*%|\d+\s*점/);
      assert(!m, '개인 결과에 «' + (m && m[0]) + '»');
      assert(/이런 생각이 남아 있을 수 있어요/.test(txt) && /실제로는/.test(txt), '남은 생각 → 실제로는 절이 없다');
      assert(/한 번 더 확인하면 좋을 개념/.test(txt), '확인할 개념 절이 없다');
      await page.goto(BASE + 'survey_report.html'); await page.waitForTimeout(300);
      assert(/링크를 확인/.test(await page.evaluate(() => document.body.innerText)), '코드 없이 열면 안내가 없다');
      await assertNoOverflow(page, 'survey_report');
    });
    await test('index · 화학1 회차 끝 «돌아보기» → 종이 응답 4×25 입력 → kind:survey(시험 결과 아님)로 저장', async page => {
      await page.goto(BASE + 'index.html?test=1'); await page.waitForSelector('.rchip');
      await page.evaluate(() => { courseTab = 'ch1'; render(); });
      const href = await page.$eval('#svChip', a => a.getAttribute('href'));
      const lastIsChip = await page.evaluate(() => { const g = document.querySelector('.rgrid'); return g && g.lastElementChild && g.lastElementChild.id === 'svChip'; });
      assert(/^survey_admin\.html\?entry=1/.test(href) && /test=1/.test(href) && lastIsChip, '회차 목록 끝에 돌아보기 칸이 없다: ' + href);
      await page.evaluate(() => { courseTab = 'ch2'; render(); });
      assert(!(await page.$('#svChip')), '화학2 목록에도 돌아보기 칸이 있다');
      let body = null;
      await page.route('**/script.google.com/**', route => {
        if (route.request().method() === 'POST') body = JSON.parse(route.request().postData() || '{}');
        const u = route.request().url();
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(u.includes('all=1') ? { ok: true, rows: [] } : { ok: true, rows: [] }) });
      });
      await page.goto(BASE + href); await page.waitForSelector('#omr');
      const cols = await page.$$eval('#omr .col', cs => cs.map(c => { const r = c.querySelectorAll('.orow'); return [r.length, r[0].querySelector('.no').textContent]; }));
      assert(JSON.stringify(cols) === JSON.stringify([[25, '1'], [25, '26'], [25, '51'], [25, '76']]), 'OMR 과 같은 4열×25행 표가 아니다: ' + JSON.stringify(cols));
      await page.fill('#enName', '테스트학생'); await page.fill('#enSchool', '가상중'); await page.fill('#enGrade', '2');
      await page.fill('#enPaste', '12345'); await page.click('text=붙여 넣기');
      assert(/100자리/.test(await page.$eval('#enMsg', e => e.textContent)), '짧은 붙여 넣기를 막지 않았다');
      const want = Array.from({ length: 100 }, (_, i) => String(1 + (i * 3) % 5)).join('');
      const cnt = () => page.$eval('#enCnt', e => e.textContent);
      await page.click('#enKeys');
      await page.keyboard.type(want.slice(0, 10));
      await page.keyboard.type('a7 0');                            // 다른 키는 무시
      assert((await cnt()) === '10/100', '1~5 밖 키가 들어갔다: ' + (await cnt()));
      await page.keyboard.type(want.slice(10, 98));
      await page.keyboard.press('Backspace');                      // 한 칸 뒤로(98번을 비운다)
      assert((await cnt()) === '97/100' && await page.$('#o97.cur'), '백스페이스가 한 칸 뒤로 가지 않았다: ' + (await cnt()));
      await page.keyboard.type(want.slice(97, 98));
      assert((await page.$eval('#o42 .v', e => e.textContent)) === want[42], '표에 친 값이 안 보인다');
      await page.click('#enCheck');
      assert(/빈칸 2개/.test(await page.$eval('#enMsg', e => e.textContent)) && await page.$('#o98.cur.miss'), '빈칸을 알려 주지 않았다');
      await page.click('#enKeys');
      await page.keyboard.type(want.slice(98));                     // 100칸이 차면 저장 전 확인으로
      await page.waitForSelector('#confirm');
      const conf = await page.$eval('#confirm', e => e.textContent);
      assert(/테스트학생/.test(conf) && conf.replace(/[^1-5\n]/g, '').indexOf(want.slice(0, 5)) >= 0, '확인 화면에 이름·요약이 없다');
      await page.click('#enSave'); await page.waitForSelector('#enNext');
      assert(body && body.kind === 'survey' && body.src === 'paper' && body.ans === want && body.isTest === true && body.name === '테스트학생', '보낸 몸: ' + JSON.stringify(body));
      ['score', 'pass', 'round', 'course', 'attempt', 'answers', 'correctCount', 'wrongMis'].forEach(k => assert(!(k in body), '시험 결과 칸이 실렸다: ' + k));
      const left = await page.evaluate(() => JSON.parse(localStorage.getItem('dt_survey_entry')).ans.filter(Boolean).length);
      assert(left === 0, '저장한 뒤에도 답이 기기에 남았다');
    }, { adminGate: true });
    /* 선생님 요청(2026-10-04): «학생 이름은 누르는 게 아니라 쳐서 넣게». 이름 → Enter →
       (명단의 학생이면 학교·학년이 채워지고) 바로 답 칸 → 100칸 → Enter 저장 → Enter 다음 학생.
       마우스를 한 번도 쓰지 않는다. */
    await test('survey_admin 입력 · 이름을 쳐서 Enter 만으로 끝까지 (마우스 없이)', async page => {
      const roster = [
        { studentKey: '가상중-학생가', name: '학생가', school: '가상중', year: '2', course: 'ch1', round: 1, attempt: '정시', answers: '', isTest: false },
        { studentKey: '가상고-학생가', name: '학생가', school: '가상고', year: '1', course: 'ch1', round: 1, attempt: '정시', answers: '', isTest: false },
        { studentKey: '가상중-다른이', name: '다른이', school: '가상중', year: '3', course: 'ch1', round: 1, attempt: '정시', answers: '', isTest: false },
      ];
      let body = null;
      await page.route('**/script.google.com/**', route => {
        if (route.request().method() === 'POST') body = JSON.parse(route.request().postData() || '{}');
        const u = route.request().url();
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(u.includes('all=1') ? { ok: true, rows: roster } : { ok: true, rows: [] }) });
      });
      await page.goto(BASE + 'survey_admin.html?entry=1&test=1'); await page.waitForSelector('#omr');
      await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'enName', null, { timeout: 5000 });
      await page.keyboard.type('학생');
      await page.waitForFunction(() => document.querySelectorAll('#enSug button').length === 2, null, { timeout: 5000 });
      await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
      const got = await page.evaluate(() => [document.querySelector('#enName').value, document.querySelector('#enSchool').value, document.querySelector('#enGrade').value, document.activeElement.id]);
      assert(JSON.stringify(got) === JSON.stringify(['학생가', '가상고', '1', 'enKeys']), '이름 Enter 로 학교·학년이 안 채워지거나 답 칸으로 안 갔다: ' + JSON.stringify(got));
      await page.keyboard.type('4'.repeat(100)); await page.waitForSelector('#confirm');
      await page.keyboard.press('Enter'); await page.waitForSelector('#enNext');
      assert(body && body.name === '학생가' && body.school === '가상고' && body.ans === '4'.repeat(100), '보낸 몸: ' + JSON.stringify(body));
      await page.keyboard.press('Enter'); await page.waitForSelector('#enName');
      await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'enName', null, { timeout: 5000 });
      await page.keyboard.type('새학생'); await page.keyboard.press('Enter');
      await page.keyboard.type('새학교'); await page.keyboard.press('Enter');
      await page.keyboard.type('2'); await page.keyboard.press('Enter');
      const at = await page.evaluate(() => document.activeElement.id);
      assert(at === 'enKeys', '명단에 없는 학생: 이름 → 학교 → 학년 → 답 칸 차례가 아니다: ' + at);
    }, { adminGate: true });
    await test('survey · 보내기 실패하면 다시 보내기 단추 · 답은 남는다', async page => {
      let n = 0;
      await page.route('**/script.google.com/**', route => { n++; return n === 1 ? route.abort() : route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }); });
      await page.addInitScript(id => { try { if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x', '1');
        localStorage.setItem('dt_survey_' + id, JSON.stringify({ name: '테스트학생', school: '가상중', grade: '2', ans: Array(100).fill('3'), page: 9, t0: Date.now() - 1000, sent: false })); } } catch (e) {} }, SVD.id);
      await page.goto(BASE + 'survey.html'); await page.waitForSelector('#next');
      await page.click('#next'); await page.waitForSelector('#resend');
      const kept = await page.evaluate(id => JSON.parse(localStorage.getItem('dt_survey_' + id)).ans.join(''), SVD.id);
      assert(kept === '3'.repeat(100), '실패했는데 답이 지워졌다');
      await page.click('#resend');
      await page.waitForFunction(() => /고마워요/.test(document.body.innerText), null, { timeout: 5000 });
      assert(n === 2, '다시 보내기가 한 번 더 보내지 않았다: ' + n);
    });
  }

  /* ══════════════════════════════════════════════════════════════
     화학Ⅰ 심화(ch1s) 개강 전 QA 가 재현한 결함 (2026-10-07)
     종이 재시지 · 학생 재시 화면 · 응시 이어 풀기 · 같은 회차 다시 풀기 · 반 명단 ·
     재시 알림창 · OMR 답안지 · 회차 고르기 — 가짜 시트 응답만 쓴다(실제 학생 이름 없음).
     ══════════════════════════════════════════════════════════════ */
  {
    const CE = require(path.join(ROOT, 'chemengine.js'));
    const FORMS = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'forms_bank.json'), 'utf8'));
    const RD = n => JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'round_ch1s_' + String(n).padStart(2, '0') + '.json'), 'utf8'));
    const flip = a => (a === 'O' ? 'X' : 'O');
    const R1 = RD(1);
    const ans1 = R1.jeongsi.items.map((it, i) => (i % 3 === 0 ? flip(it.a) : it.a));      // 20개 틀림 → 미달
    const g1 = CE.gradeAttempt(ans1, R1.jeongsi.items, R1.scoring);
    const CODE = 'aihbhar53o8v06', LINK = 'https://example.test/report.html?student=' + CODE;
    const FIRST = { name: '가상심화', reportLink: LINK, date: '2026-10-05T01:00:00Z', score: g1.score, pass: g1.pass, studentKey: '가상고-가상심화',
      school: '가상고', year: '2', course: 'ch1s', round: 1, attempt: '첫 응시', wrongMis: [], wrongAxes: {}, isTest: false, units: [], axes: [], answers: ans1.join('') };
    const J = (route, obj) => {
      const cb = new URL(route.request().url()).searchParams.get('callback') || '';
      const j = JSON.stringify(obj);
      return route.fulfill({ status: 200, contentType: cb ? 'application/javascript' : 'application/json', body: cb ? cb + '(' + j + ');' : j });
    };

    /* 1. 종이 재시지: 성적표 링크가 불투명 코드면 그 코드를 그대로 서버에 묻는다(«-토큰» 을 붙이면 행 0개). */
    await test('ch1s · 종이 재시지: 불투명 코드 링크로 학생 기록을 묻고 재시 60문항을 만든다', async page => {
      const asked = [];
      await page.route('**/script.google.com/**', route => {
        const u = decodeURIComponent(route.request().url());
        if (/[?&]student=/.test(u)) { asked.push(u.match(/[?&]student=([^&]+)/)[1]); return J(route, { ok: true, rows: u.indexOf('student=' + CODE + '&') >= 0 ? [FIRST] : [] }); }
        return J(route, { ok: true });
      });
      await page.goto(BASE + 'pending.html?demo'); await page.waitForTimeout(600);
      const r = await page.evaluate(async link => {
        const key = keyFromLink(link);
        const rr = await DTRetake.items({ key: key, course: 'ch1s', round: 1, attemptNo: 2 });
        return { key: key, n: rr && rr.items ? rr.items.length : 0, wrong: rr ? rr.wrongCids.length : 0, legacy: DTRetake.tokWith('가상고-가상심화') };
      }, LINK);
      assert(asked.length >= 1 && asked[0] === CODE, '불투명 코드를 그대로 묻지 않았다: ' + asked.join(' | '));
      assert(r.n === 60 && r.wrong > 0, '재시 문항을 못 만들었다: ' + JSON.stringify(r));
      assert(/^가상고-가상심화-[0-9a-z]{8}$/.test(r.legacy), '옛 학생키 링크는 예전처럼 토큰을 붙여야 한다: ' + r.legacy);
    }, { adminGate: true });

    /* 2. 학생이 재시 링크로 들어온 화면 — 선생님 단추·단계 없음 · 큰 O/X · 「재시 N차 · 남은 개념 K개」 */
    const mockStudent = (page, posts) => page.route('**/script.google.com/**', route => {
      const req = route.request(), u = req.url();
      if (req.method() === 'POST') { try { posts && posts.push(JSON.parse(req.postData() || '{}')); } catch (e) {} return J(route, { ok: true, updated: false, reportLink: LINK }); }
      /* 저장 확인 조회(peek=1)는 방금 보낸 행까지 돌려준다 — 이제 «저장됨» 은 다시 읽어 본 뒤에만 뜬다(점검 dt-student-1). */
      if (u.includes('student=')) return J(route, { ok: true, student: 'x', rows: [FIRST].concat(u.includes('peek=1') ? (posts || []) : []), excluded: [], cumulative: null, rank: null, cohort: null });
      return J(route, { ok: true, rows: [] });
    });
    await test('ch1s · 학생 재시 화면: 선생님 단추·단계가 없고 O/X 큰 단추 · 재시 차수와 남은 개념', async page => {
      const posts = [];
      await mockStudent(page, posts);
      await page.goto(BASE + 'index.html?retake=' + CODE + '&c=ch1s&r=1');
      await page.waitForFunction(() => typeof S !== 'undefined' && S && S.view === 'gate', null, { timeout: 20000 });
      const teacherWords = /다음 학생 채점|재시 안내 메시지 복사|링크만|학부모에게|다른 회차·새 학생/;
      let txt = await page.evaluate(() => document.body.innerText);
      assert(!teacherWords.test(txt), '게이트에 선생님 단추·문구: ' + (txt.match(teacherWords) || [])[0]);
      const steps = await page.$$eval('#steps .lb', l => l.map(x => x.textContent).join(','));
      assert(steps === '강의록,재시,결과,통과', '단계 막대에 선생님 단계가 남았다: ' + steps);
      const nConcepts = await page.evaluate(() => { const c = {}; S.dx.wrongConcepts.forEach(w => { c[w.c || w.mis] = 1; }); return Object.keys(c).length; });
      const pill = await page.$eval('#stuPill', e => e.textContent);
      assert(pill === '다음: 재시 1차 · 남은 개념 ' + nConcepts + '개', '게이트 진행 표시: ' + pill);
      const rt = await page.$eval('.readtoggle', b => b.getBoundingClientRect().height);
      assert(rt >= 44, '«강의록 덮고 풀기» 단추 높이 ' + rt);
      await page.evaluate(() => { S.gate.gates.forEach(g => { g._unlocked = true; }); render(); });
      await page.click('button:has-text("재시 시작")');
      await page.waitForFunction(() => S.view === 'retake');
      assert(!(await page.$('#entry')), '학생 재시에 숫자 1/2 입력칸이 있다');
      assert((await page.$$('.focusq .oxbig')).length === 2, '큰 O/X 단추가 없다');
      const pill2 = await page.$eval('#stuPill', e => e.textContent);
      assert(pill2 === '재시 1차 · 남은 개념 ' + nConcepts + '개', '재시 진행 표시: ' + pill2);
      const dot = await page.$eval('.dot2', d => { const b = d.getBoundingClientRect(); return Math.min(b.width, b.height); });
      assert(dot >= 44, '문항 번호 칸이 ' + dot + 'px (44 미만)');
      const stmtWb = await page.$eval('.focusq .stmt', e => getComputedStyle(e).wordBreak);
      assert(stmtWb === 'keep-all', '재시 문장 word-break: ' + stmtWb);
      await page.click('.focusq .oxbig.o');
      assert(await page.evaluate(() => S.answers[0] === 'O' && S.cur === 1), 'O 단추가 답을 적고 다음 문항으로 가지 않는다');
      const onVisible = await page.evaluate(() => { const on = document.querySelector('#steps .step.on'), bar = document.getElementById('steps'); const a = on.getBoundingClientRect(), b = bar.getBoundingClientRect(); return a.left >= b.left - 1 && a.right <= b.right + 1; });
      assert(onVisible, '단계 막대에서 지금 단계(재시)가 잘려 안 보인다');
      await page.evaluate(() => { S.answers = S.keyItems.map(x => x.a); render(); });
      await page.evaluate(() => doGrade());
      await page.waitForFunction(() => S.view === 'report');
      await page.waitForFunction(() => typeof SAVE_STATE !== 'undefined' && SAVE_STATE === 'ok', null, { timeout: 8000 });
      txt = await page.evaluate(() => document.body.innerText);
      assert(!teacherWords.test(txt), '결과 화면에 선생님 단추·문구: ' + (txt.match(teacherWords) || [])[0]);
      assert(/결과가 저장되었습니다/.test(txt), '학생에게 저장 확인을 말하지 않는다');
      assert(posts.length === 1 && posts[0].attempt === '재시' && posts[0].course === 'ch1s', '재시 저장: ' + JSON.stringify(posts.map(p => [p.attempt, p.course])));
      await page.click('button:has-text("통과 화면으로")');
      txt = await page.evaluate(() => document.body.innerText);
      assert(/통과했습니다/.test(txt) && !teacherWords.test(txt), '통과 화면에 선생님 단추·문구: ' + (txt.match(teacherWords) || [])[0]);
      const href = await page.$eval('a.stulink', a => a.getAttribute('href'));
      assert(href === LINK, '통과 화면 «내 성적표» 링크: ' + href);
      await assertNoOverflow(page, 'stu-done');
    });
    await test('ch1s · 선생님 채점 앱(링크 아님)은 그대로 — 결과 화면에 «다음 학생 채점» · 숫자 입력', async page => {
      await page.goto(BASE + 'index.html?test=1'); await page.waitForTimeout(800);
      await page.evaluate(() => { courseTab = 'ch1s'; render(); });
      await page.click('.rchip');
      await page.waitForFunction(() => typeof S !== 'undefined' && S.round && S.round.course === 'ch1s', null, { timeout: 8000 });
      await page.fill('#f_name', '가상채점'); await page.fill('#f_school', '가상고');
      await page.click('.btnrow button:last-child'); await page.waitForTimeout(400);
      const omr = await page.$eval('#pdfOmr', a => a.getAttribute('href')).catch(() => null);
      assert(omr === './omr_ch1s_round01.pdf' || omr === 'omr_ch1s_round01.pdf', '시험지 화면에 OMR 답안지 PDF 가 없다: ' + omr);
      await page.click('.btnrow button:last-child'); await page.waitForTimeout(300);
      assert(await page.$('#entry'), '선생님 채점은 숫자 입력칸이어야 한다');
      const steps = await page.$$eval('#steps .lb', l => l.length);
      assert(steps === 8, '선생님 단계 막대가 바뀌었다: ' + steps);
      await page.evaluate(() => { S.answers = S.answers.map(() => 'O'); render(); });
      await page.evaluate(() => doGrade());
      await page.waitForFunction(() => S.view === 'report');
      const txt = await page.evaluate(() => document.body.innerText);
      assert(/다음 학생 채점/.test(txt) && /학부모 리포트 링크/.test(txt), '선생님 결과 화면이 바뀌었다');
    }, { adminGate: true });
    await test('ch1s · 채점 앱 OMR 답안지 단추는 materials.json 에 PDF 가 있는 회차만', async page => {
      await page.goto(BASE + 'index.html?test=1'); await page.waitForTimeout(800);
      await page.evaluate(() => { courseTab = 'ch1'; render(); });
      await page.click('.rchip');
      await page.waitForFunction(() => typeof S !== 'undefined' && S.round && S.round.course === 'ch1', null, { timeout: 8000 });
      await page.fill('#f_name', '가상채점'); await page.fill('#f_school', '가상고');
      await page.click('.btnrow button:last-child'); await page.waitForTimeout(900);
      assert(!(await page.$('#pdfOmr')), 'OMR PDF 가 없는 화학Ⅰ 회차에 OMR 단추가 생겼다');
    }, { adminGate: true });

    /* 3. 응시 중 새로고침 → 이어서 풀기 · 저장이 확인되면 지운다 */
    await test('ch1s · 응시 중 새로고침해도 «이어서 풀기» · 저장 확인 뒤에는 지운다', async page => {
      let lastAns = '';
      await page.route('**/script.google.com/**', route => {
        const req = route.request(), u = req.url();
        if (req.method() === 'POST') { try { lastAns = JSON.parse(req.postData()).answers; } catch (e) {} return J(route, { ok: true, updated: false, reportLink: LINK }); }
        if (u.includes('student=')) return J(route, { ok: true, rows: [{ course: 'ch1s', round: 2, attempt: '첫 응시', answers: lastAns }] });
        return J(route, { ok: true });
      });
      await page.goto(BASE + 'exam.html?c=ch1s&r=2'); await page.waitForSelector('#nm');
      await page.fill('#nm', '가상이어'); await page.fill('#sc', '가상고');
      await page.click('button:has-text("시험 시작")');
      for (let i = 0; i < 5; i++) await page.click('.oxbig.o');
      await page.reload(); await page.waitForSelector('.resumebox', { timeout: 5000 });
      const card = await page.$eval('.resumebox', e => e.innerText);
      assert(/가상이어/.test(card) && /화학Ⅰ 심화 2회/.test(card) && /5\/60/.test(card), '이어서 풀기 안내: ' + card);
      await page.click('button:has-text("이어서 풀기")');
      await page.waitForFunction(() => view === 'exam' && R, null, { timeout: 5000 });
      const st = await page.evaluate(() => ({ view, n: A.filter(a => a === 'O').length, cur, name: info.name, c: R.course, r: R.round }));
      assert(st.view === 'exam' && st.n === 5 && st.cur === 5 && st.name === '가상이어' && st.c === 'ch1s' && st.r === 2, '답이 안 돌아왔다: ' + JSON.stringify(st));
      await page.evaluate(() => { A = R.jeongsi.items.map(x => x.a); submitExam(); });
      await page.waitForFunction(() => SAVE_STATE === 'ok', null, { timeout: 10000 });
      /* 회차마다 한 칸(dt_exam_progress_v1:과목:회차 · 점검 dt-student-5) */
      assert(await page.evaluate(() => localStorage.getItem('dt_exam_progress_v1:ch1s:2') === null && localStorage.getItem('dt_exam_progress_v1') === null), '저장이 확인됐는데 이어서 풀기 기록이 남았다');
    });

    /* 4. 같은 회차를 다른 답으로 다시 풀었다 — 서버가 already_taken. 사유와 성적표 링크, «다시 보내기» 없음. */
    for (const [err, must] of [['already_taken', /이미 응시했습니다/], ['attempt_regress', /재시까지 진행했습니다/]]) {
      await test('ch1s · 같은 회차 다시 풀기: 서버가 ' + err + ' 면 사유와 성적표 링크 · 다시 보내기 없음', async page => {
        let posts = 0, src = '';
        await page.route('**/script.google.com/**', route => {
          const req = route.request();
          if (req.method() === 'POST') { posts++; try { src = JSON.parse(req.postData()).src; } catch (e) {} return J(route, { ok: false, error: err, msg: '서버 문구', reportLink: LINK }); }
          return J(route, { ok: true, rows: [] });
        });
        await page.goto(BASE + 'exam.html?c=ch1s&r=1'); await page.waitForSelector('#nm');
        await page.fill('#nm', '가상재응'); await page.fill('#sc', '가상고');
        await page.click('button:has-text("시험 시작")');
        await page.evaluate(k => { A = k; submitExam(); }, R1.jeongsi.items.map(x => x.a));
        await page.waitForFunction(() => SAVE_STATE === 'refused', null, { timeout: 8000 });
        await page.waitForTimeout(5600);                                      // 5초 셈이 끝나도 넘어가지 않는다
        const step = await page.$eval('#hoffStep', e => e.innerText);
        assert(must.test(step), '사유 문구가 없다: ' + step);
        assert(!/다시 보내기/.test(step) && !(await page.$('#hoffStep button')), '거부인데 «다시 보내기» 가 있다');
        const href = await page.$eval('#hoffReport', a => a.getAttribute('href'));
        assert(href === LINK, '성적표 링크가 서버가 준 주소가 아니다: ' + href);
        assert(/exam\.html/.test(page.url()), '거부됐는데 다른 곳으로 넘어갔다: ' + page.url());
        assert(posts === 1, '저장을 ' + posts + '번 보냈다');
        assert(src === 'online', '온라인 응시 표지(src) 가 없다: ' + src);
        assert(!(await page.$('#rtdim')), '거부됐는데 재시 알림창이 떴다');
      });
    }

    /* 5. 이름 칸 위에 반 명단 — 학생키 갈라짐 예방. 묻지 않고 먼저 물어본다(prompt 없음). */
    await test('ch1s · 응시 이름 칸에 반 명단 드롭다운(이 과목 반만) · 고르면 이름·학교가 채워진다', async page => {
      let prompts = 0;
      page.on('dialog', () => { prompts++; });
      await page.route('**/script.google.com/**', route => {
        const u = route.request().url();
        if (u.includes('action=names')) return J(route, { ok: true, classes: [
          { label: '화학1 심화 토1-5', course: 'ch1s', kind: 'dt', students: [{ name: '가상갑', school: '가상고', year: '2' }, { name: '가상을', school: '나라고', year: '1' }] },
          { label: '화학1 일6-10', course: 'ch1', kind: 'dt', students: [{ name: '가상병', school: '가상고', year: '2' }] },
          { label: '파이널 목7-10', course: '', kind: 'exam', students: [{ name: '가상정', school: '가상고', year: '3' }] }] });
        return J(route, { ok: true });
      });
      await page.goto(BASE + 'exam.html?c=ch1s&r=1');
      await page.waitForSelector('#rpsel', { state: 'visible', timeout: 6000 });
      const cls = await page.$$eval('#rpc option', o => o.map(x => x.textContent));
      assert(cls.join('|') === '반 선택|화학1 심화 토1-5', '반 목록(이 과목 반만): ' + cls.join('|'));
      await page.selectOption('#rps', { label: '가상을' });
      const v = await page.evaluate(() => [document.getElementById('nm').value, document.getElementById('sc').value, document.getElementById('gr').value].join('|'));
      assert(v === '가상을|나라고|1', '고른 학생이 칸에 안 들어갔다: ' + v);
      assert(prompts === 0, '반 코드를 묻는 창이 떴다');
      /* 고른 뒤에는 이름·학교 칸을 잠근다 · «명단에 없어요» 를 눌러야 직접 적는다 · 학년은 고르기(점검 dt-student-7) */
      const ro = await page.evaluate(() => [document.getElementById('nm').readOnly, document.getElementById('sc').readOnly, document.getElementById('gr').tagName]);
      assert(ro[0] === true && ro[1] === true && ro[2] === 'SELECT', '명단에서 고른 뒤 칸이 열려 있다(또는 학년이 자유 입력): ' + ro.join(','));
      await page.click('button:has-text("명단에 없어요")');
      assert(await page.evaluate(() => !document.getElementById('nm').readOnly && !document.getElementById('sc').readOnly), '«명단에 없어요» 를 눌러도 칸이 안 열린다');
      const h = await page.$eval('#rps', e => e.getBoundingClientRect().height);
      assert(h >= 44, '이름 고르기 칸 높이 ' + h);
    });

    /* 6. 재시 알림창 — 주기율표 단추가 알림창을 덮지 않는다 */
    await test('ch1s · 재시 알림창이 뜨면 주기율표 단추가 비키고 나가는 단추가 보인다', async page => {
      await page.route('**/script.google.com/**', route => {
        const req = route.request();
        if (req.method() === 'POST') return J(route, { ok: true, updated: false, reportLink: LINK });
        return J(route, { ok: true, rows: [{ course: 'ch1s', round: 1, attempt: '첫 응시', answers: ans1.join('') }] });
      });
      await page.setViewportSize({ width: 360, height: 640 });
      await page.goto(BASE + 'exam.html?c=ch1s&r=1'); await page.waitForSelector('#nm');
      await page.fill('#nm', '가상알림'); await page.fill('#sc', '가상고');
      await page.click('button:has-text("시험 시작")');
      await page.evaluate(k => { A = k; submitExam(); }, ans1);
      await page.waitForSelector('#rtdim', { timeout: 15000 }); await page.waitForTimeout(400);
      const r = await page.evaluate(() => { const go = document.querySelector('#rtdim .go').getBoundingClientRect();
        const top = document.elementFromPoint(go.left + go.width / 2, go.top + go.height / 2);
        return { cxp: getComputedStyle(document.getElementById('cxpBtn')).display, onGo: !!(top && top.closest('.go')), inView: go.bottom <= innerHeight + 1 }; });
      assert(r.cxp === 'none', '알림창 위에 주기율표 단추가 남았다');
      assert(r.onGo && r.inView, '«리포트에서 복습 시작» 이 가려지거나 화면 밖이다: ' + JSON.stringify(r));
    });

    /* 7. 반 명단 — 새 반 이름을 치고 바로 학생 추가칸을 눌러도 초점·입력이 남는다 */
    await test('roster · 새 반 이름 입력 직후 학생 추가칸을 눌러도 초점이 남고 배지만 바뀐다', async page => {
      await page.route('**/script.google.com/**', route => J(route, { ok: true, classes: [{ label: '화학1 일6-10', course: 'ch1', students: ['가상일'] }], absentees: { classes: [] } }));
      await page.goto(BASE + 'roster.html'); await page.waitForSelector('.clscard');
      await page.click('#addC');
      const ph = await page.$eval('.clscard:last-child .lab', e => e.placeholder);
      assert(/화학1 심화/.test(ph), '새 반 예시에 «화학1 심화» 가 없다: ' + ph);
      await page.keyboard.type('화학1 심화 토1-5');
      await page.click('.clscard:last-child .addS');
      await page.keyboard.type('가상가, 가상나');
      const st = await page.evaluate(() => ({ f: document.activeElement && document.activeElement.className, v: document.querySelector('.clscard:last-child .addS').value, b: document.querySelector('.clscard:last-child .cbadge').textContent }));
      assert(st.f === 'addS' && st.v === '가상가, 가상나', '학생 추가칸 초점·입력이 사라졌다: ' + JSON.stringify(st));
      assert(st.b === '화학Ⅰ 심화', '과목 배지가 안 바뀌었다: ' + st.b);
      await page.click('.clscard:last-child .addBtn');
      assert(await page.evaluate(() => state.classes[state.classes.length - 1].students.length === 2), '학생 두 명이 안 들어갔다');
      const x = await page.$eval('.clscard:last-child .delS', e => { const b = e.getBoundingClientRect(); return Math.min(b.width, b.height); });
      const k = await page.$eval('.clscard:last-child .knd', e => e.getBoundingClientRect().height);
      assert(x >= 44 && k >= 44, '삭제 ×(' + x + ') · 갈래(' + k + ') 가 44px 미만');
    }, { adminGate: true });

    /* 8. pending — 회차 고르기는 그 과목 회차까지 · OMR 답안지 · 점수 소수 둘째 자리 · 좁은 화면 단추 한 줄 */
    await test('pending · 심화반 회차 고르기 10회까지 · OMR 답안지 · 점수 둘째 자리 · 카드 단추 한 줄', async page => {
      await page.route('**/script.google.com/**', route => {
        const u = new URL(route.request().url()), a = u.searchParams.get('action');
        if (a === 'absentees') return J(route, { ok: true, absentees: { generatedAt: 'T', classes: [{ label: '화학1 심화 토1-5', course: 'ch1s', round: 1, total: 2, present: 1, absent: ['가상갑'] }, { label: '화학1 일6-10', course: 'ch1', round: 3, total: 1, present: 0, absent: ['가상병'] }] } });
        if (a === 'pending') return J(route, { ok: true, pending: { active: [{ name: '가상을', school: '가상고', year: '2', course: 'ch1s', round: 1, lastAttempt: '정시', score: 66.66666666666667, nextNeeded: '재시', days: 1, lastDate: '10/6', reportLink: LINK, seen: ['정시 66.67'] }], stale: [], activeDays: 14, generatedAt: 'T' } });
        if (a === 'passed') return J(route, { ok: true, passed: { passed: [{ name: '가상정', school: '가상고', year: '2', course: 'ch1s', round: 1, attempt: '정시', tries: 1, score: 80, date: '10/6', days: 1, reportLink: LINK }], days: 14 } });
        return J(route, { ok: true });
      });
      await page.goto(BASE + 'pending.html'); await page.waitForSelector('.roundsel'); await page.waitForTimeout(1200);
      const opts = await page.$$eval('.roundsel', ss => ss.map(s => s.options.length));
      assert(opts[0] === 11 && opts[1] === 19, '회차 고르기 칸 수(자동+회차): ' + opts.join(','));
      const omr = await page.$$eval('a.omrbtn', a => a.map(x => x.getAttribute('href')));
      assert(omr.length === 1 && omr[0] === 'omr_ch1s_round01.pdf', 'OMR 답안지 링크: ' + omr.join(','));
      const txt = await page.evaluate(() => document.body.innerText);
      assert(/66\.67점 미통과/.test(txt) && !/66\.6666/.test(txt) && !/66\.7점/.test(txt), '재시 카드 점수 표기: ' + (txt.match(/66\.[0-9]+점?/g) || []).join(','));
      assert(/80\.00점 통과/.test(txt), '통과 카드 점수 표기');
      const one = await page.$$eval('.row .copybtn', b => b.every(x => x.getBoundingClientRect().height < 40));
      assert(one, '«재시 필요» 카드 단추가 두 줄로 꺾였다');
      await assertNoOverflow(page, 'pending-ch1s');
    }, { adminGate: true });

    /* 9. OMR 답안지·정답표 — 화학Ⅰ 심화 10회 정답은 회차 파일 정시 문항 그대로 */
    await test('OMR 정답표 · 화학Ⅰ 심화 10회 정답이 회차 파일(jeongsi.items[k].a)과 같다', async page => {
      await page.goto(BASE + 'OMR_answer_keys.html'); await page.waitForSelector('#sRound');
      const vals = await page.$$eval('#sRound option', o => o.map(x => x.value).filter(v => /^ch1s-/.test(v)));
      assert(vals.length === 10, '화학Ⅰ 심화 회차가 ' + vals.length + '개');
      await page.click('#modeSeg button[data-m="key"]');
      for (let n = 1; n <= 10; n++) {
        await page.selectOption('#sRound', 'ch1s-' + n);
        await page.waitForFunction(k => typeof document !== 'undefined' && document.querySelectorAll('.keygrid .kc').length === 60 && document.querySelector('.sheet-h .t').textContent.indexOf(' ' + k + '회') >= 0, n, { timeout: 5000 });
        const got = await page.$$eval('.keygrid .kc .a', a => a.map(x => x.textContent).join(''));
        const want = RD(n).jeongsi.items.map(x => (String(x.a).toUpperCase() === 'O' ? 'O' : 'X')).join('');
        assert(got === want, n + '회 정답표가 회차 파일과 다르다');
      }
    });
  }

  /* ══ 서술형 연습 · 나에게 맞춘 5문항 (선생님 결정 2026-10-13) ════════════════════════════════════
     성적표가 은행(appdata/essay_<과목>.json)에서 그 학생이 이번 회차에 틀린 개념으로 다섯 문항을 고른다.
     실제 은행은 집필 중이라 tests/fixtures/essay_<과목>.json(가상 문항)을 그 자리에 대신 넣는다.
     잴 것: 고르는 차례(되풀이 오개념 → 앞 회차에도 틀림 → 번호) · 보충(앞 회차 미해결 → 심화) · 같은 입력이면 같은 문항 ·
     «답 확인» 전에는 모범 답안이 DOM 에 없다 · 핵심 낱말 대조(공백·첨자·빼기 부호) · 새로고침해도 쓴 답이 남는다 ·
     은행이 없으면 구역이 조용히 빠진다(네 과목). 학생은 가상이다. */
  {
    const CE = require(path.join(ROOT, 'chemengine.js'));
    const ESX = require(path.join(ROOT, 'essay.js'));
    const FIX = c => JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'essay_' + c + '.json'), 'utf8'));
    const RFE = (c, n) => JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'round_' + c + '_' + String(n).padStart(2, '0') + '.json'), 'utf8')).jeongsi.items;
    const flipE = a => (a === 'O' ? 'X' : 'O');
    const rowE = (K, course, r, wrong) => {
      const items = RFE(course, r), units = {};
      items.forEach((it, i) => { const u = units[it.u] || (units[it.u] = { u: it.u, t: 0, w: 0 }); u.t++; if (wrong.indexOf(i) >= 0) u.w++; });
      const score = Math.round(10000 * (items.length - wrong.length) / items.length) / 100;
      return { studentKey: K, name: '서술', school: '가상고', year: '2', course, round: r, attempt: '첫 응시', score, pass: score >= 80,
        date: '2026-09-0' + r + 'T01:00:00Z', answers: items.map((it, i) => wrong.indexOf(i) >= 0 ? flipE(it.a) : it.a).join(''),
        wrongMis: wrong.map(i => items[i].mis), wrongAxes: {}, units: Object.keys(units).map(k => units[k]), axes: [], isTest: false };
    };
    /* 학생 기록(시트)과 은행(가상)을 흉내 낸다. bank=false 면 은행 자리에 404 를 낸다. */
    const serveE = async (page, rows, bank) => {
      await page.route('**/macros/s/**', route => {
        const u = new URL(route.request().url()), c = u.searchParams.get('c') || '';
        const cum = CE.cumulative(rows, c);
        return route.fulfill({ status: 200, contentType: 'application/json',
          body: JSON.stringify({ ok: true, student: 'x', rows, excluded: [], cumulative: cum[Object.keys(cum)[0]], rank: null, ranks: [], cohort: null, challenges: [] }) });
      });
      /* bank=false 면 실제 은행 파일이 저장소에 있어도 404 를 낸다(은행이 없는 배포 · 아직 안 올린 과목을 흉내) */
      if (!bank) await page.route('**/appdata/essay_*.json', route => route.fulfill({ status: 404, body: 'no' }));
      if (bank) await page.route('**/appdata/essay_*.json', route => {
        const c = (/essay_(\w+)\.json/.exec(route.request().url()) || [])[1];
        const f = path.join(ROOT, 'tests', 'fixtures', 'essay_' + c + '.json');
        if (!fs.existsSync(f)) return route.fulfill({ status: 404, body: 'no' });
        return route.fulfill({ status: 200, contentType: 'application/json', body: fs.readFileSync(f, 'utf8') });
      });
    };
    const openE = async page => {
      await page.goto(BASE + 'report.html?student=x');
      await page.waitForFunction(() => !!window.__dtRpt, null, { timeout: 30000 });
      await page.waitForLoadState('networkidle'); await page.waitForTimeout(300);
    };
    const shot = page => page.evaluate(() => ({
      items: [].slice.call(document.querySelectorAll('.esq')).map(q => ({ m: q.querySelector('.esm').textContent, why: q.querySelector('.eswhy').textContent,
        kind: q.querySelector('.eswhy').className.replace('eswhy', '').trim(), q: q.querySelector('.esqq').textContent })),
      rpt: window.__dtRpt.rpt && window.__dtRpt.rpt.essay ? window.__dtRpt.rpt.essay.items.map(x => ({ c: x.c, kind: x.kind, why: x.why, idx: x.idx, q: x.item.q, a: x.item.a, key: x.item.key })) : null }));
    /* 은행에 문항이 있는 개념인가 */
    const inBank = (B, c) => !!(B.concepts[c] && B.concepts[c].items.length);

    /* ── 고르기 — 순수 함수(essay.js)를 손으로 지은 입력으로. 기대값을 손으로 적는다(구현으로 기대값을 만들지 않는다). ── */
    await test('서술형 연습 · 고르기(순수 함수) — 되풀이 오개념 → 앞 회차에도 틀림 → 번호 · 보충(미해결 → 심화) · 같은 입력 같은 문항', async () => {
      const I = (c, mis, lvl) => ({ c, mis: mis || ('개념 ' + c), a: 'O', lvl: lvl || 2 });
      const two = m => ({ m, first_round: 1, items: [{ q: m + ' 가', a: m + ' 답가', key: ['가'], lvl: 2 }, { q: m + ' 나', a: m + ' 답나', key: ['나'], lvl: 3 }] });
      const bank = { course: 't', concepts: {} };
      ['K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7', 'K10', 'K11', 'K13', 'K14'].forEach(c => { bank.concepts[c] = two('이름' + c); });
      bank.concepts.K9 = { m: '빈 개념', first_round: 1, items: [] };                     /* 문항 0개 — 건너뛴다 */
      bank.concepts.K12 = Object.assign(two('뒤 회차'), { first_round: 9 });              /* 뒤 회차 개념 — 안 낸다 */
      const R1i = [I('K1'), I('K13'), I('K14'), I('K6')], R2i = [I('K1'), I('K14'), I('K2')];
      const R3i = [I('K1'), I('K2'), I('K3'), I('K4', 'CHR'), I('K5'), I('K6'), I('K7'), I('K8'), I('K9'), I('K10', null, 3), I('K11', null, 3), I('K12', null, 3)];
      const ans = (its, wrong) => its.map(it => wrong.indexOf(it.c) >= 0 ? 'X' : 'O').join('');
      const R1 = { round: 1, items: R1i, answers: ans(R1i, ['K13', 'K14', 'K6']) }, R2 = { round: 2, items: R2i, answers: ans(R2i, []) };
      const run3 = (wrong, extra) => ESX.pick(Object.assign({ bank, course: 't', round: 3, rounds: [R1, R2, { round: 3, items: R3i, answers: ans(R3i, wrong) }],
        chronic: ['CHR'], canon: CE.misCanon, seed: '가상-학생' }, extra || {}));
      /* (1) 틀린 개념 8개(K8 은 은행에 없다 · K9 는 문항 0개) → 5문항 · K4(되풀이) → K6(1회에도 틀림) → 번호 순 */
      const a = run3(['K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7', 'K8', 'K9']);
      assert(JSON.stringify(a.items.map(x => x.c)) === '["K4","K6","K1","K2","K3"]', '차례가 다르다: ' + a.items.map(x => x.c).join(','));
      assert(a.items[0].why === '이번 회차 4번에서 틀림 · 되풀이되는 오개념', '되풀이 까닭: ' + a.items[0].why);
      assert(a.items[1].why === '이번 회차 6번에서 틀림 · 1회에도 틀림', '앞 회차 까닭: ' + a.items[1].why);
      assert(a.items[2].why === '이번 회차 1번에서 틀림', '번호 까닭: ' + a.items[2].why);
      /* 문항 하나 = 앞 회차들에서 틀린 횟수 % 문항 수 — K6 은 1회에 한 번 틀렸으니 둘째 문항, 나머지는 첫째 */
      assert(a.items[1].idx === 1 && a.items[0].idx === 0 && a.items[2].idx === 0, '틀린 횟수로 문항을 안 골랐다: ' + a.items.map(x => x.idx).join(','));
      assert(JSON.stringify(run3(['K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7', 'K8', 'K9'])) === JSON.stringify(a), '같은 입력에 다른 답');
      /* (2) 틀린 개념 2개 → 2 + 보충: K13(1회 틀림 · 그 뒤 안 맞힘) → 심화(이번 회차에서 맞힌 lvl 3 · K12 는 뒤 회차라 뺀다).
             K14 는 2회에 맞혀서, K6 은 이번 회차에 맞혀서 고친 것이다. 심화는 은행의 lvl 3 문항을 고른다. */
      const b = run3(['K2', 'K3']);
      assert(JSON.stringify(b.items.map(x => x.c + ':' + x.kind)) === '["K2:wrong","K3:wrong","K13:carry","K10:deep","K11:deep"]', '보충 차례: ' + b.items.map(x => x.c + ':' + x.kind).join(','));
      assert(b.items[2].why === '1회에 틀리고 아직 안 고쳐짐', '미해결 까닭: ' + b.items[2].why);
      assert(b.items[3].why === '이번 회차 10번 심화 문항을 맞혀서 한 단계 더' && b.items[3].item.lvl === 3, '심화 까닭·문항: ' + b.items[3].why);
      /* 1회 재시에서 K13 을 다시 물어 맞혔으면 고친 것이다 → 보충에서 빠진다 */
      const R1r = Object.assign({}, R1, { retakes: [{ cids: 'K13,K14', keys: 'OO', answers: 'OX' }] });
      const b2 = ESX.pick({ bank, course: 't', round: 3, rounds: [R1r, R2, { round: 3, items: R3i, answers: ans(R3i, ['K2', 'K3']) }], chronic: [], canon: CE.misCanon, seed: 's' });
      assert(b2.items.map(x => x.c).join(',') === 'K2,K3,K10,K11', '재시에서 고친 개념이 보충에 남았다: ' + b2.items.map(x => x.c).join(','));
      /* (3) 다 맞힘(앞 회차에 남은 것도 없음) → 심화만. 앞 회차에 남은 것이 있으면 그것이 먼저다(위 (2)). */
      const R1ok = { round: 1, items: R1i, answers: ans(R1i, []) };
      const c = ESX.pick({ bank, course: 't', round: 3, rounds: [R1ok, R2, { round: 3, items: R3i, answers: ans(R3i, []) }], chronic: [], canon: CE.misCanon, seed: 's' });
      assert(c.items.length === 2 && c.items.every(x => x.kind === 'deep' && x.why === '이번 회차를 다 맞혀서 한 단계 더'), '다 맞힌 학생: ' + JSON.stringify(c.items.map(x => x.why)));
      /* (4) 앞 회차 답안을 못 받으면 «틀린 횟수» 를 셀 수 없다 → 학생키+회차+코드 해시로 고정(새로고침마다 안 바뀐다) */
      const d = ESX.pick({ bank, course: 't', round: 3, rounds: [R1, { round: 2, items: R2i, answers: '' }, { round: 3, items: R3i, answers: ans(R3i, ['K6']) }], chronic: [], canon: CE.misCanon, seed: '가상-학생' });
      assert(d.items[0].c === 'K6' && d.items[0].idx === ESX.hash('가상-학생|t|3|K6') % 2, '셀 수 없을 때 해시로 고정하지 않았다');
      /* (5) 이번 회차 문항을 못 받으면 고르지 않는다(구역이 빠진다) */
      assert(ESX.pick({ bank, course: 't', round: 3, rounds: [R1], chronic: [], canon: CE.misCanon, seed: 's' }) === null, '이번 회차 문항 없이 골랐다');
      /* 저장 칸 이름에 학생 이름이 아니라 해시가 들어간다 */
      assert(/^[0-9a-f]{8}$/.test(a.sk) && a.sk !== '가상-학생', '학생키가 해시가 아니다: ' + a.sk);
      /* (6) 이름 겹침 — 화학Ⅰ 은행은 코드 여럿이 한 이름(«오비탈 마디·양자수» 24개)을 쓴다. 한 이름은 먼저 두 칸까지,
             남는 칸은 다른 이름(미해결 · 심화 포함)으로 채우고, 그래도 모자랄 때만 같은 이름을 더 넣는다. 차례는 후보 차례. */
      const nb = JSON.parse(JSON.stringify(bank));
      ['K1', 'K2', 'K3', 'K5'].forEach(c => { nb.concepts[c].m = '같은 이름'; });
      const e = ESX.pick({ bank: nb, course: 't', round: 3, rounds: [R1, R2, { round: 3, items: R3i, answers: ans(R3i, ['K1', 'K2', 'K3', 'K5']) }], chronic: [], canon: CE.misCanon, seed: 's' });
      assert(e.items.map(x => x.c).join(',') === 'K1,K2,K13,K10,K11', '한 이름이 두 칸을 넘었다: ' + e.items.map(x => x.c).join(','));
      assert(e.items.map(x => x.no).join(',') === '1,2,3,4,5', '번호: ' + e.items.map(x => x.no).join(','));
      const nb2 = JSON.parse(JSON.stringify(nb)); ['K13', 'K10', 'K11'].forEach(c => { delete nb2.concepts[c]; });
      const f = ESX.pick({ bank: nb2, course: 't', round: 3, rounds: [R1, R2, { round: 3, items: R3i, answers: ans(R3i, ['K1', 'K2', 'K3', 'K5']) }], chronic: [], canon: CE.misCanon, seed: 's' });
      assert(f.items.map(x => x.c).join(',') === 'K1,K2,K3,K5', '다른 이름이 없으면 같은 이름이라도 채워야 한다: ' + f.items.map(x => x.c).join(','));
    });

    /* ── 핵심 낱말 대조 — 키보드로 치는 글을 기준으로(공백 · 첨자 · 빼기 부호 · °C · 대소문자) ── */
    await test('서술형 연습 · 핵심 낱말 대조 — 공백 무시 · «|» 동의어 · 2s1↔2s¹ · -1/2↔−1/2 · n-1↔n − 1 · ℃ · H2O↔H₂O', async () => {
      const hit = (t, k) => ESX.keyCheck(t, [k]).got === 1;
      const CASES = [['2s1 오비탈', '2s¹'], ['스핀 -1/2', '−1/2'], ['n-1 개', 'n − 1'], ['n–1', 'n − 1'], ['25 ℃에서', '25 °C'], ['h2o 분자', 'H₂O'],
        ['na+ 이온', 'Na⁺'], ['so42-', 'SO₄²⁻'], ['1.0x10-14', '1.0×10⁻¹⁴'], ['전자를내놓는다', '전자를 잃|전자를 내놓'], ['Kw 는 일정', 'kw'], ['10 의 -7', '10의 −7']];
      CASES.forEach(([t, k]) => assert(hit(t, k), '«' + t + '» 가 «' + k + '» 에 안 걸린다'));
      [['2s2', '2s¹'], ['산화', '환원'], ['', '전자']].forEach(([t, k]) => assert(!hit(t, k), '«' + t + '» 가 «' + k + '» 에 잘못 걸린다'));
      /* 낱말 경계 — 뜻이 거꾸로인 말(불·비·무·반 + 낱말)과 라틴 글자 이어짐(12 mol ↔ 12 M)에는 안 걸린다.
         띄어 쓴 앞 낱말의 끝 글자(«질량비 일정»)와 숫자 이어짐(pH7)은 걸린다. */
      [['불안정하다', '안정'], ['비공유 전자쌍', '공유 전자쌍'], ['반비례한다', '비례'], ['무극성 분자', '극성 분자'], ['불연속', '연속'],
        ['반지름', '지름'], ['12 mol', '12 M'], ['NaClO', 'NaCl'], ['불안정해진다', '안정해지'], ['크기가 큰지', '크다']].forEach(([t, k]) => assert(!hit(t, k), '«' + t + '» 가 «' + k + '» 에 잘못 걸린다'));
      [['안정하다', '안정'], ['정비례', '비례'], ['질량비 일정', '일정'], ['12 M이다', '12 M'], ['pH7', 'pH'], ['극성 분자', '극성'], ['비공유 전자쌍', '비공유'],
        /* 어미가 붙어 끝 글자에 받침이 생겨도 같은 낱말이다 */
        ['부피가 커진다', '커지'], ['몰수로 나눈다', '나누'], ['작아짐', '작아지'], ['안정해진 상태', '안정해지']]
        .forEach(([t, k]) => assert(hit(t, k), '«' + t + '» 가 «' + k + '» 에 안 걸린다'));
      const ck = ESX.keyCheck('알파원리와 감마 조건', ['알파 원리', '베타 조건|감마 조건', '델타 결과', '엡실론']);
      assert(ck.n === 4 && ck.got === 2 && ck.missing.join(',') === '델타 결과,엡실론', '대조: ' + JSON.stringify(ck));
      assert(ESX.selfLine(ck) === '핵심 낱말 4개 중 2개를 썼어요. 빠진 것: 델타 결과, 엡실론', '자기 점검: ' + ESX.selfLine(ck));
      assert(!/틀렸|점수|정답/.test(ESX.selfLine(ck) + ESX.selfLine(ESX.keyCheck('a', ['a']))), '자기 점검이 판정을 내린다');
    });

    /* ── 화학Ⅰ · 틀린 개념 7개(되풀이 오개념 하나 포함) — 화면 전체 흐름 ── */
    await test('서술형 추가점수(순수 함수) — 모범 답안 1점 · 낱말 2/3 0.5점 · 짧은 글 · 낱말 나열 · 질문 베낌 0점', async () => {
      const it = { q: '가짜 물질의 끓는점이 높은 까닭을 입자 사이의 힘으로 설명하시오.', a: '', key: ['수소 결합', '분자 사이', '에너지'], len: [40, 90] };
      const b = t => ESX.bonus(t, it), long = '가짜 물질은 분자 사이에 수소 결합을 이루어 서로 세게 끌어당기므로 떼어 내는 데 에너지가 많이 든다.';
      assert(b(long).p === 1 && b(long).why === 'full', '다 넣은 문장: ' + JSON.stringify(b(long)));
      assert(b(long.replace('에너지가', '힘이')).p === 0.5, '셋 중 둘이면 0.5점');
      assert(b('가짜 물질은 분자 사이를 떼어 내기가 어려워서 온도를 많이 올려야 비로소 끓게 되는 것이다.').p === 0, '셋 중 하나');
      assert(b('수소 결합, 분자 사이, 에너지').why === 'short', '짧은 글');
      assert(b('수소 결합, 분자 사이, 에너지, 수소 결합, 분자 사이, 에너지, 수소 결합').why === 'list', '나열');
      assert(b(it.q).why === 'copy' && b('').p === 0, '질문 베낌 · 빈 글');
      for (const c of ['ch1', 'ch1s', 'ch2', 'ch2n', 'gc']) { const B = JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'essay_' + c + '.json'), 'utf8'));
        Object.keys(B.concepts).forEach(k => (B.concepts[k].items || B.concepts[k]).forEach((x, i) => assert(ESX.bonus(x.a, x).p === 1, c + ' ' + k + '#' + i + ' 모범 답안이 1점이 아니다'))); }
    });
    await test('report · 다시 묻기 — 1 → 3 → 7회차 뒤인 개념의 틀린 문장을 다시 묻고 누르면 확인 · 종이에는 정답 줄', async page => {
      const CE = require(path.join(ROOT, 'chemengine.js')), RF = r => JSON.parse(fs.readFileSync(path.join(ROOT, 'appdata', 'round_ch1_0' + r + '.json'), 'utf8')).jeongsi.items;
      const mk = (r, W) => { const its = RF(r); return { studentKey: '가상중-가나중', name: '가나중', school: '가상중', year: '1', course: 'ch1', round: r, attempt: '첫 응시', score: 90, pass: true, date: new Date(Date.UTC(2026, 8, r * 7)).toISOString(),
        answers: its.map((x, i) => W.includes(i) ? (x.a === 'O' ? 'X' : 'O') : x.a).join(''), wrongMis: W.map(i => its[i].mis), wrongAxes: {}, units: [], axes: [], isTest: false }; };
      const rows = [mk(1, [4]), mk(2, [])], it = RF(1)[4], cum = CE.cumulative(rows, '');
      await page.route('**/macros/s/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, student: 'x', rows, excluded: [], cumulative: cum[Object.keys(cum)[0]], rank: null, ranks: [], cohort: null, challenges: [] }) }));
      for (const q of ['', '&v=me']) {
        await page.goto(BASE + 'report.html?student=x' + q); await page.waitForSelector('#ask .askq', { timeout: 30000 });
        assert(await page.$$eval('#ask .asks', e => e.length === 1 && e[0].textContent) === '1. ' + it.s, '다시 묻는 문장이 그때 틀린 문장이 아니다');
        assert(!(await page.$eval('#ask-a-0', e => e.textContent)) && (await page.$eval('.askprt', e => getComputedStyle(e).display)) === 'none', '고르기 전에 정답이 보인다');
        await page.click('.askb[data-v="' + it.a + '"]');
        assert((await page.$eval('#ask-a-0', e => e.textContent)).startsWith('맞았어요. 정답 ' + it.a), '맞힌 답 확인');
        await page.click('.askb[data-v="' + (it.a === 'O' ? 'X' : 'O') + '"]');
        assert(/^다시 볼 문장이에요/.test(await page.$eval('#ask-a-0', e => e.textContent)), '틀린 답 확인');
        await assertNoOverflow(page, 'ask' + q);
      }
      await page.emulateMedia({ media: 'print' });
      assert(await page.$eval('.askprt', e => getComputedStyle(e).display !== 'none') && await page.$eval('.aska', e => getComputedStyle(e).display === 'none'), '종이에 정답 줄이 없다');
      await page.emulateMedia({ media: 'screen' });
    });
    await test('report · 서술형 연습 — 틀린 개념 7개: 5문항 · 되풀이 오개념 먼저 · 답 확인 전 모범 답안 DOM 에 없음 · 대조 · 새로고침 · 360px · 종이', async page => {
      const B = FIX('ch1'), I1 = RFE('ch1', 1), I2 = RFE('ch1', 2), I3 = RFE('ch1', 3);
      /* 세 회차에 다 나오고 은행에 있는 개념 하나를 고른다 — 1회 · 3회에 틀리면(3번 중 2번) 되풀이 오개념이다 */
      const inM = {}; I2.forEach(it => { inM[CE.misCanon(it.mis)] = 1; });
      const k3 = I3.findIndex(it => inBank(B, it.c) && CE.misCanon(it.mis) === it.mis && inM[it.mis] && I1.some(x => x.mis === it.mis));
      assert(k3 >= 0, '세 회차에 같이 나오는 은행 개념을 못 골랐다');
      const chronic = I3[k3].mis, k1 = I1.findIndex(x => x.mis === chronic);
      const w3 = [k3], seen = { [I3[k3].c]: 1 };
      /* 다른 여섯은 은행에 있고, 1회에 안 틀렸고, 개념이 서로 다른 것 — 그래야 차례가 «번호 순» 으로 정해진다 */
      I3.forEach((it, i) => { if (w3.length < 7 && inBank(B, it.c) && !seen[it.c] && CE.misCanon(it.mis) !== chronic) { seen[it.c] = 1; w3.push(i); } });
      const rows = [rowE('가상고-서술', 'ch1', 1, [k1]), rowE('가상고-서술', 'ch1', 2, []), rowE('가상고-서술', 'ch1', 3, w3)];
      await serveE(page, rows, true);
      await page.setViewportSize({ width: 360, height: 800 });
      await openE(page);
      const s = await shot(page);
      assert((await page.evaluate(() => (window.__dtRpt.A.chronicMis || []).map(m => m.mis))).indexOf(chronic) >= 0, '되풀이 오개념이 안 만들어졌다: ' + chronic);
      assert(s.items.length === 5, '문항이 5개가 아니다: ' + s.items.length);
      assert(await page.$eval('#essay h2', e => e.textContent) === '서술형 연습 · 나에게 맞춘 5문항', '제목');
      assert(s.rpt && s.rpt.length === 5 && s.rpt.every((x, i) => x.q === s.items[i].q), '화면과 RPT.essay 가 다르다');
      assert(s.rpt[0].c === I3[k3].c && /되풀이되는 오개념/.test(s.items[0].why), '되풀이 오개념이 먼저가 아니다: ' + s.items[0].why);
      assert(s.items[0].why.indexOf('이번 회차 ' + (k3 + 1) + '번에서 틀림') === 0, '번호가 다르다: ' + s.items[0].why);
      const rest = w3.slice(1).map(i => I3[i].c).filter(c => c !== I3[k3].c).sort((x, y) => I3.findIndex(it => it.c === x) - I3.findIndex(it => it.c === y)).slice(0, 4);
      assert(JSON.stringify(s.rpt.slice(1).map(x => x.c)) === JSON.stringify(rest), '나머지가 번호 순이 아니다: ' + s.rpt.map(x => x.c).join(','));
      assert(s.rpt.every(x => x.kind === 'wrong'), '오답 다섯이 있는데 보충이 섰다');
      await page.waitForSelector('.card.sols', { timeout: 15000 });
      /* 자리: 맨 아래 — 마무리 인사(.card.closing) 바로 위(선생님 2026-10-17 «맨 밑쪽에서 필요한 학생 추가학습») */
      assert(await page.evaluate(() => document.getElementById('essay').nextElementSibling === document.querySelector('.card.closing')), '서술형이 맨 아래(마무리 인사 바로 위)가 아니다');
      assert(/추가 학습/.test(await page.$eval('#essay .note', e => e.textContent)), '«추가 학습» 안내가 없다');
      /* «답 확인» 전 — 모범 답안 글자가 DOM 어디에도 없다 · 단추는 한 글자 이상 써야 눌린다 · 44px */
      const html0 = await page.evaluate(() => document.documentElement.outerHTML);
      const leak = s.rpt.filter(x => html0.indexOf(x.a) >= 0);
      assert(!leak.length, '답 확인 전에 모범 답안이 DOM 에 있다: ' + (leak[0] || {}).c);
      assert(await page.$eval('.esbtn[data-es="0"]', b => b.disabled), '빈 칸인데 답 확인이 눌린다');
      const bh = await page.$eval('.esbtn[data-es="0"]', b => b.getBoundingClientRect().height);
      assert(bh >= 44, '단추 높이 ' + bh);
      assert(await page.$eval('label[for="es-a-0"]', l => !!l && l.textContent.indexOf('내 답') >= 0), '입력 칸에 label 이 안 이어졌다');
      await page.fill('#es-a-0', '   ');
      assert(await page.$eval('.esbtn[data-es="0"]', b => b.disabled), '공백만 썼는데 답 확인이 눌린다');
      /* 첫 문항의 핵심 낱말 가운데 첫째는 공백 없이, 둘째는 동의어로 쓴다 → ✓ 둘 · ○ 나머지 */
      const key = s.rpt[0].key, alt1 = String(key[1]).split('|');
      const typed = String(key[0]).replace(/\s+/g, '') + '이고 ' + alt1[alt1.length - 1] + ' 때문이다';
      await page.fill('#es-a-0', typed);
      assert(await page.$eval('#es-c-0', e => e.textContent.indexOf(String(e.closest('.esq').querySelector('textarea').value.length) + '자') === 0), '글자 수가 안 따라온다');
      await page.click('.esbtn[data-es="0"]');
      const rev = await page.evaluate(() => { const r = document.getElementById('es-r-0');
        return { hidden: r.hidden, model: (r.querySelector('.esmodel') || {}).textContent, hit: [].slice.call(r.querySelectorAll('.eskw.hit')).map(e => e.textContent),
          miss: [].slice.call(r.querySelectorAll('.eskw.miss')).map(e => e.textContent), self: (r.querySelector('.esself') || {}).textContent, rub: r.querySelectorAll('.esrub dt').length,
          other: !!document.querySelector('#es-r-1 .esmodel') }; });
      assert(!rev.hidden && rev.model === s.rpt[0].a, '답 확인 뒤 모범 답안이 안 나온다');
      assert(rev.hit.length === 2 && rev.miss.length === key.length - 2, '핵심 낱말 대조가 다르다: ✓' + rev.hit.join(',') + ' ○' + rev.miss.join(','));
      assert(rev.self === '핵심 낱말 ' + key.length + '개 중 2개를 썼어요. 빠진 것: ' + key.slice(2).map(k => String(k).split('|')[0]).join(', '), '자기 점검: ' + rev.self);
      assert(rev.rub === 3, '채점 기준 3/2/1 이 없다');
      assert(!rev.other, '누르지 않은 문항의 모범 답안까지 열렸다');
      assert(!/틀렸습니다|오답입니다/.test(await page.$eval('#essay', e => e.innerText)), '서술형에 판정 말이 섰다');
      const bo = await page.evaluate(() => ({ a: document.getElementById('es-b-0').textContent, h: document.getElementById('es-b-1').hidden, want: DTEssay.bonus(document.getElementById('es-a-0').value, ESSAY.items[0].item).p, s: document.querySelector('.bonus-slot').textContent, rec: esBonusOf(0).p }));
      assert(!bo.h === false && /^추가점수/.test(bo.a) && bo.rec === bo.want && /서술형 추가점수/.test(bo.s) && /통과와 석차는 시험 점수로만/.test(bo.s), '추가점수 줄이 없거나 다르다: ' + JSON.stringify(bo));
      await page.fill('#es-a-0', await page.evaluate(() => ESSAY.items[0].item.a));
      assert(await page.evaluate(() => esBonusOf(0).p) === bo.want, '모범 답안을 보고 고친 글로 추가점수가 바뀌었다');
      await page.fill('#es-a-0', typed);
      await page.fill('#es-a-1', '둘째 문항에 써 둔 답');
      await assertNoOverflow(page, 'essay-360');
      /* 새로고침해도 쓴 답이 남고, 확인했던 문항은 다시 열려 있다 · 같은 입력이면 같은 문항 */
      await page.reload(); await page.waitForFunction(() => !!window.__dtRpt, null, { timeout: 30000 }); await page.waitForTimeout(300);
      const s2 = await shot(page);
      assert(JSON.stringify(s2.rpt.map(x => x.c + '#' + x.idx)) === JSON.stringify(s.rpt.map(x => x.c + '#' + x.idx)), '새로고침하니 문항이 바뀌었다');
      assert(await page.$eval('#es-a-0', t => t.value) === typed && await page.$eval('#es-a-1', t => t.value) === '둘째 문항에 써 둔 답', '새로고침하니 쓴 답이 사라졌다');
      assert(await page.evaluate(() => !document.getElementById('es-r-0').hidden && !!document.querySelector('#es-r-0 .esmodel') && document.getElementById('es-r-1').hidden), '확인 상태가 안 남았다');
      const store = await page.evaluate(() => Object.keys(localStorage));
      assert(store.length === 1 && store[0] === 'dt_essay_v1', '저장 칸이 하나가 아니다: ' + store.join(','));
      assert((await page.evaluate(() => localStorage.getItem('dt_essay_v1'))).indexOf('서술') < 0, '저장 칸에 학생 이름이 들어갔다');
      /* 종이 — 단추 숨김 · 칸은 쓴 글(없으면 줄) · 모범 답안 모음은 문서 맨 끝, 인쇄가 끝나면 걷힌다 */
      await page.emulateMedia({ media: 'print' });
      await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
      const pr = await page.evaluate(() => { const w = document.querySelector('.wrap'), bk = document.getElementById('esbook'), cs = e => getComputedStyle(e).display;
        return { last: !!bk && w.lastElementChild === bk, bk: bk ? cs(bk) : 'none', h2: bk ? bk.querySelector('h2').textContent : '', n: bk ? bk.querySelectorAll('.esbq').length : 0,
          btn: cs(document.querySelector('.esbtn[data-es="1"]')), ta: cs(document.getElementById('es-a-0')), paper0: document.querySelectorAll('.espaper')[0].textContent,
          lines2: document.querySelectorAll('.espaper')[2].querySelectorAll('.esline').length, rev: cs(document.getElementById('es-r-0')) }; });
      assert(pr.last && pr.bk !== 'none' && pr.h2 === '서술형 모범 답안' && pr.n === 5, '종이 맨 끝에 모범 답안 모음이 없다: ' + JSON.stringify(pr));
      assert(pr.btn === 'none' && pr.ta === 'none' && pr.rev === 'none', '종이에 단추·입력 칸·펼친 답이 남았다');
      assert(pr.paper0 === typed && pr.lines2 >= 3, '종이 칸이 쓴 글/빈 줄이 아니다');
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      await page.emulateMedia({ media: 'screen' });
      assert(!(await page.$('#esbook')), '인쇄가 끝났는데 모범 답안 모음이 화면에 남았다');
    });

    /* ── 화학Ⅱ · 틀린 개념 2개 → 2 + 보충(앞 회차 미해결 → 심화) · 일반화학 · 다 맞힘 → 심화만 ── */
    await test('report · 서술형 연습 — 틀린 개념 2개는 2 + 보충 3(앞 회차 미해결 → 심화) · 다 맞히면 심화만', async page => {
      const B = FIX('ch2'), I1 = RFE('ch2', 1), I2 = RFE('ch2', 2), I3 = RFE('ch2', 3);
      const later = {}; I2.concat(I3).forEach(it => { later[it.c] = 1; });
      /* 1회에 틀리고 뒤 회차에 다시 안 나온 개념 둘 — 그 뒤 맞힌 적이 없다 */
      const w1 = []; I1.forEach((it, i) => { if (w1.length < 2 && inBank(B, it.c) && !later[it.c] && !w1.some(k => I1[k].c === it.c)) w1.push(i); });
      assert(w1.length === 2, '1회에만 나오는 은행 개념이 둘이 안 된다');
      const w3 = []; I3.forEach((it, i) => { if (w3.length < 2 && inBank(B, it.c) && Number(it.lvl) !== 3 && !w3.some(k => I3[k].c === it.c)) w3.push(i); });
      await serveE(page, [rowE('가상고-보충', 'ch2', 1, w1), rowE('가상고-보충', 'ch2', 2, []), rowE('가상고-보충', 'ch2', 3, w3)], true);
      await openE(page);
      const s = await shot(page);
      assert(JSON.stringify(s.rpt.map(x => x.kind)) === '["wrong","wrong","carry","carry","deep"]', '차례: ' + s.rpt.map(x => x.kind).join(','));
      assert(s.rpt.slice(0, 2).every((x, i) => x.c === I3[w3[i]].c), '이번 회차 오답이 먼저가 아니다');
      assert(s.rpt.slice(2, 4).every(x => w1.some(k => I1[k].c === x.c)) && s.rpt[2].why === '1회에 틀리고 아직 안 고쳐짐', '보충(미해결): ' + s.rpt[2].why);
      assert(/심화 문항을 맞혀서 한 단계 더$/.test(s.rpt[4].why), '심화 까닭: ' + s.rpt[4].why);
      assert(s.items.map(x => x.kind).join(',') === 'wrong,wrong,carry,carry,deep', '화면 까닭 색(종류)이 RPT 와 다르다');
      assert(/앞 회차에 남은 개념·심화 문항으로 채웠습니다/.test(await page.$eval('#essay .note', e => e.textContent)), '안내가 고른 까닭을 사실대로 안 말한다');
    });
    await test('report · 서술형 연습 — 일반화학 · 다 맞힌 학생은 «다 맞혀서 한 단계 더» 심화만', async page => {
      await serveE(page, [rowE('가상고-만점', 'gc', 1, []), rowE('가상고-만점', 'gc', 2, [])], true);
      await openE(page);
      const s = await shot(page);
      assert(s.rpt && s.rpt.length >= 1 && s.rpt.every(x => x.kind === 'deep' && x.why === '이번 회차를 다 맞혀서 한 단계 더'), '다 맞힌 학생: ' + JSON.stringify(s.rpt && s.rpt.map(x => x.why)));
      assert(/틀린 개념이 없어/.test(await page.$eval('#essay .note', e => e.textContent)), '다 맞힌 학생 안내');
    });

    /* ── 화학Ⅰ 심화 — 새 절(①~⑤·부모님께) 다음, 맨 아래 마무리 인사 바로 위에 같은 카드로 ── */
    await test('report · 서술형 연습 — 화학Ⅰ 심화도 맨 아래(새 절 다 지나 · 마무리 인사 바로 위)', async page => {
      const B = FIX('ch1s'), I3 = RFE('ch1s', 3);
      const w3 = []; I3.forEach((it, i) => { if (w3.length < 3 && inBank(B, it.c)) w3.push(i); });
      await serveE(page, [rowE('가상고-심화', 'ch1s', 1, [0, 1]), rowE('가상고-심화', 'ch1s', 2, [2]), rowE('가상고-심화', 'ch1s', 3, w3)], true);
      await openE(page);
      const r = await page.evaluate(() => { const e = document.getElementById('essay'); if (!e) return null;
        const before = id => { const x = document.getElementById(id); return !x || !!(x.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING); };
        return { n: e.querySelectorAll('.esq').length, h2: e.querySelector('h2').textContent, v2: !!document.getElementById('v2-essay'),
          last: e.nextElementSibling === document.querySelector('.card.closing'),
          ok: before('v2-curve') && before('v2-chronic') && before('v2-preview') && before('v2-parent') }; });
      assert(r && r.n === 5, '심화반에 서술형이 없다: ' + JSON.stringify(r));
      assert(r.ok && r.last, '심화반 서술형 자리가 맨 아래가 아니다: ' + JSON.stringify(r));
      assert(!r.v2, '심화반에 서술형이 두 번 섰다');
      assert(/서술형 연습 · 나에게 맞춘 5문항$/.test(r.h2), '제목: ' + r.h2);
      await assertNoOverflow(page, 'essay-v2');
    });

    /* ── 은행 파일이 없으면(집필 중) 구역이 없고 오류도 없다 — 네 과목 모두 ── */
    /* ── 기다리는 동안 — 성적 분석 단계(2026-10-17 선생님 «20개쯤 작업하는 느낌 · 시간을 짧게») ──
       서버가 늦게 답해도 단계가 넘어가고(다 끝났다고는 안 한다), 답이 오면 «이름 학생 · 과목 N회 성적 분석 중» 으로
       바뀌었다가 성적표가 덮어 그린다. */
    await test('report · 기다리는 동안 분석 단계가 넘어가고, 답이 오면 이름·회차가 서고 성적표로 바뀐다', async page => {
      const rows = [rowE('가상고-기다림', 'ch1', 1, [0, 3]), rowE('가상고-기다림', 'ch1', 2, [1])];
      let release; const gate = new Promise(r => { release = r; });
      await page.route('**/macros/s/**', async route => { await gate; const cum = CE.cumulative(rows, '');
        return route.fulfill({ status: 200, contentType: 'application/json',
          body: JSON.stringify({ ok: true, student: 'x', rows, excluded: [], cumulative: cum[Object.keys(cum)[0]], rank: null, ranks: [], cohort: null, challenges: [] }) }); });
      await page.route('**/appdata/essay_*.json', route => route.fulfill({ status: 404, body: 'no' }));
      await page.goto(BASE + 'report.html?student=x');
      await page.waitForSelector('#repWait');
      await page.waitForTimeout(4000);
      const w = await page.evaluate(() => ({ n: document.querySelectorAll('#repWait .rwlist li').length, ok: document.querySelectorAll('#repWait li.ok').length,
        on: document.querySelectorAll('#repWait li.on').length, t: document.getElementById('rwTitle').textContent }));
      assert(w.n === 20 && w.ok >= 3 && w.ok <= 17 && w.on === 1 && w.t === '성적 분석 중', '기다리는 동안 단계: ' + JSON.stringify(w));
      await assertNoOverflow(page, 'report-wait');
      release();
      await page.waitForFunction(() => { const t = document.getElementById('rwTitle'); return (t && /기다림 학생 · 화학Ⅰ 2회 성적 분석 중/.test(t.textContent)) || document.querySelector('.card.closing'); }, null, { timeout: 15000 });
      await page.waitForSelector('.card.closing', { timeout: 30000 });
      assert(!(await page.$('#repWait')), '성적표가 선 뒤에도 기다림 카드가 남았다');
    });

    /* ── 2026-12-10 점검 — 서술형 은행(과목당 0.5~0.9MB)을 받기 **전에** 성적표가 선다 · 서버가 대답을 안 하면 끊고 다시 시도할 자리를 준다 ── */
    await test('report · 서술형 은행을 기다리지 않고 먼저 그린다 · 받으면 맨 아래 자리에 채운다', async page => {
      const B = FIX('ch1'), I1 = RFE('ch1', 1);
      const w = I1.map((it, i) => i).filter(i => inBank(B, I1[i].c)).slice(0, 4);
      const rows = [rowE('가상고-먼저', 'ch1', 1, w)];
      let release; const gate = new Promise(r => { release = r; });
      await page.route('**/macros/s/**', route => { const cum = CE.cumulative(rows, '');
        return route.fulfill({ status: 200, contentType: 'application/json',
          body: JSON.stringify({ ok: true, student: 'x', rows, excluded: [], cumulative: cum[Object.keys(cum)[0]], rank: null, ranks: [], cohort: null, challenges: [] }) }); });
      await page.route('**/appdata/essay_*.json', async route => { await gate;
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(B) }); });
      await page.goto(BASE + 'report.html?student=x');
      await page.waitForSelector('.card.closing', { timeout: 30000 });
      assert(!(await page.$('#essay')) && !!(await page.$('#essay-slot')), '은행을 받기 전인데 서술형 카드가 있거나 자리가 없다');
      release();
      await page.waitForSelector('#essay .esq', { timeout: 20000 });
      const r = await page.evaluate(() => ({ next: document.getElementById('essay').nextElementSibling === document.querySelector('.card.closing'),
        slot: !!document.getElementById('essay-slot'), rpt: !!(window.__dtRpt.rpt && window.__dtRpt.rpt.essay && window.__dtRpt.rpt.essay.items.length) }));
      assert(r.next && !r.slot, '서술형 카드가 맨 아래(마무리 인사 바로 위) 자리에 안 섰다');
      assert(r.rpt, '받은 뒤 RPT.essay(Word 가 읽는 값)가 안 채워졌다');
    });

    await test('report · 서버가 대답을 안 하면 기다림 카드에 «다시 시도» 가 서고, 끝내 안 오면 끊고 안내한다', async page => {
      await page.addInitScript(() => { window.__repSlowMs = 1200; window.__repTimeoutMs = 1500; });
      await page.route('**/macros/s/**', () => new Promise(() => {}));     /* 대답하지 않는 서버 */
      await page.goto(BASE + 'report.html?student=x');
      await page.waitForSelector('#repWait #rwRetry', { timeout: 8000 });
      const h = await page.$eval('#rwRetry', e => e.getBoundingClientRect().height);
      assert(h >= 44, '«다시 시도» 단추가 좁다: ' + h);
      await assertNoOverflow(page, 'report-wait-retry');
      await page.waitForSelector('#retryRep', { timeout: 30000 });
      assert(/링크에는 문제가 없습니다/.test(await page.$eval('#app', e => e.textContent)), '끊은 뒤 안내가 없다');
    });

    /* ── 과목 고르기 단추(2026-10-17 선생님 — «화1심화 학생이 화2 단추를 눌렀더니 '잠시 후 다시 열어 주세요'») ──
       단추는 서버를 다시 기다리지 않고 이미 받은 행(모든 과목)으로 그 과목을 그린다. 서버가 그 과목 질문에 실패해도
       오류 화면이 아니다. ?c= 주소로 바로 열었는데 그 질문이 실패하면 과목 없이 한 번 더 물어 그린다.
       «N회 중 M회째» 처럼 전체 회차 수를 단정하는 말이 없다(실제 수업 회차를 미리 모른다). */
    await test('report · 과목 단추 — 서버가 그 과목 질문에 실패해도 화면이 바뀐다 · ?c= 로 바로 열어도 · «N회 중» 없음', async page => {
      const rows = [rowE('가상고-탭', 'ch1s', 1, [0, 3]), rowE('가상고-탭', 'ch1s', 2, [1]), rowE('가상고-탭', 'ch2', 1, [2, 5])];
      rows[2].date = '2026-09-01T00:00:00Z';                 /* 화학Ⅱ 가 앞 날짜 → 처음에는 심화반이 선다 */
      const asked = [];
      await page.route('**/macros/s/**', route => {
        const u = new URL(route.request().url()), c = u.searchParams.get('c') || ''; asked.push(c || '-');
        if (c === 'ch2') return route.fulfill({ status: 500, contentType: 'text/html', body: '<html>error</html>' });
        const cum = CE.cumulative(rows, c);
        return route.fulfill({ status: 200, contentType: 'application/json',
          body: JSON.stringify({ ok: true, student: 'x', rows, excluded: [], cumulative: cum[Object.keys(cum)[0]], rank: null, ranks: [], cohort: null, challenges: [] }) });
      });
      await page.route('**/appdata/essay_*.json', route => route.fulfill({ status: 404, body: 'no' }));
      await openE(page);
      assert(await page.$eval('.crstabs a[aria-current="page"]', a => a.textContent) === '화학Ⅰ 심화', '처음 과목');
      assert(!/회 중 \d+회째|\/ ?10회|10회 가운데|회 과정 중/.test(await page.$eval('#app', e => e.innerText)), '전체 회차 수를 단정하는 말이 섰다');
      await page.evaluate(() => { window.__sameDoc = 1; });   /* 페이지를 새로 열면 사라진다 */
      await page.click('.crstabs a:not([aria-current])');
      await page.waitForFunction(() => { const a = document.querySelector('.crstabs a[aria-current="page"]'); return a && a.textContent === '화학Ⅱ'; }, null, { timeout: 15000 });
      const t = await page.$eval('#app', e => e.innerText);
      assert(!/잠시 후 다시 열어 주세요/.test(t) && /화학Ⅱ/.test(t), '화학Ⅱ 로 안 바뀌었다');
      assert(await page.evaluate(() => window.__sameDoc === 1) && /c=ch2/.test(page.url()), '페이지를 새로 열었거나 주소가 안 바뀌었다: ' + page.url());
      /* 주소로 바로 열기 — 그 과목 질문이 다 실패하면 과목 없이 물어 그린다 */
      asked.length = 0;
      await page.goto(BASE + 'report.html?student=x&c=ch2');
      await page.waitForFunction(() => { const a = document.querySelector('.crstabs a[aria-current="page"]'); return a && a.textContent === '화학Ⅱ'; }, null, { timeout: 30000 });
      assert(asked.indexOf('-') > 0 && asked[0] === 'ch2', '과목 없이 다시 묻지 않았다: ' + asked.join(','));
      assert(!/잠시 후 다시 열어 주세요/.test(await page.$eval('#app', e => e.innerText)), '바로 열기에서 오류 화면');
    });

    for (const cc of ['ch1', 'ch1s', 'ch2', 'gc']) {
      await test('report · 서술형 연습 — 은행이 없으면 구역 없음 · 콘솔 오류 없음 (' + cc + ')', async page => {
        const errs = [];
        page.on('console', m => { if (m.type() !== 'error') return;
          /* 은행 파일 404 는 브라우저가 스스로 적는 줄이다(파일이 아직 없다는 사실) — 화면 코드의 오류가 아니다 */
          /* 바깥 글꼴(CDN)은 검사 망이 일부러 끊는다(controlNetwork) — 그 줄도 화면 코드의 오류가 아니다 */
          const lu = (m.location() || {}).url || '';
          if (/Failed to load resource/.test(m.text()) && (/essay_/.test(lu) || lu.indexOf(BASE) !== 0)) return;
          errs.push(m.text() + ' @' + ((m.location() || {}).url || '')); });
        await serveE(page, [rowE('가상고-없음', cc, 1, [0, 3, 7]), rowE('가상고-없음', cc, 2, [1, 4])], false);
        await openE(page);
        const r = await page.evaluate(() => ({ q: document.querySelectorAll('.esq').length, sec: !!document.getElementById('essay') || !!document.getElementById('v2-essay'),
          txt: document.body.innerText, rpt: window.__dtRpt.rpt ? window.__dtRpt.rpt.essay : 'no-rpt' }));
        assert(!r.q && !r.sec && !/서술형/.test(r.txt), '은행이 없는데 서술형 구역이 섰다');
        assert(r.rpt === null, 'RPT.essay 가 null 이 아니다: ' + JSON.stringify(r.rpt).slice(0, 60));
        assert(!errs.length, '콘솔 오류: ' + errs[0]);
        /* 같은 학생에게 은행을 넣으면 선다 — 위 «없음» 이 과목 탓이 아님을 같이 본다 */
        await serveE(page, [rowE('가상고-없음', cc, 1, [0, 3, 7]), rowE('가상고-없음', cc, 2, [1, 4])], true);
        await openE(page);
        const n = await page.$$eval('.esq', e => e.length);
        assert(n >= 1 && n <= 5, '은행을 넣었는데 서술형이 ' + n + '문항');
        assert(!errs.length, '콘솔 오류: ' + errs[0]);
      });
    }
  }

  await BROWSER.close();
  srv.close();

  const fail = results.filter(r => !r.ok);
  console.log('\n결과: ' + (results.length - fail.length) + '/' + results.length + ' 통과'
    + (fail.length ? '  ← 실패 스크린샷: tests/fail-*.png' : ''));
  process.exit(fail.length ? 1 : 0);
})().catch(e => { console.error('러너 오류:', e); process.exit(2); });
