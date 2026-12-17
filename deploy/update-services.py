#!/usr/bin/env python3
"""
System → Updates (17.12.2026): Zusatzdienste einzeln aktualisieren – als root aus deploy/, aufgerufen von
deploy/cmx.sh (update-run, update-watch). Katalog: deploy/update-catalog.json.

  update-services.py snapshot              Stand aller Dienste nach update/services.json (für CMX One, nur lesend)
  update-services.py apply <dienst> <tag>  Abbild laden → Sicherung (Volumes, Dienste kurz angehalten) → neue Version
                                           starten → prüfen. Stürzt sie ab: sofort zurück (Programm und Daten).
                                           Läuft sie nach 10 Minuten noch nicht gesund: Überwachung (update-watch).
                                           <tag> = „tested“: zurück auf die mit CMX One getestete Version.
  update-services.py restore <dienst>      Programm UND Daten auf den Stand vor dem letzten Update (Sicherung)
  update-services.py watch                 Überwachung: gesund → erledigt; nach 1 Stunde nie gesund → zurück
                                           (Programm und Daten; in der Zeit ist nichts Neues entstanden)

Ausgaben gehen ins Protokoll (update/update.log); Exit 0 = erledigt bzw. in Überwachung, 1 = fehlgeschlagen.
"""
import fcntl
import json
import os
import re
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
os.chdir(HERE)
UPD = 'update'
BACKUPS = 'backups/updates'
KEEP_BACKUPS = 3
START_WAIT = 600           # so lange auf „gesund“ warten, bevor die Überwachung übernimmt
WATCH_SECONDS = 3600       # Fallback: nach 1 Stunde ohne gesunden Lauf zurück
# Tag oder Digest (Abbilder ohne Versions-Tags, z. B. MiroTalk: nur „latest“ → fester Stand per Digest)
TAG_RE = re.compile(r'^(?:[A-Za-z0-9][A-Za-z0-9._-]{0,63}|@sha256:[0-9a-f]{64})$')
KEY_RE = re.compile(r'^[a-z0-9-]{1,32}$')


def now_iso():
    return datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def say(msg):
    print(msg, flush=True)


def catalog():
    with open('update-catalog.json') as f:
        return {s['key']: s for s in json.load(f)['services']}


def run(args, check=True, capture=False):
    r = subprocess.run(args, stdin=subprocess.DEVNULL, text=True, capture_output=capture)
    if check and r.returncode != 0:
        raise RuntimeError(f"{' '.join(args[:4])} … fehlgeschlagen ({r.returncode})" + (f": {r.stderr.strip()[-300:]}" if capture and r.stderr else ''))
    return r


def compose(*args, capture=False, check=True):
    return run(['bash', os.path.join(HERE, 'cmx.sh'), 'compose', *args], capture=capture, check=check)


def compose_config():
    return json.loads(compose('config', '--format', 'json', capture=True).stdout)


# ---------------------------------------------------------------- .env lesen/schreiben (nur Abbild-Variablen)
def env_get(name):
    try:
        with open('.env') as f:
            for line in f:
                if line.startswith(name + '='):
                    return line.rstrip('\n').split('=', 1)[1].strip().strip('"')
    except FileNotFoundError:
        pass
    return None


def env_set(name, value):
    """value None = Zeile entfernen (Vorgabe der installierten CMX-Version gilt)"""
    lines = open('.env').read().splitlines(True) if os.path.exists('.env') else []
    out = [l for l in lines if not l.startswith(name + '=')]
    if value is not None:
        if out and not out[-1].endswith('\n'):
            out[-1] += '\n'
        out.append(f'{name}={value}\n')
    tmp = '.env.update-tmp'
    with open(tmp, 'w') as f:
        f.writelines(out)
    os.chmod(tmp, 0o600)
    os.replace(tmp, '.env')


# ---------------------------------------------------------------- Abbilder
def compose_defaults():
    """${CMX_X_IMAGE:-vorgabe} aus allen Compose-Dateien → getestete Vorgabe je Variable"""
    out = {}
    files = [f for f in os.listdir('.') if f.startswith('compose') and f.endswith('.yaml')]
    for d in os.listdir('services'):
        p = os.path.join('services', d, 'compose.yaml')
        if os.path.isfile(p):
            files.append(p)
    for p in files:
        for m in re.finditer(r'\$\{(CMX_[A-Z0-9_]+_IMAGE):-([^}\s]+)\}', open(p).read()):
            out.setdefault(m.group(1), m.group(2))
    return out


def split_image(ref):
    """„repo:tag@sha256:…“ → (repo, tag); nur Digest „repo@sha256:…“ → (repo, „@sha256:…“)"""
    digest = ref.split('@', 1)[1] if '@' in ref else ''
    ref = ref.split('@')[0]
    i = ref.rfind(':')
    if i > ref.rfind('/'):
        return ref[:i], ref[i + 1:]
    return ref, (f'@{digest}' if digest else '')


def state_of(entry, cfg):
    """aktueller Stand eines Katalog-Eintrags; None = auf diesem Server nicht eingerichtet"""
    svcs = cfg.get('services', {})
    if not all(i['service'] in svcs for i in entry['images']):
        return None
    defaults = compose_defaults()
    imgs = []
    for i in entry['images']:
        default = defaults.get(i['env'], '')
        imgs.append({'service': i['service'], 'env': i['env'], 'image': svcs[i['service']].get('image', ''), 'default': default, 'repo': split_image(default or svcs[i['service']].get('image', ''))[0]})
    first = imgs[0]
    return {
        'key': entry['key'],
        'label': entry['label'],
        'repo': first['repo'],
        'tag': split_image(first['image'])[1],
        'tested': split_image(first['default'])[1],
        'override': any(env_get(i['env']) for i in imgs),
        'images': imgs,
    }


# ---------------------------------------------------------------- Zustand: Verlauf, Überwachung
def jload(path, default):
    try:
        with open(path) as f:
            return json.load(f)
    except (FileNotFoundError, ValueError):
        return default


def jsave(path, data):
    tmp = path + '.tmp'
    with open(tmp, 'w') as f:
        json.dump(data, f, indent=1)
    os.chmod(tmp, 0o644)
    os.replace(tmp, path)


def history_add(key, item):
    h = jload(f'{UPD}/history.json', {})
    h.setdefault(key, []).insert(0, item)
    h[key] = h[key][:10]
    jsave(f'{UPD}/history.json', h)


def history_update(key, at, **kw):
    h = jload(f'{UPD}/history.json', {})
    for it in h.get(key, []):
        if it.get('at') == at:
            it.update(kw)
    jsave(f'{UPD}/history.json', h)


def snapshot():
    cfg = compose_config()
    hist = jload(f'{UPD}/history.json', {})
    watch = jload(f'{UPD}/watch.json', {})
    out = []
    for key, entry in catalog().items():
        st = state_of(entry, cfg)
        if not st:
            continue
        st['health'] = health(entry)[0]
        st['history'] = [dict(h, backupOk=bool(h.get('backup')) and os.path.isdir(os.path.join(BACKUPS, h['backup']))) for h in hist.get(key, [])[:5]]
        st['watchUntil'] = watch.get(key, {}).get('until')
        out.append(st)
    jsave(f'{UPD}/services.json', {'at': now_iso(), 'services': out})


# ---------------------------------------------------------------- Gesundheit
def containers(services):
    r = compose('ps', '-a', '--format', 'json', *services, capture=True, check=False)
    text = (r.stdout or '').strip()
    if not text:
        return []
    if text.startswith('['):
        return json.loads(text)
    return [json.loads(l) for l in text.splitlines() if l.strip()]


def restart_count(name):
    r = run(['docker', 'inspect', '-f', '{{.RestartCount}}', name], check=False, capture=True)
    try:
        return int((r.stdout or '0').strip())
    except ValueError:
        return 0


def health(entry):
    """('healthy'|'starting'|'crashed'|'stopped', Text) über alle Abbild-Dienste des Eintrags"""
    svcs = [i['service'] for i in entry['images']]
    cs = containers(list(dict.fromkeys(svcs)))
    if len(cs) < len(set(svcs)):
        return 'stopped', 'Container fehlt'
    worst = 'healthy'
    text = []
    for c in cs:
        state = (c.get('State') or '').lower()
        hl = (c.get('Health') or '').lower()
        name = c.get('Name') or c.get('Service')
        if state in ('exited', 'dead') or state == 'restarting':
            return 'crashed', f"{name}: {state}"
        if state != 'running':
            worst = 'starting'
            text.append(f"{name}: {state}")
        elif hl and hl != 'healthy':
            worst = 'starting' if worst == 'healthy' else worst
            text.append(f"{name}: {hl}")
    return worst, ', '.join(text)


def wait_healthy(entry, seconds):
    """gesund → 'healthy'; Absturz (beendet/Neustart-Schleife) → 'crashed'; sonst nach Ablauf 'starting'"""
    names = [c.get('Name') for c in containers([i['service'] for i in entry['images']])]
    base = {n: restart_count(n) for n in names if n}
    end = time.time() + seconds
    last = ''
    while True:
        h, text = health(entry)
        if h == 'healthy':
            # kurz stabil? (Dienste, die nach dem Start abstürzen)
            time.sleep(15)
            h2, text = health(entry)
            if h2 == 'healthy' and all(restart_count(n) == base[n] for n in base):
                return 'healthy'
            h = h2
        if h == 'crashed' or any(restart_count(n) - base[n] >= 3 for n in base):
            say(f'    Absturz: {text}')
            return 'crashed'
        if text != last:
            say(f'    warte … {text}')
            last = text
        if time.time() > end:
            return 'starting'
        time.sleep(10)


# ---------------------------------------------------------------- Sicherung
def volumes_of(entry, cfg):
    top = cfg.get('volumes', {})
    skip = set(entry.get('skip', []))
    out = []
    for s in entry.get('data', []):
        for v in cfg['services'].get(s, {}).get('volumes', []):
            if v.get('type') == 'volume' and v.get('source') and v['source'] not in skip:
                name = top.get(v['source'], {}).get('name') or v['source']
                if (v['source'], name) not in out:
                    out.append((v['source'], name))
    return out


def stop_services(entry, cfg):
    svcs = list(dict.fromkeys([i['service'] for i in entry['images']] + [s for s in entry.get('data', []) if s in cfg['services']]))
    compose('stop', *svcs)
    return svcs


def backup(entry, cfg, st):
    ts = datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S')
    d = os.path.join(BACKUPS, f"{entry['key']}-{ts}")
    n = 1
    while os.path.exists(d):
        n += 1
        d = os.path.join(BACKUPS, f"{entry['key']}-{ts}-{n}")
    os.makedirs(d, mode=0o700)
    vols = volumes_of(entry, cfg)
    for src, name in vols:
        say(f'    Volume {src} …')
        run(['docker', 'run', '--rm', '-v', f'{name}:/v:ro', '-v', f'{os.path.abspath(d)}:/o', 'alpine:3.20', 'tar', '-C', '/v', '-czf', f'/o/{src}.tgz', '.'])
    meta = {'key': entry['key'], 'at': now_iso(), 'tag': st['tag'], 'env': {i['env']: env_get(i['env']) for i in entry['images']}, 'images': {i['service']: i['image'] for i in st['images']}, 'volumes': [s for s, _ in vols]}
    with open(os.path.join(d, 'meta.json'), 'w') as f:
        json.dump(meta, f, indent=1)
    # alte Update-Sicherungen dieses Dienstes aufräumen
    mine = sorted([x for x in os.listdir(BACKUPS) if x.startswith(entry['key'] + '-') and re.match(r'^' + re.escape(entry['key']) + r'-\d{8}-\d{6}(-\d+)?$', x)])
    for old in mine[:-KEEP_BACKUPS]:
        shutil.rmtree(os.path.join(BACKUPS, old), ignore_errors=True)
    return d, meta


def restore_from(entry, cfg, d):
    meta = json.load(open(os.path.join(d, 'meta.json')))
    say(f"    zurück auf {meta['tag']} (Sicherung {os.path.basename(d)})")
    svcs = stop_services(entry, cfg)
    for i in entry['images']:
        env_set(i['env'], meta['env'].get(i['env']) or None)
    top = cfg.get('volumes', {})
    for src in meta.get('volumes', []):
        name = top.get(src, {}).get('name') or src
        say(f'    Volume {src} einspielen …')
        run(['docker', 'run', '--rm', '-v', f'{name}:/v', '-v', f'{os.path.abspath(d)}:/o:ro', 'alpine:3.20', 'sh', '-c', f'find /v -mindepth 1 -delete && tar -C /v -xzf /o/{src}.tgz'])
    compose('up', '-d', '--no-deps', *svcs)
    return meta


def after_change():
    """Footer-Versionen (CMX_SERVICE_IMAGES) nachführen; die App übernimmt sie beim Neustart"""
    run(['bash', os.path.join(HERE, 'cmx.sh'), 'record-images'], check=False)
    compose('up', '-d', '--no-deps', 'app', check=False)


# ---------------------------------------------------------------- Befehle
def apply(key, tag):
    cat = catalog()
    if key not in cat:
        say(f'Unbekannter Dienst: {key}')
        return 1
    if tag != 'tested' and not TAG_RE.match(tag):
        say('Ungültige Version.')
        return 1
    entry = cat[key]
    cfg = compose_config()
    st = state_of(entry, cfg)
    if not st:
        say(f"{entry['label']} ist auf diesem Server nicht eingerichtet.")
        return 1
    target = {}
    for i in st['images']:
        target[i['env']] = None if tag == 'tested' else (f"{i['repo']}{tag}" if tag.startswith('@') else f"{i['repo']}:{tag}")
    want = {i['service']: (target[i['env']] or i['default']) for i in st['images']}
    if all(want[i['service']] == i['image'] for i in st['images']):
        say(f"{entry['label']} {st['tag']} läuft bereits.")
        return 0
    new_tag = st['tested'] if tag == 'tested' else tag
    say(f"{entry['label']}: {st['tag'] or '?'} → {new_tag}")
    say('1/4 Abbilder laden …')
    for img in dict.fromkeys(want.values()):
        if run(['docker', 'pull', '--quiet', img], check=False, capture=True).returncode != 0:
            say(f'    Abbild {img} nicht ladbar – abgebrochen, nichts verändert.')
            return 1
    say('2/4 Sicherung (Dienst kurz angehalten) …')
    stop_services(entry, cfg)
    try:
        d, meta = backup(entry, cfg, st)
    except Exception as e:  # noqa: BLE001
        say(f'    Sicherung fehlgeschlagen: {e} – alte Version startet wieder, nichts verändert.')
        compose('up', '-d', '--no-deps', *[i['service'] for i in entry['images']] + [s for s in entry.get('data', []) if s in cfg['services']], check=False)
        return 1
    say(f'    {d}')
    say(f'3/4 Version {new_tag} starten …')
    for env, val in target.items():
        env_set(env, val)
    at = now_iso()
    history_add(key, {'at': at, 'from': st['tag'], 'to': new_tag, 'backup': os.path.basename(d), 'state': 'running'})
    svcs = list(dict.fromkeys([i['service'] for i in entry['images']] + [s for s in entry.get('data', []) if s in cfg['services']]))
    compose('up', '-d', '--no-deps', *svcs, check=False)
    say('4/4 prüfen …')
    h = wait_healthy(entry, START_WAIT)
    if h == 'healthy':
        history_update(key, at, state='ok')
        say(f"{entry['label']} {new_tag} läuft. Sicherung von vorher: {d}")
        after_change()
        return 0
    if h == 'crashed':
        say(f'Version {new_tag} startet nicht – zurück auf {st["tag"]} (Programm und Daten).')
        restore_from(entry, compose_config(), d)
        history_update(key, at, state='rolled_back')
        wait_healthy(entry, 300)
        after_change()
        return 1
    # läuft, aber noch nicht gesund (z. B. lange Datenbank-Umstellung): Überwachung übernimmt
    watch = jload(f'{UPD}/watch.json', {})
    watch[key] = {'at': at, 'until': datetime.fromtimestamp(time.time() + WATCH_SECONDS - START_WAIT, timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'), 'backup': d}
    jsave(f'{UPD}/watch.json', watch)
    history_update(key, at, state='watching')
    with open(f'{UPD}/.result', 'w') as f:
        f.write('watching')
    say(f'Version {new_tag} läuft noch nicht gesund – Überwachung bis {watch[key]["until"]}. Wird sie bis dahin nicht gesund, kommt automatisch {st["tag"]} zurück.')
    after_change()
    return 0


def restore(key):
    cat = catalog()
    if key not in cat:
        say(f'Unbekannter Dienst: {key}')
        return 1
    entry = cat[key]
    hist = jload(f'{UPD}/history.json', {}).get(key, [])
    last = hist[0] if hist else None
    if not last or last.get('state') not in ('ok', 'watching') or not last.get('backup') or not os.path.isdir(os.path.join(BACKUPS, last['backup'])):
        say('Keine Sicherung vom letzten Update vorhanden (oder es wurde schon zurückgesetzt).')
        return 1
    say(f"{entry['label']}: Programm und Daten zurück auf den Stand vor dem Update {last['from']} → {last['to']} ({last['at']})")
    jsave(f'{UPD}/watch.json', {k: v for k, v in jload(f'{UPD}/watch.json', {}).items() if k != key})
    restore_from(entry, compose_config(), os.path.join(BACKUPS, last['backup']))
    history_update(key, last['at'], state='restored')
    h = wait_healthy(entry, START_WAIT)
    after_change()
    say(f"{entry['label']} {last['from']} läuft." if h == 'healthy' else f'Nach dem Zurückspielen nicht gesund ({h}) – bitte prüfen.')
    return 0 if h == 'healthy' else 1


def watch_cmd():
    cat = catalog()
    watch = jload(f'{UPD}/watch.json', {})
    changed = False
    for key, w in list(watch.items()):
        entry = cat.get(key)
        if not entry:
            watch.pop(key)
            changed = True
            continue
        h, text = health(entry)
        if h == 'healthy':
            say(f"{entry['label']}: gesund – Überwachung beendet.")
            history_update(key, w['at'], state='ok')
            watch.pop(key)
            changed = True
        elif time.time() > datetime.strptime(w['until'], '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=timezone.utc).timestamp():
            say(f"{entry['label']}: seit dem Update nie gesund ({text}) – Fallback auf die vorherige Version.")
            restore_from(entry, compose_config(), w['backup'])
            history_update(key, w['at'], state='rolled_back')
            watch.pop(key)
            changed = True
            after_change()
    if changed:
        jsave(f'{UPD}/watch.json', watch)
    return 0


def main(argv):
    # Abbild-Variablen nur aus deploy/.env (cmx.sh liest sie bei jedem Aufruf neu); geerbte Werte würden eine
    # entfernte Zeile („getestete Version“) überdecken
    for k in [k for k in os.environ if re.match(r'^CMX_[A-Z0-9_]+_IMAGE$', k)]:
        del os.environ[k]
    os.makedirs(UPD, exist_ok=True)
    os.makedirs(BACKUPS, mode=0o700, exist_ok=True)
    lock = open(f'{UPD}/.lock', 'w')
    fcntl.flock(lock, fcntl.LOCK_EX)
    cmd = argv[1] if len(argv) > 1 else ''
    try:
        if cmd == 'apply' and len(argv) == 4 and KEY_RE.match(argv[2]):
            rc = apply(argv[2], argv[3])
        elif cmd == 'restore' and len(argv) == 3 and KEY_RE.match(argv[2]):
            rc = restore(argv[2])
        elif cmd == 'watch':
            rc = watch_cmd()
        elif cmd == 'snapshot':
            rc = 0
        else:
            print(__doc__)
            return 2
    except Exception as e:  # noqa: BLE001
        say(f'Fehler: {e}')
        rc = 1
    try:
        snapshot()
    except Exception as e:  # noqa: BLE001
        say(f'Hinweis: Stand der Dienste nicht gespeichert ({e})')
    return rc


if __name__ == '__main__':
    sys.exit(main(sys.argv))
