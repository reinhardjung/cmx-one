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

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'deploy')
sys.dont_write_bytecode = True
sys.path.insert(0, ROOT)
from registry_versions import NUM, parts, split, tags  # noqa: E402

VAR = re.compile(r'\$\{(CMX_[A-Z0-9_]+_IMAGE):-([^}\s]+)\}')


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
