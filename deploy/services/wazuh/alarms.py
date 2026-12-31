"""Alarmregeln W1–W5 und W7 (packages/contracts/src/alert-rules.ts) – Wazuh 5 an den Alarm-Eingang von CMX.

Wazuh 5 hat keine Integrationen mehr (wazuh-integratord entfällt), darum holt dieses Skript die Meldungen jede Minute
selbst ab, nur lesend (Indexer-Benutzer cmx-reader, API-Benutzer cmx-reader mit agents_readonly), und meldet sie als
kanonische Ereignisse (schema 1):
  W1 Meldung (finding) der Stufe „critical“                          → kritisch, Ticket dringend, E-Mail und SMS
  W2 Dateiüberwachung: /etc/ssh/, /etc/sudoers, /etc/passwd, /etc/shadow geändert, angelegt oder gelöscht → kritisch
  W3 Meldung der Stufe „high“ und neuer Benutzer auf einem Server     → Warnung, Ticket hoch, E-Mail
  W4 Agent seit mehr als 10 Minuten ohne Verbindung                    → Warnung, je Server ein Vorfall
  W5 Sicherheitslücken der Stufe „Critical“ oder „High“               → Warnung, ein Ticket je Server mit allen Lücken
  W7 neue Sicherheitslücke „Critical“ (im Ticket von W5)            → kritisch, E-Mail und SMS, je Lücke einmal
Linux-PCs von Kunden (Regel 189) melden sparsamer: je PC höchstens ein kritisches und ein normales Ticket, dem Kunden
zugeordnet; kein W4 (ein ausgeschalteter PC ist normal), W2 nur für SSH und sudo, W5 als ein Ticket je Kunde und nur für
Lücken, deren Update seit sieben Tagen fehlt. Welche Agenten PCs sind, sagt CMX.
Texte nach Regel 163: was ist los, was tun, Einzelheiten; die Rohdaten gehen getrennt mit (raw).
Beim ersten Lauf (und für neue Server bei den Benutzern) wird nur der Stand gemerkt, nichts gemeldet. Ausnahme W5: Dort
zählt der Bestand, und gemeldet wird, sobald er sich zwischen zwei Abfragen nicht mehr ändert.
"""
import base64
import datetime as dt
import hashlib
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
VULN_MIN = 10  # Abstand der Abfragen des Bestands an Sicherheitslücken
RAW_MAX = 60000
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


def search(auth, index, query, sort_field='@timestamp', fields=None, strict=False):
    """Alle Treffer seit dem Prüfpunkt, aufsteigend, seitenweise (search_after). strict: Fehlt der Index oder ist die
    Antwort unvollständig, ist das ein Fehler und kein leeres Ergebnis."""
    out, after = [], None
    while True:
        body = {'size': PAGE, 'query': query, 'sort': [{sort_field: 'asc'}, {'_id': 'asc'}]}
        if fields:
            body['_source'] = fields
        if after:
            body['search_after'] = after
        try:
            d = http('POST', f"{IDX}/{index}/_search?{'allow_no_indices=false' if strict else 'ignore_unavailable=true&allow_no_indices=true'}", body, auth)
        except urllib.error.HTTPError as e:
            if e.code == 404 and not strict:
                return out
            raise
        if strict and (d.get('timed_out') or get(d, '_shards.failed', 0)):
            raise ValueError('Antwort des Indexers unvollständig')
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


def event(eid, key, resource, summary, severity, at, what, todo, details=(), raw=None, link='', **more):
    # message: für eine CMX-Version ohne den Aufbau nach Regel 163 (kurz während eines Updates)
    return {'schema': 1, 'event_id': eid[:200], 'incident_key': key[:200], 'resource': resource[:200], 'summary': summary[:200],
            'message': f'{what}\n\n{todo}'[:5000], 'what': what, 'todo': todo, 'details': [d for d in details if d],
            'raw': raw if isinstance(raw, str) else json.dumps(raw, ensure_ascii=False, indent=2)[:RAW_MAX] if raw else '',
            'state': 'firing', 'severity': severity, 'occurred_at': int(at.timestamp()), 'link': link, **more}


# Wazuh-Meldungen (W1, W3) in einfachen Worten: erstes passendes Muster im englischen Titel gewinnt, sonst PLAIN_OTHER.
CHECK_YOU = 'Prüfe, ob du oder jemand aus deinem Team das war. Wenn ja, kannst du das Ticket schliessen. '
PLAIN = (
    (r'success\w*\b.*\b(after|following)\b.*(fail|brute)|(fail|brute).*(followed by|then).*success', 'Anmeldung nach vielen Fehlversuchen',
     'Auf dem Server «{s}» hat sich jemand nach vielen falschen Versuchen erfolgreich angemeldet.',
     CHECK_YOU + 'Wenn nicht, hat vermutlich jemand das Kennwort erraten: Ändere sofort die Zugangsdaten und prüfe, was seither auf dem Server geändert wurde.'),
    (r'rootkit|malware|trojan|virus|backdoor|web ?shell|crypto ?min|ransom', 'Verdacht auf Schadsoftware',
     'Auf dem Server «{s}» wurde etwas gefunden, das Schadsoftware sein könnte.',
     'Prüfe den Fund sofort. Bestätigt er sich, trenne den Server vom Netz und stelle ihn aus einer Sicherung wieder her.'),
    (r'brute|multiple (failed|authentication|login)|(many|repeated|excessive).*(fail|login|authentication)|password (guess|spray)', 'Jemand probiert Kennwörter aus',
     'Jemand hat auf dem Server «{s}» in kurzer Zeit viele falsche Anmeldungen versucht. Eine gelungene Anmeldung ist damit nicht gemeldet.',
     'Prüfe beim Server in CMX One in der Kachel «Sicherheit», ob CrowdSec und die Firewall laufen. Laufen sie, musst du nichts weiter tun.'),
    (r'sql injection|\bxss\b|cross.site|path traversal|directory traversal|shellshock|log4|web attack|command injection|remote code', 'Angriff auf eine Website',
     'Jemand hat versucht, eine Website oder einen Dienst auf dem Server «{s}» anzugreifen. Ob der Versuch gelungen ist, sagt die Meldung nicht.',
     'Prüfe, ob die betroffene Website normal läuft und auf dem neusten Stand ist.'),
    (r'(user|account)\b.*\b(add|creat)|(add|creat|new)\w*\b.*\b(user|account)\b', 'Neuer Benutzer',
     'Auf dem Server «{s}» wurde ein Benutzer angelegt.', CHECK_YOU + 'Wenn nicht, sperre den Benutzer und ändere die Zugangsdaten des Servers.'),
    (r'(log|audit|history)\w*\b.*\b(clear|delet|remov|tamper)|(clear|delet|tamper)\w*\b.*\blogs?\b', 'Protokolle gelöscht',
     'Auf dem Server «{s}» wurden Protokolle gelöscht oder verändert.', CHECK_YOU + 'Wenn nicht, will vielleicht jemand Spuren verwischen: Prüfe, wer zuletzt angemeldet war.'),
    (r'sudo|privilege|\broot\b|escalat', 'Administratorrechte benutzt',
     'Auf dem Server «{s}» hat jemand auf auffällige Weise Administratorrechte benutzt oder es versucht.', CHECK_YOU + 'Wenn nicht, ändere die Zugangsdaten und prüfe, wer zuletzt angemeldet war.'),
)
PLAIN_OTHER = ('Auffälliges Ereignis', 'Wazuh hat auf dem Server «{s}» etwas Auffälliges gemeldet, eingestuft als «{l}».',
               'Schau dir die Einzelheiten an. ' + CHECK_YOU + 'Wenn du unsicher bist, öffne die Meldung in Wazuh.')
LEVEL = {'critical': 'kritisch', 'high': 'hoch'}


def finding(h):
    """W1/W3: eine Meldung der Stufe critical oder high"""
    s = h['_source']
    level = get(s, 'wazuh.rule.level')
    agent = text(get(s, 'wazuh.agent.name'), 150) or 'unbekannt'
    rid = text(get(s, 'wazuh.rule.id'), 80) or 'ohne-id'
    title = text(get(s, 'wazuh.rule.title'), 180) or 'Wazuh-Meldung'
    short, what, todo = next((p[1:] for p in PLAIN if re.search(p[0], title, re.I)), PLAIN_OTHER)
    user = get(s, 'user.name') or get(s, 'user.target.name')
    details = [f'Meldung von Wazuh: {title}', f'Stufe: {LEVEL.get(level, level)}'] + [
        f'{label}: {text(v, 300)}' for label, v in (('Adresse des Absenders', get(s, 'source.ip')), ('Benutzer', user), ('Datei', get(s, 'file.path')), ('Programm', get(s, 'process.name'))) if v]
    return event(f"wazuh:{h['_id']}", f'rule:{rid}:{agent}', agent, f'{short} ({agent})',
                 'critical' if level == 'critical' else 'warning', when(s.get('@timestamp')),
                 what.format(s=agent, l=LEVEL.get(level, level)), todo, details, s, doc('wazuh-findings-v5', h))


FILE_MEANING = (('/etc/ssh/', 'Sie regelt, wer sich am Server anmelden darf.'), ('/etc/sudoers', 'Sie legt fest, wer Administratorrechte hat.'),
                ('/etc/passwd', 'Darin stehen die Benutzer des Servers.'), ('/etc/shadow', 'Darin stehen die verschlüsselten Kennwörter der Benutzer.'))


def critical_file(h):
    """W2: sicherheitskritische Datei geändert"""
    s = h['_source']
    agent = text(get(s, 'wazuh.agent.name'), 150) or 'unbekannt'
    path = text(get(s, 'file.path'), 300)
    action = {'added': 'angelegt', 'modified': 'geändert', 'deleted': 'gelöscht'}.get(get(s, 'event.action'), 'verändert')
    return event(f"wazuh:{h['_id']}", f'rule:cmx-critical-file:{agent}', agent, f'Wichtige Datei {action} ({agent})', 'critical', when(s.get('@timestamp')),
                 f"Auf dem Server «{agent}» wurde die Datei {path} {action}. {next((m for p, m in FILE_MEANING if path.startswith(p)), '')}".strip(),
                 'Hast du gerade etwas am Server eingerichtet oder ein Update installiert? Dann ist das normal, und du kannst das Ticket schliessen. '
                 'Wenn nicht, prüfe sofort, wer zuletzt angemeldet war.',
                 [f'Datei: {path}'], s, doc('wazuh-events-v5', h))


PC_NAME = re.compile(r'pc-inv-\d')
PC_FILES = ('/etc/ssh/', '/etc/sudoers')
PC_DAYS = 7  # so lange darf ein vorhandenes Update auf einem PC fehlen, bis es ein Ticket gibt
PC_TODO = 'Frag den Kunden, ob das von ihm kommt. Wenn ja, kannst du das Ticket schliessen. Wenn nicht, trenne den PC in CMX One mit «Gerät trennen» vom Netz und prüfe ihn.'


def for_pc(ev, pcs):
    """Meldung zu einem PC: ein Ticket je PC und Schwere statt je Regel. None = PC, den CMX nicht (mehr) überwacht"""
    agent = ev['resource']
    pc = pcs.get(agent)
    if not pc:
        return None if PC_NAME.match(agent) else ev
    label = text(pc.get('label'), 120) or agent
    guess = 'Kennwörter' in ev['summary']
    todo = 'Von welcher Adresse die Versuche kommen, steht unten. Nach vielen Versuchen sperrt CMX One sie am PC von selbst für eine Stunde. Du musst nichts weiter tun.' if guess else PC_TODO
    what = ev['what'].replace(f'dem Server «{agent}»', f'dem PC «{label}»')
    return {**ev, 'incident_key': f"pc:{agent}:{'critical' if ev['severity'] == 'critical' else 'warning'}", 'summary': ev['summary'].replace(f'({agent})', f'({label})')[:200],
            'what': what, 'todo': todo, 'message': f'{what}\n\n{todo}'[:5000], 'item_id': pc.get('item'), 'contact_id': pc.get('contact')}


def pc_updates(state, by_agent, pcs):
    """W5 für PCs: je Kunde ein Ticket mit allen PCs, auf denen ein vorhandenes Update seit PC_DAYS Tagen fehlt"""
    at = NOW.isoformat()
    seen, sent = state.setdefault('seen', {}), state.setdefault('sent', {})
    for agent in [a for a in seen if a not in pcs]:
        del seen[agent]
    late = {}
    for agent, pc in sorted(pcs.items()):
        cves = summarize(by_agent.get(agent, []))
        mine = seen.setdefault(agent, {})
        for c, v in cves.items():
            if v['fix'] == 'ja':
                mine[c] = {'first': mine.get(c, {}).get('first', at), 'last': at, 'crit': v['crit'], 'pkgs': sorted(program(p) for p in v['pkgs'])}
        # während einer Prüfung fehlen Einträge kurz, darum gilt eine Lücke erst nach einer Stunde als behoben
        for c in [c for c in mine if NOW - when(mine[c]['last']) > dt.timedelta(hours=1)]:
            del mine[c]
        old = [v for v in mine.values() if NOW - when(v['first']) >= dt.timedelta(days=PC_DAYS)]
        if old:
            late.setdefault(pc.get('contact') or '', {})[agent] = old
    out = []
    for customer in sorted(set(late) | set(sent)):
        now, last = late.get(customer, {}), sent.get(customer)
        fp = json.dumps([[a, len(v), sum(x['crit'] for x in v)] for a, v in sorted(now.items())])
        if last and (last['fp'] == fp or last['day'] == at[:10]):
            continue
        base = {'event_id': f"wazuh:pc-vulns:{hashlib.sha256(json.dumps([customer, fp, last]).encode()).hexdigest()[:40]}", 'incident_key': f"pc-vulns:{customer or 'ohne-kunde'}", 'contact_id': customer or None}
        if not now:
            out.append({**event('', '', 'Linux-PCs', 'Keine fehlenden Sicherheitsupdates mehr', 'info', NOW, '', ''), **base, 'message': 'Auf den PCs dieses Kunden fehlt kein Sicherheitsupdate mehr.', 'state': 'resolved', 'channels': ['email'], 'close_ticket': True})
            del sent[customer]
            continue
        details = []
        for a, v in sorted(now.items()):
            crit = sum(x['crit'] for x in v)
            details.append(f"{text(pcs[a].get('label'), 120) or a}: {number(len(v))}{f', {crit} davon kritisch' if crit else ''} ({listing(sorted({p for x in v for p in x['pkgs']}), 5)})")
        new = [text(pcs[a].get('label'), 120) or a for a in sorted(now) if last and a not in last['agents']]
        n = number(len(now), 'PC', 'PCs')
        out.append({**event('', '', 'Linux-PCs', f'Fehlende Sicherheitsupdates auf {n}', 'warning', NOW,
                            f"Auf {n} dieses Kunden {'fehlt' if len(now) == 1 else 'fehlen'} seit mehr als {PC_DAYS} Tagen Sicherheitsupdates, die es schon gibt.",
                            'Installiere die Updates auf den PCs und starte sie neu. Das Ticket schliesst sich von selbst, sobald alles aktuell ist.',
                            details[:38] + ([f'{len(details) - 38} weitere PCs: siehe Wazuh'] if len(details) > 38 else []),
                            replace=True, news=f"Neu dazugekommen: {listing(new, 5)}." if new else '', notify_again=bool(new), channels=['email']), **base})
        sent[customer] = {'fp': fp, 'day': at[:10], 'agents': sorted(now)}
    return out


def program(pkg):
    """Paketname → verständlicher Name"""
    return 'Linux-Kern' if re.match(r'(linux-(image|headers|modules|tools|libc|cloud|base|generic|virtual|source)|kernel)\b', pkg) else pkg or 'unbekanntes Programm'


def fix_state(condition):
    """Gibt es ein Update? „Package less than X“ = ab X behoben; „no fixed version“ bzw. „default status“ = noch keines"""
    c = str(condition or '').lower()
    if 'less than' in c and 'or equal' not in c:
        return 'ja'
    return 'nein' if 'no fix' in c or 'default status' in c else 'unklar'


def number(n, one='Sicherheitslücke', many='Sicherheitslücken'):
    return f'1 {one}' if n == 1 else f'{n} {many}'


def listing(names, n=3):
    rest = len(names) - n
    if rest > 1:
        return f"{', '.join(names[:n])} und {rest} weitere"
    return names[0] if len(names) == 1 else f"{', '.join(names[:-1])} und {names[-1]}"


def summarize(hits):
    """Einträge eines Servers → je CVE: kritisch?, Update?, betroffene Pakete"""
    cves = {}
    for h in hits:
        s = h['_source']
        c = cves.setdefault(text(get(s, 'vulnerability.id'), 40) or 'ohne Nummer', {'crit': False, 'fix': 'nein', 'pkgs': set()})
        c['crit'] |= str(get(s, 'vulnerability.severity')).lower() == 'critical'
        f = fix_state(get(s, 'vulnerability.scanner.condition'))
        c['fix'] = 'ja' if 'ja' in (f, c['fix']) else 'unklar' if 'unklar' in (f, c['fix']) else 'nein'
        c['pkgs'].add(text(get(s, 'package.name'), 100))
    return cves


def vulnerabilities(agent, hits, last, at):
    """W5: ein Ereignis mit dem ganzen Bestand eines Servers. last = zuletzt gemeldeter Stand ({} = noch nie)"""
    # ID und Zeit hängen am gemeldeten Stand: Ein wiederholter Lauf meldet dasselbe Ereignis nicht doppelt
    base = {'event_id': f"wazuh:vulns:{hashlib.sha256(json.dumps([agent, last.get('at'), last.get('fp'), fingerprint(hits)]).encode()).hexdigest()[:40]}", 'incident_key': f'vulns:{agent}'}
    cves = summarize(hits)
    now = {c: v['fix'] for c, v in sorted(cves.items())}
    # SMS genau einmal je kritischer Lücke: gemerkt bleibt jede, die schon gemeldet wurde, auch wenn sie zwischendurch weg war
    known = last.get('crit') or []
    urgent = [c for c in sorted(cves) if cves[c]['crit'] and c not in known]
    state = {'at': at, 'fp': fingerprint(hits), 'cves': now, 'mailed': last.get('mailed'), 'crit': known + urgent}
    if not cves:
        ev = event('', '', agent, f'Keine Sicherheitslücken mehr ({agent})', 'info', when(at), '', '')
        text_ = f'Auf dem Server «{agent}» ist keine kritische oder hohe Sicherheitslücke mehr bekannt.'
        return {**ev, **base, 'message': text_, 'state': 'resolved', 'channels': ['email'], 'close_ticket': True}, {**state, 'mailed': None}
    pkgs = {}
    for c, v in cves.items():
        for p in v['pkgs']:
            pkgs.setdefault(p, []).append(c)
    # zuerst, was sich beheben lässt, dann kritisch, dann die meisten Lücken
    order = sorted(pkgs, key=lambda p: (not any(cves[c]['fix'] == 'ja' for c in pkgs[p]), not any(cves[c]['crit'] for c in pkgs[p]), -len(pkgs[p]), p))
    programs = list(dict.fromkeys(program(p) for p in order))
    n, crit = len(cves), sum(v['crit'] for v in cves.values())
    count = {k: sum(v['fix'] == k for v in cves.values()) for k in ('ja', 'nein', 'unklar')}
    where = 'im Linux-Kern' if programs == ['Linux-Kern'] else f'in «{programs[0]}»' if len(programs) == 1 else ''
    if n == 1:
        what = f"Auf dem Server «{agent}» ist eine Sicherheitslücke {where or 'in ' + listing(programs)} bekannt, eingestuft als «{'kritisch' if crit else 'hoch'}»."
    else:
        level = f"alle als «{'kritisch' if crit else 'hoch'}» eingestuft" if crit in (0, n) else f'{crit} davon als «kritisch» eingestuft, die übrigen als «hoch»'
        what = f"Auf dem Server «{agent}» sind {number(n)} {where or 'in ' + number(len(programs), 'Programm', 'Programmen')} bekannt, {level}." + ('' if where else f' Betroffen: {listing(programs)}.')
    update = 'Installiere die offenen Updates und starte den Server danach neu.'
    if count['nein'] == n:
        todo = 'Es gibt noch kein Update dafür, du musst im Moment nichts tun.'
    elif count['ja'] == n:
        todo = update
    else:
        todo = ' '.join(x for x in (
            f"Für {number(count['ja'])} gibt es ein Update." if count['ja'] else '',
            f"Bei {number(count['unklar'])} ist nicht bekannt, ob es ein Update gibt." if count['unklar'] else '',
            update,
            f"Für {number(count['nein'], 'weitere Lücke', 'weitere Lücken')} gibt es noch kein Update, dort musst du im Moment nichts tun." if count['nein'] else '') if x)
    todo += ' Das Ticket schliesst sich von selbst, sobald alle Lücken behoben sind.'
    details = []
    for p in order[:20]:
        cs = sorted(pkgs[p], key=lambda c: (not cves[c]['crit'], cves[c]['fix'] != 'ja', c))
        fixes = {cves[c]['fix'] for c in cs}
        hint = 'Update vorhanden' if fixes == {'ja'} else 'noch kein Update' if fixes == {'nein'} else 'teilweise Update vorhanden' if 'ja' in fixes else 'Update unklar'
        details.append(f"{p or 'unbekanntes Paket'}: {listing(cs, 5)} ({hint})")
    if len(order) > 20:
        details.append(f"{number(len(order) - 20, 'weiteres Paket', 'weitere Pakete')}: siehe Wazuh")
    raw, size = [], 0
    for h in sorted(hits, key=lambda h: (str(get(h['_source'], 'vulnerability.severity')).lower() != 'critical', str(get(h['_source'], 'vulnerability.id')))):
        line = json.dumps(h['_source'], ensure_ascii=False)
        size += len(line) + 1
        if size > RAW_MAX - 100:
            raw.append(f'… {len(hits) - len(raw)} weitere Einträge in Wazuh')
            break
        raw.append(line)
    # was seit der letzten Meldung neu ist; ein neuer Kern mit denselben Lücken ist nichts Neues
    news = ''
    if last.get('cves'):
        fresh = [c for c in now if c not in last['cves'] and c not in urgent]
        fixed = [c for c in now if now[c] == 'ja' and last['cves'].get(c, 'ja') != 'ja']
        news = ' '.join(x for x in (f"{'Neue kritische Sicherheitslücke' if len(urgent) == 1 else f'{len(urgent)} neue kritische Sicherheitslücken'}: {listing(urgent, 5)}." if urgent else '',
                                    f'Neu dazugekommen: {number(len(fresh))} ({listing(fresh, 5)}).' if fresh else '',
                                    f'Neu gibt es ein Update für {number(len(fixed))} ({listing(fixed, 5)}).' if fixed else '') if x)
    again = bool(news) and (bool(urgent) or last.get('mailed') != at[:10])
    if again or not last.get('cves'):
        state['mailed'] = at[:10]
    aid = str(get(hits[0]['_source'], 'wazuh.agent.id') or '')
    summary = f"Sicherheitslücke{'' if n == 1 else 'n'}{' ' + where if where else ''} ({agent})"
    ev = event('', '', agent, summary, 'critical' if urgent else 'warning', when(at), what, todo, details, '\n'.join(raw), f'/cmx/agent/{aid}' if re.fullmatch(r'\d{1,6}', aid) else '',
               replace=True, news=news, notify_again=again, channels=['email', 'sms'] if urgent else ['email'])
    return {**ev, **base}, state


def fingerprint(hits):
    rows = sorted({'|'.join(text(get(h['_source'], k), 100) for k in ('vulnerability.id', 'vulnerability.severity', 'vulnerability.scanner.condition', 'package.name')) for h in hits})
    return hashlib.sha256('\n'.join(rows).encode()).hexdigest()


def vuln_events(state, by_agent, scanned):
    """Bestand aller Server mit dem zuletzt gemeldeten vergleichen. Gemeldet wird, was zweimal gleich war (während einer
    Prüfung ändert sich der Bestand laufend), sonst spätestens nach einer Stunde, und einmal am Tag der ganze Stand.
    „Keine Lücke mehr“ gilt erst nach 30 Minuten und nur, wenn Wazuh die Programme des Servers kennt (scanned)."""
    out = []
    at = NOW.isoformat()
    for agent in sorted(set(by_agent) | set(scanned)):
        hits = by_agent.get(agent, [])
        if not hits and agent not in scanned:
            continue
        s = state.setdefault(agent, {})
        last = s.get('last', {})
        fp = fingerprint(hits)
        if fp == last.get('fp') and (not hits or last['at'][:10] == at[:10]):
            s.pop('seen', None)
            continue
        seen = s.get('seen') or {'since': at}
        waited = NOW - when(seen['since'])
        stable = seen.get('fp') == fp
        # frisch angefangene Reihe je Stand: „leer“ muss durchgehend leer gewesen sein
        if not hits and not stable:
            waited = dt.timedelta(0)
            seen = {'since': at}
        s['seen'] = {'since': seen['since'], 'fp': fp}
        if fp == last.get('fp') or (hits and (stable or waited >= dt.timedelta(hours=1))) or (not hits and waited >= dt.timedelta(minutes=30)):
            ev, s['last'] = vulnerabilities(agent, hits, last, at)
            s.pop('seen', None)
            out.append(ev)
    return out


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
    try:
        pcs = get(http('GET', f'{CMX}/devices', None, {'Authorization': f'Bearer {key}'}), 'pcs', {})
    except urllib.error.HTTPError as e:
        if e.code >= 500:
            print(f'✗ CMX-Fehler {e.code}, später erneut', file=sys.stderr)
            return 1
        pcs = {}  # CMX-Version ohne PCs (kurz während eines Updates)
    except (urllib.error.URLError, OSError, ValueError) as e:
        print(f'✗ CMX nicht erreichbar: {e}', file=sys.stderr)
        return 1

    def pc(name):
        return name in pcs or bool(PC_NAME.match(name))

    def add(ev):
        ev = for_pc(ev, pcs)
        if ev:
            events.append(ev)

    # 5 Minuten Überlappung: Meldungen werden teils mit Verzögerung indexiert; doppelte Ereignis-IDs verwirft CMX
    overlap = (when(since) - dt.timedelta(minutes=5)).isoformat()

    def rng(field='@timestamp'):
        return {'range': {field: {'gt': overlap}}}

    # W1/W3 – Meldungen (findings) critical/high; Sicherheitslücken (Datensatz wazuh.vd) stehen alle im Ticket von W5
    found = {'bool': {'filter': [rng(), {'terms': {'wazuh.rule.level': ['critical', 'high']}}], 'must_not': [{'term': {'event.dataset': 'wazuh.vd'}}]}}
    for h in [] if first_run else search(reader, 'wazuh-findings-v5-*', found):
        add(finding(h))
        newest = max(newest, when(h['_source'].get('@timestamp')))
    # W2 – sicherheitskritische Dateien (Dateiüberwachung)
    files = {'bool': {'filter': [rng(), {'term': {'event.dataset': 'wazuh.fim'}}],
                      'should': [{'prefix': {'file.path': p}} for p in CRITICAL_FILES], 'minimum_should_match': 1}}
    for h in [] if first_run else search(reader, 'wazuh-events-v5-*', files):
        s = h['_source']
        if (text(get(s, 'file.path'), 300), get(s, 'file.hash.sha256')) == HAERTUNG and get(s, 'event.action') in ('added', 'modified'):
            continue
        if not pc(text(get(s, 'wazuh.agent.name'), 150)):
            add(critical_file(h))
        elif text(get(s, 'file.path'), 300).startswith(PC_FILES):
            add({**critical_file(h), 'severity': 'warning'})
        newest = max(newest, when(s.get('@timestamp')))
    # W5 – Bestand an kritischen und hohen Sicherheitslücken
    if NOW - when(state.get('vulns_at') or '2000-01-01T00:00:00Z') >= dt.timedelta(minutes=VULN_MIN, seconds=-30):
        state['vulns_at'] = NOW.isoformat()
        try:
            by_agent = {}
            for h in search(reader, 'wazuh-states-vulnerabilities-*', {'terms': {'vulnerability.severity': ['Critical', 'High', 'critical', 'high']}}, 'vulnerability.id',
                            ['wazuh.agent.id', 'wazuh.agent.name', 'vulnerability', 'package'], strict=True):
                by_agent.setdefault(text(get(h['_source'], 'wazuh.agent.name'), 150) or 'unbekannt', []).append(h)
            known = http('POST', f'{IDX}/wazuh-states-inventory-packages-*/_search', {'size': 0, 'aggs': {'a': {'terms': {'field': 'wazuh.agent.name', 'size': 1000}}}}, reader)
            scanned = [text(b['key'], 150) for b in get(known, 'aggregations.a.buckets', [])]
            events += vuln_events(state.setdefault('vulns', {}), {a: h for a, h in by_agent.items() if not pc(a)}, [a for a in scanned if not pc(a)])
            events += pc_updates(state.setdefault('pc_updates', {}), by_agent, pcs)
        except (urllib.error.URLError, OSError, ValueError) as e:
            print(f'✗ Sicherheitslücken nicht lesbar: {e}', file=sys.stderr)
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
                add(event(f'wazuh:user:{agent}:{n}', f'rule:cmx-new-user:{agent}', agent, f'Neuer Benutzer ({agent})', 'warning', NOW,
                                    f'Auf dem Server «{agent}» gibt es neu den Benutzer «{n}».',
                                    CHECK_YOU + 'Auch ein neu installiertes Programm kann einen Benutzer anlegen. Kennst du ihn nicht, sperre ihn und ändere die Zugangsdaten des Servers.',
                                    [f'Benutzer: {n}'], {'server': agent, 'user': n}, names[n]))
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
            if not name or pc(name) or a.get('status') == 'never_connected':
                continue
            last = when(a.get('lastKeepAlive')) if a.get('lastKeepAlive') else None
            gone = a.get('status') == 'disconnected' or (last is not None and NOW - last > dt.timedelta(minutes=DISCONNECTED_MIN))
            if gone and not down.get(name):
                down[name] = NOW.isoformat()
                if not first_run:
                    events.append(event(f'wazuh:agent:{name}:{down[name]}', f'agent:{name}', name, f'Server meldet sich nicht ({name})', 'warning', NOW,
                                        f'Die Sicherheitsüberwachung auf dem Server «{name}» meldet sich seit mehr als {DISCONNECTED_MIN} Minuten nicht mehr. Solange das so bleibt, bemerkt Wazuh dort nichts.',
                                        'Prüfe, ob der Server läuft. Wenn ja, schau beim Server in CMX One in der Kachel «Sicherheit» nach dem Wazuh-Agenten.',
                                        [f'Letzte Meldung: {last:%d.%m.%Y %H:%M} UTC' if last else ''], a,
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
            if e.code == 409:
                continue  # in einem abgebrochenen Lauf schon gemeldet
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
