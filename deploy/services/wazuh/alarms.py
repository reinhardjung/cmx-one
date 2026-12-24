"""Alarmregeln W1–W5 (packages/contracts/src/alert-rules.ts) – Wazuh 5 an den Alarm-Eingang von CMX.

Wazuh 5 hat keine Integrationen mehr (wazuh-integratord entfällt), darum holt dieses Skript die Meldungen jede Minute
selbst ab, nur lesend (Indexer-Benutzer cmx-reader, API-Benutzer cmx-reader mit agents_readonly), und meldet sie als
kanonische Ereignisse (schema 1):
  W1 Meldung (finding) der Stufe „critical“                          → kritisch, Ticket dringend, E-Mail und SMS
  W2 Dateiüberwachung: /etc/ssh/, /etc/sudoers, /etc/passwd, /etc/shadow geändert, angelegt oder gelöscht → kritisch
  W3 Meldung der Stufe „high“ und neuer Benutzer auf einem Server     → Warnung, Ticket hoch, E-Mail
  W4 Agent seit mehr als 10 Minuten ohne Verbindung                    → Warnung, je Server ein Vorfall
  W5 neue Schwachstelle „Critical“ oder „High“                         → Warnung, je Server und Tag ein Vorfall
Beim ersten Lauf (und für neue Server bei den Benutzern) wird nur der Stand gemerkt, nichts gemeldet.
"""
import base64
import datetime as dt
import json
import os
import re
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request

IDX = 'https://wazuh.indexer:9200'
API = 'https://wazuh.manager:55000'
CMX = 'http://app:8080/api/v1/monitoring/wazuh'
STATE = '/state/wazuh-alarms.json'
CRITICAL_FILES = ('/etc/ssh/', '/etc/sudoers', '/etc/passwd', '/etc/shadow')
# SSH-Ergänzung der Grundhärtung (hosting/cmx-haertung): Nur mit genau diesem Inhalt kein Alarm, jede Abweichung schon
HAERTUNG = ('/etc/ssh/sshd_config.d/20-cmx-haertung.conf', '8af7297a156b543bbf9e3e8272e2aa641087d6861c1cd77cd6951ab839b66577')
DISCONNECTED_MIN = 10
PAGE = 500
NOW = dt.datetime.now(dt.timezone.utc)
CTX = None  # in main() gesetzt (CA aus /run/root-ca.pem)


def http(method, url, body=None, headers=None):
    data = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
    r = urllib.request.Request(url, method=method, data=data, headers={'Content-Type': 'application/json', **(headers or {})})
    with urllib.request.urlopen(r, timeout=30, context=None if url.startswith('http:') else CTX) as res:
        raw = res.read()
        return json.loads(raw) if raw else None


def basic(user, pw):
    return {'Authorization': 'Basic ' + base64.b64encode(f'{user}:{pw}'.encode()).decode()}


def search(auth, index, query, sort_field='@timestamp'):
    """Alle Treffer seit dem Prüfpunkt, aufsteigend, seitenweise (search_after)."""
    out, after = [], None
    while True:
        body = {'size': PAGE, 'query': query, 'sort': [{sort_field: 'asc'}, {'_id': 'asc'}]}
        if after:
            body['search_after'] = after
        try:
            d = http('POST', f'{IDX}/{index}/_search?ignore_unavailable=true&allow_no_indices=true', body, auth)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return out
            raise
        hits = d.get('hits', {}).get('hits', [])
        out += hits
        if len(hits) < PAGE:
            return out
        after = hits[-1]['sort']


def get(d, path, default=None):
    for k in path.split('.'):
        if not isinstance(d, dict) or k not in d:
            return default
        d = d[k]
    return d


def text(v, n):
    return ' '.join(str(v or '').split())[:n]


def doc(family, h):
    """Pfad, der genau dieses Dokument im Wazuh-Dashboard zeigt; site.caddy leitet nach der Anmeldung dorthin weiter.
    Das Dashboard legt seine Index-Muster mit dem Namen als ID an („<Familie>*“, wazuh-dashboard-plugins 5.0.0)."""
    idx, eid = str(h.get('_index', '')), str(h.get('_id', ''))
    ok = re.fullmatch(r'[A-Za-z0-9._-]{1,200}', idx) and re.fullmatch(r'[A-Za-z0-9._:-]{1,300}', eid)
    return f'/cmx/ereignis/{family}/{idx}/{eid}' if ok else ''


def event(eid, key, resource, summary, message, severity, at, link=''):
    return {'schema': 1, 'event_id': eid[:200], 'incident_key': key[:200], 'resource': resource[:200], 'summary': summary[:200],
            'message': message[:5000], 'state': 'firing', 'severity': severity, 'occurred_at': int(at.timestamp()), 'link': link}


def when(v):
    """ISO-Zeit aus Wazuh (bis Nanosekunden, Z) oder aus dem Zustand; unlesbar = jetzt."""
    m = re.match(r'(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(\.\d+)?(Z|[+-]\d\d:?\d\d)?$', str(v or '').strip())
    if not m:
        return NOW
    frac = (m.group(2) or '.0')[:7].ljust(7, '0')
    tz = m.group(3) or 'Z'
    return dt.datetime.fromisoformat(m.group(1) + frac + ('+00:00' if tz == 'Z' else tz))


def main():
    global CTX
    CTX = ssl.create_default_context(cafile='/run/root-ca.pem')
    reader = basic('cmx-reader', open('/run/idx_password').read().strip())
    key = open('/run/cmx_key').read().strip()
    try:
        state = json.load(open(STATE))
    except (OSError, ValueError):
        state = {}
    first_run = 'since' not in state
    since = state.get('since') or NOW.isoformat()
    events = []
    newest = when(since)

    # 5 Minuten Überlappung: Meldungen werden teils mit Verzögerung indexiert; doppelte Ereignis-IDs verwirft CMX
    overlap = (when(since) - dt.timedelta(minutes=5)).isoformat()

    def rng(field='@timestamp'):
        return {'range': {field: {'gt': overlap}}}

    # W1/W3 – Meldungen (findings) critical/high
    for h in [] if first_run else search(reader, 'wazuh-findings-v5-*', {'bool': {'filter': [rng(), {'terms': {'wazuh.rule.level': ['critical', 'high']}}]}}):
        s = h['_source']
        level = get(s, 'wazuh.rule.level')
        agent = text(get(s, 'wazuh.agent.name'), 150) or 'unbekannt'
        rid = text(get(s, 'wazuh.rule.id'), 80) or 'ohne-id'
        title = text(get(s, 'wazuh.rule.title'), 180) or 'Wazuh-Meldung'
        events.append(event(f"wazuh:{h['_id']}", f'rule:{rid}:{agent}', agent, f'{title} ({agent})',
                            f"{text(s.get('message') or get(s, 'event.original'), 4000)}\n\nWazuh-Regel {rid}, Stufe {level}".strip(),
                            'critical' if level == 'critical' else 'warning', when(s.get('@timestamp')), doc('wazuh-findings-v5', h)))
        newest = max(newest, when(s.get('@timestamp')))
    # W2 – sicherheitskritische Dateien (Dateiüberwachung)
    files = {'bool': {'filter': [rng(), {'term': {'event.dataset': 'wazuh.fim'}}],
                      'should': [{'prefix': {'file.path': p}} for p in CRITICAL_FILES], 'minimum_should_match': 1}}
    for h in [] if first_run else search(reader, 'wazuh-events-v5-*', files):
        s = h['_source']
        agent = text(get(s, 'wazuh.agent.name'), 150) or 'unbekannt'
        path = text(get(s, 'file.path'), 300)
        if (path, get(s, 'file.hash.sha256')) == HAERTUNG and get(s, 'event.action') in ('added', 'modified'):
            continue
        action = {'added': 'angelegt', 'modified': 'geändert', 'deleted': 'gelöscht'}.get(get(s, 'event.action'), text(get(s, 'event.action'), 30))
        events.append(event(f"wazuh:{h['_id']}", f'rule:cmx-critical-file:{agent}', agent, f'CMX: Änderung an sicherheitskritischer Datei ({agent})',
                            f"{path} {action}\n\n{text(get(s, 'event.reason'), 3000)}".strip(), 'critical', when(s.get('@timestamp')), doc('wazuh-events-v5', h)))
        newest = max(newest, when(s.get('@timestamp')))
    # W5 – neue kritische/hohe Schwachstellen
    vq = {'bool': {'filter': [rng('state.modified_at'), {'terms': {'vulnerability.severity': ['Critical', 'High', 'critical', 'high']}}]}}
    for h in [] if first_run else search(reader, 'wazuh-states-vulnerabilities-*', vq, 'state.modified_at'):
        s = h['_source']
        if (get(s, 'state.document_version') or 1) > 1:
            continue  # bekannte Schwachstelle, nur aktualisiert
        agent = text(get(s, 'wazuh.agent.name'), 150) or 'unbekannt'
        day = NOW.strftime('%Y-%m-%d')
        events.append(event(f"wazuh:{h['_id']}:{get(s, 'state.modified_at')}", f'vuln:{agent}:{day}', agent, f'Schwachstellen auf {agent}',
                            f"{text(get(s, 'vulnerability.id'), 40)} ({text(get(s, 'vulnerability.severity'), 20)}) in {text(get(s, 'package.name'), 100)} "
                            f"{text(get(s, 'package.version'), 60)}", 'warning', when(get(s, 'state.modified_at')), doc('wazuh-states-vulnerabilities', h)))
        newest = max(newest, when(get(s, 'state.modified_at')))
    # W3 – neue Benutzer (Inventar); je Server zuerst nur den Stand merken
    known = state.setdefault('users', {})
    current = {}
    for h in search(reader, 'wazuh-states-inventory-users-*', {'match_all': {}}, 'state.modified_at'):
        s = h['_source']
        agent = text(get(s, 'wazuh.agent.name'), 150)
        name = text(get(s, 'user.name'), 100)
        if agent and name:
            current.setdefault(agent, {})[name] = doc('wazuh-states-inventory-users', h)
    for agent, names in current.items():
        if agent in known:
            for n in sorted(set(names) - set(known[agent])):
                events.append(event(f'wazuh:user:{agent}:{n}', f'rule:cmx-new-user:{agent}', agent, f'CMX: Neuer Benutzer auf dem Server ({agent})',
                                    f'Neuer Benutzer: {n}', 'warning', NOW, names[n]))
        known[agent] = sorted(set(known.get(agent, [])) | set(names))
    # W4 – Agent ohne Verbindung (Wazuh-API)
    down = state.setdefault('down', {})
    try:
        login = urllib.request.Request(f'{API}/security/user/authenticate?raw=true', method='POST',
                                       headers=basic('cmx-reader', open('/run/api_password').read().strip()))
        with urllib.request.urlopen(login, timeout=30, context=CTX) as res:
            tok = res.read().decode().strip()
        agents = http('GET', f'{API}/agents?select=id,name,status,lastKeepAlive&limit=500', None, {'Authorization': f'Bearer {tok}'})
        for a in get(agents, 'data.affected_items', []) or []:
            name = text(a.get('name'), 150)
            if not name or a.get('status') == 'never_connected':
                continue
            last = when(a.get('lastKeepAlive')) if a.get('lastKeepAlive') else None
            gone = a.get('status') == 'disconnected' or (last is not None and NOW - last > dt.timedelta(minutes=DISCONNECTED_MIN))
            if gone and not down.get(name):
                down[name] = NOW.isoformat()
                if not first_run:
                    events.append(event(f'wazuh:agent:{name}:{down[name]}', f'agent:{name}', name, f'CMX: Server meldet sich nicht ({name})',
                                        f'Wazuh-Agent ohne Verbindung seit {last:%d.%m.%Y %H:%M} UTC' if last else 'Wazuh-Agent ohne Verbindung', 'warning', NOW,
                                        f"/cmx/agent/{a.get('id', '')}"))
            elif not gone:
                down.pop(name, None)
    except (urllib.error.URLError, OSError, ValueError) as e:
        print(f'✗ Wazuh-API nicht lesbar: {e}', file=sys.stderr)

    sent = 0
    for ev in events:
        try:
            http('POST', CMX, ev, {'Authorization': f'Bearer {key}'})
            sent += 1
        except urllib.error.HTTPError as e:
            if e.code >= 500:
                print(f'✗ CMX-Fehler {e.code}, später erneut', file=sys.stderr)
                return 1  # Prüfpunkt nicht weiterschieben
            print(f'✗ CMX lehnt ab: {e.code}', file=sys.stderr)
        except (urllib.error.URLError, OSError) as e:
            print(f'✗ CMX nicht erreichbar: {e}', file=sys.stderr)
            return 1
    state['since'] = min(max(newest, NOW - dt.timedelta(minutes=2)), NOW).isoformat()
    with open(STATE + '.tmp', 'w') as f:
        json.dump(state, f)
    os.replace(STATE + '.tmp', STATE)
    if sent:
        print(f'✓ Wazuh: {sent} Meldungen an CMX')
    return 0


if __name__ == '__main__':
    sys.exit(main())
