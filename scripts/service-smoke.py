#!/usr/bin/env python3
"""
Starttest der angehobenen Zusatzdienste (wöchentliche Prüfung, .github/workflows/service-versions.yml; 22.12.2026).

Liest die Liste von scripts/bump-service-versions.py (--json) und prüft je neues Abbild:
  1. Es lässt sich für linux/amd64 laden (Architektur der CMX-Server).
  2. Die Werkzeuge der Gesundheitsprüfung aus den Compose-Dateien sind im Abbild (Lehre Termix 26.12.1: wget fehlte,
     der Dienst wurde nie gesund). Bei „a || b“ genügt eines.
  3. Vergleich mit der bisher getesteten Version: Benutzer, Einstiegspunkt, Befehl, Ports und Volumes. Abweichungen sind
     Hinweise, kein Fehler (Lehre Pocket ID 3: neuer Benutzer 65532 → Dateirechte; braucht „prestart“ im Katalog).
Schreibt Markdown für die PR-Beschreibung auf stdout. Exit 1, wenn ein Abbild nicht lädt oder ein Werkzeug fehlt.

  python3 scripts/service-smoke.py aenderungen.json      braucht docker und PyYAML
"""
import glob
import json
import os
import shlex
import subprocess
import sys

import yaml

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'deploy')
PLATFORM = 'linux/amd64'


def sh(*cmd, check=True):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if check and r.returncode != 0:
        raise RuntimeError((r.stderr or r.stdout).strip().splitlines()[-1][:200] if (r.stderr or r.stdout).strip() else f'exit {r.returncode}')
    return r


class Loader(yaml.SafeLoader):
    pass


def _any(loader, suffix, node):
    # Compose-Tags wie !override/!reset: Inhalt wie ohne Tag lesen
    if isinstance(node, yaml.MappingNode):
        return loader.construct_mapping(node)
    if isinstance(node, yaml.SequenceNode):
        return loader.construct_sequence(node)
    return loader.construct_scalar(node)


Loader.add_multi_constructor('!', _any)


def healthchecks():
    out = {}
    for p in sorted(glob.glob(os.path.join(ROOT, 'compose*.yaml')) + glob.glob(os.path.join(ROOT, 'services', '*', 'compose.yaml'))):
        for name, svc in ((yaml.load(open(p), Loader=Loader) or {}).get('services') or {}).items():
            test = ((svc or {}).get('healthcheck') or {}).get('test')
            if test:
                out[name] = test
    return out


def tools(test):
    """Liste von Alternativen; je Alternative das Programm, das vorhanden sein muss"""
    if isinstance(test, str):
        test = ['CMD-SHELL', test]
    kind, rest = test[0], test[1:]
    if kind == 'CMD':
        return [rest[0]], False
    if kind == 'CMD-SHELL':
        alts = []
        for part in rest[0].split('||'):
            words = shlex.split(part.split('|')[0].strip()) if part.strip() else []
            if words:
                alts.append(words[0])
        return alts, True
    return [], False


def has_tool(image, tool, shell):
    if shell:
        r = sh('docker', 'run', '--rm', '--platform', PLATFORM, '--entrypoint', 'sh', image, '-c', f'command -v {shlex.quote(tool)}', check=False)
        return r.returncode == 0
    # ohne Shell: Programm direkt starten; 126/127 = nicht vorhanden bzw. nicht ausführbar
    r = sh('timeout', '20', 'docker', 'run', '--rm', '--platform', PLATFORM, '--entrypoint', tool, image, '--help', check=False)
    return r.returncode not in (126, 127)


def config(image):
    c = json.loads(sh('docker', 'image', 'inspect', image).stdout)[0].get('Config') or {}
    return {'Benutzer': c.get('User') or 'root', 'Einstiegspunkt': c.get('Entrypoint'), 'Befehl': c.get('Cmd'),
            'Ports': sorted((c.get('ExposedPorts') or {}).keys()), 'Volumes': sorted((c.get('Volumes') or {}).keys())}


def main(argv):
    changes = json.load(open(argv[1]))
    checks = healthchecks()
    rows, notes, failed = [], [], False
    for c in changes:
        label, new, old = c['label'], c['new'], c['old']
        try:
            sh('docker', 'pull', '-q', '--platform', PLATFORM, new)
        except RuntimeError as e:
            rows.append(f'| {label} | ❌ nicht ladbar: {e} |')
            failed = True
            continue
        result = []
        for svc in c['services']:
            alts, shell = tools(checks.get(svc, ['NONE']))
            if not alts:
                continue
            ok = [t for t in alts if has_tool(new, t, shell)]
            if ok:
                result.append(f'Gesundheitsprüfung `{svc}`: {", ".join(ok)} vorhanden')
            else:
                result.append(f'❌ Gesundheitsprüfung `{svc}`: {" / ".join(alts)} fehlt')
                failed = True
        try:
            sh('docker', 'pull', '-q', '--platform', PLATFORM, old)
            a, b = config(old), config(new)
            diff = [f'{k}: `{a[k]}` → `{b[k]}`' for k in a if a[k] != b[k]]
            if diff:
                notes.append(f'- **{label}**: ' + '; '.join(diff))
        except RuntimeError as e:
            notes.append(f'- **{label}**: bisherige Version nicht verglichen ({e})')
        sh('docker', 'image', 'rm', '-f', old, new, check=False)
        rows.append(f'| {label} | ✅ geladen ({PLATFORM}){"; " + "; ".join(result) if result else ""} |')
    md = ['### Starttest', '', '| Dienst | Ergebnis |', '|---|---|', *rows]
    if notes:
        md += ['', '**Geändert gegenüber der getesteten Version** (prüfen, ob der Katalog „prestart“ braucht):', '', *notes]
    md += ['', 'Nicht geprüft: Umzug echter Daten und Zusammenspiel der Dienste. Das zeigt erst das Update auf blumio.']
    print('\n'.join(md))
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
