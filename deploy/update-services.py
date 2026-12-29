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
  update-services.py newest                nur bei der Neuinstallation (install.sh, vor dem ersten Start): je Dienst das
                                           neueste kleine Update wählen; nicht erreichbar → getestete Vorgabe
  update-services.py watch                 Überwachung: gesund → erledigt; nach 1 Stunde nie gesund → zurück
                                           (Programm und Daten; in der Zeit ist nichts Neues entstanden)

Beim Update von CMX One (deploy/cmx.sh _finish-update, Betriebsdateien der neuen Version sind schon da):
  update-services.py align                 von Hand gewählte Versionen entfernen, die nicht neuer sind als die
                                           neu getestete Vorgabe (sonst bliebe der Dienst auf dem alten Stand)
  update-services.py prepare               Dienste, deren Version sich ändert: neues Abbild laden, anhalten, Daten
                                           sichern (Start übernimmt cmx.sh mit „compose up --wait“)
  update-services.py settle                nach erfolgreichem Start: gesund → erledigt, sonst Überwachung (1 Stunde)
  update-services.py prestart              Vorbereitungen aller Dienste für die Version, die gleich startet (Katalog
                                           „prestart“; cmx.sh up/_finish-update vor „compose up“)
  update-services.py unprepare             CMX-Update gescheitert: Dienste anhalten, Daten zurückspielen; Start
                                           mit den Betriebsdateien der alten Version (cmx.sh _rollback)

Vorbereitung vor dem Start (Katalog „prestart“, 20.12.2026 – z. B. Pocket ID 3 läuft als Benutzer 65532 statt root):
  Jeder Schritt gilt ab der Hauptversion „from“ (ohne „from“: immer) und läuft vor jedem Start einer Version, bei apply,
  beim CMX-Update (prepare) und bei cmx.sh up. Schritte, die schon erledigt sind, ändern nichts.
    {"from": 3, "owner": "65532:65532"}               alle Volumes der data-Dienste (auch skip) diesem Benutzer geben
    {"from": 3, "readable": ["secrets/datei"]}        Datei für den Dienst-Benutzer lesbar (0644; secrets/ selbst bleibt 0700)
    {"from": 3, "script": "services/x/prestart.sh"}   eigenes Skript (bash, aus deploy/; CMX_PRESTART_TAG = Zielversion)
    {"from": 5, "via": "repo:tag", "service": "s", "command": [...], "needs": ["db"]}
                                                      Zwischenschritt beim Sprung über die Hauptversion „from“ (nur wenn
                                                      die bisherige Version älter ist): „needs“ starten, dann „command“
                                                      einmal mit dem Abbild „via“ im Dienst „service“ (z. B. Fleet 5:
                                                      Datenbank zuerst mit der letzten Fleet-4-Version umstellen)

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
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
os.chdir(HERE)
sys.dont_write_bytecode = True
sys.path.insert(0, HERE)
import registry_versions  # noqa: E402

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


def run(args, check=True, capture=False, env_extra=None):
    env = dict(os.environ, **env_extra) if env_extra else None
    r = subprocess.run(args, stdin=subprocess.DEVNULL, text=True, capture_output=capture, env=env)
    if check and r.returncode != 0:
        raise RuntimeError(f"{' '.join(args[:4])} … fehlgeschlagen ({r.returncode})" + (f": {r.stderr.strip()[-300:]}" if capture and r.stderr else ''))
    return r


def pull_image(img):
    """Abbild laden, bei Verbindungsabbrüchen bis zu 5 Versuche (wie pull_image in cmx.sh); fehlt es ganz, sofort False"""
    pause = int(os.environ.get('CMX_PULL_PAUSE', '5'))
    err = ''
    for i in range(1, 6):
        r = run(['docker', 'pull', '--quiet', img], check=False, capture=True)
        if r.returncode == 0:
            return True
        err = (r.stderr or '').strip()
        if any(x in err for x in ('manifest unknown', 'not found', 'denied', 'unauthorized')):
            break
        if i < 5:
            say(f'    Verbindung unterbrochen, neuer Versuch in {i * pause} s …')
            time.sleep(i * pause)
    say(f'    {err[-300:]}')
    return False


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
        f.flush()
        os.fsync(f.fileno())  # fest auf der Platte, bevor getauscht wird: nach einem Absturz nie eine leere .env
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
        f.flush()
        os.fsync(f.fileno())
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
    found = [(key, entry, st) for key, entry in catalog().items() if (st := state_of(entry, cfg))]
    # alle Dienste mit einer Abfrage: einzeln kostete das alle 5 Minuten bis zu 2 Minuten Rechenzeit (26.12.2026)
    every = containers(list(dict.fromkeys(i['service'] for _, entry, _ in found for i in entry['images']))) if found else []
    for key, entry, st in found:
        mine = {i['service'] for i in entry['images']}
        cs = [c for c in every if c.get('Service') in mine]
        # fehlt etwas in der Sammelabfrage (oder ist sie gescheitert), diesen Dienst einzeln nachfragen
        st['health'] = health(entry, cs if {c['Service'] for c in cs} == mine else None)[0]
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


def health(entry, cs=None):
    """('healthy'|'starting'|'crashed'|'stopped', Text) über alle Abbild-Dienste des Eintrags; cs = schon abgefragte Container"""
    svcs = [i['service'] for i in entry['images']]
    if cs is None:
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
def volumes_of(entry, cfg, all_volumes=False):
    top = cfg.get('volumes', {})
    skip = set() if all_volumes else set(entry.get('skip', []))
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


def restore_from(entry, cfg, d, env_key='env', start=True):
    meta = json.load(open(os.path.join(d, 'meta.json')))
    say(f"    zurück auf {meta['tag']} (Sicherung {os.path.basename(d)})")
    svcs = stop_services(entry, cfg)
    env = meta.get(env_key) or meta['env']
    for i in entry['images']:
        env_set(i['env'], env.get(i['env']) or None)
    top = cfg.get('volumes', {})
    for src in meta.get('volumes', []):
        name = top.get(src, {}).get('name') or src
        say(f'    Volume {src} einspielen …')
        run(['docker', 'run', '--rm', '-v', f'{name}:/v', '-v', f'{os.path.abspath(d)}:/o:ro', 'alpine:3.20', 'sh', '-c', f'find /v -mindepth 1 -delete && tar -C /v -xzf /o/{src}.tgz'])
    if start:
        compose('up', '-d', '--no-deps', *svcs)
    return meta


def after_change():
    """Footer-Versionen (CMX_SERVICE_IMAGES) nachführen; die App übernimmt sie beim Neustart"""
    run(['bash', os.path.join(HERE, 'cmx.sh'), 'record-images'], check=False)
    compose('up', '-d', '--no-deps', 'app', check=False)


# ---------------------------------------------------------------- Vorbereitung vor dem Start
MAJOR = re.compile(r'^v?(\d+)(?:\.|$)')


def previous_tag(entry):
    """Version der vorhandenen Container (laufend oder angehalten) vor dem Start; '' = keine"""
    for c in containers([entry['images'][0]['service']]):
        if c.get('Image'):
            return split_image(c['Image'])[1]
    return ''


def prestart(entry, cfg, stop=False, old_tag=None):
    """Katalog-Schritte „prestart“ für die Version, die cfg starten wird (stop: laufenden Dienst vor Besitzerwechsel
    anhalten; old_tag: bisherige Version, für Zwischenschritte „via“)"""
    steps = entry.get('prestart') or []
    if not steps:
        return
    st = state_of(entry, cfg)
    if not st:
        return
    tag = st['tag']
    m = MAJOR.match(tag or '')
    for step in steps:
        if 'from' in step and (not m or int(m.group(1)) < int(step['from'])):
            continue
        if step.get('via'):
            prev = old_tag if old_tag is not None else previous_tag(entry)
            pm = MAJOR.match(prev or '')
            if not pm or int(pm.group(1)) >= int(step.get('from', 0)):
                continue  # schon auf der neuen Hauptversion oder neu eingerichtet
            svc = step['service']
            env = next(i['env'] for i in entry['images'] if i['service'] == svc)
            say(f"    {entry['label']} {prev} → {tag}: Zwischenschritt mit {step['via']}")
            if not pull_image(step['via']):
                raise RuntimeError(f"Abbild {step['via']} nicht ladbar")
            if step.get('needs'):
                compose('up', '-d', '--wait', *step['needs'])
            before = env_get(env)
            env_set(env, step['via'])
            try:
                r = compose('run', '--rm', '--no-deps', '-T', '--entrypoint', step['command'][0], svc, *step['command'][1:], capture=True, check=False)
            finally:
                env_set(env, before)
            for line in (r.stdout or '').strip().splitlines()[-3:]:
                say(f'      {line[:200]}')
            if r.returncode != 0:
                raise RuntimeError(f"Zwischenschritt fehlgeschlagen ({r.returncode}): {(r.stderr or '').strip()[-300:]}")
            continue
        if step.get('owner'):
            owner = step['owner']
            if not re.match(r'^\d+:\d+$', owner):
                raise ValueError(f'prestart owner ungültig: {owner}')
            for src, name in volumes_of(entry, cfg, all_volumes=True):
                if run(['docker', 'volume', 'inspect', name], check=False, capture=True).returncode != 0:
                    continue  # neues Volume: Docker übernimmt Besitzer aus dem Abbild
                cur = run(['docker', 'run', '--rm', '-v', f'{name}:/v', 'alpine:3.20', 'stat', '-c', '%u:%g', '/v'], capture=True).stdout.strip()
                if cur == owner:
                    continue
                if stop:
                    stop_services(entry, cfg)
                    stop = False
                say(f"    {entry['label']} {tag}: Daten ({src}) gehören neu {owner} (vorher {cur})")
                run(['docker', 'run', '--rm', '-v', f'{name}:/v', 'alpine:3.20', 'chown', '-R', owner, '/v'])
        for f in step.get('readable', []):
            path = os.path.join(HERE, f)
            if os.path.isfile(path) and not os.path.islink(path) and (os.stat(path).st_mode & 0o777) != 0o644:
                os.chmod(path, 0o644)
                say(f"    {entry['label']} {tag}: {f} für den Dienst lesbar")
        if step.get('script'):
            path = os.path.join(HERE, step['script'])
            if not os.path.isfile(path):
                raise FileNotFoundError(step['script'])
            say(f"    {entry['label']} {tag}: {step['script']}")
            run(['bash', path], env_extra={'CMX_PRESTART_TAG': tag})


def prestart_all():
    """cmx.sh up/_finish-update: alle eingerichteten Dienste für die Version vorbereiten, die gleich startet"""
    cfg = compose_config()
    rc = 0
    done = {p['key'] for p in jload(PREPARED, [])}   # beim CMX-Update schon in prepare vorbereitet
    for entry in catalog().values():
        if entry['key'] in done:
            continue
        try:
            prestart(entry, cfg, stop=True)
        except Exception as e:  # noqa: BLE001
            say(f"    {entry['label']}: Vorbereitung fehlgeschlagen ({e})")
            rc = 1
    return rc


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
        if not pull_image(img):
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
    try:
        prestart(entry, compose_config(), old_tag=st['tag'] or '')
    except Exception as e:  # noqa: BLE001
        say(f'    Vorbereitung für {new_tag} fehlgeschlagen: {e} – zurück auf {st["tag"]}.')
        restore_from(entry, compose_config(), d)
        history_update(key, at, state='rolled_back')
        after_change()
        return 1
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


# ---------------------------------------------------------------- mit dem Update von CMX One
PREPARED = f'{UPD}/cmx-prepared.json'
NEWEST = f'{UPD}/newest.json'        # von newest gewählte Abbilder und die Vorgabe von damals
ALIGNED = f'{UPD}/cmx-aligned.json'   # von align entfernte Werte (für den Rückweg)
SEMVER = re.compile(r'^v?(\d+)\.(\d+)\.(\d+)$')


def not_newer(tag, default_tag):
    """True, wenn die gewählte Version nicht neuer ist als die neue Vorgabe (gleiches Schema, sonst False)"""
    if tag == default_tag:
        return True
    a, b = SEMVER.match(tag or ''), SEMVER.match(default_tag or '')
    if not a or not b:
        return False
    return tuple(map(int, a.groups())) <= tuple(map(int, b.groups()))


def image_available(ref):
    """Abbild für die Architektur dieses Servers in der Registry vorhanden? (ohne es zu laden)"""
    r = run(['docker', 'manifest', 'inspect', ref], check=False, capture=True)
    if r.returncode != 0:
        return False
    arch = {'x86_64': 'amd64', 'aarch64': 'arm64'}.get(os.uname().machine, os.uname().machine)
    found = [m.get('platform', {}).get('architecture') for m in json.loads(r.stdout).get('manifests', [])]
    return not found or arch in found


def newest():
    """Neuinstallation (22.12.2026): vor dem ersten Start je Dienst das neueste kleine Update nach .env. Es gibt noch
    keine Daten, darum ohne Sicherung. Jeder Fehler lässt den Dienst auf der getesteten Vorgabe."""
    defaults = compose_defaults()

    def pick(entry):
        refs = {i['env']: defaults[i['env']] for i in entry['images'] if i['env'] in defaults}
        if not refs or any(env_get(e) for e in refs):
            return None
        try:
            found = {registry_versions.newest_small(r, entry.get('newest') == 'patch') for r in refs.values()}
            if found == {None}:
                return None
            # mehrere Abbilder (z. B. Wazuh) nur gemeinsam auf dieselbe Version
            if len(found) != 1:
                raise ValueError('Abbilder haben verschiedene Versionen')
            target = {e: split_image(r)[0] + next(iter(found)) for e, r in refs.items()}
            for ref in target.values():
                if not image_available(ref):
                    raise ValueError(f'{ref} nicht ladbar')
            return target
        except Exception as e:  # noqa: BLE001
            say(f"    {entry['label']}: getestete Version bleibt ({str(e)[:120]})")
            return None

    entries = list(catalog().values())
    with ThreadPoolExecutor(8) as pool:
        picks = list(pool.map(pick, entries))
    chosen = {}
    for entry, target in zip(entries, picks):
        for env, ref in (target or {}).items():
            env_set(env, ref)
            chosen[env] = {'image': ref, 'default': defaults[env]}
        if target:
            say(f"    {entry['label']}: {split_image(next(iter(target.values())))[1]} (neuer als getestet)")
    jsave(NEWEST, chosen)
    return 0


def align():
    """Von Hand gewählte Versionen, die die neue CMX-Version eingeholt hat, entfernen → getestete Vorgabe gilt"""
    defaults = compose_defaults()
    chosen = jload(NEWEST, {})
    removed = {}
    for key, entry in catalog().items():
        for i in entry['images']:
            cur = env_get(i['env'])
            default = defaults.get(i['env'])
            if not cur or not default:
                continue
            (r1, t1), (r2, t2) = split_image(cur), split_image(default)
            # frühere Vorgabe per Digest (z. B. MiroTalk vor dem Transkript, 19.12.2026): kein Vergleich möglich → ersetzen
            # ebenso ein bei der Neuinstallation gewählter Digest, sobald CMX eine andere Vorgabe mitbringt
            auto = chosen.get(i['env'], {})
            renewed = t1.startswith('@') and auto.get('image') == cur and auto.get('default') != default
            if cur in entry.get('superseded', []) or renewed:
                removed[i['env']] = cur
                env_set(i['env'], None)
                say(f"    {entry['label']}: frühere Vorgabe {t1 or cur} entfernt – getestete Vorgabe {t2} gilt")
                continue
            if r1 == r2 and not_newer(t1, t2):
                removed[i['env']] = cur
                env_set(i['env'], None)
                say(f"    {entry['label']}: gewählte Version {t1 or cur} entfernt – getestete Vorgabe {t2} gilt")
            elif r1 == r2:
                say(f"    {entry['label']}: bleibt auf der gewählten Version {t1} (neuer als getestet {t2})")
    jsave(ALIGNED, removed)
    return 0


def running_images(entry):
    """Dienst → Abbild des laufenden Containers (nur Dienste, die gerade laufen)"""
    out = {}
    for c in containers([i['service'] for i in entry['images']]):
        if (c.get('State') or '').lower() == 'running' and c.get('Service') and c.get('Image'):
            out[c['Service']] = c['Image']
    return out


def prepare():
    cfg = compose_config()
    prepared = []
    for key, entry in catalog().items():
        st = state_of(entry, cfg)
        if not st:
            continue
        now = running_images(entry)
        if not all(i['service'] in now for i in st['images']):
            continue  # angehalten oder noch nie gestartet: compose up startet ihn wie bisher
        change = [i for i in st['images'] if now[i['service']] != i['image']]
        if not change:
            continue
        old_tag = split_image(now[st['images'][0]['service']])[1]
        say(f"    {entry['label']}: {old_tag or '?'} → {st['tag']}")
        for img in dict.fromkeys(i['image'] for i in change):
            if not pull_image(img):
                say(f'    Abbild {img} nicht ladbar.')
                jsave(PREPARED, prepared)
                return 1
        stop_services(entry, cfg)
        d, meta = backup(entry, cfg, dict(st, tag=old_tag, images=[dict(i, image=now[i['service']]) for i in st['images']]))
        # einzeln zurücksetzen (Kachel „Letztes Update“): alte Abbilder fest wählen; ganzes CMX-Update zurück:
        # Werte wie vorher (die Betriebsdateien der alten Version bringen deren Vorgabe mit)
        aligned = jload(ALIGNED, {})
        meta['envBefore'] = {k: aligned.get(k, v) for k, v in meta['env'].items()}
        meta['env'] = {i['env']: now[i['service']] for i in st['images']}
        with open(os.path.join(d, 'meta.json'), 'w') as f:
            json.dump(meta, f, indent=1)
        at = now_iso()
        history_add(key, {'at': at, 'from': old_tag, 'to': st['tag'], 'backup': os.path.basename(d), 'state': 'running'})
        prepared.append({'key': key, 'at': at, 'backup': d})
        jsave(PREPARED, prepared)
        say(f'      gesichert: {d}')
        prestart(entry, cfg, old_tag=old_tag or '')
    jsave(PREPARED, prepared)
    return 0


def settle():
    cat = catalog()
    watch = jload(f'{UPD}/watch.json', {})
    for p in jload(PREPARED, []):
        entry = cat.get(p['key'])
        if not entry:
            continue
        h, _ = health(entry)
        if h == 'healthy':
            history_update(p['key'], p['at'], state='ok')
        else:
            watch[p['key']] = {'at': p['at'], 'until': datetime.fromtimestamp(time.time() + WATCH_SECONDS, timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'), 'backup': p['backup']}
            history_update(p['key'], p['at'], state='watching')
            say(f"    {entry['label']}: noch nicht gesund – Überwachung bis {watch[p['key']]['until']}")
    jsave(f'{UPD}/watch.json', watch)
    for f in (PREPARED, ALIGNED):
        if os.path.exists(f):
            os.remove(f)
    return 0


def unprepare():
    cat = catalog()
    rc = 0
    # entfernte Wahl wiederherstellen (die vorbereiteten Dienste setzt restore_from unten genauso)
    for env, val in jload(ALIGNED, {}).items():
        env_set(env, val)
    for p in jload(PREPARED, []):
        entry = cat.get(p['key'])
        if not entry or not os.path.isdir(p['backup']):
            continue
        try:
            restore_from(entry, compose_config(), p['backup'], env_key='envBefore', start=False)
            history_update(p['key'], p['at'], state='rolled_back')
        except Exception as e:  # noqa: BLE001
            say(f"    {entry['label']}: Daten nicht zurückgespielt ({e}) – Sicherung {p['backup']}")
            rc = 1
    for f in (PREPARED, ALIGNED):
        if os.path.exists(f):
            os.remove(f)
    return rc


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
        elif cmd in ('newest', 'align', 'prepare', 'settle', 'unprepare', 'prestart') and len(argv) == 2:
            rc = {'newest': newest, 'align': align, 'prepare': prepare, 'settle': settle, 'unprepare': unprepare, 'prestart': prestart_all}[cmd]()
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
