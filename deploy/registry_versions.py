"""
Versionen eines Abbilds aus seiner Registry lesen (Docker Hub, GHCR, Quay, …). Genutzt von update-services.py newest
(Neuinstallation, nur mit CMX_NEWEST=1), scripts/check-service-versions.py und
scripts/bump-service-versions.py (wöchentliche Prüfung). Nur Standardbibliothek.
"""
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request

NUM = re.compile(r'^(v?)(\d+(?:\.\d+)*)$')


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


MANIFEST = ', '.join(['application/vnd.oci.image.index.v1+json', 'application/vnd.docker.distribution.manifest.list.v2+json',
                      'application/vnd.oci.image.manifest.v1+json', 'application/vnd.docker.distribution.manifest.v2+json'])


def digest(repo, tag):
    """Digest (sha256:…) von „repo:tag“ aus der Registry (wöchentliche Prüfung: Vorgaben mit festem Digest anheben)"""
    host, path = registry(repo)
    if host == 'docker.io':
        host = 'registry-1.docker.io'
    url, auth = f'https://{host}/v2/{path}/manifests/{tag}', {'Accept': MANIFEST}
    for _ in range(2):
        req = urllib.request.Request(url, method='HEAD', headers={'User-Agent': 'cmx-one-version-check', **auth})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                d = r.headers.get('Docker-Content-Digest')
                if not d:
                    raise ValueError(f'{repo}:{tag} ohne Digest')
                return d
        except urllib.error.HTTPError as e:
            ch = e.headers.get('www-authenticate', '') if e.code == 401 and 'Authorization' not in auth else ''
            realm = re.search(r'realm="([^"]+)"', ch)
            if not realm:
                raise
            q = {'scope': f'repository:{path}:pull'}
            svc = re.search(r'service="([^"]+)"', ch)
            if svc:
                q['service'] = svc.group(1)
            _, _, t = get(realm.group(1) + '?' + urllib.parse.urlencode(q))
            auth['Authorization'] = f"Bearer {t.get('token') or t.get('access_token')}"
    raise ValueError(f'{repo}:{tag} nicht lesbar')


def parts(tag, prefix, n):
    m = NUM.match(tag)
    if not m or m.group(1) != prefix:
        return None
    p = tuple(int(x) for x in m.group(2).split('.'))
    return p if len(p) == n else None


def newest_small(ref, patch_only=False):
    """neuestes kleines Update zu „repo:tag“ bzw. „repo@sha256:…“ → „:tag“ / „@sha256:…“ oder None (nichts Neueres).
    Nie eine neue Hauptversion; bei 0.x (dort gilt schon die zweite Stelle als Umbau) und patch_only nur die letzte Stelle."""
    repo, tag, digest = split(ref)
    if not tag:
        latest = next((d for n, d in tags(repo) if n == 'latest'), None)
        return f'@{latest}' if latest and digest and latest != digest else None
    m = NUM.match(tag)
    if not m:
        return None
    prefix, cur = m.group(1), tuple(int(x) for x in m.group(2).split('.'))
    keep = 2 if patch_only or cur[0] == 0 else 1
    newer = [p for p in (parts(n, prefix, len(cur)) for n, _ in tags(repo)) if p and p > cur and p[:keep] == cur[:keep]]
    return ':' + prefix + '.'.join(map(str, max(newer))) if newer else None
