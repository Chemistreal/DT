#!/usr/bin/env python3
"""인쇄 PDF 를 git 기록 밖(깃허브 릴리스 «pdf-store»)에 둔다 — 2026-12-22 · 3순위 «PDF 분리».

왜: 저장소 기록 1.1 GB 가운데 0.76 GB 가 PDF 였다. 해설지를 한 번 다시 찍을 때마다 수십 MB 가 영원히
쌓이고, 검사 · 배포 · 내려받기가 그만큼 무거워졌다. 이제 PDF 몸은 릴리스 첨부 파일로 두고, main 에는
목록(pdf_manifest.json: 경로 → sha256 · 크기 · 첨부 이름)만 둔다. 학생 화면 주소는 그대로다 — Pages 는
Actions 로 나가면서(.github/workflows/pages.yml) 목록대로 PDF 를 받아 같은 자리에 끼운다.

    python3 tools/pdf_store.py pull      # 목록대로 받아 제자리에 둔다(없거나 다른 것만) — 새로 받은 저장소에서 먼저
    python3 tools/pdf_store.py status    # 손에 있는 PDF 와 목록이 어디서 다른가
    python3 tools/pdf_store.py --check   # 목록의 PDF 가 모두 손에 있고 해시가 같다(CI · pull 다음)
    python3 tools/pdf_store.py push      # 새로 찍은 PDF 를 올리고 목록을 고친다 → 그다음 목록을 커밋해 main 에
    python3 tools/pdf_store.py forget <경로>   # 더는 내보내지 않을 PDF 를 목록에서 뺀다

올리는 길(이 저장소의 세션은 릴리스를 직접 못 만든다 — Actions 가 한다):
  push 가 바뀐 PDF 만 담은 커밋을 «pdf-inbox» 가지로 민다 → .github/workflows/pdf-store.yml 이
  릴리스에 붙이고(이름에 해시 8자리 — 옛 커밋도 자기 판을 계속 찾는다) 가지를 지운다 → push 가 끝난 것을
  확인하고 목록을 쓴다. PDF 블롭은 가지와 함께 사라져 기록에 남지 않는다.
  순서가 중요하다: 목록을 main 에 먼저 올리면 CI 가 «첨부가 없다» 로 빨간불을 켠다(그게 막는 장치다).
"""
import concurrent.futures as cf
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MANIFEST = os.path.join(ROOT, 'pdf_manifest.json')
REPO = os.environ.get('GITHUB_REPOSITORY', 'Chemistreal/DT')
TAG = 'pdf-store'
INBOX = 'pdf-inbox'
INBOX_DIR = '_pdf_inbox'
DIRS = ['.', 'truthbooks', 'volumes', 'supplements']     # 학생 화면이 PDF 를 찾는 자리(루트는 한 겹만)
JOB = '인쇄 PDF 를 저장소(릴리스)로'
KEEP_DAYS = 3                                            # 목록에 없는 옛 첨부도 이만큼은 남긴다(뒤늦은 검사용)


def sha256(p):
    h = hashlib.sha256()
    with open(p, 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''):
            h.update(b)
    return h.hexdigest()


def load():
    if not os.path.exists(MANIFEST):
        return {'release': TAG, 'files': {}}
    return json.load(open(MANIFEST, encoding='utf-8'))


def save(m):
    m['files'] = dict(sorted(m['files'].items()))
    with open(MANIFEST, 'w', encoding='utf-8') as f:
        json.dump(m, f, ensure_ascii=False, indent=1)
        f.write('\n')


def asset_name(path, digest):
    stem = path[:-4].replace('/', '__')
    return '%s.%s.pdf' % (stem, digest[:8])


def local_pdfs():
    out = []
    for d in DIRS:
        full = os.path.join(ROOT, d)
        if not os.path.isdir(full):
            continue
        for n in sorted(os.listdir(full)):
            if n.lower().endswith('.pdf') and os.path.isfile(os.path.join(full, n)):
                out.append(n if d == '.' else d + '/' + n)
    return out


def url_of(asset):
    return 'https://github.com/%s/releases/download/%s/%s' % (REPO, TAG, asset)


# ── 받기 ──────────────────────────────────────────────────────────────────
def fetch(path, ent, tries=4):
    dst = os.path.join(ROOT, path)
    if os.path.exists(dst) and os.path.getsize(dst) == ent['size'] and sha256(dst) == ent['sha256']:
        return 'same'
    err = None
    for i in range(tries):
        try:
            with urllib.request.urlopen(url_of(ent['asset']), timeout=120) as r:
                data = r.read()
            if hashlib.sha256(data).hexdigest() != ent['sha256']:
                raise ValueError('해시가 다르다')
            os.makedirs(os.path.dirname(dst) or ROOT, exist_ok=True)
            tmp = dst + '.part'
            open(tmp, 'wb').write(data)
            os.replace(tmp, dst)
            return 'got'
        except (urllib.error.URLError, ValueError, OSError) as e:
            err = e
            time.sleep(2 * (i + 1))
    return 'fail: %s' % err


def pull(argv):
    m = load()
    bad, got = [], 0
    with cf.ThreadPoolExecutor(8) as ex:
        futs = {ex.submit(fetch, p, e): p for p, e in m['files'].items()}
        for f in cf.as_completed(futs):
            r = f.result()
            if r == 'got':
                got += 1
            elif r != 'same':
                bad.append('%s — %s' % (futs[f], r))
    print('PDF %d개 · 새로 받음 %d · 실패 %d' % (len(m['files']), got, len(bad)))
    for b in bad[:20]:
        print('  ✗ ' + b)
    if bad:
        print('  (첨부가 없다면 PDF 를 올리기 전에 목록을 main 에 올린 것이다 — tools/pdf_store.py push 를 먼저)')
    return 1 if bad else 0


# ── 비교 ──────────────────────────────────────────────────────────────────
def diff():
    m = load()
    files = m['files']
    have = set(local_pdfs())
    missing = [p for p in files if p not in have]
    changed, new = [], []
    for p in sorted(have):
        full = os.path.join(ROOT, p)
        if p not in files:
            new.append(p)
        elif os.path.getsize(full) != files[p]['size'] or sha256(full) != files[p]['sha256']:
            changed.append(p)
    return m, missing, changed, new


def status(argv):
    m, missing, changed, new = diff()
    print('목록 %d개 · 손에 없음 %d · 바뀜 %d · 목록에 없음 %d' % (len(m['files']), len(missing), len(changed), len(new)))
    for tag, xs in (('없음', missing), ('바뀜', changed), ('새것', new)):
        for x in xs[:30]:
            print('  %s  %s' % (tag, x))
    if missing:
        print('→ python3 tools/pdf_store.py pull')
    if changed or new:
        print('→ python3 tools/pdf_store.py push  (그다음 pdf_manifest.json 을 커밋)')
    return 0


def check(argv):
    m, missing, changed, new = diff()
    bad = []
    if not m['files']:
        bad.append('pdf_manifest.json 이 비었다')
    bad += ['손에 없음(pull 안 함 · 첨부 없음): ' + p for p in missing]
    bad += ['목록과 다름(push 안 함): ' + p for p in changed]
    bad += ['목록에 없는 PDF(push 또는 지우기): ' + p for p in new]
    for p, e in m['files'].items():
        if e.get('asset') != asset_name(p, e['sha256']):
            bad.append('첨부 이름이 규칙과 다르다: ' + p)
    print('인쇄 PDF %d개 · 목록과 다른 것 %d' % (len(m['files']), len(bad)))
    for b in bad[:30]:
        print('  ✗ ' + b)
    print('FAIL' if bad else 'PASS')
    return 1 if bad else 0


# ── 올리기(세션 쪽) ────────────────────────────────────────────────────────
def git(*a, **kw):
    return subprocess.run(['git'] + list(a), cwd=ROOT, check=True, stdout=subprocess.PIPE, text=True, **kw).stdout.strip()


def check_runs(sha):
    try:
        out = subprocess.run(['gh', 'api', 'repos/%s/commits/%s/check-runs' % (REPO, sha),
                              '--jq', '.check_runs[] | [.name, .status, (.conclusion // "")] | @tsv'],
                             cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, timeout=60).stdout
    except Exception:
        return None
    for line in out.splitlines():
        parts = line.split('\t')
        if parts and parts[0] == JOB:
            return parts[1], (parts[2] if len(parts) > 2 else '')
    return None


def push(argv):
    m, missing, changed, new = diff()
    todo = changed + new
    if not todo:
        print('올릴 PDF 가 없다 — 목록과 같다.')
        return 0
    if INBOX in git('ls-remote', '--heads', 'origin', INBOX):
        print('✗ «%s» 가지가 아직 있다 — 앞의 올리기가 끝나지 않았거나 실패했다. Actions 의 pdf-store 를 보고 다시.' % INBOX)
        return 1
    ents = {}
    for p in todo:
        full = os.path.join(ROOT, p)
        d = sha256(full)
        ents[p] = {'sha256': d, 'size': os.path.getsize(full), 'asset': asset_name(p, d)}
    git('fetch', '-q', 'origin', 'main')
    base = git('rev-parse', 'origin/main')
    idx = tempfile.mktemp(prefix='pdfidx_')
    env = dict(os.environ, GIT_INDEX_FILE=idx)
    try:
        subprocess.run(['git', 'read-tree', base], cwd=ROOT, env=env, check=True)
        for p, e in ents.items():
            blob = git('hash-object', '-w', os.path.join(ROOT, p))
            subprocess.run(['git', 'update-index', '--add', '--cacheinfo', '100644,%s,%s/%s' % (blob, INBOX_DIR, e['asset'])],
                           cwd=ROOT, env=env, check=True)
        lst = git('hash-object', '-w', '--stdin', input=json.dumps(ents, ensure_ascii=False, indent=1))
        subprocess.run(['git', 'update-index', '--add', '--cacheinfo', '100644,%s,%s/list.json' % (lst, INBOX_DIR)],
                       cwd=ROOT, env=env, check=True)
        tree = subprocess.run(['git', 'write-tree'], cwd=ROOT, env=env, check=True, stdout=subprocess.PIPE, text=True).stdout.strip()
    finally:
        if os.path.exists(idx):
            os.remove(idx)
    msg = 'PDF 올리기 %d개 (pdf-store 로 옮긴 뒤 이 가지는 지워진다)' % len(ents)
    commit = git('commit-tree', tree, '-p', base, '-m', msg)
    print('· %d개를 «%s» 로 민다 (%s)' % (len(ents), INBOX, commit[:7]))
    git('push', '-q', 'origin', '%s:refs/heads/%s' % (commit, INBOX))
    print('· Actions 가 릴리스에 붙이기를 기다린다', end='', flush=True)
    t0 = time.time()
    while time.time() - t0 < 30 * 60:
        time.sleep(20)
        print('.', end='', flush=True)
        st = check_runs(commit)
        if st and st[0] == 'completed':
            print()
            if st[1] != 'success':
                print('✗ pdf-store 가 «%s» 로 끝났다 — Actions 로그를 본다. 목록은 그대로 두었다.' % st[1])
                return 1
            for p, e in ents.items():
                m['files'][p] = e
            save(m)
            print('✓ 올렸다. pdf_manifest.json 을 고쳤다 — 이제 커밋해서 main 에 올린다.')
            return 0
    print('\n✗ 30분 안에 안 끝났다. 목록은 그대로 두었다.')
    return 1


def forget(argv):
    m = load()
    gone = [p for p in argv if m['files'].pop(p, None)]
    save(m)
    print('목록에서 뺐다: %s' % (', '.join(gone) or '(없음)'))
    return 0


# ── 올리기(Actions 쪽) ─────────────────────────────────────────────────────
def api(method, url, data=None, ctype='application/json', ok=(200, 201, 204)):
    tok = os.environ['GITHUB_TOKEN']
    if not url.startswith('http'):
        url = 'https://api.github.com/' + url
    body = data if isinstance(data, (bytes, type(None))) else json.dumps(data).encode()
    req = urllib.request.Request(url, data=body, method=method, headers={
        'Authorization': 'Bearer ' + tok, 'Accept': 'application/vnd.github+json', 'Content-Type': ctype,
        'X-GitHub-Api-Version': '2022-11-28'})
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        if e.code in ok:
            return e.code, None
        return e.code, e.read().decode('utf-8', 'replace')


def release():
    st, rel = api('GET', 'repos/%s/releases/tags/%s' % (REPO, TAG), ok=())
    if st == 200:
        return rel
    st, rel = api('POST', 'repos/%s/releases' % REPO, {
        'tag_name': TAG, 'target_commitish': 'main', 'name': '인쇄 PDF 저장소 (자동 · 지우지 마세요)', 'prerelease': True,
        'body': '학생 화면(Pages)에 나가는 인쇄 PDF 를 git 기록 밖에 두는 곳. tools/pdf_store.py 가 관리한다. '
                '어느 파일이 지금 판인지는 main 의 pdf_manifest.json 이 정한다.'})
    if st != 201:
        raise SystemExit('릴리스를 못 만들었다: %s %s' % (st, rel))
    return rel


def assets(rel):
    out, page = [], 1
    while True:
        st, xs = api('GET', 'repos/%s/releases/%d/assets?per_page=100&page=%d' % (REPO, rel['id'], page))
        if st != 200 or not xs:
            return out
        out += xs
        page += 1


def upload_inbox(argv):
    lst = json.load(open(os.path.join(ROOT, INBOX_DIR, 'list.json'), encoding='utf-8'))
    rel = release()
    have = {a['name']: a for a in assets(rel)}
    up = 0
    for p, e in sorted(lst.items()):
        src = os.path.join(ROOT, INBOX_DIR, e['asset'])
        if sha256(src) != e['sha256']:
            raise SystemExit('받은 파일 해시가 목록과 다르다: ' + p)
        if e['asset'] in have:
            if have[e['asset']]['size'] == e['size']:
                continue
            api('DELETE', 'repos/%s/releases/assets/%d' % (REPO, have[e['asset']]['id']))
        url = 'https://uploads.github.com/repos/%s/releases/%d/assets?name=%s' % (REPO, rel['id'], e['asset'])
        for i in range(4):
            st, res = api('POST', url, open(src, 'rb').read(), ctype='application/pdf')
            if st == 201 and res and res.get('name') == e['asset'] and res.get('size') == e['size']:
                up += 1
                break
            time.sleep(3 * (i + 1))
        else:
            raise SystemExit('올리기 실패: %s (%s %s)' % (p, st, str(res)[:200]))
    print('첨부 %d개 중 새로 올림 %d' % (len(lst), up))
    # 목록(main) 에도 이번 것에도 없는 옛 첨부는 KEEP_DAYS 가 지나면 지운다.
    keep = {e['asset'] for e in lst.values()}
    try:
        keep |= {e['asset'] for e in load()['files'].values()}
    except Exception:
        return 0
    cut = time.time() - KEEP_DAYS * 86400
    gone = 0
    for a in assets(rel):
        if a['name'] in keep:
            continue
        made = time.mktime(time.strptime(a['created_at'], '%Y-%m-%dT%H:%M:%SZ'))
        if made < cut:
            api('DELETE', 'repos/%s/releases/assets/%d' % (REPO, a['id']))
            gone += 1
    print('목록에 없는 옛 첨부 %d개 지움(%d일 넘은 것만)' % (gone, KEEP_DAYS))
    return 0


CMDS = {'pull': pull, 'status': status, '--check': check, 'push': push, 'forget': forget, 'upload-inbox': upload_inbox}

if __name__ == '__main__':
    a = sys.argv[1:]
    if not a or a[0] not in CMDS:
        print(__doc__)
        sys.exit(2)
    sys.exit(CMDS[a[0]](a[1:]))
