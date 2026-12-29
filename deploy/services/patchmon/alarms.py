"""Alarmregeln P1–P3 (packages/contracts/src/alert-rules.ts) – PatchMon-Zustand an den Alarm-Eingang von CMX.

Je Server drei Zustände, jeweils als kanonisches Ereignis (schema 1) mit firing/resolved:
  P1 Sicherheitsupdates seit mehr als SECURITY_DAYS Tagen offen  → Ticket „normal“, E-Mail
  P2 Neustart nötig                                             → Ticket „niedrig“, keine Benachrichtigung
  P3 Agent meldet sich seit mehr als STALE_HOURS Stunden nicht   → Ticket „hoch“, E-Mail
Ein Zustand wird nur bei einer Änderung gemeldet (state.json), „resolved“ schreibt „Entstört“ ins Ticket.
Die Feldnamen der PatchMon-API werden tolerant gelesen; fehlt ein Feld, wird diese Regel für den Host übersprungen.
"""
import datetime as dt
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.request

SECURITY_DAYS = 7
STALE_HOURS = 24
# direkt in PatchMon gestartete Updates: so weit zurück werden sie als Notiz an den Server gelegt
RUN_DAYS = 30
RUN_STATE = {'completed': 'succeeded', 'failed': 'failed', 'cancelled': 'cancelled', 'timed_out': 'unknown_result', 'agent_disconnected': 'unknown_result'}
UNPACK = re.compile(r'^Unpacking (\S+) \(([^)\s]+)\)(?: over \(([^)\s]+)\))?', re.M)

PM = 'http://patchmon:3000'
CMX = 'http://app:8080/api/v1/monitoring/patchmon'
HOST = os.environ['PATCHMON_HOST']
OWN = os.environ.get('OWN_API_ID', '')
STATE = '/state/patchmon-alarms.json'
NOW = dt.datetime.now(dt.timezone.utc)


def req(method, url, body=None, headers=None):
    h = {'Content-Type': 'application/json', **(headers or {})}
    if url.startswith(PM):
        h.update({'Host': HOST, 'Origin': f'https://{HOST}', 'X-Forwarded-Proto': 'https'})
    r = urllib.request.Request(url, method=method, data=None if body is None else json.dumps(body).encode(), headers=h)
    with urllib.request.urlopen(r, timeout=30) as res:
        raw = res.read()
        return json.loads(raw) if raw else None


def first(d, *keys):
    for k in keys:
        if isinstance(d, dict) and d.get(k) is not None:
            return d[k]
    return None


def when(v):
    if not v:
        return None
    try:
        return dt.datetime.fromisoformat(str(v).replace('Z', '+00:00'))
    except ValueError:
        return None


def hosts(token):
    auth = {'Authorization': f'Bearer {token}'}
    merged = {}
    for path in ('/api/v1/dashboard/hosts', '/api/v1/hosts/admin/list?all=true'):
        try:
            d = req('GET', PM + path, headers=auth)
        except urllib.error.HTTPError:
            continue
        items = d if isinstance(d, list) else first(d, 'data', 'hosts') or []
        for h in items:
            hid = str(first(h, 'id', 'api_id') or '')
            if hid:
                merged.setdefault(hid, {}).update({k: v for k, v in h.items() if v is not None})
    return list(merged.values())


def patch_runs(data, now):
    """Beendete Update-Läufe (GET /api/v1/patching/runs), älteste zuerst. Die ganze Ausgabe bleibt in PatchMon."""
    out = []
    for r in first(data, 'runs', 'data') or []:
        state = RUN_STATE.get(r.get('status'))
        end = when(first(r, 'completed_at', 'updated_at'))
        if not state or r.get('dry_run') or not r.get('started_at') or not end or now - end > dt.timedelta(days=RUN_DAYS):
            continue
        log = str(r.get('shell_output') or '')
        pkgs = [[n, old or '', new] for n, new, old in UNPACK.findall(log)]
        if not pkgs:
            names = first(r, 'packages_affected', 'package_names') or ([r['package_name']] if r.get('package_name') else [])
            pkgs = [[str(n), '', ''] for n in names]
        ok = state == 'succeeded'
        out.append({
            'id': str(r.get('id')), 'host_id': str(r.get('host_id')), 'state': state, 'user': str(r.get('triggered_by_username') or ''),
            'started_at': r['started_at'], 'finished_at': first(r, 'completed_at', 'updated_at'), 'packages': pkgs[:1000],
            'error': '' if ok else str(r.get('error_message') or '')[:1000], 'output': '' if ok else log[-4000:],
        })
    return sorted(out, key=lambda x: when(x['finished_at']))


def report_runs(token, key, state):
    """Jeden Lauf einmal melden. Ohne passenden Server in CMX One (stored=false) beim nächsten Mal wieder."""
    try:
        runs = patch_runs(req('GET', PM + '/api/v1/patching/runs?limit=200&sort_by=completed_at&sort_dir=desc', headers={'Authorization': f'Bearer {token}'}), NOW)
    except (urllib.error.URLError, ValueError) as e:
        print(f'✗ PatchMon: Update-Läufe nicht lesbar: {e}', file=sys.stderr)
        return
    known = state.get('_runs') or {}
    state['_runs'] = {r['id']: known[r['id']] for r in runs if r['id'] in known}
    for r in runs:
        if known.get(r['id']) == r['state']:
            continue
        try:
            if (req('POST', CMX, {'schema': 1, 'kind': 'patchmon-run', 'run': r}, {'Authorization': f'Bearer {key}'}) or {}).get('stored'):
                state['_runs'][r['id']] = r['state']
        except urllib.error.URLError as e:
            print(f'✗ CMX: Update-Lauf {r["id"]}: {e}', file=sys.stderr)


def main():
    pw = open('/run/pm_password').read().strip()
    key = open('/run/cmx_key').read().strip()
    login = req('POST', PM + '/api/v1/auth/login', {'username': 'cmx-dienst', 'password': pw})
    token = first(login, 'token', 'accessToken')
    if not token:
        print('✗ PatchMon: Anmeldung fehlgeschlagen', file=sys.stderr)
        return 1
    try:
        state = json.load(open(STATE))
    except (OSError, ValueError):
        state = {}
    seen_keys = set()
    sent = 0
    snapshot = []
    for h in hosts(token):
        hid = str(first(h, 'id', 'api_id'))
        name = str(first(h, 'friendly_name', 'friendlyName', 'hostname', 'name') or hid)
        st = state.setdefault(hid, {})
        conds = {}
        # P1 – Sicherheitsupdates überfällig
        sec = first(h, 'securityUpdatesCount', 'security_updates_count', 'securityUpdates', 'security_updates')
        if isinstance(sec, list):
            sec = len(sec)
        if isinstance(sec, (int, float)):
            if sec > 0:
                st.setdefault('security_since', NOW.isoformat())
            else:
                st.pop('security_since', None)
            since = when(st.get('security_since'))
            conds['P1'] = bool(since and NOW - since > dt.timedelta(days=SECURITY_DAYS))
            conds_txt_p1 = f'{int(sec)} Sicherheitsupdates offen seit {since:%d.%m.%Y}' if since else ''
        # P2 – Neustart nötig
        reboot = first(h, 'needs_reboot', 'needsReboot', 'reboot_required', 'rebootRequired')
        if isinstance(reboot, bool):
            conds['P2'] = reboot
        # P3 – Agent meldet sich nicht
        last = when(first(h, 'last_update', 'lastUpdate', 'last_seen', 'lastSeen', 'updated_at'))
        if last:
            conds['P3'] = NOW - last > dt.timedelta(hours=STALE_HOURS)
        upd = first(h, 'updatesCount', 'updates_count', 'outdatedPackagesCount', 'outdated_packages_count', 'updates')
        if isinstance(upd, list):
            upd = len(upd)
        os_name = ' '.join(str(x) for x in (first(h, 'os_type', 'osType'), first(h, 'os_version', 'osVersion')) if x)
        snapshot.append({
            'id': hid[:80], 'name': name[:120], 'os': os_name[:120],
            'updates': int(upd) if isinstance(upd, (int, float)) else None,
            'security': int(sec) if isinstance(sec, (int, float)) else None,
            'reboot': reboot if isinstance(reboot, bool) else None,
            'last_seen': last.isoformat() if last else None,
            'security_since': st.get('security_since'),
            'own': bool(OWN) and str(h.get('api_id')) == OWN,
        })
        if not conds:
            seen_keys.update(h.keys())
        for rule, firing in conds.items():
            if st.get(rule, False) == firing:
                continue
            spec = {
                'P1': ('Sicherheitsupdates überfällig', 'info', 'normal', ['email'], conds_txt_p1 if rule == 'P1' else ''),
                'P2': ('Neustart nötig', 'info', 'low', [], 'Neustart nach Updates erforderlich'),
                'P3': ('PatchMon-Agent meldet sich nicht', 'warning', 'high', ['email'], f'Letzte Meldung {last:%d.%m.%Y %H:%M} UTC' if last else ''),
            }[rule]
            title, sev, prio, channels, msg = spec
            ev = {
                'schema': 1,
                'event_id': 'patchmon:' + hashlib.sha256(f'{hid}:{rule}:{firing}:{NOW.isoformat()}'.encode()).hexdigest()[:32],
                'incident_key': f'{rule}:{hid}',
                'resource': name,
                'summary': f'{title} ({name})' if firing else f'{title} behoben ({name})',
                'message': msg,
                'state': 'firing' if firing else 'resolved',
                'occurred_at': int(NOW.timestamp()),
                'severity': sev,
                'priority': prio,
                'channels': channels,
            }
            try:
                req('POST', CMX, ev, {'Authorization': f'Bearer {key}'})
                st[rule] = firing
                sent += 1
            except urllib.error.URLError as e:
                print(f'✗ CMX: {rule} {name}: {e}', file=sys.stderr)
    # Bereich Monitoring: aktueller Stand aller Hosts für die CMX-eigene Detailansicht
    try:
        req('POST', CMX, {'schema': 1, 'kind': 'patchmon-hosts', 'hosts': snapshot[:500]}, {'Authorization': f'Bearer {key}'})
    except urllib.error.URLError as e:
        print(f'✗ CMX: Host-Übersicht: {e}', file=sys.stderr)
    report_runs(token, key, state)
    tmp = STATE + '.neu'
    with open(tmp, 'w') as f:
        json.dump(state, f)
    os.replace(tmp, STATE)
    if seen_keys:
        print('PatchMon: keine bekannten Felder bei einigen Hosts, vorhandene Felder: ' + ', '.join(sorted(seen_keys)), file=sys.stderr)
    print(f'✓ PatchMon-Alarme: {sent} Änderungen gemeldet')
    return 0


if __name__ == '__main__':
    sys.exit(main())
