/* 앱스크립트 운영 검사 (2026-12-10 점검 반영) — 저장 실패 기록 · 잠금 · 머리줄 · 문자발송 탭 · 병합 겹침 · 링크 별칭 ·
   관리 열쇠 스위치 · 열람 세기(peek) · 빈 씨앗 세기 · 미응시 속도와 «이번 주 회차» · 재시 신호 · 아침 요약 건강 줄.

   test_gs.js 의 흉내 시트는 진짜보다 너그럽다(격자 밖 쓰기를 받아 주고, clear()·서식 메서드가 없고, 잠금이 없다).
   그래서 buildSendSheet 는 그 검사에서 37번 불리고 37번 죽었는데 삼켜져 초록불이었다(점검 dt-server-12).
   여기 흉내는 **진짜처럼 군다**:
     · 행 격자: getRange 가 시트 크기(getMaxRows) 밖이면 예외 — 늘리려면 insertRowsAfter
     · setValues 의 크기가 범위와 다르면 예외 · 0행 범위는 예외
     · clear()·서식 메서드가 있다 · LockService 가 있다(못 얻게 만들 수 있다)
     · 끝에서 「_오류」 탭을 본다 — 일부러 일으킨 것 말고는 0건이어야 한다(삼켜진 예외 감시) */
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'apps-script.gs'), 'utf8');

function makeSheet(name, rows, maxRows) {
  const sh = {
    _name: name, _rows: rows, _max: Math.max(maxRows || 0, rows.length), _reads: 0, _cleared: 0,
    getName() { return this._name; },
    isSheetHidden() { return !!this._hidden; }, hideSheet() { this._hidden = true; return this; }, showSheet() { this._hidden = false; return this; },
    getLastRow() { let n = this._rows.length; while (n > 0 && (this._rows[n - 1] || []).every(v => v === '' || v == null)) n--; return n; },
    getLastColumn() { return this._rows.reduce((m, r) => Math.max(m, (r || []).length), 0); },
    getMaxRows() { return Math.max(this._max, this._rows.length); },
    getMaxColumns() { return 26; },
    insertRowsAfter(after, n) { this._max = this.getMaxRows() + n; return this; },
    insertColumnsAfter() { return this; },
    appendRow(r) { const at = this.getLastRow(); this._rows.splice(at, 0, r.slice()); this._max = Math.max(this._max, this._rows.length); },
    getDataRange() { const s = this; s._reads++; const nr = s.getLastRow(), nc = s.getLastColumn();
      return { getValues() { return s._rows.slice(0, nr).map(r => { const o = (r || []).slice(); while (o.length < nc) o.push(''); return o; }); } }; },
    getRange(row, col, nr, nc) {
      const s = this; nr = nr == null ? 1 : nr; nc = nc == null ? 1 : nc;
      if (nr < 1 || nc < 1) throw new Error('범위의 행 수·열 수는 1 이상이어야 합니다');
      if (row < 1 || row + nr - 1 > s.getMaxRows()) throw new Error('범위 좌표가 시트 크기를 벗어납니다 (' + name + ' ' + row + '+' + nr + ' > ' + s.getMaxRows() + ')');
      const cell = (i, j) => { const rr = s._rows[row - 1 + i] || []; const v = rr[col - 1 + j]; return v == null ? '' : v; };
      return {
        getValues() { const out = []; for (let i = 0; i < nr; i++) { const L = []; for (let j = 0; j < nc; j++) L.push(cell(i, j)); out.push(L); } return out; },
        getValue() { return cell(0, 0); },
        setValues(v) {
          if (v.length !== nr || v.some(x => x.length !== nc)) throw new Error('데이터의 행·열 수가 범위와 다릅니다 (' + v.length + 'x' + (v[0] || []).length + ' ≠ ' + nr + 'x' + nc + ')');
          for (let i = 0; i < nr; i++) { while (s._rows.length < row + i) s._rows.push([]); const rr = s._rows[row - 1 + i]; for (let j = 0; j < nc; j++) rr[col - 1 + j] = v[i][j]; }
          return this;
        },
        setValue(x) { while (s._rows.length < row) s._rows.push([]); s._rows[row - 1][col - 1] = x; return this; },
        clearContent() { for (let i = 0; i < nr; i++) { const rr = s._rows[row - 1 + i]; if (rr) for (let j = 0; j < nc; j++) rr[col - 1 + j] = ''; } return this; },
        clear() { s._cleared++; return this.clearContent(); },
        setBackgrounds() { return this; }, setFontColors() { return this; }, setFontWeight() { return this; }, setNumberFormat() { return this; }
      };
    },
    clear() { this._rows.length = 0; this._cleared++; return this; },
    clearContents() { this._rows.length = 0; return this; },
    deleteRows(start, n) { if (start <= this._rows.length) this._rows.splice(start - 1, n); this._max = Math.max(1, this._max - n); return this; },
    setConditionalFormatRules() {}, setFrozenRows() {}, setColumnWidth() {}
  };
  return sh;
}

const HEAD25 = ['이름','리포트링크','시각','점수','통과','학생키','학교','학년','과목','회차','시도','맞음','틀림','오개념','축','테스트','단원상세','축상세','답안','재시개념','재시정답','재시미출제','출처','처음저장','걸린시간'];
const DAY = 86400000;
function row(name, school, course, round, attempt, score, ago, extra) {
  const k = school.replace(/\s+/g, '') + '-' + name;
  const t = new Date(Date.now() - (ago || 0));
  const r = [name, 'L', t, score, score >= 80 ? '통과' : '미달', k, school, '2', course, round, attempt, 0, 0, '', '{}', '', '[]', '[]', 'O'.repeat(60), '', '', ''];
  return Object.assign(r, extra || {});
}

let SHEETS, PROPS, MAILS, TRIGGERS, LOCKFAIL, GH, CREATED = [];
function fresh(resultRows, roster) {
  SHEETS = {
    '결과': makeSheet('결과', [HEAD25.slice()].concat(resultRows || []), 60),
    '_meta': makeSheet('_meta', [['']]),
    '_roster': makeSheet('_roster', [[JSON.stringify({ classes: roster || [] })]])
  };
  PROPS = {}; MAILS = []; TRIGGERS = []; LOCKFAIL = false; GH = [];
}
fresh();

/* 한국 시각(KST)으로 날짜를 쓴다 — 서버가 'Asia/Seoul' 로 부르는 것과 같게. */
function fmt(d, fmtS) {
  const x = new Date(new Date(d).getTime() + 9 * 3600000);
  const p = n => ('0' + n).slice(-2);
  const Y = x.getUTCFullYear(), M = x.getUTCMonth() + 1, D = x.getUTCDate(), h = x.getUTCHours(), m = x.getUTCMinutes(), sec = x.getUTCSeconds();
  return fmtS.replace('yyyy', Y).replace('MM', p(M)).replace('dd', p(D)).replace('HH', p(h)).replace('mm', p(m)).replace('ss', p(sec))
    .replace(/\bM\b/, M).replace(/\bd\b/, D).replace('(E)', '(' + '일월화수목금토'[x.getUTCDay()] + ')');
}
const ctx = {
  console,
  SpreadsheetApp: {
    openById: () => ({ getSheetByName: n => SHEETS[n] || null, insertSheet: n => (SHEETS[n] = makeSheet(n, [], 1000), SHEETS[n]),
                       getSheets: () => Object.keys(SHEETS).map(k => SHEETS[k]) }),
    newConditionalFormatRule() { const b = new Proxy({}, { get: () => () => b }); return b; },
    create: n => { CREATED.push(n); return { getId: () => 'PRIV-' + CREATED.length }; },
    flush() {}
  },
  ContentService: {
    createTextOutput: s => ({ _text: s, setMimeType(m) { this._mime = m; return this; }, getContent() { return this._text; } }),
    MimeType: { JSON: 'JSON', JAVASCRIPT: 'JAVASCRIPT' }
  },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in PROPS ? PROPS[k] : null), setProperty: (k, v) => { PROPS[k] = String(v); } }) },
  LockService: { getScriptLock: () => ({ waitLock() { if (LOCKFAIL) throw new Error('Lock timeout'); }, releaseLock() {} }) },
  Utilities: {
    formatDate: (d, tz, f) => fmt(d, f),
    getUuid: () => 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    computeDigest: (alg, s) => { const out = []; let h = 2166136261; for (let i = 0; i < 32; i++) { for (let j = 0; j < s.length; j++) { h ^= s.charCodeAt(j) + i; h = Math.imul(h, 16777619) >>> 0; } out.push((h & 255) - 128); } return out; },
    base64Encode: s => Buffer.from(s, 'utf8').toString('base64'),
    DigestAlgorithm: { SHA_256: 1 }, Charset: { UTF_8: 1 }
  },
  UrlFetchApp: { fetch: (url, o) => { GH.push({ url, o }); return { getResponseCode: () => (o && o.method === 'put' ? 201 : 404), getContentText: () => '{}' }; } },
  ScriptApp: { getProjectTriggers: () => TRIGGERS.map(f => ({ getHandlerFunction: () => f })), deleteTrigger() {}, WeekDay: {},
    newTrigger: fn => { const o = new Proxy({}, { get: (_, k) => k === 'create' ? (() => { TRIGGERS.push(fn); return {}; }) : (() => o) }); return o; } },
  MailApp: { sendEmail: (to, subj, body) => { MAILS.push({ to, subj, body }); } },
  Logger: { log() {} },
  Object, JSON, Math, Date, String, Number, Array, Error, isFinite
};
vm.createContext(ctx);
vm.runInContext(src, ctx);

const J = out => JSON.parse(String(out.getContent()).replace(/^[A-Za-z_$][\w$]*\(/, '').replace(/\);?$/, ''));
const post = d => J(ctx.doPost({ postData: { contents: JSON.stringify(d) } }));
const get = p => J(ctx.doGet({ parameter: p }));
const errRows = () => ((SHEETS['_오류'] || { _rows: [] })._rows).slice(1).filter(r => r && r.length);
let pass = 0, fail = 0;
function T(name, cond, extra) {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' :: ' + extra : '')); }
}
const body = (name, school, course, round, attempt, score, x) => Object.assign({ name, school, year: '2', course, round, attempt, isTest: false,
  score, pass: score >= 80, correctCount: 0, wrongCount: 0, wrongMis: [], wrongAxes: {}, units: [], axes: [], answers: 'O'.repeat(60) }, x || {});

console.log('[저장 실패 기록] 「_오류」 탭 · 메일은 같은 오류 한 시간에 한 번');
{
  fresh();
  LOCKFAIL = true;
  let r = post(body('가상갑', '가나중', 'ch1', 1, '첫 응시', 85));
  T('잠금을 못 얻으면 저장하지 않고 busy', r.ok === false && r.error === 'busy', JSON.stringify(r));
  T('결과 탭에 아무것도 안 쓴다', SHEETS['결과'].getLastRow() === 1);
  T('「_오류」 탭에 한 줄(이름 없이 과목·회차·시도)', errRows().length === 1 && errRows()[0][3] === 'ch1' && String(errRows()[0][4]) === '1'
    && !JSON.stringify(errRows()).includes('가상갑'), JSON.stringify(errRows()));
  T('선생님께 메일 한 통', MAILS.filter(m => /서버 오류/.test(m.subj)).length === 1);
  post(body('가상을', '가나중', 'ch1', 1, '첫 응시', 85));
  T('같은 오류 두 번째는 기록만 · 메일은 한 시간에 한 번', errRows().length === 2 && MAILS.filter(m => /서버 오류/.test(m.subj)).length === 1);
  LOCKFAIL = false;
  /* 예외로 죽는 저장 — 예전에는 학생 화면에만 {ok:false} 가 가고 서버에는 흔적이 없었다. */
  r = J(ctx.doPost({ postData: { contents: '{깨진' } }));
  T('예외도 기록된다', r.ok === false && errRows().some(x => x[1] === 'doPost'), JSON.stringify(errRows().map(x => x[1])));
  /* 심화 도전 · 설문도 잠금을 못 얻으면 그냥 진행하지 않는다(예전: lock=null 로 진행). */
  LOCKFAIL = true;
  r = post({ kind: 'survey', name: '가상병', school: '가나중', survey: 'ch1sv', ans: '12345' });
  T('설문 저장도 잠금 실패면 busy', r.ok === false && r.error === 'busy', JSON.stringify(r));
  LOCKFAIL = false;
}

console.log('[머리줄] 열을 옮기면 저장을 멈추고 알린다 · 뒤에 새 칸이 붙는 것은 채운다');
{
  fresh();
  const H = SHEETS['결과']._rows[0];
  [H[3], H[4]] = [H[4], H[3]];                          // 점수 ↔ 통과 열을 끌어 옮겼다
  const r = post(body('가상갑', '가나중', 'ch1', 1, '첫 응시', 85));
  T('저장을 멈춘다(header)', r.ok === false && r.error === 'header', JSON.stringify(r));
  T('머리줄을 고쳐 쓰지 않는다(옮겨진 자료가 제자리처럼 보이는 착시를 막는다)', SHEETS['결과']._rows[0][3] === '통과');
  T('오류 기록 + 메일', errRows().some(x => /열이 옮겨졌습니다/.test(x[2])) && MAILS.some(m => /서버 오류/.test(m.subj)));
  /* 메모 칸이 V열 뒤에 있어도 머리줄을 건드리지 않는다. 옛 22칸 머리는 뒤 세 칸만 채운다. */
  fresh();
  SHEETS['결과']._rows[0] = HEAD25.slice(0, 22).concat(['', '', '', '메모']);
  const r2 = post(body('가상갑', '가나중', 'ch1', 1, '첫 응시', 85));
  T('옛 22칸 머리: 뒤 세 칸을 채우고 저장', r2.ok === true && SHEETS['결과']._rows[0][22] === '출처' && SHEETS['결과']._rows[0][25] === '메모', JSON.stringify(SHEETS['결과']._rows[0].slice(20)));
  const saved = SHEETS['결과']._rows[1];
  T('출처 · 처음 저장 칸이 찬다', saved[22] === '선생님' && saved[23] instanceof Date, JSON.stringify(saved.slice(22)));
  /* 새 칸 자리(W~Y)에 선생님 메모가 있으면 새 칸을 안 쓰고 저장은 예전 22칸대로 계속한다(저장이 멈추면 안 된다). */
  fresh();
  SHEETS['결과']._rows[0] = HEAD25.slice(0, 22).concat(['메모']);
  const r3 = post(body('가상갑', '가나중', 'ch1', 1, '첫 응시', 85));
  T('W열 머리가 «메모» 여도 저장은 된다 · 메모 칸은 안 건드린다', r3.ok === true && SHEETS['결과']._rows[0][22] === '메모' && SHEETS['결과']._rows[1].length === 22, JSON.stringify(r3));
  /* 머리는 비었는데 아래 칸에 값(예전 전체열 수식 같은 것)이 있으면 새 칸을 안 쓴다. */
  fresh([row('가상을', '가나중', 'ch1', 1, '첫 응시', 85, DAY)]);
  SHEETS['결과']._rows[0] = HEAD25.slice(0, 22); SHEETS['결과']._rows[1][23] = '=수식';
  post(body('가상갑', '가나중', 'ch1', 1, '첫 응시', 85));
  T('새 칸 자리 아래에 값이 있으면 새 칸을 안 쓴다', SHEETS['결과']._rows[0].length === 22 && SHEETS['결과']._rows[2].length === 22, JSON.stringify(SHEETS['결과']._rows[0].slice(20)));
  fresh();
  SHEETS['결과']._rows[0] = HEAD25.slice(0, 22).concat(['', '', '', '메모']);
  post(body('가상갑', '가나중', 'ch1', 1, '첫 응시', 85));
  const t0 = SHEETS['결과']._rows[1][23];
  post(body('가상갑', '가나중', 'ch1', 1, '첫 응시', 90, { answers: 'X'.repeat(60) }));
  T('덮어써도 «처음 저장» 은 그대로', SHEETS['결과']._rows[1][23] === t0 && SHEETS['결과']._rows[1][3] === 90);
  /* 칸이 하나 더 늘었다(응시정보 · 2026-12-10). 이미 세 칸(출처·처음저장·걸린시간)이 적히고 자료도 찬 시트에서도 앞 세 칸은 계속 쓰고,
     비어 있는 Z 칸만 머리를 채워 쓴다. Z 에 메모가 있으면 Z 는 안 건드리고 앞 세 칸까지만 쓴다. */
  fresh([row('가상을', '가나중', 'ch1', 1, '첫 응시', 85, DAY)]);
  SHEETS['결과']._rows[0] = HEAD25.slice(0, 25); SHEETS['결과']._rows[1][22] = '온라인'; SHEETS['결과']._rows[1][23] = DAY; SHEETS['결과']._rows[1][24] = 1000;
  const r4 = post(body('가상갑', '가나중', 'ch1', 2, '첫 응시', 85, { meta: { v: 1, secs: 300, one: 60 } }));
  const nr = SHEETS['결과']._rows.filter(x => x[5] === '가나중-가상갑' && String(x[9]) === '2')[0] || [];
  T('세 칸이 이미 있는 시트에 응시정보 칸이 붙는다', r4.ok === true && SHEETS['결과']._rows[0][25] === '응시정보' && nr[22] === '선생님' && /"secs":300/.test(String(nr[25] || '')),
    JSON.stringify([SHEETS['결과']._rows[0].slice(22), nr.slice(22)]));
  fresh();
  SHEETS['결과']._rows[0] = HEAD25.slice(0, 25).concat(['메모']);
  post(body('가상갑', '가나중', 'ch1', 3, '첫 응시', 85, { meta: { v: 1, secs: 300 } }));
  const mr = SHEETS['결과']._rows.filter(x => x[5] === '가나중-가상갑' && String(x[9]) === '3')[0] || [];
  T('Z 에 메모가 있으면 응시정보는 안 쓰고 앞 세 칸까지만', SHEETS['결과']._rows[0][25] === '메모' && mr.length === 25 && mr[22] === '선생님', JSON.stringify(mr.slice(22)));
}

console.log('[문자발송 탭] 1,000줄을 넘어도 빈 탭이 되지 않는다');
{
  const many = [];
  for (let i = 0; i < 1001; i++) many.push(row('학생' + i, '가나중', 'ch1', 1, '첫 응시', 85, DAY));
  fresh(many);
  SHEETS['결과']._max = 1002;
  SHEETS['문자발송'] = makeSheet('문자발송', [['옛', '문자']], 1000);   // 새 탭 기본 1,000행
  ctx.buildSendSheet();
  T('1,002줄(머리+1,001)이 다 들어간다', SHEETS['문자발송'].getLastRow() === 1002, String(SHEETS['문자발송'].getLastRow()));
  T('통째로 비우지 않는다(clear 0번)', SHEETS['문자발송']._cleared === 0);
  /* 결과가 줄면 남는 아랫줄만 지운다. */
  SHEETS['결과']._rows.length = 11;
  ctx.buildSendSheet();
  T('줄면 아랫줄만 지운다', SHEETS['문자발송'].getLastRow() === 11, String(SHEETS['문자발송'].getLastRow()));
  /* 10분 트리거는 바뀐 것이 없으면 건너뛴다. 저장이 있으면 다시 짓는다. */
  SHEETS['결과']._rows.push(row('새학생', '가나중', 'ch1', 2, '첫 응시', 85, 0));
  ctx.buildSendSheet({ triggerUid: 't1' });
  T('트리거: 바뀐 표시가 없으면 건너뛴다', SHEETS['문자발송'].getLastRow() === 11);
  PROPS.SEND_DIRTY = '1';
  ctx.buildSendSheet({ triggerUid: 't1' });
  T('트리거: 바뀐 표시가 있으면 다시 짓는다', SHEETS['문자발송'].getLastRow() === 12 && PROPS.SEND_DIRTY === '');
  T('삼켜진 오류 없음', errRows().length === 0, JSON.stringify(errRows()));
}

console.log('[병합] (과목·회차·시도)가 겹치는 묶음은 합치지 않는다 · 합친 것은 기록 · 되돌리기 · 옛 링크');
{
  fresh([
    row('테스트갑', '가나초4', 'ch1', 1, '첫 응시', 73.3, 3 * DAY),
    row('테스트갑', '가나초', 'ch1', 1, '첫 응시', 83.3, 2 * DAY),   // 같은 칸이 두 키에 — 동명이인일 수도
    row('테스트을', '다라중', 'ch1', 2, '첫 응시', 70, 3 * DAY),
    row('테스트을', '서울다라중', 'ch1', 2, '재시', 85, 2 * DAY),     // 겹치지 않음 — 합쳐도 된다
  ]);
  const oldCode = ctx.pubId_('서울다라중-테스트을');
  const plan = ctx.mergeScan_();
  T('겹치지 않는 묶음은 합칠 목록', plan.groups.some(g => g.name === '테스트을'), JSON.stringify(plan.groups));
  T('겹치는 묶음은 «사람이 봐야 함»', plan.review.some(g => g.name === '테스트갑' && g.overlap.length === 1 && /1회 정시/.test(g.overlap[0])), JSON.stringify(plan.review));
  ctx.mergeSplitStudents();                         // 새벽 청소가 부르는 이름
  const keysOf = nm => SHEETS['결과']._rows.filter(r => r[0] === nm).map(r => r[5]);
  T('겹치는 묶음은 그대로 둔다(첫 응시 두 줄을 만들지 않는다)', new Set(keysOf('테스트갑')).size === 2, JSON.stringify(keysOf('테스트갑')));
  T('겹치지 않는 묶음은 합친다', new Set(keysOf('테스트을')).size === 1);
  const L = (SHEETS['_병합기록'] || { _rows: [] })._rows;
  T('「_병합기록」 에 합침 한 줄 + 건너뜀 한 줄', L.some(r => r[5] === '합침' && r[2] === '서울다라중-테스트을') && L.some(r => /건너뜀/.test(String(r[5])) && /가나초4|가나초/.test(r[2])), JSON.stringify(L.map(r => r.slice(2, 7))));
  const n0 = L.length; ctx.mergeSplitStudents();
  T('건너뜀은 밤마다 다시 적지 않는다', SHEETS['_병합기록']._rows.length === n0, n0 + ' → ' + SHEETS['_병합기록']._rows.length);
  const got = get({ student: oldCode, peek: '1' });
  T('합치기 전 링크(옛 학생키 코드)가 그대로 열린다', got.rows && got.rows.length === 2, JSON.stringify(got.student));
  /* 되돌리기 */
  const id = L.filter(r => r[5] === '합침')[0][1];
  const u = post({ action: 'unmerge', id });
  T('되돌리면 옮긴 줄만 옛 키로', u.ok === true && u.rows === 1 && new Set(keysOf('테스트을')).size === 2, JSON.stringify(u));
  ctx.mergeSplitStudents();
  T('되돌린 묶음은 새벽 병합이 다시 합치지 않는다', new Set(keysOf('테스트을')).size === 2);
  /* 이미 생긴 겹침(같은 키에 첫 응시 두 줄)을 센다 */
  SHEETS['결과']._rows.push(row('테스트병', '마바중', 'ch2', 8, '첫 응시', 48.3, 2 * DAY), row('테스트병', '마바중', 'ch2', 8, '첫 응시', 70, 2 * DAY));
  const d = ctx.dupScan_();
  T('같은 키 · 같은 칸 두 줄을 센다', d.length === 1 && d[0].rows.length === 2 && d[0].key === '마바중-테스트병', JSON.stringify(d));
}

console.log('[링크 별칭] 시트에서 이름·학교를 고쳐도 이미 보낸 링크가 열린다 · 여러 줄 붙여넣기');
{
  fresh([row('가상갑', '가나중', 'ch1', 1, '첫 응시', 85, DAY), row('가상갑', '가나중', 'ch1', 2, '첫 응시', 70, DAY),
         row('가상을', '가나중', 'ch1', 1, '첫 응시', 85, DAY), row('가상병', '가나중', 'ch1', 1, '첫 응시', 85, DAY)]);
  const sh = SHEETS['결과'];
  const oldCode = ctx.pubId_('가나중-가상갑');
  sh._rows[1][0] = '가상정';                        // 선생님이 이름을 고쳤다
  ctx.onEditSync({ range: { getSheet: () => sh, getRow: () => 2, getColumn: () => 1, getNumRows: () => 1, getNumColumns: () => 1 }, oldValue: '가상갑' });
  T('같은 학생의 다른 줄도 새 키로', sh._rows[1][5] === '가나중-가상정' && sh._rows[2][5] === '가나중-가상정' && sh._rows[2][0] === '가상정');
  const r = get({ student: oldCode, peek: '1' });
  T('고치기 전 링크가 «기록 없음» 이 아니다', r.student === '가나중-가상정' && r.rows.length === 2, JSON.stringify([r.student, (r.rows || []).length]));
  /* 여러 줄을 한 번에 붙여 넣었다(학교 칸 두 줄). 예전에는 첫 줄만 처리돼 둘째 줄 학생키가 그대로였다. */
  sh._rows[3][6] = '다라중'; sh._rows[4][6] = '다라중';
  ctx.onEditSync({ range: { getSheet: () => sh, getRow: () => 4, getColumn: () => 7, getNumRows: () => 2, getNumColumns: () => 1 } });
  T('붙여 넣은 줄마다 학생키를 다시 만든다', sh._rows[3][5] === '다라중-가상을' && sh._rows[4][5] === '다라중-가상병', JSON.stringify([sh._rows[3][5], sh._rows[4][5]]));
}

console.log('[관리 열쇠] 속성을 넣는 순간부터 잠긴다 · 안 넣으면 오늘 그대로');
{
  fresh([row('가상갑', '가나중', 'ch1', 1, '첫 응시', 85, DAY)], [{ label: '화학1 토6-9', course: 'ch1', students: ['가상갑', '가상을'] }]);
  let r = get({ all: '1' });
  T('열쇠를 안 정했으면 all=1 은 오늘처럼 열린다', r.ok === true && r.rows.length === 1);
  T('예전 ADMIN_TOKEN 이 남아 있어도 잠그지 않는다', (PROPS.ADMIN_TOKEN = 'old', get({ all: '1' }).ok === true));
  PROPS.DT_ADMIN_KEY = 'k-123';
  r = get({ all: '1' });
  T('열쇠를 넣으면 all=1 은 열쇠 없이 거절(needToken)', r.ok === false && r.error === 'auth' && r.needToken === true, JSON.stringify(r));
  T('맞는 열쇠면 준다', get({ all: '1', token: 'k-123' }).ok === true);
  for (const a of ['exclude', 'roster', 'marksent', 'merge', 'snooze', 'setround', 'absentee_email']) {
    r = post({ action: a, classes: [] });
    T('쓰기 «' + a + '» 열쇠 없이 거절', r.ok === false && r.needToken === true);
  }
  {
    SHEETS['_roster']._rows[0][0] = JSON.stringify({ classes: [{ label: '화학1 토6-9', course: 'ch1', students: ['가상갑', '가상을'] }, { label: '화학2 일1-5', course: 'ch2', students: ['가상병'] }, { label: '파이널 목7-10', kind: 'exam', students: ['가상정'] }] });
    const nm = get({ action: 'names', c: 'ch1' });
    T('열쇠 없이 부른 명단: 그 과목 DT 반의 이름·학교만(학년 · 다른 반 · 파이널 반 없음)', nm.ok === true && nm.classes.length === 1 && nm.classes[0].label === '화학1 토6-9'
      && nm.classes[0].students.every(x => !('year' in x)), JSON.stringify(nm.classes));
    const nm2 = get({ action: 'names', code: 'k-123' });
    T('선생님 화면(열쇠)은 예전 그대로 전부', nm2.classes.length === 3 && nm2.classes[0].students.every(x => 'year' in x));
  }
  T('학부모 성적표·익명 집계·명단 이름은 그대로 열린다',
    get({ student: ctx.pubId_('가나중-가상갑') }).rows.length === 1 && get({ action: 'cohortmis' }).ok === true && get({ action: 'names' }).ok === true);
  /* 학생 저장: 새 줄과 같은 답의 재전송은 받는다. 있는 줄을 다른 답으로 고치는 것은 열쇠를 실은 선생님 화면만. */
  r = post(body('가상을', '가나중', 'ch1', 1, '첫 응시', 85));
  T('열쇠 없이 새 줄 저장은 된다', r.ok === true && r.updated === false);
  r = post(body('가상을', '가나중', 'ch1', 1, '첫 응시', 85));
  T('같은 답 재전송은 된다', r.ok === true && r.updated === true);
  r = post(body('가상을', '가나중', 'ch1', 1, '첫 응시', 95, { answers: 'X'.repeat(60) }));
  T('열쇠 없이 다른 답으로 덮어쓰기는 거절(locked)', r.ok === false && r.error === 'locked', JSON.stringify(r));
  r = post(body('가상을', '가나중', 'ch1', 1, '첫 응시', 95, { answers: 'X'.repeat(60), token: 'k-123' }));
  T('선생님 화면(열쇠)은 정정할 수 있다', r.ok === true && r.updated === true);
  delete PROPS.DT_ADMIN_KEY;
  r = post(body('가상을', '가나중', 'ch1', 1, '첫 응시', 70, { answers: 'O'.repeat(60) }));
  T('열쇠를 빼면 오늘 그대로(덮어쓰기)', r.ok === true && r.updated === true);
}

console.log('[통과는 서버가 점수로] · [명단 저장 안전띠]');
{
  fresh([], [{ label: '화학1 토6-9', course: 'ch1', students: ['가상갑', '가상을', '가상병', '가상정'] }, { label: '화학1 일1-5', course: 'ch1', students: ['가상무'] }]);
  post(body('가상갑', '가나중', 'ch1', 1, '첫 응시', 70, { pass: true }));
  T('점수 70 에 «통과» 를 보내도 미달로 적는다', SHEETS['결과']._rows[1][4] === '미달');
  T('어긋남은 오류 탭에 메일 없이 남긴다', errRows().some(r => r[1] === 'pass') && !MAILS.some(m => /서버 오류 · pass/.test(m.subj)));
  let r = post({ action: 'roster', classes: [] });
  T('빈 명단은 거절', r.ok === false && r.error === 'shrink', JSON.stringify(r));
  r = post({ action: 'roster', classes: [{ label: '화학1 토6-9', students: ['가상갑'] }] });
  T('반·학생이 절반 아래로 줄면 거절', r.ok === false && r.error === 'shrink');
  r = post({ action: 'roster', classes: [{ label: '화학1 토6-9', students: ['가상갑'] }], force: true });
  T('force 면 저장', r.ok === true && r.classes.length === 1);
  const fp = get({ action: 'roster' }).fp;
  post({ action: 'roster', classes: [{ label: '화학1 토6-9', students: ['가상갑', '가상을'] }], base: fp });
  r = post({ action: 'roster', classes: [{ label: '화학1 토6-9', students: ['가상갑', '가상정'] }], base: fp });
  T('불러온 뒤 다른 곳에서 바뀐 명단은 덮어쓰지 않는다(stale)', r.ok === false && r.error === 'stale', JSON.stringify(r));
}

console.log('[열람 세기] peek=1 은 세지 않는다 · [빈 씨앗] 옛 링크로 열린 횟수를 센다');
{
  fresh([row('가상갑', '가나중', 'ch1', 1, '첫 응시', 85, DAY)]);
  const code = ctx.pubId_('가나중-가상갑');
  get({ student: code, peek: '1' });
  T('저장 확인 조회(peek=1)는 열람으로 안 센다', !((ctx.views_()['가나중-가상갑'] || {}).n));
  get({ student: code });
  T('학부모가 열면 센다', (ctx.views_()['가나중-가상갑'] || {}).n === 1);
  PROPS.LINK_SALT = 'salt-x';
  const oldCode = ctx.pubIdS_('가나중-가상갑', '');
  const r = get({ student: oldCode, peek: '1' });
  T('빈 씨앗 링크는 아직 열린다(끊지 않는다)', r.rows.length === 1);
  const L = (SHEETS['_옛링크'] || { _rows: [] })._rows;
  T('빈 씨앗으로 열린 것을 날마다 센다', L.length === 2 && L[1][1] === 'code' && L[1][2] === 1, JSON.stringify(L));
  get({ student: ctx.pubId_('가나중-가상갑'), peek: '1' });
  T('속성 씨앗 링크는 안 센다', SHEETS['_옛링크']._rows[1][2] === 1);
  T('아침 요약·ping 이 지난 7일 수를 읽는다', ctx.emptySaltCount_(7) === 1);
  delete PROPS.LINK_SALT;
}

console.log('[미응시] 시트 읽기는 한 번 · «이번 주 회차» 는 첫 응시 학생 수로 · 손 지정은 6일');
{
  const stu = ['가상1', '가상2', '가상3', '가상4', '가상5', '가상6', '가상7', '가상8', '가상9'];
  const rows = [];
  stu.slice(0, 7).forEach(n => rows.push(row(n, '가나중', 'ch1', 10, '첫 응시', 85, 7 * DAY)));          // 지난주 10회 7명
  stu.slice(0, 3).forEach(n => rows.push(row(n, '가나중', 'ch1', 10, '재시', 85, 6 * DAY)));             // 그 재시 줄(예전엔 이것까지 셌다)
  stu.slice(0, 2).forEach(n => rows.push(row(n, '가나중', 'ch1', 11, '첫 응시', 85, 1 * DAY)));          // 이번 주 11회 2명
  rows.push(row('가상9', '가나중', 'ch1', 11, '첫 응시', 85, 1 * DAY, { 15: 'TEST' }));                   // TEST 줄은 응시가 아니다
  fresh(rows, [{ label: '화학1 토6-9', course: 'ch1', students: stu }]);
  SHEETS['결과']._reads = 0;
  const r = get({ action: 'absentees' });
  const c = r.absentees.classes[0];
  T('지난주 7명 · 이번 주 2명 → 이번 주 회차(11)', c.round === 11 && c.roundBy === 'auto', JSON.stringify([c.round, c.roundBy]));
  T('TEST 줄은 응시로 안 센다', c.absent.indexOf('가상9') >= 0);
  T('결과 탭 통째 읽기는 한 번', SHEETS['결과']._reads <= 1, String(SHEETS['결과']._reads));
  /* 손으로 9회를 정했다 → 6일 동안 산다. 날짜 없는 옛 값은 안 쓴다. */
  post({ action: 'setround', label: '화학1 토6-9', round: 9 });
  let c2 = get({ action: 'absentees' }).absentees.classes[0];
  T('손 지정(오늘)은 그 회차', c2.round === 9 && c2.roundBy === 'manual' && c2.manual && c2.manual.at === ctx.todayStr_(), JSON.stringify(c2.manual));
  const ro = JSON.parse(SHEETS['_roster']._rows[0][0]);
  ro.classes[0].roundAt = fmt(Date.now() - 8 * DAY, 'yyyy-MM-dd');
  SHEETS['_roster']._rows[0][0] = JSON.stringify(ro);
  c2 = get({ action: 'absentees' }).absentees.classes[0];
  T('8일 지난 손 지정은 저절로 풀린다', c2.round === 11 && c2.roundBy === 'auto' && c2.manual.live === false, JSON.stringify([c2.round, c2.manual]));
  delete ro.classes[0].roundAt; SHEETS['_roster']._rows[0][0] = JSON.stringify(ro);
  c2 = get({ action: 'absentees' }).absentees.classes[0];
  T('날짜 없는 옛 손 지정도 쓰지 않는다', c2.round === 11);
  post({ action: 'setround', label: '화학1 토6-9', round: '' });
  T('«자동으로» 를 누르면 지운다', JSON.parse(SHEETS['_roster']._rows[0][0]).classes[0].round === null);
  T('기록이 한 줄도 없는 명단 학생을 따로 짚는다', (c.noRecord || []).indexOf('가상8') >= 0 && (c.noRecord || []).indexOf('가상3') < 0, JSON.stringify(c.noRecord));
  /* 묶음 창구의 시간 예산 */
  ctx.BUNDLE_BUDGET_MS = -1;
  const b = get({ action: 'bundle', want: 'names,absentees' });
  T('시간 예산을 넘긴 자리는 slow 로 비운다', b.parts.names.error === 'slow' && b.parts.absentees.error === 'slow');
  ctx.BUNDLE_BUDGET_MS = 8000;
}

console.log('[재시 신호] 찍기 구간 · 연달아 · 한쪽 답 · 명단 학생의 밀린 재시');
{
  fresh([
    row('가상갑', '가나중', 'ch1', 3, '첫 응시', 55, 3 * DAY),
    row('가상갑', '가나중', 'ch1', 3, '재시', 58.3, 3 * DAY - 10 * 60000, { 18: 'O'.repeat(58) + 'XX' }),
    row('가상을', '가나중', 'ch1', 2, '첫 응시', 70, 30 * DAY),
    row('가상병', '가나중', 'ch1', 2, '첫 응시', 70, 30 * DAY),
  ], [{ label: '화학1 토6-9', course: 'ch1', students: ['가상갑', '가상을'] }]);
  const P = get({ action: 'pending' }).pending;
  const g = P.active.filter(p => p.name === '가상갑')[0] || {};
  T('찍기 구간 두 번', (g.flags || []).indexOf('찍기 구간 두 번') >= 0, JSON.stringify(g.flags));
  T('15분 안 연달아', (g.flags || []).some(f => /연달아/.test(f)));
  T('한쪽 답 90%+', (g.flags || []).some(f => /한쪽 답 97%/.test(f)), JSON.stringify(g.flags));
  T('2주 넘은 명단 학생은 «밀린 재시»', P.backlog.length === 1 && P.backlog[0].name === '가상을', JSON.stringify(P.backlog.map(p => p.name)));
  T('stale 은 예전 그대로(셸 호환)', P.stale.length === 2);
}

console.log('[다시 풀기 막기] 학교 끝 학년 숫자만 다르게 적어도 막는다');
{
  fresh([row('테스트갑', '가나초4', 'ch1', 1, '첫 응시', 73.3, DAY, { 7: '4' })]);
  let r = post(body('테스트갑', '가나초', 'ch1', 1, '첫 응시', 83.3, { src: 'online', year: '4', answers: 'X'.repeat(60) }));
  T('«가나초» 로 다른 답을 다시 내면 already_taken', r.ok === false && r.error === 'already_taken', JSON.stringify(r));
  T('첫 응시 두 줄이 생기지 않는다', SHEETS['결과']._rows.filter(x => x[0] === '테스트갑').length === 1);
  r = post(body('테스트갑', '가나초', 'ch1', 1, '첫 응시', 73.3, { src: 'online', year: '4' }));
  T('같은 답 재전송은 그 줄에 멱등', r.ok === true && r.updated === true && SHEETS['결과']._rows.filter(x => x[0] === '테스트갑').length === 1, JSON.stringify(r));
  r = post(body('테스트갑', '가나초', 'ch1', 1, '첫 응시', 90, { src: 'online', year: '6', answers: 'X'.repeat(60) }));
  T('학년 칸이 다르면 다른 학생으로 본다(동명이인 보호)', r.ok === true && r.updated === false);
}

console.log('[아침 요약] 조용한 날에도 · 저장 공백 · ping');
{
  fresh([row('가상갑', '가나중', 'ch1', 1, '첫 응시', 85, 25 * DAY)], [{ label: '화학1 토6-9', course: 'ch1', students: ['가상갑'] }]);
  PROPS.GITHUB_TOKEN = 'x'; PROPS.LAST_BACKUP = fmt(Date.now() - 3 * DAY, 'yyyy-MM-dd');
  ctx.dailyBrief();
  const m = MAILS[MAILS.length - 1];
  T('조용한 날에도 보낸다 · 제목 «⚠ 점검 필요»', m && /⚠ 점검 필요/.test(m.subj), m && m.subj);
  T('마지막 저장 25일 전 경고', m && /마지막 저장이 25일 전/.test(m.body));
  T('백업 공백 경고', m && /깃허브 백업이/.test(m.body));
  /* 쉬는 기간을 적으면 저장 공백 경고를 접는다 */
  const ro = JSON.parse(SHEETS['_roster']._rows[0][0]); ro.classes[0].pauseUntil = fmt(Date.now() + 5 * DAY, 'yyyy-MM-dd');
  SHEETS['_roster']._rows[0][0] = JSON.stringify(ro); PROPS.LAST_BACKUP = fmt(Date.now(), 'yyyy-MM-dd');
  ctx.dailyBrief();
  const m2 = MAILS[MAILS.length - 1];
  T('쉬는 기간이면 저장 공백 경고 없음', m2 && !/마지막 저장이/.test(m2.body) && /챙길 것 없음/.test(m2.subj), m2 && m2.subj);
  const p = get({ action: 'ping' });
  T('ping: 판 · 줄 수 · 마지막 저장 · 이름 없음', p.ok === true && p.build === 'dev' && p.rows === 1 && p.lastSaveDays === 25 && !JSON.stringify(p).includes('가상갑'), JSON.stringify(p).slice(0, 200));
  delete PROPS.GITHUB_TOKEN;
}

console.log('[보낸 표시] 단계까지 남긴다 · 셸(단계 없음)은 단계를 지우지 않는다');
{
  fresh();
  post({ action: 'marksent', kind: 'pend', name: '가상갑', course: 'ch1', round: 3, stage: '1차' });
  post({ action: 'marksent', kind: 'pend', name: '가상갑', course: 'ch1', round: 3, stage: '리마인드' });
  post({ action: 'marksent', kind: 'pend', name: '가상갑', course: 'ch1', round: 3 });
  const s = get({ action: 'sentlog' }).sent;
  T('한 줄 · 마지막 단계', s.length === 1 && s[0].stage === '리마인드', JSON.stringify(s));
}

console.log('[정리] 통째로 비우지 않고 지울 줄만 · 「_정리기록」');
{
  fresh([row('가상갑', '가나중', 'ch1', 1, '첫 응시', 70, 3 * DAY), row('가상갑', '가나중', 'ch1', 1, '재시', 85, 2 * DAY),
         row('가상갑', '가나중', 'ch1', 1, '재재시', 60, DAY), row('가상을', '가나중', 'ch1', 1, '첫 응시', 90, DAY)]);
  ctx.cleanupPassedRetakes();
  const left = SHEETS['결과']._rows.slice(1).map(r => r[0] + r[10]);
  T('통과 뒤 재재시 한 줄만 지운다', left.join(',') === '가상갑첫 응시,가상갑재시,가상을첫 응시', left.join(','));
  T('지운 줄은 「_정리기록」 에 남는다', (SHEETS['_정리기록'] || { _rows: [] })._rows.length === 2);
}

console.log('[빈 행 정리 · 명단 스냅숏] 검사 밖이던 함수도 한 번씩 돈다');
{
  fresh([row('가상갑', '가나중', 'ch1', 1, '첫 응시', 85, DAY), ['', '', '', '', '', '', '', '', '', '', ''], row('가상을', '가나중', 'ch1', 1, '첫 응시', 85, DAY)],
        [{ label: '화학1 토6-9', course: 'ch1', students: ['가상갑', { n: '가상을', s: '가나중' }] }]);
  SHEETS['결과']._rows[2][0] = '메모만';                  // 학생키 없는 줄
  ctx.compactResultSheet();
  T('compactResultSheet: 학생키 없는 줄만 지우고 나머지는 그대로', SHEETS['결과']._rows.slice(1).map(r => r[0]).join(',') === '가상갑,가상을', JSON.stringify(SHEETS['결과']._rows.map(r => r[0])));
  PROPS.GITHUB_TOKEN = 'x'; GH.length = 0;
  ctx.rosterSnapshot();
  const put = GH.filter(g => g.o && g.o.method === 'put')[0];
  const doc = put && JSON.parse(Buffer.from(JSON.parse(put.o.payload).content, 'base64').toString('utf8'));
  T('rosterSnapshot: 반 이름·인원·코드만(이름 없음)', doc && doc.classes[0].n === 2 && !JSON.stringify(doc).includes('가상'), JSON.stringify(doc));
  delete PROPS.GITHUB_TOKEN;
}

console.log('[문자] «조금» 은 7점 안일 때만 · 재시는 60문항 · 이름 칸의 학교는 뗀다');
{
  T('78점 → 조금 못 미쳤습니다', /조금 못 미쳤습니다/.test(ctx.sendRetakeMsg_('가상갑', '화학Ⅰ', 3, 78, 'L')));
  T('55점 → «조금» 없음', !/조금/.test(ctx.sendRetakeMsg_('가상갑', '화학Ⅰ', 3, 55, 'L')) && /못 미쳤습니다/.test(ctx.sendRetakeMsg_('가상갑', '화학Ⅰ', 3, 55, 'L')));
  T('재시 설명이 사실대로(60문항)', /60문항/.test(ctx.sendRetakeMsg_('가상갑', '화학Ⅰ', 3, 55, 'L')) && !/틀린 개념만/.test(ctx.sendRetakeMsg_('가상갑', '화학Ⅰ', 3, 55, 'L')));
  const s = ctx.sendSummary_([{ name: '가상갑 가나중', course: 'ch1', round: 3, attempt: '첫 응시', score: 60, pass: false, t: 1, link: 'L' }]);
  T('이름 칸의 학교는 문자에 안 싣는다', !/가나중/.test(s.msg) && /가상갑 학생/.test(s.msg), s.msg.slice(0, 60));
}

console.log('[백업] 싣는 것은 그대로(칸 목록이 바뀌지 않았다)');
{
  fresh([row('가상갑', '가나중', 'ch1', 1, '첫 응시', 85, DAY, { 22: '온라인', 24: 300000 })]);
  PROPS.GITHUB_TOKEN = 'x';
  ctx.dailyBackup();
  const put = GH.filter(g => g.o && g.o.method === 'put')[0];
  const doc = put && JSON.parse(Buffer.from(JSON.parse(put.o.payload).content, 'base64').toString('utf8'));
  T('백업 한 줄의 칸 = code·school·year·course·round·attempt·score·pass·isTest·date·wrongMis·units·answers',
    doc && Object.keys(doc.rows[0]).join(',') === 'code,school,year,course,round,attempt,score,pass,isTest,date,wrongMis,units,answers', doc && Object.keys(doc.rows[0]).join(','));
  T('이름은 안 싣는다', doc && !JSON.stringify(doc).includes('가상갑'));
  T('마지막 백업 날짜를 적어 둔다(아침 요약용)', PROPS.LAST_BACKUP === ctx.todayStr_());
  delete PROPS.GITHUB_TOKEN;
}

console.log('[기록 탭 숨기기] «_» 로 시작하는 탭만, 탭마다 한 번만');
{
  fresh([row('가상갑', '가나중', 'ch1', 1, '첫 응시', 85, DAY)]);
  delete PROPS.HID_TABS;
  ctx.logErr_('검사', new Error('일부러'), null, true);              // 「_오류」 탭을 만든다
  SHEETS['_오류']._hidden = false;
  ctx.buildSendSheet();
  T('_오류 탭이 숨겨진다', SHEETS['_오류'].isSheetHidden() === true);
  T('결과·문자발송 탭은 그대로 보인다', !SHEETS['결과'].isSheetHidden() && !SHEETS['문자발송'].isSheetHidden());
  SHEETS['_오류'].showSheet();                                       // 선생님이 일부러 다시 펼쳤다
  ctx.buildSendSheet();
  T('다시 펼친 탭은 도로 숨기지 않는다', SHEETS['_오류'].isSheetHidden() === false);
  SHEETS['_오류']._rows.splice(1);                                   // 일부러 낸 오류 줄은 지운다(아래 «삼켜진 예외» 감시용)
}

console.log('[선생님 병합] 닮지 않은 학교 표기를 사람이 정해 합친다(mergekeys)');
{
  const DAY1 = 86400000;
  fresh([row('가상갑', '나다초', 'ch1', 1, '첫 응시', 83.3, 5 * DAY1), row('가상갑', '라마초', 'ch1', 2, '첫 응시', 90, DAY1)]);
  const r = post({ action: 'mergekeys', from: '나다초-가상갑', to: '라마초-가상갑', school: '라마초' });
  const R = SHEETS['결과']._rows.slice(1);
  T('합쳐진다(1줄 옮김)', r && r.ok && r.moved === 1, JSON.stringify(r));
  T('모든 줄이 같은 학생키', R.every(x => x[5] === '라마초-가상갑'));
  T('학교 칸도 고친 표기로', R.every(x => x[6] === '라마초'));
  T('옛 키는 링크 별칭에 남는다', !!SHEETS['_링크별칭'] && SHEETS['_링크별칭']._rows.some(x => x[2] === '나다초-가상갑' && x[1] === '라마초-가상갑'));
  T('병합기록에 «합침» 한 줄', SHEETS['_병합기록']._rows.filter(x => x[5] === '합침').length === 1);

  fresh([row('가상을', '바사초', 'ch1', 1, '첫 응시', 70, 3 * DAY1), row('가상을', '아자초6', 'ch1', 1, '첫 응시', 78.3, 3 * DAY1 - 900000),
         row('가상을', '아자초6', 'ch1', 1, '재시', 88.3, 3 * DAY1 - 1800000)]);
  const o = post({ action: 'mergekeys', from: '바사초-가상을', to: '아자초6-가상을' });
  T('같은 칸이 두 줄이 되면 합치지 않는다', o && o.ok === false && o.error === 'overlap', JSON.stringify(o));
  T('아무것도 안 바뀌었다', SHEETS['결과']._rows.slice(1).filter(x => x[5] === '바사초-가상을').length === 1);
  const o2 = post({ action: 'mergekeys', from: '바사초-가상을', to: '아자초6-가상을', drop: [{ course: 'ch1', round: 1, attempt: '첫 응시', score: 78.3 }] });
  const R2 = SHEETS['결과']._rows.slice(1);
  T('뺄 줄을 정하면 합쳐진다', o2 && o2.ok && o2.dropped === 1, JSON.stringify(o2));
  T('뺀 줄은 지우지 않고 TEST 로 표시', R2.length === 3 && R2.filter(x => x[15] === 'TEST').length === 1 && R2.find(x => x[15] === 'TEST')[3] === 78.3);
  const u = post({ action: 'unmerge', id: o2.id });
  T('되돌리기로 옛 학생키가 돌아온다', u && u.ok && SHEETS['결과']._rows.slice(1).filter(x => x[5] === '바사초-가상을').length === 1, JSON.stringify(u));
}

console.log('[한 줄 빼기] 같은 시험이 두 줄일 때 고른 줄만 TEST 로 뺀다(dropdup)');
{
  const DAY1 = 86400000;
  fresh([row('가상병', '차카초', 'ch1', 1, '첫 응시', 73.3, 4 * DAY1), row('가상병', '차카초', 'ch1', 1, '첫 응시', 83.3, 3 * DAY1),
         row('가상병', '차카초', 'ch1', 2, '첫 응시', 90, DAY1)]);
  const r = post({ action: 'dropdup', key: '차카초-가상병', drop: [{ course: 'ch1', round: 1, attempt: '첫 응시', score: 73.3 }] });
  const R = SHEETS['결과']._rows.slice(1);
  T('고른 줄 하나만 뺀다', r && r.ok && r.dropped === 1, JSON.stringify(r));
  T('지우지 않고 TEST 로 표시(73.3만)', R.length === 3 && R.filter(x => x[15] === 'TEST').map(x => x[3]).join() === '73.3');
  T('병합기록에 «뺌» 한 줄', SHEETS['_병합기록']._rows.filter(x => x[5] === '뺌').length === 1);
  const l = post({ action: 'dropdup', key: '차카초-가상병', drop: [{ course: 'ch1', round: 1, attempt: '첫 응시', score: 83.3 }] });
  T('그 시험의 마지막 한 줄은 못 뺀다', l && l.ok === false && l.error === 'last', JSON.stringify(l));
  const u = post({ action: 'unmerge', id: r.id });
  T('되돌리면 TEST 표시가 걷힌다', u && u.ok && SHEETS['결과']._rows.slice(1).every(x => x[15] !== 'TEST'), JSON.stringify(u));

  fresh([row('가상정', '타파초', 'ch1', 1, '첫 응시', 70, 3 * DAY1), row('가상정', '하가초6', 'ch1', 1, '첫 응시', 78.3, 3 * DAY1 - 900000)]);
  const m = post({ action: 'mergekeys', from: '타파초-가상정', to: '하가초6-가상정', drop: [{ course: 'ch1', round: 1, attempt: '첫 응시', score: 78.3 }] });
  const um = post({ action: 'unmerge', id: m.id });
  const R2 = SHEETS['결과']._rows.slice(1);
  T('합치며 뺀 줄도 되돌리면 원래대로(키·TEST 둘 다)', m.ok && um.ok && R2.every(x => x[15] !== 'TEST')
    && R2.filter(x => x[5] === '타파초-가상정').length === 1 && R2.filter(x => x[5] === '하가초6-가상정').length === 1, JSON.stringify(um));
}

console.log('[새벽 청소] 선생님이 뺀 정시는 오태깅으로 보고 되살리지 않는다');
{
  const DAY1 = 86400000;
  fresh([row('가상무', '가나초', 'ch1', 1, '첫 응시', 70, 3 * DAY1), row('가상무', '가나초', 'ch1', 1, '첫 응시', 78.3, 3 * DAY1 - 900000),
         row('가상무', '가나초', 'ch1', 1, '재시', 88.3, 3 * DAY1 - 1800000),
         row('가상기', '가나초', 'ch1', 1, '첫 응시', 60, 2 * DAY1, { 15: 'TEST' }), row('가상기', '가나초', 'ch1', 1, '재시', 85, DAY1)]);
  post({ action: 'dropdup', key: '가나초-가상무', drop: [{ course: 'ch1', round: 1, attempt: '첫 응시', score: 78.3 }] });
  ctx.untagMistaggedJeongsi();
  const R = SHEETS['결과']._rows.slice(1);
  T('뺀 줄(진짜 정시가 따로 있음)은 TEST 그대로', R.find(x => x[0] === '가상무' && x[3] === 78.3)[15] === 'TEST');
  T('진짜 오태깅(정시가 TEST 하나뿐)은 여전히 푼다', R.find(x => x[0] === '가상기' && x[3] === 60)[15] !== 'TEST');
}

console.log('[잠금 밀림] 보낸 표시·미루기는 «오류» 로 안 남기고, 답안 저장은 남긴다');
{
  fresh([row('가상갑', '가나중', 'ch1', 1, '첫 응시', 85, DAY)]);
  LOCKFAIL = true;
  const r1 = post({ action: 'marksent', kind: 'retake', name: '가상갑', course: 'ch1', round: 1 });
  T('보낸 표시는 busy 로 답한다(화면이 다시 보낸다)', r1 && r1.error === 'busy', JSON.stringify(r1));
  T('보낸 표시 밀림은 「_오류」 에 안 남는다', errRows().length === 0, JSON.stringify(errRows()));
  const r2 = post(body('가상을', '가나중', 'ch1', 1, '첫 응시', 85));
  T('답안 저장 밀림은 busy', r2 && r2.error === 'busy');
  T('답안 저장 밀림은 「_오류」 에 남는다', errRows().length === 1);
  LOCKFAIL = false;
  SHEETS['_오류']._rows.splice(1);
}

console.log('[삼켜진 예외] 일부러 일으킨 것 말고는 0건');
{
  fresh([row('가상갑', '가나중', 'ch1', 1, '첫 응시', 85, DAY)], [{ label: '화학1 토6-9', course: 'ch1', students: ['가상갑'] }]);
  post(body('가상을', '가나중', 'ch1', 1, '첫 응시', 85));
  ['pending', 'absentees', 'passed', 'names', 'cohortmis', 'mergeplan', 'sentlog', 'views', 'ping'].forEach(a => get({ action: a }));
  ctx.dailyMaintenance();
  ctx.dailyBrief();
  T('「_오류」 0건', errRows().length === 0, JSON.stringify(errRows()));
}

console.log('[비공개 주간 사본] 선생님 손 없이 저절로 켜진다 · off 면 안 만든다');
{
  fresh(); CREATED.length = 0;
  ctx.ensureTriggers_();
  T('ID 가 없으면 비공개 시트를 하나 만든다', CREATED.length === 1 && PROPS.PRIVATE_BACKUP_ID === 'PRIV-1', JSON.stringify([CREATED, PROPS.PRIVATE_BACKUP_ID]));
  T('매주 사본 트리거를 건다', TRIGGERS.filter(f => f === 'privateWeeklyCopy').length === 1, JSON.stringify(TRIGGERS));
  delete PROPS.TRIG_CHECKED; ctx.ensureTriggers_();
  T('다음 날 다시 봐도 시트·트리거를 겹쳐 만들지 않는다', CREATED.length === 1 && TRIGGERS.filter(f => f === 'privateWeeklyCopy').length === 1);
  fresh(); CREATED.length = 0; PROPS.PRIVATE_BACKUP_ID = 'off';
  ctx.ensureTriggers_();
  T('off 면 시트도 트리거도 안 만든다', CREATED.length === 0 && TRIGGERS.indexOf('privateWeeklyCopy') < 0, JSON.stringify(TRIGGERS));
  T('off 면 사본 함수도 쉰다', ctx.privateWeeklyCopy() === 'off');
  T('「_오류」 0건', errRows().length === 0, JSON.stringify(errRows()));
}

console.log(`\n결과: pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
