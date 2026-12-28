#!/usr/bin/env python3
"""Forgejo-Grundeinrichtung über die API (wiederholbar): Organisation cmx, je Website-Typ eine Vorlage
(cmx/astro-starter, cmx/wordpress-starter) aus einem Ordner.
Dateien werden über die Contents-API geschrieben (kein git auf dem Server nötig). Das Token kommt aus einer Datei."""
import argparse, base64, hashlib, json, os, sys, urllib.error, urllib.request

ap = argparse.ArgumentParser()
ap.add_argument('--api', required=True)
ap.add_argument('--token-file', required=True)
ap.add_argument('--admin', required=True)
ap.add_argument('--template', action='append', required=True, metavar='REPO=ORDNER')
ap.add_argument('--org', default='cmx')
ap.add_argument('--sites-org', default='cmx-websites')
a = ap.parse_args()
token = open(a.token_file).read().strip()


def call(method, path, body=None, ok=(200, 201, 204)):
    req = urllib.request.Request(a.api + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={'Authorization': 'token ' + token, 'Content-Type': 'application/json', 'Accept': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        if e.code in ok:
            return e.code, None
        return e.code, e.read().decode(errors='replace')


st, _ = call('GET', f'/orgs/{a.org}')
if st == 404:
    st, out = call('POST', '/orgs', {'username': a.org, 'full_name': 'CMX One', 'visibility': 'private'})
    if st not in (200, 201):
        sys.exit(f'✗ Organisation {a.org}: {st} {out}')

# Organisation für alle Website-Repos (Runner nur dort; Kunden-Repos ausserhalb bekommen keine Builds)
st, _ = call('GET', f'/orgs/{a.sites_org}')
if st == 404:
    st, out = call('POST', '/orgs', {'username': a.sites_org, 'full_name': 'CMX Websites', 'visibility': 'private'})
    if st not in (200, 201):
        sys.exit(f'✗ Organisation {a.sites_org}: {st} {out}')

TEXT = {'astro-starter': 'Vorlage für Kunden-Websites (Astro, Lumos, Keystatic) – CMX One', 'wordpress-starter': 'Vorlage für Kunden-Websites (WordPress, Block-Theme) – CMX One'}

# Früher ausgelieferte Dateien, die es in der Vorlage nicht mehr gibt (eigene Ergänzungen im Repo bleiben unberührt)
REMOVED = {'astro-starter': ['src/layouts/Base.astro']}


def template(repo, folder):
    st, _ = call('GET', f'/repos/{a.org}/{repo}')
    if st == 404:
        st, out = call('POST', f'/orgs/{a.org}/repos', {'name': repo, 'private': True, 'default_branch': 'main', 'auto_init': True, 'readme': 'Default',
                                                         'description': TEXT.get(repo, 'Vorlage für Kunden-Websites – CMX One')})
        if st not in (200, 201):
            sys.exit(f'✗ Repo {a.org}/{repo}: {st} {out}')

    # Dateien des Ordners mit dem Repo abgleichen (nur geänderte/neue schreiben)
    files = []
    for root, dirs, names in os.walk(folder):
        dirs[:] = [d for d in dirs if d not in ('node_modules', 'dist', '.astro')]
        for n in names:
            p = os.path.join(root, n)
            rel = os.path.relpath(p, folder).replace(os.sep, '/')
            data = open(p, 'rb').read()
            files.append((rel, data))

    ops = []
    for rel, data in sorted(files):
        st, cur = call('GET', f'/repos/{a.org}/{repo}/contents/{urllib.request.quote(rel)}?ref=main', ok=(200,))
        b64 = base64.b64encode(data).decode()
        if st == 200 and isinstance(cur, dict):
            if base64.b64decode(cur.get('content') or '') == data:
                continue
            ops.append({'operation': 'update', 'path': rel, 'content': b64, 'sha': cur['sha']})
        else:
            ops.append({'operation': 'create', 'path': rel, 'content': b64})

    present = {rel for rel, _ in files}
    for rel in REMOVED.get(repo, []):
        st, cur = call('GET', f'/repos/{a.org}/{repo}/contents/{urllib.request.quote(rel)}?ref=main', ok=(200,))
        if rel not in present and st == 200 and isinstance(cur, dict):
            ops.append({'operation': 'delete', 'path': rel, 'sha': cur['sha']})

    if ops:
        st, out = call('POST', f'/repos/{a.org}/{repo}/contents', {'files': ops, 'branch': 'main', 'message': f'Vorlage aktualisiert ({len(ops)} Dateien)'})
        if st not in (200, 201):
            sys.exit(f'✗ Vorlage hochladen: {st} {out}')

    st, out = call('PATCH', f'/repos/{a.org}/{repo}', {'template': True, 'private': True})
    if st not in (200, 201):
        sys.exit(f'✗ Repo als Vorlage markieren: {st} {out}')
    print(f'Vorlage {a.org}/{repo}: {len(ops)} Dateien geändert, {len(files)} insgesamt')


for spec in a.template:
    template(*spec.split('=', 1))
