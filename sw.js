// CHEMISTREAL OX service worker
// 네트워크 우선(online은 항상 최신) + 오프라인 시 캐시 폴백.
//
// 2026-12-10 (점검 dt-student-6): 예전 판(v1)은 PDF 만 빼고 같은 출처 GET 을 **전부** 주소 그대로 쌓았다 — 4.6MB
// 문장 은행(forms_bank.json)을 포함한 자료 JSON, 그리고 ?retake=… · ?student=… 처럼 주소가 학생마다 다른 화면까지
// 지우는 규칙 없이 쌓였다. 학생 흐름은 서버가 있어야 돌아서 자료를 오프라인으로 들고 있을 이득이 없다.
// 이제 화면 뼈대(html · js · css · 그림 · 글꼴)만, 물음표 뒤를 뗀 주소 하나로 둔다. 이름을 v2 로 올려 activate 가
// 옛 v1 캐시를 통째로 지운다. 자료(JSON)·PDF 는 늘 네트워크에서만 받는다.
const CACHE = 'chemistreal-v2';
const SHELL = /\.(html|js|css|png|svg|ico|woff2?)$/i;

self.addEventListener('install', (e) => {
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // 동일 출처만
  const path = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname;
  if (!SHELL.test(path)) return;                    // 자료 JSON · PDF 등은 서비스워커가 건드리지 않는다
  const key = url.origin + path;                     // 물음표 뒤는 뗀다 — 학생마다 다른 주소가 쌓이지 않게
  e.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res && res.ok) {
        const copy = res.clone();
        const c = await caches.open(CACHE);
        c.put(key, copy).catch(() => {});
      }
      return res;
    } catch (err) {
      const cached = await caches.match(key);
      if (cached) return cached;
      throw err;
    }
  })());
});
