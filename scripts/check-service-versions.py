#!/usr/bin/env python3
"""
Neue Versionen der Zusatzdienste suchen (wöchentlich, .github/workflows/service-versions.yml; Entscheid 17.12.2026).

Liest die getesteten Vorgaben „${CMX_X_IMAGE:-abbild:tag}“ aus deploy/compose*.yaml und deploy/services/*/compose.yaml,
fragt die Registries (Docker Hub, GHCR, Quay, …) nach neueren Tags und schreibt eine Markdown-Liste:
kleine Updates (gleiche Hauptversion) zum Sammeln für das nächste CMX-Release, neue Hauptversionen zum
Einzeltest. Es wird nichts verändert und nichts ausgerollt.

  python3 scripts/check-service-versions.py [--out datei.md]     Exit 0 immer (Fehler stehen in der Liste)
Nur Standardbibliothek.
"""
import glob
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'deploy')
VAR = re.compile(r'\$\{(CMX_[A-Z0-9_]+_IMAGE):-([^}\s]+)\}')
NUM = re.compile(r'^(v?)(\d+(?:\.\d+)*)$')


def defaults():
    files = sorted(glob.glob(os.path.join(ROOT, 'compose*.yaml')) + glob.glob(os.path.join(ROOT, 'services', '*', 'compose.yaml')))
    out = {}
    for p in files:
        for m in VAR.finditer(open(p).read()):
            out.setdefault(m.group(1), m.group(2))
    return out


def labels():
    try:
        cat = json.load(open(os.path.join(ROOT, 'update-catalog.json')))['services']
    except (OSError, ValueError, KeyError):
        return {}
    return {i['env']: s['label'] for s in cat for i in s['images']}


def split(ref):
    """abbild[:tag][@sha256:…] → (repo, tag, digest)"""
    digest = ref.split('@', 1)[1] if '@' in ref else ''
    ref = ref.split('@')[0]
    i = ref.rfind(':')
    if i > ref.rfind('/'):
        return ref[:i], ref[i + 1:], digest
    return ref, '', digest


def registry(repo):
    first = repo.split('/')[0]
    if '.' in first or ':' in first or first == 'localhost':
        return first, repo[len(first) + 1:]
    return 'docker.io', repo if '/' in repo else f'library/{repo}'


def get(url, headers=None):
    req = urllib.request.Request(url, headers={'User-Agent': 'cmx-one-version-check', **(headers or {})})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.status, dict(r.headers), json.loads(r.read().decode() or 'null')


def tags(repo):
    """[(name, digest|None)]"""
    host, path = registry(repo)
    if host == 'docker.io':
        out, url = [], f'https://hub.docker.com/v2/repositories/{path}/tags?page_size=100&ordering=last_updated'
        for _ in range(3):
            _, _, j = get(url)
            out += [(r.get('name', ''), r.get('digest')) for r in j.get('results', [])]
            url = j.get('next')
            if not url:
                break
        return out
    out, auth = [], {}
    url = f'https://{host}/v2/{path}/tags/list?n=1000'
    end = time.time() + 60
    for _ in range(40):
        if not url or time.time() > end:
            break
        try:
            _, h, j = get(url, auth)
        except urllib.error.HTTPError as e:
            ch = e.headers.get('www-authenticate', '') if e.code == 401 and not auth else ''
            realm = re.search(r'realm="([^"]+)"', ch)
            if not realm:
                raise
            q = {k: v for k, v in (('service', re.search(r'service="([^"]+)"', ch)), ('scope', re.search(r'scope="([^"]+)"', ch))) if v}
            q = {k: v.group(1) for k, v in q.items()}
            q.setdefault('scope', f'repository:{path}:pull')
            _, _, t = get(realm.group(1) + '?' + urllib.parse.urlencode(q))
            auth = {'Authorization': f"Bearer {t.get('token') or t.get('access_token')}"}
            continue
        out += [(n, None) for n in (j or {}).get('tags') or []]
        nxt = re.search(r'<([^>]+)>;\s*rel="next"', h.get('Link') or h.get('link') or '')
        url = urllib.parse.urljoin(f'https://{host}', nxt.group(1)) if nxt else None
    return out


def parts(tag, prefix, n):
    m = NUM.match(tag)
    if not m or m.group(1) != prefix:
        return None
    p = tuple(int(x) for x in m.group(2).split('.'))
    return p if len(p) == n else None


def check(ref):
    """(kleines Update | None, neue Hauptversion | None)"""
    repo, tag, digest = split(ref)
    if not tag:
        # nur Digest (z. B. MiroTalk): Stand von „latest“ vergleichen
        latest = next((d for n, d in tags(repo) if n == 'latest'), None)
        return (f'`latest` hat einen neuen Stand ({latest[7:19]})' if latest and latest != digest else None), None
    m = NUM.match(tag)
    if not m:
        raise ValueError(f'Tag {tag} ist keine Versionsnummer')
    prefix, cur = m.group(1), tuple(int(x) for x in m.group(2).split('.'))
    newer = sorted({p for p in (parts(n, prefix, len(cur)) for n, _ in tags(repo)) if p and p > cur})
    fmt = lambda p: prefix + '.'.join(map(str, p))  # noqa: E731
    same = [p for p in newer if p[0] == cur[0]]
    big = [p for p in newer if p[0] != cur[0]]
    return (fmt(same[-1]) if same else None), (fmt(big[-1]) if big else None)


def main(argv):
    out_path = argv[argv.index('--out') + 1] if '--out' in argv else None
    lab = labels()
    rows = {'minor': [], 'major': [], 'error': []}
    seen = set()
    for env, ref in sorted(defaults().items()):
        repo, cur = split(ref)[0], split(ref)[1] or 'Digest'
        name = lab.get(env, env)
        if (name, ref) in seen:
            continue
        seen.add((name, ref))
        try:
            small, big = check(ref)
        except Exception as e:  # noqa: BLE001
            rows['error'].append(f'| {name} | `{repo}` | {cur} | nicht geprüft: {str(e)[:120]} |')
            continue
        if small:
            rows['minor'].append(f'| {name} | `{repo}` | {cur} | **{small}** |')
        if big:
            rows['major'].append(f'| {name} | `{repo}` | {cur} | **{big}** |')
    head = '| Dienst | Abbild | Getestet | Neu |\n|---|---|---|---|'
    md = ['Automatische Prüfung (wöchentlich). Es wird nichts ausgerollt – Vorgehen: kleine Updates im Repo anheben, '
          'testen, zuerst auf dem Testserver, dann mit dem nächsten CMX-Release. Hauptversionen einzeln testen.', '']
    md += ['### Kleine Updates (für das nächste CMX-Release)', '', head, *rows['minor']] if rows['minor'] else ['### Kleine Updates', '', 'Keine.']
    md += ['', '### Neue Hauptversionen (einzeln testen)', '', head, *rows['major']] if rows['major'] else ['', '### Neue Hauptversionen', '', 'Keine.']
    if rows['error']:
        md += ['', '### Nicht geprüft', '', head, *rows['error']]
    md += ['', f'_Stand: {time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime())}_']
    text = '\n'.join(md) + '\n'
    if out_path:
        open(out_path, 'w').write(text)
    print(text)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
