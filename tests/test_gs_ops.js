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

console.log('[재시 횟수] 재시를 두 번 넘게 보고도 통과 전이면 딱지 · 막지는 않는다');
{
  fresh([
    row('가상갑', '가나중', 'ch1', 3, '첫 응시', 55, 6 * DAY), row('가상갑', '가나중', 'ch1', 3, '재시', 70, 5 * DAY), row('가상갑', '가나중', 'ch1', 3, '재재시', 75, 4 * DAY),
    row('가상을', '가나중', 'ch1', 3, '첫 응시', 70, 4 * DAY), row('가상을', '가나중', 'ch1', 3, '재시', 75, 3 * DAY),
    row('가상병', '가나중', 'ch1', 3, '첫 응시', 70, 4 * DAY),
  ], []);
  const P = get({ action: 'pending' }).pending, of = n => P.active.filter(p => p.name === n)[0] || {};
  const RT = f => /^재시 \d+번/.test(f);
  T('재시 두 번 · 통과 전 → 횟수와 딱지', of('가상갑').retakes === 2 && (of('가상갑').flags || []).indexOf('재시 2번 · 아직 통과 전') >= 0, JSON.stringify([of('가상갑').retakes, of('가상갑').flags]));
  T('재시 한 번은 딱지가 없다', of('가상을').retakes === 1 && !(of('가상을').flags || []).some(RT), JSON.stringify(of('가상을').flags));
  T('재시를 안 봤으면 0', of('가상병').retakes === 0 && !(of('가상병').flags || []).some(RT));
  T('딱지가 붙어도 다음 재시는 그대로 열려 있다(통과할 때까지)', of('가상갑').nextNeeded === '재재재시', of('가상갑').nextNeeded);
  T('횟수 세기 — 같은 시도가 두 줄이어도 한 번', ctx.retakeCount_([{ attempt: '재시' }, { attempt: '재시' }, { attempt: '첫 응시' }]) === 1 && ctx.retakeCount_([]) === 0);
}

console.log('[반복 개념] 서로 다른 회차의 첫 응시에서 두 번 이상 틀린 개념 — 선생님 화면만');
{
  const W = (name, course, round, att, ago, mis, extra) => row(name, '가나중', course, round, att, 70, ago, Object.assign({ 13: mis }, extra || {}));
  fresh([
    /* 가상갑: «결합 기초» 를 세 회차 첫 응시에서 모두 틀림. «옥텟 규칙» 은 1회 재시와 3회 첫 응시 — 재시는 안 센다. */
    W('가상갑', 'ch1', 1, '첫 응시', 20 * DAY, '결합 기초 / 루이스 전자점식'), W('가상갑', 'ch1', 1, '재시', 19 * DAY, '옥텟 규칙'),
    W('가상갑', 'ch1', 2, '첫 응시', 13 * DAY, '결합 기초 / 몰 정의'), W('가상갑', 'ch1', 3, '첫 응시', 6 * DAY, '결합 기초 / 옥텟 규칙'),
    /* 가상을: «루이스 전자점식» 은 1·2회에 틀리고 3회(물었다)에는 맞힘 → 잡혀 가는 중. 이름이 갈린 «불활성 기체» 는 대표 이름으로 합친다. */
    W('가상을', 'ch1', 1, '첫 응시', 20 * DAY, '루이스 전자점식'), W('가상을', 'ch1', 2, '첫 응시', 13 * DAY, '루이스 전자점식 / 불활성 기체'),
    W('가상을', 'ch1', 3, '첫 응시', 6 * DAY, '비활성 기체'),
    /* 가상병: 회차별 개념 표에 없는 회차(일반화학 40 · 41회) — 틀린 회차만 물은 것으로 센다. */
    W('가상병', 'gc', 40, '첫 응시', 9 * DAY, '자기성'), W('가상병', 'gc', 41, '첫 응시', 2 * DAY, '자기성'),
    /* 오래된 기록: 가상정은 명단에 없어 빠지고, 가상무는 명단에 있어 남는다. 검사용 줄은 언제나 빠진다. */
    W('가상정', 'ch1', 1, '첫 응시', 110 * DAY, '결합 기초'), W('가상정', 'ch1', 2, '첫 응시', 100 * DAY, '결합 기초'),
    W('가상무', 'ch1', 1, '첫 응시', 110 * DAY, '결합 기초'), W('가상무', 'ch1', 2, '첫 응시', 100 * DAY, '결합 기초'),
    W('테스트갑', 'ch1', 1, '첫 응시', 9 * DAY, '결합 기초', { 15: 'TEST' }), W('테스트갑', 'ch1', 2, '첫 응시', 2 * DAY, '결합 기초', { 15: 'TEST' }),
    /* 한 회차만 틀린 학생은 표에 없다 */
    W('가상기', 'ch1', 1, '첫 응시', 9 * DAY, '결합 기초'), W('가상기', 'ch1', 2, '첫 응시', 2 * DAY, '몰 정의'),
  ], [{ label: '화학1 토6-9', course: 'ch1', students: ['가상갑', '가상을', '가상무'] }]);
  const R = get({ action: 'repeatmis' }).repeat, of = n => R.rows.filter(r => r.name === n)[0], it = (n, m) => ((of(n) || {}).list || []).filter(x => x.mis === m)[0];
  T('창구로 읽힌다 · 기본 60일 · 두 회차부터', R && R.days === 60 && R.minRounds === 2 && Array.isArray(R.rows), JSON.stringify(R).slice(0, 120));
  T('세 회차 첫 응시에서 틀린 개념 — 회차 · 물은 횟수 · 고질 · 아직 안 잡힘', JSON.stringify(it('가상갑', '결합 기초')) === JSON.stringify({ mis: '결합 기초', rounds: [1, 2, 3], asked: 3, chronic: true, open: true }), JSON.stringify(it('가상갑', '결합 기초')));
  T('재시에서 틀린 것은 세지 않는다 · 한 회차만 틀린 개념은 안 싣는다', of('가상갑').list.length === 1, JSON.stringify(of('가상갑').list));
  T('나중 회차에서 맞혔으면 open 이 꺼진다(물은 3회 가운데 2회)', JSON.stringify(it('가상을', '루이스 전자점식')) === JSON.stringify({ mis: '루이스 전자점식', rounds: [1, 2], asked: 3, chronic: true, open: false }), JSON.stringify(it('가상을', '루이스 전자점식')));
  T('갈린 이름은 대표 이름으로 합친다', !!it('가상을', '비활성 기체') && it('가상을', '비활성 기체').rounds.join() === '2,3' && !it('가상을', '불활성 기체'), JSON.stringify(of('가상을').list));
  T('아직 안 잡힌 개념이 앞에 선다', of('가상을').list[0].mis === '비활성 기체' && of('가상을').open === 1, JSON.stringify(of('가상을').list.map(x => x.mis)));
  T('표에 없는 회차는 틀린 회차만 센다(고질 문턱 3회에 못 미침)', JSON.stringify(it('가상병', '자기성')) === JSON.stringify({ mis: '자기성', rounds: [40, 41], asked: 2, chronic: false, open: true }), JSON.stringify(it('가상병', '자기성')));
  T('학생 줄에 과목 · 본 회차 수 · 성적표 링크가 실린다', of('가상갑').course === 'ch1' && of('가상갑').taken === 3 && of('가상갑').reportLink === 'L' && of('가상갑').school === '가나중', JSON.stringify(Object.assign({}, of('가상갑'), { list: 0 })));
  T('오래된 기록은 명단에 있는 학생만', !of('가상정') && !!of('가상무') && of('가상무').inRoster === true, JSON.stringify(R.rows.map(r => r.name)));
  T('기간을 넓히면 나온다', ctx.repeatMis_(200).rows.some(r => r.name === '가상정') && get({ action: 'repeatmis', days: '200' }).repeat.days === 200);
  T('검사용 줄과 한 회차만 틀린 학생은 없다', !of('테스트갑') && !of('가상기'));
  T('아직 안 잡힌 개념이 많은 학생이 위에', R.rows.map(r => r.open).every((n, i, a) => i === 0 || a[i - 1] >= n), JSON.stringify(R.rows.map(r => [r.name, r.open])));
  /* 통계에서 뺀 묶음은 여기서도 뺀다 */
  SHEETS['_meta']._rows[0][0] = '["가나중-가상갑#ch1#3"]';
  const R2 = get({ action: 'repeatmis' }).repeat.rows.filter(r => r.name === '가상갑')[0];
  T('통계 제외 묶음은 뺀다', R2 && R2.list[0].rounds.join() === '1,2' && R2.taken === 2, JSON.stringify(R2 && R2.list));
  SHEETS['_meta']._rows[0][0] = '';
  /* 이름이 실리는 창구다 — 익명 창구가 이름을 싣게 되면 안 되고, 시트에 적는 것도 없어야 한다. */
  T('익명 창구(cohortmis)는 그대로 익명', get({ action: 'cohortmis' }).rows.every(r => !('name' in r)));
  T('읽기만 한다(새 탭 없음) · 삼킨 예외 0건', !Object.keys(SHEETS).some(n => /반복|repeat/i.test(n)) && errRows().length === 0, JSON.stringify([Object.keys(SHEETS), errRows()]));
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

console.log('[문자] 두 원천(서버 문자발송 탭 · pending.html)이 같은 글이다');
{
  /* pending.html 의 문구 함수만 떼어 돌린다(통합 셸도 이 함수를 빌려 쓴다). */
  const html = fs.readFileSync(path.join(__dirname, '..', 'pending.html'), 'utf8');
  const course = /var COURSE=\{[^}]*\}/.exec(html)[0];
  const code = html.slice(html.indexOf('var SCHOOL_TAIL'), html.indexOf('function markSent'));
  const W1 = new Function('siteBase', course + ';' + code.replace(/function siteBase\(\)[^\n]*/, '') + '\nreturn { COURSE, justName, shareMsg, passMsg, retakeBacklogMsg };')(() => 'https://x/');
  const KO = ctx.SEND_COURSE_KO, L = 'https://x/report.html?student=abc';
  T('과목 이름이 같다', Object.keys(KO).every(c => W1.COURSE[c] === KO[c]), JSON.stringify([W1.COURSE, KO]));
  const bad = [];
  Object.keys(KO).forEach(c => [79.99, 78.33, 73, 72.5, 61.67, 0].forEach(sc => ['가상갑', '가상갑 가나중', '가상갑(가나중)'].forEach(nm => ['첫 응시', '정시'].forEach(att => {
    const a = W1.shareMsg({ name: nm, course: c, round: 7, att, score: sc, next: '재시', link: L }, '1');
    const b = ctx.sendSummary_([{ name: nm, course: c, round: 7, attempt: att, score: sc, pass: false, t: 1, link: L }]).msg;
    if (a !== b) bad.push([c, sc, nm, att, a, b]);
  }))));
  T('첫 응시 미달의 재시 안내가 글자까지 같다(과목 5 · 점수 6 · 이름 꼴 3)', bad.length === 0, bad.length && JSON.stringify(bad[0]));
  /* 재시까지 보고 못 넘긴 학생(2026-12-22 · M-1) — 두 쪽 다 **마지막에 본 시도**의 이름과 점수를 적는다.
     예전에는 서버가 늘 첫 응시 점수를 적어서, 어디서 복사했느냐에 따라 학부모가 다른 점수를 받았다. */
  const bad2 = [];
  [['재시', '재시'], ['재재시', '재재시'], ['재재재시', '재시 3차']].forEach(([lab, shown]) => ['가상갑', '가상갑 가나중'].forEach(nm => {
    const rows = [{ name: nm, course: 'ch1', round: 7, attempt: '첫 응시', score: 61.67, pass: false, t: 1, link: L }];
    for (let i = 1; i <= lab.length - 1; i++) rows.push({ name: nm, course: 'ch1', round: 7, attempt: '재'.repeat(i) + '시', score: 61.67 + 4 * i, pass: false, t: 1 + i, link: L });
    const last = rows[rows.length - 1];
    const a = W1.shareMsg({ name: nm, course: 'ch1', round: 7, att: shown, score: last.score.toFixed(2), next: '재시', link: L }, '1');
    const b = ctx.sendSummary_(rows.slice().reverse()).msg;
    if (a !== b || b.indexOf('7회 ' + shown + '에서 ' + last.score.toFixed(2) + '점으로') < 0 || /첫 응시에서/.test(b)) bad2.push([lab, nm, a, b]);
  }));
  T('재시 미달의 재시 안내도 글자까지 같다 — 마지막에 본 시도의 이름과 점수', bad2.length === 0, bad2.length && JSON.stringify(bad2[0]));
  T('점수가 글자로 와도(화면의 복사 단추) 같다', W1.shareMsg({ name: '가상갑', course: 'ch1', round: 7, att: '첫 응시', score: '61.67', link: L }, '1') === ctx.sendRetakeMsg_('가상갑', KO.ch1, 7, 61.67, L));
  const all = ['1', '2', '3'].map(s => W1.shareMsg({ name: '가상갑', course: 'ch1', round: 7, att: '재시', score: 61.67, link: L }, s))
    .concat(W1.retakeBacklogMsg({ name: '가상갑', course: 'ch1', rounds: [3, 5], link: L }), ctx.sendRetakeMsg_('가상갑', KO.ch1, 7, 61.67, L));
  const LINE = '재시는 틀린 개념을 중심으로 60문항을 새로 내며, 처음 본 문항과 겹치지 않습니다.';
  T('재시를 설명하는 문장은 다섯 글이 모두 같다', all.every(m => m.split(LINE).length === 2), all.find(m => m.split(LINE).length !== 2));
  T('60문항인 재시를 «짧게» · «금방» · «틀린 개념만» 이라 하지 않는다', !all.some(m => /짧게|금방|오래 걸리지|틀린 개념만/.test(m)));
  T('문장 끝에 마침표가 빠지지 않는다', all.every(m => !/(습니다|니다|주세요) [가-힣]/.test(m)), all.find(m => /(습니다|니다|주세요) [가-힣]/.test(m)));
  /* 밀린 회차가 셋 이상인 학생의 글(2026-12-22) — 회차를 한 통에 모으고, 가장 오래된 하나만 먼저 하자고 한다. 재시 설명 문장과 뼈대는 같다. */
  const hv = W1.retakeBacklogMsg({ name: '가상갑 가나중', course: 'ch1', rounds: [6, 3, 5], link: L });
  T('밀린 회차 셋 이상 — 회차를 모두 적고 가장 오래된 회차 하나부터', /^\[다원교육 영재관 · 화학\] 가상갑 학생 밀린 재시 안내\n\n안녕하세요, 화학 조준모입니다\./.test(hv)
    && /가상갑 학생의 화학Ⅰ 3·5·6회 재시가 아직 남아/.test(hv) && /3개까지 쌓이면/.test(hv) && /가장 오래된 3회부터 하나만 먼저/.test(hv) && hv.split('▶ ' + L).length === 2 && /감사합니다\.\n\n조준모 드림$/.test(hv), hv);
  T('그 글도 재시 설명 문장이 같고 · 학교를 싣지 않고 · 재촉하는 말이 없다', hv.split(LINE).length === 2 && !/가나중/.test(hv) && !/짧게|금방|오래 걸리지|틀린 개념만|반드시|꼭 /.test(hv) && !/(습니다|니다|주세요) [가-힣]/.test(hv), hv);
  T('두 회차까지는 예전 글 그대로', !/쌓이면/.test(W1.retakeBacklogMsg({ name: '가상갑', course: 'ch1', rounds: [3, 5], link: L })) && /가장 오래된 3회부터 하나씩/.test(W1.retakeBacklogMsg({ name: '가상갑', course: 'ch1', rounds: [3, 5], link: L })));
  /* 통과 문자: 서버는 재시 횟수를 일부러 드러내지 않는다(정한 결정). */
  const pm = ctx.sendSummary_([{ name: '가상갑', course: 'ch1', round: 7, attempt: '첫 응시', score: 60, pass: false, t: 1, link: L }, { name: '가상갑', course: 'ch1', round: 7, attempt: '재시', score: 70, pass: false, t: 2, link: L },
    { name: '가상갑', course: 'ch1', round: 7, attempt: '재재재시', score: 85, pass: true, t: 3, link: L }]).msg;
  T('서버 통과 문자는 몇 번째 재시인지 적지 않는다', /재시 85\.00점 통과/.test(pm) && !/재재|3차|2차|3번|세 번/.test(pm), pm);
  const pw = W1.passMsg({ name: '가상갑', course: 'ch1', round: 7, att: '재재재시', score: 85, tries: 4, link: L });
  T('화면에서 복사하는 통과 문자도 몇 번째 재시인지 적지 않는다', /7회 재시에서 85점으로 통과했습니다/.test(pw) && !/재재|3차|2차|4번|네 번/.test(pw), pw);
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

/* ── 성적표를 잠깐 담아 두기(CacheService · 2026-12-22 점검 dt-server-2) ──────────────────────────
   지키는 것 하나: **쓰고 나서 바로 조회하면 새 값이 나온다.** 쓰기 길마다 «담는다 → 쓴다 → 조회» 를 하고, 담는
   창고를 뺀 채 셈한 답(참)과 글자까지 견준다. 창고 흉내는 진짜처럼 100KB · 열쇠 250자를 넘으면 던지고 시간이 지나면 버린다. */
let CACHE, CLOCK, CDEAD;
const cacheMock = { getScriptCache: () => ({
  get(k) { if (CDEAD) throw new Error('Service invoked too many times'); if (k.length > 250) throw new Error('열쇠가 너무 김'); const e = CACHE.get(k); return e && e.till > Date.now() + CLOCK ? e.v : null; },
  put(k, v, sec) { if (CDEAD) throw new Error('Service invoked too many times'); if (k.length > 250 || Buffer.byteLength(String(v)) > 100 * 1024) throw new Error('인수가 너무 큼'); CACHE.set(k, { v: String(v), till: Date.now() + CLOCK + sec * 1000 }); }
}) };
function cacheOn() { CACHE = new Map(); CLOCK = 0; CDEAD = false; ctx.CacheService = cacheMock; }
function cacheOff() { delete ctx.CacheService; }
const repText = (code, x) => ctx.doGet({ parameter: Object.assign({ student: code, peek: '1' }, x || {}) }).getContent();
const truth = (code, x) => { cacheOff(); const s = repText(code, x); ctx.CacheService = cacheMock; return s; };
const readsOf = fn => { const n = SHEETS['결과']._reads; fn(); return SHEETS['결과']._reads - n; };
const codeOf = k => ctx.pubId_(k);
const baseRows = () => [
  row('가상갑', '가나중', 'ch1', 1, '첫 응시', 70, 5 * DAY), row('가상갑', '가나중', 'ch1', 2, '첫 응시', 90, 3 * DAY),
  row('가상을', '가나중', 'ch1', 1, '첫 응시', 85, 5 * DAY), row('가상병', '다라중', 'ch1', 1, '첫 응시', 60, 5 * DAY),
  row('가상을', '가나중', 'ch1', 2, '첫 응시', 60, 3 * DAY), row('가상병', '다라중', 'ch1', 2, '첫 응시', 75, 3 * DAY)];   // 2회(가상갑의 최근 회차)에 석차가 선다
const ROST = [{ label: '화학1 토6-9', course: 'ch1', students: ['가상갑', '가상을', '가상병'] }];

console.log('[수업 문자] 고친 글을 회차별로 남기고 다시 쓴다 · 학생 정보는 안 담는다 · 열쇠를 정하면 잠긴다');
{
  const TX = '안녕하세요. 화학올림피아드 담당하는 조준모입니다.\n이번 주 수업에서는 이온 결합에 대해 다루었습니다.';
  const save = x => post(Object.assign({ action: 'letter', course: 'ch1', round: 3, text: TX }, x));
  const SH = () => SHEETS['_수업문자'];
  fresh([row('가상갑 가나중', '가나중', 'ch1', 1, '첫 응시', 85, DAY), row('조준모', '가나중', 'ch1', 1, '첫 응시', 85, DAY), row('이온', '가나중', 'ch1', 1, '첫 응시', 85, DAY)],
        [{ label: '화학1 토6-9', course: 'ch1', students: ['테스트갑', { n: '가상을', s: '가나중' }] }]);
  T('탭이 없어도 읽기는 빈 목록(탭을 만들지 않는다)', get({ action: 'letters' }).letters.length === 0 && !SH());
  const r = save();
  T('저장하면 한 줄', r.ok === true && r.letter.text === TX && SH()._rows.length === 2, JSON.stringify(r));
  T('같은 회차를 다시 저장하면 그 줄을 덮는다', save({ text: TX + '\n감사합니다.' }).ok && SH()._rows.length === 2);
  save({ course: 'ch2', round: 9 });
  const L = get({ action: 'letters' }).letters;
  T('읽으면 과목·회차·글·시각', L.length === 2 && L[0].course === 'ch1' && L[0].round === 3 && L[0].text === TX + '\n감사합니다.' && /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(L[0].at), JSON.stringify(L));
  T('빈 글이면 그 줄을 지운다(초안으로)', save({ text: '  ' }).removed === 1 && get({ action: 'letters' }).letters.map(x => x.course).join() === 'ch2');
  T('등호로 시작해도 수식이 되지 않고 그대로 읽힌다', save({ text: '=합계 이야기' }).ok && SH()._rows.some(x => x[2] === "'=합계 이야기") && get({ action: 'letters' }).letters.some(x => x.text === '=합계 이야기'));
  T('명단 학생 이름이 있으면 저장하지 않는다', save({ text: TX + ' 가상을 학생이 잘했습니다.' }).error === 'private' && save({ text: TX + '\n테스트갑이 물었습니다.' }).error === 'private');
  T('기록에만 있는 학생 이름도(이름 칸에 학교가 붙어 있어도)', save({ text: '가상갑은 만점입니다.' }).error === 'private');
  T('전화번호도 저장하지 않는다', save({ text: '문의 010-1234-5678' }).error === 'private' && save({ text: '문의 01012345678' }).error === 'private');
  T('화학 낱말과 같은 두 글자 이름은 «학생» 이 붙을 때만', save({ round: 4 }).ok === true && save({ round: 5, text: '이온 학생이 물었습니다.' }).error === 'private');
  T('과목·회차가 이상하거나 너무 길면 거절', save({ course: 'zz' }).error === 'bad' && save({ round: 0 }).error === 'bad' && save({ round: '3.5' }).error === 'bad' && save({ text: '가'.repeat(4001) }).error === 'long');
  T('거절된 글은 한 글자도 안 남는다', !/가상|테스트갑|010/.test(JSON.stringify(SH()._rows)));
  T('「_」 로 시작하는 탭이라 저절로 숨는다', (() => { delete PROPS.HID_TABS; ctx.buildSendSheet(); return SH().isSheetHidden() === true; })());
  PROPS.DT_ADMIN_KEY = 'k1';
  T('열쇠를 정하면 저장도 읽기도 열쇠가 있어야', save({ round: 6 }).needToken === true && get({ action: 'letters' }).needToken === true
    && save({ round: 6, token: 'k1' }).ok === true && get({ action: 'letters', token: 'k1' }).letters.some(x => x.round === 6) && !SH()._rows.some(x => x[1] === 6 && x[2] === ''));
  delete PROPS.DT_ADMIN_KEY;
  PROPS.GITHUB_TOKEN = 'x'; GH.length = 0; ctx.dailyBackup();
  T('공개 백업에는 안 싣는다', GH.length > 0 && !GH.some(g => g.o && g.o.payload && Buffer.from(JSON.parse(g.o.payload).content, 'base64').toString('utf8').includes('올림피아드')));
  T('비공개 주간 사본에는 싣는다', ctx.PRIV_TABS().includes('_수업문자'));
  delete PROPS.GITHUB_TOKEN;
  T('「_오류」 0건', errRows().length === 0, JSON.stringify(errRows()));
}

console.log('[강의 열람] 어느 강의 문이 몇 번 눌렸나만 센다 · 누가 눌렀는지는 안 남긴다 · 꼴이 틀리면 버린다');
{
  const SH = () => SHEETS['_강의열람'];
  const open = x => get(Object.assign({ action: 'lecopen', c: 'ch1', m: '가짜개념하나', l: '027', s: 's02', v: 'report-todo' }, x));
  const stats = x => get(Object.assign({ action: 'lecopens' }, x));
  fresh([row('가상갑', '가나중', 'ch1', 1, '첫 응시', 70, DAY)], [{ label: '화학1 토6-9', course: 'ch1', students: ['가상갑'] }]);
  const today = ctx.todayStr_(), dayAgo = n => fmt(Date.now() - n * DAY, 'yyyy-MM-dd'), res0 = SHEETS['결과'].getLastRow();
  const s0 = stats();
  T('탭이 없어도 읽기는 빈 표(탭을 만들지 않는다)', s0.ok === true && s0.rows.length === 0 && s0.total === 0 && s0.days === 30 && !SH(), JSON.stringify(s0));
  T('꼴이 틀린 요청은 탭도 만들지 않는다', open({ c: 'zz' }).counted === false && !SH());
  const r1 = open();
  T('한 번 누르면 한 줄', r1.ok === true && r1.counted === true && SH()._rows.length === 2
    && JSON.stringify(SH()._rows[1]) === JSON.stringify([today, 'ch1', '가짜개념하나', '027', 's02', 'report-todo', 1]), JSON.stringify(SH()._rows));
  T('같은 문을 다시 누르면 횟수만 오른다', open().counted === true && SH()._rows.length === 2 && SH()._rows[1][6] === 2);
  T('절 · 화면 · 개념이 다르면 다른 줄', open({ s: 'q' }).counted && open({ s: '' }).counted && open({ v: 'seg-list' }).counted && open({ m: '가짜개념둘', l: '138' }).counted && SH()._rows.length === 6);
  const n1 = SH()._rows.length;
  T('과목 · 강의 번호 · 절 · 화면 꼴이 틀리면 안 센다', [{ c: 'zz' }, { c: 'constructor' }, { c: 'jm1' }, { l: '27' }, { l: '0027' }, { l: '000' }, { l: 'abc' }, { s: 's2' }, { s: 'x01' },
    { v: 'REPORT' }, { v: 'a' }, { v: 'report todo' }, { v: 'report-todo-x' }].every(x => open(x).counted === false) && SH()._rows.length === n1);
  T('개념은 비거나 60자를 넘으면 안 센다 · 줄바꿈은 빈칸으로', open({ m: '' }).counted === false && open({ m: '가'.repeat(61) }).counted === false
    && open({ m: '가'.repeat(60) }).counted === true && open({ m: '가짜\n개념\t셋' }).counted === true && SH()._rows.some(x => x[2] === '가짜 개념 셋'));
  open({ student: 'abc123', name: '가상갑', school: '가나중', round: 9, token: 'tok', m: '가짜개념넷' });
  T('요청에 이름 · 코드 · 회차가 실려 와도 적지 않는다', SH()._rows.some(x => x[2] === '가짜개념넷') && !/가상갑|가나중|abc123|tok/.test(JSON.stringify(SH()._rows)) && SH()._rows.every(x => x.length === 7));
  T('등호로 시작해도 수식이 되지 않고 그대로 읽힌다', open({ m: '=1+1' }).counted && SH()._rows.some(x => x[2] === "'=1+1") && stats().rows.some(x => x.mis === '=1+1'));
  T('같은 수식 꼴을 다시 눌러도 같은 줄이 오른다(작은따옴표를 떼고 견준다)', (() => { const n = SH()._rows.length; return open({ m: '=1+1' }).counted && open({ m: "'=1+1" }).counted && SH()._rows.length === n && SH()._rows.filter(x => x[2] === "'=1+1")[0][6] === 3; })());
  T('꺾쇠 · 주소가 든 글은 개념 이름이 아니다 — 안 센다', (() => { const n = SH()._rows.length; return ['<b>가짜</b>', '가짜 > 개념', 'http://example.test/x', 'https://example.test', 'www.example.test'].every(m => open({ m }).counted === false) && SH()._rows.length === n; })());
  T('실제 개념 이름 꼴(식 · 기호)은 센다', ['광자 에너지 E=hc/λ', 'ΔS주위 = −ΔH/T', '금속-이온 반응의 이온 수·질량 변화'].every(m => open({ m }).counted === true));
  T('결과 탭에는 한 줄도 안 쓴다', SHEETS['결과'].getLastRow() === res0);
  T('묶음 창구(bundle)로는 세지 못한다', (() => { const n = JSON.stringify(SH()._rows); get({ action: 'bundle', want: 'lecopen,lecopens', c: 'ch1', m: '가짜개념하나', l: '027', s: 's02', v: 'report-todo' }); return JSON.stringify(SH()._rows) === n; })());

  /* 어제 줄과 오늘 줄은 따로다 — 어제 것을 올리면 «최근 30일» 이 틀어진다. */
  SH()._rows.splice(1, 0, [dayAgo(1), 'ch1', '가짜개념하나', '027', 's02', 'report-todo', 5], [dayAgo(60), 'ch2', '가짜옛개념', 50, '', 'report-list', 3]);
  const before = SH()._rows.filter(x => x[0] === today && x[2] === '가짜개념하나' && x[4] === 's02' && x[5] === 'report-todo')[0][6];
  open();
  T('어제 누른 문을 오늘 누르면 오늘 줄이 오른다', SH()._rows[1][6] === 5 && SH()._rows.filter(x => x[0] === today && x[2] === '가짜개념하나' && x[4] === 's02' && x[5] === 'report-todo')[0][6] === before + 1);
  const s = stats(), top = s.rows.filter(x => x.mis === '가짜개념하나' && x.sec === 's02')[0];
  T('읽기: 같은 문은 날짜 · 화면을 합쳐 한 줄(화면별 횟수는 by)', !!top && top.lec === '027' && top.course === 'ch1' && top.n === before + 1 + 5 + 1 && top.last === today
    && top.by['report-todo'] === before + 1 + 5 && top.by['seg-list'] === 1, JSON.stringify(top));
  T('읽기: 많이 열린 문이 위', s.rows[0] === top || s.rows[0].n >= s.rows[1].n);
  T('읽기: 30일 밖은 표에서 빠지고 «여태 열린 강의» 에는 남는다(27 로 바뀐 강의 번호도 세 자리로)', !s.rows.some(x => x.mis === '가짜옛개념') && s.opened.some(x => x.lec === '050' && x.n === 3)
    && s.opened.some(x => x.lec === '027') && s.opened.some(x => x.lec === '138') && s.all === s.total + 3 && s.from === dayAgo(60) && s.since === dayAgo(29), JSON.stringify([s.opened, s.all, s.total, s.from, s.since]));
  T('읽기: days 를 주면 그만큼(이상한 값이면 30일)', stats({ days: 90 }).rows.some(x => x.mis === '가짜옛개념') && stats({ days: 1 }).rows.every(x => x.last === today) && stats({ days: 'x' }).days === 30 && stats({ days: 9999 }).days === 30);

  /* 주소만 알면 누구나 부른다 — 하루 상한을 넘으면 조용히 버린다. */
  const keep = [ctx.LECOPEN_DAY_MAX, ctx.LECOPEN_DAY_KEYS, ctx.LECOPEN_ROWS_MAX], rowsNow = () => SH()._rows.filter(x => x[0] === today);
  ctx.LECOPEN_DAY_KEYS = rowsNow().length;
  T('하루에 새 문은 LECOPEN_DAY_KEYS 개까지 — 넘으면 새 줄을 안 만든다(있던 문은 계속 센다)', open({ m: '가짜새개념' }).counted === false && !SH()._rows.some(x => x[2] === '가짜새개념') && open().counted === true);
  ctx.LECOPEN_DAY_MAX = rowsNow().reduce((a, x) => a + x[6], 0);
  T('하루 횟수는 LECOPEN_DAY_MAX 까지 — 넘으면 있던 문도 안 오른다', (() => { const n = JSON.stringify(SH()._rows); return open().counted === false && JSON.stringify(SH()._rows) === n; })());
  ctx.LECOPEN_DAY_MAX = keep[0]; ctx.LECOPEN_DAY_KEYS = keep[1];
  ctx.LECOPEN_ROWS_MAX = SH().getLastRow();
  T('탭이 LECOPEN_ROWS_MAX 줄에 닿으면 새 줄을 안 만든다(있던 문은 계속 센다)', open({ m: '가짜끝개념' }).counted === false && !SH()._rows.some(x => x[2] === '가짜끝개념') && open().counted === true);
  ctx.LECOPEN_ROWS_MAX = keep[2];

  LOCKFAIL = true;
  T('잠금을 못 얻으면 세지 않고 끝낸다(오류로 적지도 않는다)', (() => { const n = JSON.stringify(SH()._rows); const r = open(); return r.ok === true && r.counted === false && JSON.stringify(SH()._rows) === n; })());
  LOCKFAIL = false;
  T('「_」 로 시작하는 탭이라 다음 문자발송 갱신 때 저절로 숨는다', (() => { const was = SH().isSheetHidden(); ctx.buildSendSheet(); return was === false && SH().isSheetHidden() === true; })());
  PROPS.DT_ADMIN_KEY = 'k1';
  T('열쇠를 정하면 읽기는 열쇠가 있어야 · 세는 것은 그대로(학생 화면에는 열쇠가 없다)', stats().needToken === true && stats({ token: 'k1' }).ok === true && open().counted === true);
  delete PROPS.DT_ADMIN_KEY;
  PROPS.GITHUB_TOKEN = 'x'; GH.length = 0; ctx.dailyBackup();
  T('공개 백업에는 안 싣는다', GH.length > 0 && !GH.some(g => g.o && g.o.payload && /가짜개념|report-todo/.test(Buffer.from(JSON.parse(g.o.payload).content, 'base64').toString('utf8'))));
  T('비공개 주간 사본에도 안 싣는다(학생 기록이 아니다)', !ctx.PRIV_TABS().includes('_강의열람'));
  delete PROPS.GITHUB_TOKEN;
  T('「_오류」 0건', errRows().length === 0, JSON.stringify(errRows()));
}

console.log('[성적표 담기] 같은 답을 다시 물으면 시트를 안 읽는다 · 열람은 그래도 센다');
{
  fresh(baseRows(), ROST); PROPS.LINK_SALT = 'salt-x'; cacheOn();
  const A = codeOf('가나중-가상갑');
  let a, b;
  T('처음 조회는 결과 탭을 읽는다', readsOf(() => { a = repText(A); }) >= 1);
  T('두 번째는 결과 탭을 안 읽고 같은 답', readsOf(() => { b = repText(A); }) === 0 && a === b && JSON.parse(a).rows.length === 2);
  T('담은 답 = 담지 않고 셈한 답', b === truth(A));
  T('보관 시간은 길어야 5분', ctx.REP_TTL > 0 && ctx.REP_TTL <= 300, String(ctx.REP_TTL));
  get({ student: A }); get({ student: A }); get({ student: A, peek: '1' });
  const V = Object.keys(SHEETS).map(k => SHEETS[k]).find(s => s._rows[0] && s._rows[0][1] === '마지막열람');
  T('담긴 답으로 답해도 열람 2번(peek 는 안 센다)', V && V._rows.slice(1).map(r => r[0] + ':' + r[2]).join() === '가나중-가상갑:2', V && JSON.stringify(V._rows));
  /* 콜백은 담지 않는다 — 부른 쪽마다 다르게 감싼다 */
  T('콜백으로 물으면 감싸서', repText(A, { callback: 'cb1' }) === 'cb1(' + a + ');' && repText(A) === a && repText(A, { callback: 'cb2' }) === 'cb2(' + a + ');');
  /* 과목(c)마다 따로 담는다 */
  SHEETS['결과']._rows.push(row('가상갑', '가나중', 'ch2', 1, '첫 응시', 81, DAY)); ctx.repBump_();
  const c1 = repText(A, { c: 'ch1' }), c2 = repText(A, { c: 'ch2' });
  T('과목마다 다른 답을 섞지 않는다', c1 !== c2 && repText(A, { c: 'ch1' }) === c1 && c1 === truth(A, { c: 'ch1' }) && c2 === truth(A, { c: 'ch2' }));
  T('이상한 과목 글자는 담지 않고 셈한다', (() => { const n = CACHE.size, s = repText(A, { c: 'x:y z' }); return CACHE.size === n && s === truth(A, { c: 'x:y z' }); })());
}

console.log('[성적표 담기] 권한이 먼저 · 열쇠 있는 답과 없는 답이 안 섞인다');
{
  fresh(baseRows(), ROST); PROPS.LINK_SALT = 'salt-x'; cacheOn();
  const A = codeOf('가나중-가상갑'), B = codeOf('가나중-가상을');
  repText(A);
  const n0 = CACHE.size, bad = JSON.parse(repText('zzzzzzzzzzzzzz'));
  T('틀린 코드는 빈 답 · 담지 않는다', bad.student === null && bad.rows.length === 0 && CACHE.size === n0, JSON.stringify(bad).slice(0, 80));
  T('다른 학생 코드에 남의 답이 안 나온다', JSON.parse(repText(B)).rows.every(r => r.studentKey === '가나중-가상을'));
  T('담긴 답의 학생키가 다르면 안 쓴다', (() => { CACHE.forEach((e, k) => { if (/:r:/.test(k)) e.v = e.v.replace('가나중-가상갑\n', '가나중-가상을\n'); }); return repText(A) === truth(A); })());
  const tk = '가나중-가상갑-' + ctx.tokenFor_('가나중-가상갑');
  T('토큰 링크도 담고, 틀린 토큰은 담긴 뒤에도 거절', repText(tk) === truth(tk) && readsOf(() => repText(tk)) === 0 && JSON.parse(repText('가나중-가상갑-00000000')).rows.length === 0);
  PROPS.DT_ADMIN_KEY = 'k1';
  T('열쇠를 정하면 전에 담은 답을 안 쓴다', readsOf(() => repText(A)) >= 1);
  T('열쇠 없는 답이 담겨 있어도 열쇠 실은 요청은 따로 셈한다', readsOf(() => repText(A, { token: 'k1' })) >= 1 && readsOf(() => repText(A, { token: 'k1' })) === 0);
  T('틀린 열쇠는 «열쇠 없음» 과 같다', readsOf(() => repText(A, { token: 'nope' })) === 0);
  get({ all: '1', token: 'k1' });
  T('전체 기록(all=1)은 담지 않고 열쇠 없이는 계속 거절', get({ all: '1' }).needToken === true && ![...CACHE.values()].some(e => /"excluded"/.test(e.v)));
  PROPS.LINK_SALT = 'salt-y';
  T('링크 씨앗을 바꾸면 옛 코드는 담겨 있어도 안 열린다', JSON.parse(repText(A)).rows.length === 0);
}

console.log('[성적표 담기] 빈 씨앗(옛 링크)으로 열린 것은 담긴 답이어도 센다');
{
  fresh(baseRows(), ROST); PROPS.LINK_SALT = 'salt-x'; cacheOn();
  const old = ctx.pubIdS_('가나중-가상갑', '');
  repText(old); repText(old); repText(codeOf('가나중-가상갑'));
  T('빈 씨앗 2번 · 속성 씨앗은 안 센다', SHEETS['_옛링크'] && SHEETS['_옛링크']._rows[1][2] === 2, JSON.stringify((SHEETS['_옛링크'] || {})._rows));
}

console.log('[성적표 담기] 쓰고 나서 바로 조회하면 새 값이 나온다 — 쓰기 길마다');
/* same: 성적표 답에는 안 실리는 쓰기(명단 · 회차 지정 · 설문) — 답은 같아도 **다시 셈했는지** 를 본다. */
function W(name, o) {
  fresh(o.rows ? o.rows() : baseRows(), ROST); PROPS.LINK_SALT = 'salt-x';
  if (o.setup) o.setup();
  cacheOn();
  const A = codeOf(o.key || '가나중-가상갑');
  const a = repText(A), primed = readsOf(() => repText(A)) === 0;
  const r = o.write();
  let b; const reads = readsOf(() => { b = repText(A); });
  const ok = !(r && r.ok === false);
  T(name, ok && primed && reads >= 1 && b === truth(A) && (o.same ? a === b : a !== b),
    JSON.stringify({ ok: r && r.ok === false ? r : ok, primed, reads, fresh: b === truth(A), changed: a !== b }));
}
const edit = (tab, r, c) => ctx.onEditSync({ range: { getSheet: () => SHEETS[tab], getRow: () => r, getColumn: () => c, getNumRows: () => 1, getNumColumns: () => 1 } });
const P = (n, s, r, a, sc, x) => post(body(n, s, 'ch1', r, a, sc, x));
W('첫 제출(학생 화면)', { write: () => P('가상갑', '가나중', 3, '첫 응시', 88, { src: 'online' }) });
W('선생님 정정(덮어쓰기)', { write: () => P('가상갑', '가나중', 1, '첫 응시', 75, { answers: 'X'.repeat(60) }) });
W('재시', { write: () => P('가상갑', '가나중', 1, '재시', 85, { src: 'online' }) });
W('다른 학생의 제출(석차가 바뀐다)', { write: () => P('가상정', '가나중', 2, '첫 응시', 100) });
W('통계 제외 켬', { write: () => post({ action: 'exclude', studentKey: '가나중-가상을', course: 'ch1', round: 2 }) });
W('통계 제외 끔', { setup: () => post({ action: 'exclude', studentKey: '가나중-가상을', course: 'ch1', round: 2 }), write: () => post({ action: 'exclude', studentKey: '가나중-가상을', course: 'ch1', round: 2, off: 1 }) });
const split = () => baseRows().concat([row('가상갑', '서울가나중', 'ch1', 3, '첫 응시', 92, DAY)]);
W('갈라진 학생 병합', { rows: split, write: () => post({ action: 'merge' }) });
W('병합 되돌리기', { rows: split, setup: () => post({ action: 'merge' }), write: () => post({ action: 'unmerge', id: SHEETS['_병합기록']._rows[1][1] }) });
W('선생님 병합(mergekeys)', { rows: () => baseRows().concat([row('가상갑', '바사초', 'ch1', 4, '첫 응시', 92, DAY)]), write: () => post({ action: 'mergekeys', from: '바사초-가상갑', to: '가나중-가상갑' }) });
const dup = () => baseRows().concat([row('가상갑', '가나중', 'ch1', 1, '첫 응시', 83.3, 4 * DAY)]);
W('겹친 줄 빼기(dropdup)', { rows: dup, write: () => post({ action: 'dropdup', key: '가나중-가상갑', drop: [{ course: 'ch1', round: 1, attempt: '첫 응시', score: 70 }] }) });
W('뺀 줄 되살리기', { rows: dup, setup: () => post({ action: 'dropdup', key: '가나중-가상갑', drop: [{ course: 'ch1', round: 1, attempt: '첫 응시', score: 70 }] }), write: () => post({ action: 'unmerge', id: SHEETS['_병합기록']._rows[1][1] }) });
W('명단 저장', { same: 1, write: () => post({ action: 'roster', classes: ROST.concat([{ label: '화학1 일2-5', course: 'ch1', students: ['가상정'] }]) }) });
W('명단 심기(편집기)', { same: 1, setup: () => { PROPS.ROSTER_SEED = JSON.stringify(ROST); }, write: () => { ctx.seedRosterFromProperty(); } });
W('반 회차 지정', { same: 1, write: () => post({ action: 'setround', label: '화학1 토6-9', round: 3 }) });
W('심화 도전 기록', { write: () => post({ kind: 'challenge', stu: codeOf('가나중-가상갑'), course: 'ch1', round: 1, n: 10, ok: 7, weakN: 5, weakOk: 3, linkN: 0, linkOk: 0, concepts: ['CH1-001'] }) });
W('설문 저장', { same: 1, write: () => post({ kind: 'survey', name: '가상갑', school: '가나중', survey: 'ch1sv', ans: '12345' }) });
W('시트에서 점수를 고침', { write: () => { SHEETS['결과']._rows[1][3] = 78; edit('결과', 2, 4); } });
W('시트에서 이름을 고침(옛 링크)', { write: () => { SHEETS['결과']._rows[1][0] = '가상갑돌'; edit('결과', 2, 1); } });
W('「선생님 한마디」 탭을 고침', { setup: () => { SHEETS['선생님 한마디'] = makeSheet('선생님 한마디', [['학생키', '과목', '회차', '한마디']], 50); }, write: () => { SHEETS['선생님 한마디'].appendRow(['가나중-가상갑', 'ch1', 2, '계산은 정확합니다.']); edit('선생님 한마디', 2, 4); } });
W('「심화기록」 탭을 고침', { setup: () => { SHEETS['심화기록'] = makeSheet('심화기록', [ctx.CH_HEADERS.slice(), [new Date(), '가나중-가상갑', 'ch1', 1, 10, 7, 5, 3, 0, 0, '', '']], 50); }, write: () => { SHEETS['심화기록']._rows[1][5] = 9; edit('심화기록', 2, 6); } });
W('「_meta」(통계 제외)를 고침', { write: () => { SHEETS['_meta']._rows[0][0] = '["가나중-가상을#ch1#2"]'; edit('_meta', 1, 1); } });
W('통과 뒤 남은 재시 정리', { rows: () => baseRows().concat([row('가상갑', '가나중', 'ch1', 2, '재시', 60, DAY)]), write: () => { ctx.cleanupPassedRetakes(); } });
W('오태깅 되돌리기', { rows: () => { const r = baseRows(); r[0][15] = 'TEST'; return r.concat([row('가상갑', '가나중', 'ch1', 1, '재시', 85, DAY)]); }, write: () => { ctx.untagMistaggedJeongsi(); } });
W('빈 행 정리', { same: 1, rows: () => [['', '', '', '', '', '']].concat(baseRows()), write: () => { ctx.compactResultSheet(); } });
W('링크 새로 적기', { write: () => { ctx.refreshReportLinks(); } });
W('학생키 · 링크 다시 셈', { write: () => { ctx.resyncAllKeysLinks(); } });
W('화학2 1 ↔ 2회 바꾸기', { rows: () => [row('가상갑', '가나중', 'ch2', 1, '첫 응시', 70, DAY), row('가상을', '가나중', 'ch2', 2, '첫 응시', 90, DAY)], write: () => { ctx.swapCh2Round12(); } });
W('열 순서 맞추기', { same: 1, write: () => { ctx.reorderColumnsToNew(); } });
W('설문 탭 옮기기', { same: 1, write: () => { ctx.migrateSurveyTab(); } });
W('새벽 청소', { rows: split, write: () => { ctx.dailyMaintenance(); } });
W('쓰다가 죽은 저장(표시는 적혔고 기록에서 던짐)', { rows: dup, write: () => {
  const keep = ctx.mergeLogAdd_; ctx.mergeLogAdd_ = () => { throw new Error('일부러'); };
  const r = post({ action: 'dropdup', key: '가나중-가상갑', drop: [{ course: 'ch1', round: 1, attempt: '첫 응시', score: 70 }] });
  ctx.mergeLogAdd_ = keep; return r.ok ? { ok: false, msg: '안 죽었다' } : null; } });
/* 학생키를 맞추는 도중에 다른 실행이 조회하면 반쯤 고친 답이 담긴다 — 끝에서 한 번 더 버린다. */
function editWithReader(then) {
  const keep = ctx.rowLinkOf_, other = vm.createContext(Object.assign({}, ctx)); vm.runInContext(src, other);
  let n = 0;
  ctx.rowLinkOf_ = function () { if (!n++) { other.doGet({ parameter: { student: codeOf('가나중-가상갑'), peek: '1' } }); if (then) then(); } return keep.apply(this, arguments); };
  SHEETS['결과']._rows[1][0] = '가상갑돌'; edit('결과', 2, 1); ctx.rowLinkOf_ = keep;
}
W('시트에서 이름을 고치는 도중에 조회가 끼어도', { write: () => { editWithReader(); } });
W('시트에서 고치다가 죽어도', { write: () => { editWithReader(() => { SHEETS['결과']._rows[2][3] = 91; throw new Error('일부러'); }); } });
W('새벽 청소의 한 단계가 죽어도', { write: () => {
  const keep = ctx.refreshReportLinks; ctx.refreshReportLinks = () => { SHEETS['결과']._rows[1][3] = 55; throw new Error('일부러'); };
  ctx.dailyMaintenance(); ctx.refreshReportLinks = keep; } });

console.log('[성적표 담기] 차례 · 고장 · 크기 · 시간');
{
  const A0 = () => { fresh(baseRows(), ROST); PROPS.LINK_SALT = 'salt-x'; cacheOn(); return codeOf('가나중-가상갑'); };
  /* 시트에 닿게 한 뒤에 판을 바꾼다 */
  let A = A0();
  const ev = [], F = ctx.SpreadsheetApp.flush, PS = ctx.PropertiesService;
  ctx.SpreadsheetApp.flush = () => { ev.push('flush'); };
  ctx.PropertiesService = { getScriptProperties: () => ({ getProperty: k => (k in PROPS ? PROPS[k] : null), setProperty: (k, v) => { if (k === 'REP_VER') ev.push('ver'); PROPS[k] = String(v); } }) };
  P('가상갑', '가나중', 3, '첫 응시', 88);
  T('판은 flush 바로 뒤에 바뀐다', ev.indexOf('ver') > 0 && ev[ev.indexOf('ver') - 1] === 'flush', ev.join());
  ctx.SpreadsheetApp.flush = F;
  /* 읽는 중에 다른 실행이 쓴 경우: 옛 시트로 만든 답은 옛 판 이름으로만 담긴다(다음 조회가 못 집는다). */
  A = A0();
  const ctx2 = vm.createContext(Object.assign({}, ctx)); vm.runInContext(src, ctx2);
  const G = SHEETS['결과'].getDataRange; let once = true;
  SHEETS['결과'].getDataRange = function () { const g = G.call(this); return { getValues: () => { const v = g.getValues(); if (once) { once = false; ctx2.doPost({ postData: { contents: JSON.stringify(body('가상갑', '가나중', 'ch1', 3, '첫 응시', 88)) } }); } return v; } }; };
  const mid = JSON.parse(repText(A)).rows.length; delete SHEETS['결과'].getDataRange; SHEETS['결과'].getDataRange = G;
  T('읽는 사이에 저장이 끼어들어도 다음 조회는 새 값', once === false && mid === 2 && JSON.parse(repText(A)).rows.length === 3, String(mid));
  /* 판을 못 바꾸면(속성 쓰기 실패) 담기를 끈다 */
  A = A0(); repText(A);
  ctx.PropertiesService = { getScriptProperties: () => ({ getProperty: k => (k in PROPS ? PROPS[k] : null), setProperty: (k, v) => { if (k === 'REP_VER') throw new Error('Service invoked too many times'); PROPS[k] = String(v); } }) };
  P('가상갑', '가나중', 3, '첫 응시', 88);
  T('판을 못 바꿔도 낡은 답이 안 나간다', JSON.parse(repText(A)).rows.length === 3 && JSON.parse(repText(A)).rows.length === 3);
  ctx.PropertiesService = PS;
  /* 창고가 고장 나거나 없으면 예전처럼 */
  A = A0(); CDEAD = true;
  T('창고가 던져도 답이 나간다', repText(A) === truth(A));
  cacheOff();
  T('창고가 없어도 답이 나가고 저장도 된다', JSON.parse(repText(A)).rows.length === 2 && P('가상갑', '가나중', 3, '첫 응시', 88).ok === true && JSON.parse(repText(A)).rows.length === 3);
  /* 100KB 를 넘으면 담지 않는다(한글은 한 글자 3바이트로 센다) */
  A = A0(); SHEETS['결과']._rows[1][13] = '가'.repeat(40000);
  const big = repText(A);
  T('100KB 를 넘는 답은 담지 않는다', Buffer.byteLength(big) > 100 * 1024 && ![...CACHE.keys()].some(k => /:r:/.test(k)) && readsOf(() => repText(A)) >= 1 && repText(A) === truth(A));
  T('바이트 세기가 맞는다', ['abc', '가나', 'é', '😀', 'ΔH = −5'].every(s => ctx.utf8Len_(s) === Buffer.byteLength(s)));
  T('담는 이름은 250자 안 · 학생 이름이 안 들어간다', (() => { A = A0(); repText(A, { c: 'ch1' }); return [...CACHE.keys()].every(k => k.length < 200 && !/가상|가나/.test(k)); })());
  /* 트리거가 못 잡은 손길은 보관 시간이 막는다 */
  A = A0(); repText(A); SHEETS['결과']._rows[1][3] = 77;
  CLOCK = ctx.REP_TTL * 1000 + 1000;
  T('트리거가 못 잡은 고침도 보관 시간이 지나면 새 값', JSON.parse(repText(A)).rows[0].score === 77);
  /* 한 칸을 못 읽은 답은 담지 않는다 */
  A = A0(); SHEETS['심화기록'] = { getName: () => '심화기록', getLastRow() { throw new Error('Service Spreadsheets timed out'); }, isSheetHidden: () => false };
  repText(A); delete SHEETS['심화기록'];
  T('탭 하나를 못 읽어 비운 답은 담지 않는다', readsOf(() => repText(A)) >= 1);
  T('기록이 없는 학생의 빈 답도 담지 않는다', (() => { const k = '사아중-가상기', t = k + '-' + ctx.tokenFor_(k); repText(t); return ![...CACHE.keys()].some(x => x.indexOf(':r:' + ctx.pubId_(k)) > 0); })());
  /* 보낸 표시 · 미루기는 성적표와 무관하다 — 담아 둔 것을 버리지 않는다 */
  A = A0(); repText(A); const v0 = PROPS.REP_VER;
  post({ action: 'marksent', kind: 'retake', name: '가상갑', course: 'ch1', round: 1 }); post({ action: 'snooze', kind: 'retake', name: '가상갑', course: 'ch1', round: 1 });
  T('보낸 표시 · 미루기는 판을 안 바꾼다', PROPS.REP_VER === v0 && readsOf(() => repText(A)) === 0);
  cacheOff();
}

console.log('[학생활동] 강의 · 기초 10문항 · 서술형 추가점수 — 학생별로 남기고 결과 탭은 안 건드린다');
{
  fresh([row('가상갑', '가나중', 'ch1', 6, '첫 응시', 75, DAY), row('가상을', '가나중', 'ch1', 6, '첫 응시', 90, DAY)], [{ label: '화학1 토6-9', course: 'ch1', students: ['가상갑'] }]);
  const KA = SHEETS['결과']._rows[1][5], u = ctx.pubId_(KA);
  T('시험용 학생 코드를 찾았다', /^[0-9a-z]+$/i.test(u || ''), String(u));
  const SA = () => SHEETS['_학생활동'], res0 = JSON.stringify(SHEETS['결과']._rows.slice(1));
  const act = x => get(Object.assign({ action: 'act', u, c: 'ch1', r: '6' }, x));
  const base = x => act(Object.assign({ k: 'base', i: '원자 구조', p: '7', n: '10' }, x));
  const es = x => act(Object.assign({ k: 'essay', i: 'CH1-029#0#0a1b2c3d', m: '가짜개념', p: '0.5', t: '가짜 답 하나' }, x));
  T('읽기만으로 탭을 만들지 않는다', get({ action: 'acts', u }).ok === true && !SA());
  T('틀린 꼴 · 모르는 학생은 적지 않는다', [{ c: 'zz' }, { r: '0' }, { p: '11' }, { n: 'x' }, { i: '' }, { i: '<b>' }, { u: 'zzzz9999zzzz' }, { u: '' }].every(x => base(x).ok === false)
    && [{ i: 'x' }, { p: '5' }, { p: '-1' }, { t: '' }, { m: '<i>' }].every(x => es(x).ok === false) && act({ k: 'zz' }).ok === false && !SA());
  T('기초 결과 한 줄', base().saved === true && SA()._rows.length === 2);
  T('같은 단원 · 같은 회차를 다시 풀면 그 줄을 고친다(횟수 2)', base({ p: '9' }).saved === true && SA()._rows.length === 2 && SA()._rows[1][6] === 9 && SA()._rows[1][8] === 2);
  T('서술형은 처음 낸 답만 남는다', es().saved === true && es({ p: '1', t: '모범 답안을 보고 고친 답' }).dup === true && SA()._rows.length === 3 && SA()._rows[2][6] === 0.5 && /가짜 답 하나/.test(SA()._rows[2][9]));
  T('수식 꼴 글은 글자로 남고 그대로 읽힌다', es({ i: 'CH1-030#1#0a1b2c3d', p: '0', t: '=1+1' }).saved === true && SA()._rows[3][9] === "'=1+1");
  const lo = x => get(Object.assign({ action: 'lecopen', c: 'ch1', m: '가짜개념하나', l: '027', s: '', v: 'report', u, r: '6' }, x));
  lo(); lo(); lo({ u: 'zzzz9999zzzz' });
  T('강의는 학생별로 한 줄 · 다시 열면 횟수만', SA()._rows.length === 5 && SA()._rows[4][5] === '027 가짜개념하나' && SA()._rows[4][8] === 2);
  T('문별 횟수 탭에는 학생이 없다', !JSON.stringify(SHEETS['_강의열람']._rows).includes(u) && !JSON.stringify(SHEETS['_강의열람']._rows).includes('가상갑'));
  const A = get({ action: 'acts', u });
  T('학생 · 학부모 주소: 기초와 서술형만 읽힌다(강의 목록 없음)', A.base.length === 1 && A.base[0].ok === 9 && A.base[0].n === 10 && A.base[0].tries === 2 && A.essay.length === 2 && A.essay[0].p === 0.5 && A.essay[1].text === '=1+1' && !('lec' in A), JSON.stringify(A));
  SA()._rows[2][10] = 1;
  T('선생님점수가 이긴다', get({ action: 'acts', u }).essay[0].p === 1);
  SA()._rows[2][10] = 7;
  T('0~1 밖의 선생님점수는 무시한다', get({ action: 'acts', u }).essay[0].p === 0.5);
  const pd = get({ action: 'pending' }).pending, q = pd.active.concat(pd.stale).filter(x => x.name === '가상갑')[0];
  T('재시 대상 줄에 한 공부가 붙는다', q.acts.length === 3 && /^기초 원자 구조 9\/10/.test(q.acts[0]) && /^서술형 \+0\.5점 \(2문항\)/.test(q.acts[1]) && q.acts[2] === '강의 1편 열어 봄', JSON.stringify(q.acts));
  T('모르는 학생 코드로는 안 읽힌다', get({ action: 'acts', u: 'zzzz9999zzzz' }).ok === false);
  T('결과 탭의 학생 줄은 한 글자도 안 바뀐다', JSON.stringify(SHEETS['결과']._rows.slice(1)) === res0);
  const keep = ctx.ACT_DAY_MAX; ctx.ACT_DAY_MAX = 4;
  T('한 학생이 하루에 만드는 줄에 상한이 있다(있던 줄은 계속 고친다)', base({ i: '새 단원' }).saved === false && base({ p: '8' }).saved === true); ctx.ACT_DAY_MAX = keep;
  T('비공개 주간 사본에는 싣고 공개 백업에는 안 싣는다', ctx.PRIV_TABS().includes('_학생활동') && !/ACT_TAB|_학생활동/.test(src.slice(src.indexOf('function dailyBackup_('), src.indexOf('function dailyBackup_(') + 6000)));
}

console.log('[성적표 담기] 시트에 쓰는 함수는 모두 판을 바꾸거나, 까닭이 적혀 있다');
{
  const FN = {}; src.split(/^(?=function [A-Za-z_])/m).forEach(p => { const m = /^function ([A-Za-z_0-9]+)/.exec(p); if (m) FN[m[1]] = p.split('\n/*')[0]; });
  const WR = /\.(setValues?|appendRow|deleteRows?|clearContents?|clear|moveRows|setFormulas?)\(/;
  /* 성적표 답에 안 실리는 탭 · 머리줄만 쓰는 함수 */
  const FREE = ['sheet_', 'errSheet_', 'logErr_', 'mergeLogSheet_', 'mergeLogAdd_', 'challengeSheet_', 'emptySaltHit_', 'buildSendSheet', '_rememberCode_',
    'viewSheet_', 'logView_', 'feeSheet_', 'monthlyIncomeSnapshot', 'sentSheet_', 'markSent_', 'snoozeSheet_', 'snooze_', 'letterSave_',
    'lecOpen_', 'actPut_'];
  /* 판은 부르는 쪽이 한 번에 바꾼다 */
  const HELP = ['deleteRowsDesc_', 'markDropped_', 'aliasAdd_', 'svFixLinks_', 'svMigrate_', 'setKeyLink_', 'onEditRow_'];
  const bumps = f => /repBump_\(\)/.test(FN[f] || '');
  const writers = Object.keys(FN).filter(f => WR.test(FN[f]));
  const lost = writers.filter(f => !bumps(f) && !FREE.includes(f) && !HELP.includes(f));
  T('쓰는 함수 ' + writers.length + '개 가운데 빠진 것 없음', writers.length > 25 && lost.length === 0, lost.join(', '));
  const bad = [];
  HELP.forEach(h => Object.keys(FN).forEach(f => { if (f !== h && new RegExp('\\b' + h + '\\(').test(FN[f]) && !bumps(f) && !HELP.includes(f)) bad.push(f + ' → ' + h); }));
  T('도우미를 부르는 함수도 모두 판을 바꾼다', bad.length === 0, bad.join(', '));
  T('까닭 목록에 없는 이름이 남아 있지 않다', FREE.concat(HELP).every(f => writers.includes(f)), FREE.concat(HELP).filter(f => !writers.includes(f)).join(', '));
}

console.log(`\n결과: pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
