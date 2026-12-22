#!/usr/bin/env python3
"""
Kleine Updates der Zusatzdienste im Repo anheben (wöchentlich, .github/workflows/service-versions.yml; Reiny 22.12.2026).

Für jeden Dienst aus deploy/update-catalog.json sucht es das neueste kleine Update (gleiche Hauptversion; bei 0.x und
„newest“: „patch“ nur die letzte Stelle; nur Digest wie MiroTalk: Stand von „latest“) und setzt es als getestete
Vorgabe „${CMX_X_IMAGE:-abbild:tag}“ in deploy/compose*.yaml und deploy/services/*/compose.yaml. Vorgaben mit festem
Digest (abbild:tag@sha256:…) bekommen den Digest des neuen Tags. Dieselbe Abbild-Angabe in anderen Dateien unter
deploy/ und scripts/ wird mitgezogen, ebenso Begleit-Abbilder (fleetctl zu FleetDM). Ein ersetzter Digest ohne
Versionsnummer kommt in „superseded“ des Katalogs. Neue Hauptversionen hebt es nie an (sie werden einzeln getestet).

Es wird nichts ausgerollt: Der Workflow öffnet mit den Änderungen einen Pull Request, auf dem die Tests laufen.

  python3 scripts/bump-service-versions.py [--json aenderungen.json] [--md beschreibung.md]
  Exit 0 immer; ohne Änderungen ist die JSON-Liste leer. CMX_DEPLOY_DIR: anderer deploy-Ordner (Tests).
Nur Standardbibliothek.
"""
import glob
import json
import os
import re
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.environ.get('CMX_DEPLOY_DIR') or os.path.join(HERE, '..', 'deploy')
REPO_ROOT = os.path.join(ROOT, '..')
sys.dont_write_bytecode = True
sys.path.insert(0, ROOT)
import registry_versions  # noqa: E402

VAR = re.compile(r'\$\{(CMX_[A-Z0-9_]+_IMAGE):-([^}\s]+)\}')
# Abbilder, die mit derselben Versionsnummer zu einem Dienst gehören (anderes Repo, gleicher Tag)
COMPANIONS = {'fleetdm/fleet': ['fleetdm/fleetctl']}
TEXT = ('.yaml', '.yml', '.sh', '.py', '.example', '.json', '.mjs', '.ts')


def compose_files():
    return sorted(glob.glob(os.path.join(ROOT, 'compose*.yaml')) + glob.glob(os.path.join(ROOT, 'services', '*', 'compose.yaml')))


def other_files():
    out = []
    for base in (ROOT, os.path.join(REPO_ROOT, 'scripts')):
        for dirpath, dirs, files in os.walk(base):
            dirs[:] = [d for d in dirs if d not in ('secrets', 'backups', 'update', 'node_modules', '.git')]
            out += [os.path.join(dirpath, f) for f in files if f.endswith(TEXT) or f == '.env.example']
    return sorted(set(out))


def defaults():
    out = {}
    for p in compose_files():
        for m in VAR.finditer(open(p).read()):
            out.setdefault(m.group(1), m.group(2))
    return out


def new_ref(ref, patch_only):
    """neue Vorgabe zu ref oder None"""
    found = registry_versions.newest_small(ref, patch_only)
    if not found:
        return None
    repo, tag, dig = registry_versions.split(ref)
    if found.startswith('@'):
        return repo + found
    new_tag = found[1:]
    if dig:
        return f'{repo}:{new_tag}@{registry_versions.digest(repo, new_tag)}'
    return f'{repo}:{new_tag}'


def replace_in(path, old, new):
    """old genau ersetzen, nicht als Teil einer längeren Angabe (x:1.2 nicht in x:1.2.3 oder x:1.2@sha256:…)"""
    s = open(path).read()
    if old not in s:
        return False
    t = re.sub(r'(?<![\w.-])' + re.escape(old) + r'(?![\w.@-])', lambda _: new, s)
    if t == s:
        return False
    open(path, 'w').write(t)
    return True


def supersede(catalog_path, key, old_ref):
    """früheren Digest ohne Versionsnummer in „superseded“ des Katalog-Eintrags (Zeile des Eintrags, Format bleibt)"""
    lines = open(catalog_path).read().split('\n')
    for i, line in enumerate(lines):
        if f'"key": "{key}"' not in line or old_ref in line:
            continue
        if '"superseded": [' in line:
            lines[i] = re.sub(r'("superseded": \[[^\]]*)\]', lambda m: m.group(1) + f', "{old_ref}"]', line, count=1)
        else:
            lines[i] = re.sub(r' \}(,?)\s*$', lambda m: f', "superseded": ["{old_ref}"] }}{m.group(1)}', line, count=1)
        break
    open(catalog_path, 'w').write('\n'.join(lines))


def main(argv):
    json_path = argv[argv.index('--json') + 1] if '--json' in argv else None
    md_path = argv[argv.index('--md') + 1] if '--md' in argv else None
    catalog_path = os.path.join(ROOT, 'update-catalog.json')
    catalog = json.load(open(catalog_path))['services']
    defs = defaults()
    changes, skipped = [], []
    for entry in catalog:
        refs = {i['env']: defs[i['env']] for i in entry['images'] if i['env'] in defs}
        if not refs:
            continue
        try:
            targets = {env: new_ref(ref, entry.get('newest') == 'patch') for env, ref in refs.items()}
            if not any(targets.values()):
                continue
            # mehrere Abbilder eines Dienstes (Wazuh) nur gemeinsam auf dieselbe Version
            versions = {registry_versions.split(t)[1] if t else None for t in targets.values()}
            if None in versions or len(versions) != 1:
                raise ValueError('Abbilder haben verschiedene neue Versionen')
        except Exception as e:  # noqa: BLE001
            skipped.append(f"| {entry['label']} | nicht angehoben: {str(e)[:150]} |")
            continue
        for env, old in refs.items():
            new = targets[env]
            for p in compose_files():
                replace_in(p, f'${{{env}:-{old}}}', f'${{{env}:-{new}}}')
            for p in other_files():
                if p != catalog_path:
                    replace_in(p, old, new)
            repo, old_tag, old_dig = registry_versions.split(old)
            new_tag = registry_versions.split(new)[1]
            if not old_tag and old_dig:
                supersede(catalog_path, entry['key'], old)
            for comp in COMPANIONS.get(repo, []) if old_tag else []:
                if any(n == new_tag for n, _ in registry_versions.tags(comp)):
                    for p in other_files():
                        replace_in(p, f'{comp}:{old_tag}', f'{comp}:{new_tag}')
            changes.append({'key': entry['key'], 'label': entry['label'], 'env': env,
                            'services': [i['service'] for i in entry['images'] if i['env'] == env],
                            'old': old, 'new': new})
    if json_path:
        json.dump(changes, open(json_path, 'w'), indent=2)
    short = lambda r: registry_versions.split(r)[1] or registry_versions.split(r)[2][7:19]  # noqa: E731
    md = ['Automatisch angehoben (wöchentliche Prüfung, kleine Updates der Zusatzdienste). Es wird nichts ausgerollt.', '',
          'Ablauf: Tests und Starttest auf diesem PR → Reiny gibt frei und merged → Versions-Commit, Tag setzt Reiny → '
          'zuerst blumio aktualisieren und prüfen.', '']
    if changes:
        md += ['| Dienst | Abbild | Bisher getestet | Neu |', '|---|---|---|---|']
        seen = set()
        for c in changes:
            row = (c['label'], registry_versions.split(c['old'])[0], short(c['old']), short(c['new']))
            if row not in seen:
                seen.add(row)
                md.append('| {} | `{}` | {} | **{}** |'.format(*row))
    else:
        md.append('Keine kleinen Updates.')
    if skipped:
        md += ['', '| Dienst | Hinweis |', '|---|---|', *skipped]
    md += ['', 'Neue Hauptversionen stehen im Issue „Neue Versionen der Zusatzdienste“ und werden einzeln getestet.',
           '', f'_Stand: {time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime())}_']
    text = '\n'.join(md) + '\n'
    if md_path:
        open(md_path, 'w').write(text)
    print(text)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
