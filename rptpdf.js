/* ============================================================
   DT 성적표 PDF · 파일 내보내기 — 앱 안 브라우저(카카오톡·네이버)에서도 (2026-12-10 점검 dt-report-5)
   ------------------------------------------------------------
   성적표 맨 아래 «인쇄 · PDF로 저장» 은 window.print() 였고 «Word 저장» 은 blob 주소 + a[download] 였다.
   학부모는 문자·카카오톡 링크로 **앱 안 브라우저**에서 연다(home.html «개인 리포트 링크는 카카오톡으로»).
   KMChC 는 같은 단추가 «눌러도 아무 일이 없다» 는 신고를 받고 2026-10-24 에 kmpdf.js 로 바꿨다 —
   카카오톡·네이버 같은 앱 안 브라우저는 인쇄를 막아 둔다. 이 파일은 그 kmpdf.js 의 DT 사본이다
   (KMChC 저장소 kmpdf.js · 쪽 나눔 cuts() · 내보내기 deliver() 는 같은 꼴). 한쪽을 고치면 다른 쪽도 본다.

   · jsPDF + html2canvas 는 단추를 누를 때만 받는다(pdfgen.js 와 같은 cdnjs 판 · 첫 화면을 무겁게 하지 않는다).
   · 찍기는 문서 사본(html2canvas 의 onclone)에서 한다 — 보는 화면은 안 바뀐다. 사본은 데스크톱 폭(820px)으로
     펴서 휴대폰에서 눌러도 같은 모양의 A4 가 나온다. 사본에서만: 접힌 것(details)을 펴고 단추·고리를 숨긴다.
   · 쪽 나눔은 카드·절의 위쪽 끝에서 — 카드가 쪽 경계에서 잘리지 않게. 한 카드가 한 쪽보다 길 때만 그 안에서 자른다.
   · 내보내기(deliver — Word 도 같은 길): 휴대폰이면 공유 창(파일 저장·카톡 보내기), 아니면 내려받기.
     앱 안 브라우저면 저장이 막힐 수 있어 «파일 열기» · «다른 브라우저로 열기» 를 함께 띄운다.

   · onclone — 찍기 직전 사본에서 부르는 자리(요약 2쪽이 실제로 찍힐 글꼴·폭에서 문장을 채운다 · 2026-12-22).

   전역: window.DTRPTPDF = { save({root, name, title, hide, button, onclone}), deliver(blob, filename, title, kind), inApp(), openExternalHref() }
   ============================================================ */
(function () {
  'use strict';
  var JS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';
  var H2C_URL = 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js';
  var WIDTH = 820;                       /* 사본을 펼 폭 — 성적표 본문 720px + 여백 */
  var MAX_AREA = 12e6;                   /* iOS 캔버스 한도(약 16.7M 화소) 아래로 */
  var BREAK_SEL = '.card, section, header.v2mast, .v2tiles, h2, table, .dtpdf-break';
  /* 카드가 한 쪽보다 길면 그 안에서 자른다 — 그때는 문단·항목·표 줄 사이에서(글줄 가운데를 가르지 않게) */
  var SOFT_SEL = 'p, li, tr, .kv, .rx, .heatrow, .rvrow, .sol, .qprow, .esq, dt, dd, svg';
  var GAP = 8;
  var _loading = null;

  function loadScript(src) {
    return new Promise(function (res, rej) {
      var el = document.createElement('script');
      el.src = src; el.onload = res; el.onerror = function () { rej(new Error('load fail: ' + src)); };
      document.head.appendChild(el);
    });
  }
  function ensureLibs() {
    if (window.jspdf && window.html2canvas) return Promise.resolve();
    if (_loading) return _loading;
    _loading = (async function () {
      if (!window.jspdf) await loadScript(JS_URL);
      if (!window.html2canvas) await loadScript(H2C_URL);
    })();
    _loading.catch(function () { _loading = null; });
    return _loading;
  }
  function ua() { return navigator.userAgent || ''; }
  function inApp() { return /KAKAOTALK|NAVER\(inapp|NAVER|Instagram|FBAN|FBAV|Line\/|DaumApps|everytimeApp|BAND\//i.test(ua()); }
  function isKakao() { return /KAKAOTALK/i.test(ua()); }
  function isMobile() { return /Android|iPhone|iPad|iPod/i.test(ua()) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform || '')); }
  /* 카카오톡은 바깥 브라우저로 여는 주소가 있다. 다른 앱은 없어서 '' — 화면이 메뉴 안내 · 주소 복사로 대신한다. */
  function openExternalHref() { return isKakao() ? 'kakaotalk://web/openExternal?url=' + encodeURIComponent(location.href) : ''; }
  function safeName(s) { return String(s || '').replace(/\s*학생\s*$/, '').replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60); }

  /* 사본에만 입히는 모양 — 인쇄 규칙(@media print)과 같은 뜻 */
  function pdfCSS(hide) {
    return 'html.dtpdf,html.dtpdf body{background:#fff!important}'
      + 'html.dtpdf body{background-image:none!important}'
      + 'html.dtpdf *{animation:none!important;transition:none!important;caret-color:transparent}'
      + 'html.dtpdf .card{box-shadow:none!important}'
      + 'html.dtpdf header{position:static!important}'
      + 'html.dtpdf .footbtns,html.dtpdf .live,html.dtpdf .vtoggle,html.dtpdf .vback,html.dtpdf .crstabs,html.dtpdf .inapp,'
      + 'html.dtpdf .esbtn,html.dtpdf .escnt,html.dtpdf .esscr,html.dtpdf .rwretry,html.dtpdf #dtpdfBox,html.dtpdf #dtpdfOv'
      + (hide && hide.length ? ',' + hide.map(function (h) { return 'html.dtpdf ' + h; }).join(',') : '')
      + '{display:none!important}'
      + 'html.dtpdf .esprt{display:inline!important}';
  }

  /* 진행 표시 — 몇 초 걸린다 */
  function overlay(msg) {
    var o = document.getElementById('dtpdfOv');
    if (!o) {
      o = document.createElement('div'); o.id = 'dtpdfOv'; o.setAttribute('role', 'status'); o.setAttribute('aria-live', 'polite');
      o.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:9999;background:#0B3B30;color:#fff;'
        + 'padding:12px 18px;border-radius:12px;font-size:15px;box-shadow:0 8px 24px rgba(0,0,0,.25);max-width:calc(100% - 32px);text-align:center';
      document.body.appendChild(o);
    }
    o.textContent = msg;
    return o;
  }
  function overlayOff() { var o = document.getElementById('dtpdfOv'); if (o) o.remove(); }

  /* 앱 안 브라우저 · 저장이 막힐 때 — 열기 · 다른 브라우저 */
  function fallbackBox(url, filename, kind) {
    var old = document.getElementById('dtpdfBox'); if (old) old.remove();
    var b = document.createElement('div'); b.id = 'dtpdfBox'; b.setAttribute('role', 'dialog'); b.setAttribute('aria-label', kind + ' 파일 열기');
    b.style.cssText = 'position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:9999;background:#fff;color:#1F2A26;'
      + 'border:1px solid #E3E0D6;border-radius:14px;padding:14px 16px;font-size:15px;line-height:1.55;box-shadow:0 10px 30px rgba(0,0,0,.18);'
      + 'width:min(420px,calc(100% - 32px))';
    var ext = openExternalHref(), esc = function (s) { return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); };
    b.innerHTML = '<div style="font-weight:700;margin-bottom:4px">' + esc(kind) + ' 파일을 만들었습니다</div>'
      + '<div style="color:#4A5651;font-size:13px;margin-bottom:10px">카카오톡·네이버 같은 앱 안에서는 파일 저장이 막힐 수 있어요. '
      + '아래 «파일 열기» 를 눌러 공유·저장하거나, 크롬·사파리로 열어 다시 눌러 주세요.</div>'
      + '<div style="display:flex;gap:8px;flex-wrap:wrap">'
      + '<a id="dtpdfOpen" href="' + esc(url) + '" target="_blank" rel="noopener" download="' + esc(filename) + '" '
      + 'style="flex:1;min-width:120px;min-height:44px;display:flex;align-items:center;justify-content:center;padding:0 12px;border-radius:10px;background:#0E5A4C;color:#fff;text-decoration:none;font-weight:700">파일 열기</a>'
      + (ext ? '<a href="' + esc(ext) + '" '
      + 'style="flex:1;min-width:120px;min-height:44px;display:flex;align-items:center;justify-content:center;padding:0 12px;border-radius:10px;border:1px solid #0E5A4C;color:#0E5A4C;text-decoration:none;font-weight:700">다른 브라우저로 열기</a>' : '')
      + '<button type="button" id="dtpdfClose" style="min-height:44px;padding:0 14px;border-radius:10px;border:1px solid #E3E0D6;background:#fff;font:inherit;cursor:pointer">닫기</button></div>';
    document.body.appendChild(b);
    b.querySelector('#dtpdfClose').addEventListener('click', function () { b.remove(); });
  }

  /* 만든 파일을 건넨다 — PDF 와 Word 가 같은 길. kind: 'PDF' | 'Word' */
  async function deliver(blob, filename, title, kind) {
    kind = kind || 'PDF';
    var url = URL.createObjectURL(blob);
    setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 10 * 60 * 1000);
    var file = null;
    try { file = new File([blob], filename, { type: blob.type || 'application/octet-stream' }); } catch (e) { file = null; }
    if (file && isMobile() && navigator.canShare && navigator.share) {
      try {
        if (navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: title || filename }); if (inApp()) fallbackBox(url, filename, kind); return 'share'; }
      } catch (e) { if (e && e.name === 'AbortError') return 'cancel'; }
    }
    var a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); setTimeout(function () { a.remove(); }, 1000);
    if (inApp()) fallbackBox(url, filename, kind);
    return 'download';
  }

  /* 쪽 나눔 — 쪽 높이(pageH) 안에서 가장 아래쪽 끊을 자리. 너무 일찍(쪽의 35% 전) 끊지는 않는다. (KMChC kmpdf.js 와 같다) */
  function cuts(total, pageH, breaks, soft) {
    var out = [], y = 0;
    var ok = function (a) { return (a || []).filter(function (b) { return b > 0 && b < total; }).sort(function (x, z) { return x - z; }); };
    breaks = ok(breaks); soft = ok(soft);
    var lastIn = function (arr, lo, hi) { var best = -1; for (var i = 0; i < arr.length; i++) { if (arr[i] > lo && arr[i] <= hi) best = arr[i]; } return best; };
    while (y < total - 1) {
      var lim = y + pageH;
      if (lim >= total) { out.push([y, total]); break; }
      var end = lastIn(breaks, y + pageH * 0.35, lim);          /* 1) 카드·절 위쪽 끝 */
      if (end < 0) end = lastIn(soft, y + pageH * 0.5, lim);    /* 2) 긴 카드 안 문단 사이 */
      if (end < 0) end = lim;                                   /* 3) 그래도 없으면 쪽 끝 */
      out.push([y, end]); y = end;
    }
    return out;
  }

  async function save(opts) {
    opts = opts || {};
    var root = typeof opts.root === 'string' ? document.querySelector(opts.root) : opts.root;
    if (!root) throw new Error('찍을 화면이 없습니다');
    var nm = safeName(typeof opts.name === 'function' ? opts.name() : opts.name);
    var filename = 'DT_성적표' + (nm ? '_' + nm : '') + '.pdf';
    var btn = opts.button || null, btnText = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'PDF 만드는 중…'; }
    var old = document.getElementById('dtpdfBox'); if (old) old.remove();
    try {
      overlay('PDF 만드는 중… (도구 불러오기)');
      await ensureLibs();
      try { if (document.fonts && document.fonts.ready) await document.fonts.ready; } catch (e) {}
      overlay('PDF 만드는 중… (성적표 찍기)');
      var liveW = Math.max(1, root.getBoundingClientRect().width), liveH = Math.max(1, root.scrollHeight);
      var estH = liveH * Math.min(1, liveW / WIDTH) + 200;
      var scale = Math.max(1, Math.min(2, Math.sqrt(MAX_AREA / (WIDTH * estH))));
      var breaks = [], soft = [];
      var canvas = await window.html2canvas(root, {
        scale: scale, backgroundColor: '#ffffff', useCORS: true, logging: false, windowWidth: WIDTH,
        onclone: async function (doc, el) {
          doc.documentElement.classList.add('dtpdf');
          var st = doc.createElement('style'); st.textContent = pdfCSS(opts.hide); doc.head.appendChild(st);
          Array.prototype.forEach.call(doc.querySelectorAll('details'), function (d) { d.setAttribute('open', ''); });
          try { if (doc.fonts && doc.fonts.ready) await doc.fonts.ready; } catch (e) {}
          await new Promise(function (r) { setTimeout(r, 60); });
          if (opts.onclone) opts.onclone(doc, el);
          var r0 = el.getBoundingClientRect();
          Array.prototype.forEach.call(el.querySelectorAll(BREAK_SEL), function (n) {
            var r = n.getBoundingClientRect(); if (!(r.height > 0 && r.width > 0)) return;
            var a = n.parentElement, inner = false;
            while (a && a !== el) { if (a.matches && a.matches(BREAK_SEL)) { inner = true; break; } a = a.parentElement; }
            (inner ? soft : breaks).push(Math.max(1, r.top - r0.top - GAP));
          });
          Array.prototype.forEach.call(el.querySelectorAll(SOFT_SEL), function (n) {
            var r = n.getBoundingClientRect(); if (r.height > 0 && r.width > 0) { soft.push(Math.max(1, r.top - r0.top - 2)); soft.push(r.bottom - r0.top + 2); }
          });
        }
      });
      overlay('PDF 만드는 중… (쪽 나누기)');
      var JsPDF = window.jspdf.jsPDF;
      var doc = new JsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
      var PW = 210, PH = 297, M = 10, FOOT = 8;
      var imgW = PW - 2 * M, k = canvas.width / imgW;
      var pageHpx = Math.floor((PH - 2 * M - FOOT) * k);
      var sc = function (a) { return a.map(function (b) { return Math.round(b * scale); }); };
      var segs = cuts(canvas.height, pageHpx, sc(breaks), sc(soft));
      segs.forEach(function (sg, i) {
        var h = sg[1] - sg[0]; if (h <= 0) return;
        var c = document.createElement('canvas'); c.width = canvas.width; c.height = h;
        var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, h);
        g.drawImage(canvas, 0, sg[0], canvas.width, h, 0, 0, canvas.width, h);
        if (i) doc.addPage();
        doc.addImage(c.toDataURL('image/jpeg', 0.92), 'JPEG', M, M, imgW, h / k, undefined, 'FAST');
        doc.setFontSize(9); doc.setTextColor(140);
        doc.text((i + 1) + ' / ' + segs.length, PW / 2, PH - M / 2 - 1, { align: 'center' });
      });
      doc.setProperties({ title: opts.title || filename.replace(/\.pdf$/, ''), creator: '화학 · 다원교육 · 조준모' });
      var blob = doc.output('blob');
      overlayOff();
      window.__dtpdfLast = { pages: segs.length, bytes: blob.size, name: filename };     /* 시험이 읽는다 */
      return await deliver(blob, filename, opts.title, 'PDF');
    } catch (e) {
      overlay('PDF를 만들지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.');
      setTimeout(overlayOff, 4000);
      window.__dtpdfLast = { error: String(e && e.message || e) };
      throw e;
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = btnText; }
    }
  }

  window.DTRPTPDF = { save: save, deliver: deliver, inApp: inApp, openExternalHref: openExternalHref, _cuts: cuts, _fallbackBox: fallbackBox };
})();
