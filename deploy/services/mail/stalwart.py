#!/usr/bin/env python3
"""Stalwart 1.x für CMX One einrichten, Zertifikat abgleichen und Postfächer aus Stalwart 0.13 übernehmen.

Aufruf aus deploy/ (als root, durch services/mail/bootstrap.sh):
  python3 services/mail/stalwart.py setup     Ersteinrichtung (Bootstrap) und Abgleich: CORS, Client-IP, Zertifikat,
                                              Domain, Postfach des Administrators, Systemkonto cmx@, DNS-Vorgaben
  python3 services/mail/stalwart.py cert      Zertifikat von Caddy übernehmen (wöchentlich per Cron), bei Änderung Neustart
  python3 services/mail/stalwart.py virus     Virenprüfung der Mails nach CMX_VIRUS eintragen oder entfernen (Regel 188)
  python3 services/mail/stalwart.py migrate   Konten und Mails aus dem alten Stalwart 0.13 (Volume stalwart_data) übernehmen

Stalwart 1.x hat keine Konfigurationsdatei und keine REST-Verwaltung mehr: alles sind JMAP-Objekte (urn:stalwart:jmap,
Methoden x:…). Ohne /etc/stalwart/config.json startet der Server im Bootstrap-Modus; x:Bootstrap/set schliesst die
Einrichtung ab und liefert den dauerhaften Administrator (nur dieses eine Mal). Erreichbar ist Stalwart vom Host nur über
127.0.0.1:CMX_STALWART_LOCAL_PORT (Standard 18080, siehe services/mail/compose.yaml).

Passwörter landen ausschliesslich in deploy/secrets/ (0600) und werden nie ausgegeben.
"""
import base64
import hashlib
import json
import os
import re
import secrets as rnd
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

S = Path('secrets')
P = 'cmx-one'
USING = ['urn:ietf:params:jmap:core', 'urn:stalwart:jmap']
LEGACY_IMAGE = 'stalwartlabs/stalwart:v0.13.4'
LEGACY_NAME = f'{P}-stalwart-legacy'
LEGACY_PORT = 18081
IMAPSYNC_IMAGE = 'gilleslamiral/imapsync:latest'
# Docker-Netze: Anfragen von Bulwark (Server-Teil) und CMX kommen über Caddy mit der Gateway-Adresse an;
# ohne Ausnahme würde die Sperre nach Fehlversuchen sie alle aussperren.
PRIVATE_NETS = ['172.16.0.0/12', '10.0.0.0/8', '192.168.0.0/16']
# Adressen, die jede Domain haben muss, und Namen, die CMX One selbst belegt (nie das Postfach des Administrators:
# dessen Passwort passte sonst nicht zum Systemkonto)
ROLE_ADDRESSES = ('postmaster', 'abuse')
SYSTEM_NAMES = ('cmx', 'newsletter', *ROLE_ADDRESSES)


def env():
    e = {}
    for line in Path('.env').read_text().splitlines():
        if '=' in line and not line.lstrip().startswith('#'):
            k, v = line.split('=', 1)
            e[k.strip()] = v.strip().strip('"')
    return e


E = env()
BASE = E.get('CMX_BASE_DOMAIN', '')
HOST = E.get('CMX_MAIL_HOST', f'mail.{BASE}')
LOCAL = f"http://127.0.0.1:{E.get('CMX_STALWART_LOCAL_PORT', '18080')}"


def ok(msg):
    print(f'✓ Stalwart: {msg}', flush=True)


def fail(msg):
    print(f'✗ Stalwart: {msg}', flush=True)


def read(name):
    p = S / name
    return p.read_text().strip() if p.is_file() else ''


def write(name, value):
    S.mkdir(mode=0o700, exist_ok=True)
    p = S / name
    fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as f:
        f.write(value)


def password():
    # nur Buchstaben und Ziffern: passt in jede Konfiguration und jedes Formular
    return ''.join(rnd.choice('ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789') for _ in range(28))


def sh(*args, check=True, capture=True, stdin=None):
    r = subprocess.run(list(args), capture_output=capture, text=True, input=stdin)
    if check and r.returncode != 0:
        raise RuntimeError(f'{args[0]} {args[1] if len(args) > 1 else ""}: {(r.stderr or "").strip()[:300]}')
    return r


def compose(*args, check=True):
    return sh('./cmx.sh', 'compose', *args, check=check)


# ------------------------------------------------------------------ JMAP (Verwaltung)
class JmapError(RuntimeError):
    pass


class Jmap:
    def __init__(self, base, user, secret):
        self.base, self.auth = base.rstrip('/'), 'Basic ' + base64.b64encode(f'{user}:{secret}'.encode()).decode()

    def raw(self, calls, timeout=30):
        body = json.dumps({'using': USING, 'methodCalls': [[m, a, str(i)] for i, (m, a) in enumerate(calls)]}).encode()
        req = Request(self.base + '/jmap/', data=body, method='POST', headers={'Authorization': self.auth, 'Content-Type': 'application/json'})
        try:
            with urlopen(req, timeout=timeout) as res:
                return json.loads(res.read())['methodResponses']
        except HTTPError as e:
            raise JmapError(f'HTTP {e.code}') from None

    def call(self, method, args):
        name, res, _ = self.raw([(method, args)])[0]
        if name == 'error':
            raise JmapError(f"{method}: {res.get('type')} {res.get('description', '')}".strip())
        for key in ('notCreated', 'notUpdated', 'notDestroyed'):
            for k, v in (res.get(key) or {}).items():
                raise JmapError(f"{method} {key} {k}: {v.get('type')} {v.get('description', '')} {v.get('properties', '')}".strip())
        return res

    def all(self, obj, props):
        q = self.call(f'x:{obj}/query', {})
        ids = q.get('ids') or []
        if not ids:
            return []
        return self.call(f'x:{obj}/get', {'ids': ids, 'properties': ['id', *props]}).get('list') or []


def wait_http(url, seconds=180):
    for _ in range(seconds // 2):
        try:
            with urlopen(url, timeout=5):
                return True
        except HTTPError:
            return True      # antwortet (auch 401/404 heisst: läuft)
        except (URLError, OSError):
            time.sleep(2)
    return False


# ------------------------------------------------------------------ Ersteinrichtung (Bootstrap)
def bootstrap():
    """Nur auf einem frischen Stalwart (kein config.json): Einrichtung per x:Bootstrap/set, danach Neustart ohne
    Wiederherstellungs-Administrator. Liefert True, wenn der Server danach eingerichtet ist."""
    if read('stalwart_admin_password') and read('stalwart_admin_user'):
        if (S / 'stalwart_restart_open').exists():
            # Lauf nach der Einrichtung, aber vor dem Neustart abgebrochen: Der Server steht noch im Bootstrap-Modus und
            # kennt nur den Wiederherstellungs-Administrator – Neustart nachholen
            return finish_bootstrap()
        return True
    rec = read('stalwart_recovery_password') or password()
    write('stalwart_recovery_password', rec)
    write('stalwart.env', f'STALWART_RECOVERY_ADMIN=admin:{rec}\n')
    compose('up', '-d', '--force-recreate', 'stalwart')
    if not wait_http(LOCAL + '/'):
        fail('antwortet nach dem Start nicht (Port 8080)')
        return False
    j = Jmap(LOCAL, 'admin', rec)
    try:
        j.call('x:Bootstrap/get', {'ids': ['singleton'], 'properties': ['id']})
    except JmapError as e:
        fail(f'nicht im Bootstrap-Modus ({e}) – Volume stalwart_etc enthält bereits eine Einrichtung, '
             'aber deploy/secrets/stalwart_admin_password fehlt')
        return False
    res = j.call('x:Bootstrap/set', {'update': {'singleton': {
        'defaultHostname': HOST,
        'defaultDomain': BASE,
        # Zertifikat kommt von Caddy (siehe cert), kein eigenes ACME neben Caddy
        'requestTlsCertificate': False,
        'generateDkimKeys': True,
        # Protokoll in die Container-Ausgabe (docker logs), /var/log/stalwart ist kein Volume
        'tracer': {'@type': 'Stdout', 'enable': True, 'level': 'info', 'ansi': False, 'multiline': False,
                   'lossy': False, 'events': {}, 'eventsPolicy': 'exclude'},
    }}})
    admin = (res.get('updated') or {}).get('singleton') or {}
    if not admin.get('username') or not admin.get('secret'):
        fail('x:Bootstrap/set lieferte keinen Administrator')
        return False
    # sofort sichern: Stalwart zeigt das Passwort nur dieses eine Mal
    write('stalwart_restart_open', '1')
    write('stalwart_admin_user', admin['username'])
    write('stalwart_admin_password', admin['secret'])
    if not finish_bootstrap():
        return False
    ok(f"eingerichtet ({HOST}, Domain {BASE}), Administrator {admin['username']} in secrets/stalwart_admin_password")
    return True


def finish_bootstrap():
    """Neustart ohne Wiederherstellungs-Administrator. secrets/stalwart_restart_open bleibt, bis er gelungen ist: Daran
    erkennt der nächste Lauf nach einem Abbruch, dass der Neustart noch fehlt."""
    write('stalwart.env', '')
    compose('up', '-d', '--force-recreate', 'stalwart')
    if not wait_http(LOCAL + '/'):
        fail('antwortet nach der Einrichtung nicht')
        return False
    (S / 'stalwart_restart_open').unlink(missing_ok=True)
    return True


SSO_ISSUER = 'cmx-one'


def admin():
    return Jmap(LOCAL, read('stalwart_admin_user'), read('stalwart_admin_password'))


# ------------------------------------------------------------------ Zertifikat von Caddy
def caddy_cert():
    path = sh('docker', 'exec', f'{P}-web-1', 'sh', '-c', f"find /data/caddy/certificates -name '{HOST}.crt' | head -1", check=False).stdout.strip()
    if not path:
        # erster Aufruf der Seite stösst die Ausstellung an
        subprocess.run(['curl', '-s', '-o', '/dev/null', '--max-time', '20', f'https://{HOST}/'], capture_output=True)
        for _ in range(30):
            time.sleep(4)
            path = sh('docker', 'exec', f'{P}-web-1', 'sh', '-c', f"find /data/caddy/certificates -name '{HOST}.crt' | head -1", check=False).stdout.strip()
            if path:
                break
    if not path:
        return None, None
    crt = sh('docker', 'exec', f'{P}-web-1', 'cat', path).stdout
    key = sh('docker', 'exec', f'{P}-web-1', 'cat', path[:-4] + '.key').stdout
    return crt, key


def sync_cert(j):
    """Zertifikat für mail.<Domain> (von Caddy) in Stalwart hinterlegen; True, wenn es sich geändert hat."""
    crt, key = caddy_cert()
    if not crt or 'PRIVATE KEY' not in (key or ''):
        fail(f'kein Caddy-Zertifikat für {HOST} (DNS-Eintrag prüfen)')
        return False
    digest = hashlib.sha256((crt + key).encode()).hexdigest()
    if read('stalwart_cert.sha256') == digest:
        return False
    value = {'certificate': {'@type': 'Text', 'value': crt}, 'privateKey': {'@type': 'Text', 'secret': key}}
    certs = j.all('Certificate', ['subjectAlternativeNames'])
    mine = [c for c in certs if HOST in (c.get('subjectAlternativeNames') or {})]
    if mine:
        cid = mine[0]['id']
        j.call('x:Certificate/set', {'update': {cid: value}})
    else:
        cid = j.call('x:Certificate/set', {'create': {'c': value}})['created']['c']['id']
    j.call('x:SystemSettings/set', {'update': {'singleton': {'defaultCertificateId': cid}}})
    write('stalwart_cert.sha256', digest)
    ok(f'Zertifikat für {HOST} von Caddy übernommen')
    return True


# ------------------------------------------------------------------ Konten
def domain_id(j, name):
    for d in j.all('Domain', ['name']):
        if d.get('name') == name:
            return d['id']
    return None


def accounts(j):
    return {a.get('name'): a for a in j.all('Account', ['name', 'domainId', 'aliases', '@type'])}


def ensure_user(j, existing, did, name, secret, description, aliases=()):
    """Postfach anlegen (falls es fehlt). Bestehende Konten bleiben unverändert (Passwort gehört dann dem Benutzer)."""
    if name in existing:
        return False
    j.call('x:Account/set', {'create': {'u': {
        '@type': 'User', 'name': name, 'domainId': did, 'description': description,
        'credentials': {'0': {'@type': 'Password', 'secret': secret}},
        'roles': {'@type': 'User'}, 'permissions': {'@type': 'Inherit'}, 'quotas': {},
        'aliases': {str(i): {'name': a, 'domainId': did} for i, a in enumerate(aliases)},
        'memberGroupIds': {}, 'locale': 'de-CH',
        # Verschlüsselung im Ruhezustand lässt sich nicht rückgängig machen – nicht ungefragt einschalten
        'encryptionAtRest': {'@type': 'Disabled'},
    }}})
    existing[name] = {'name': name}
    return True


def address_names(existing):
    """Alle vergebenen Namen vor dem @: Konten und Aliase."""
    names = set()
    for name, a in existing.items():
        names.add(str(name).split('@')[0])
        names.update(x.get('name') for x in (a.get('aliases') or {}).values())
    return names


def ensure_role_addresses(j, did, owner):
    """postmaster@ und abuse@ müssen immer ankommen (RFC 2142; DMARC- und TLS-Berichte gehen an postmaster@): Was noch
    fehlt, wird Alias von owner, sonst vom Administratorkonto von Stalwart. Liefert die Namen, die neu dazukamen."""
    # nur Konten dieser Domain: postmaster@ einer Kundendomain zählt nicht
    existing = {n: a for n, a in accounts(j).items() if a.get('domainId') in (None, did)}
    missing = [n for n in ROLE_ADDRESSES if n not in address_names(existing)]
    if not missing:
        return []
    boot_user = read('stalwart_admin_user').split('@')[0]
    target = next(a for name in (owner, boot_user) for k, a in existing.items() if name and str(k).split('@')[0] == name)
    aliases = [{'name': x['name'], 'domainId': x['domainId']} for x in (target.get('aliases') or {}).values()]
    aliases += [{'name': n, 'domainId': did} for n in missing]
    j.call('x:Account/set', {'update': {target['id']: {'aliases': {str(i): a for i, a in enumerate(aliases)}}}})
    return missing


def zone_lines(zone):
    """Zonendatei von Stalwart → Zeilen „TYP name inhalt“ (für services/install-report.py)."""
    types = {'A', 'AAAA', 'MX', 'TXT', 'CNAME', 'SRV', 'TLSA', 'CAA'}
    out = []
    for line in (zone or '').splitlines():
        line = line.strip()
        if not line or line.startswith(('$', ';')):
            continue
        tok = line.split()
        idx = next((i for i, t in enumerate(tok) if t.upper() in types and i > 0), None)
        if idx is None:
            continue
        name, typ = tok[0].rstrip('.'), tok[idx].upper()
        content = ' '.join(tok[idx + 1:])
        if typ == 'TXT':
            content = ''.join(re.findall(r'"((?:[^"\\]|\\.)*)"', content)) or content
        out.append(f'{typ:6} {name}  {content}')
    return out


def setup():
    if not BASE:
        fail('CMX_BASE_DOMAIN fehlt in deploy/.env')
        return 1
    if not bootstrap():
        return 1
    j = admin()
    try:
        j.call('x:Domain/query', {})
    except JmapError as e:
        fail(f'Anmeldung als Administrator fehlgeschlagen ({e})')
        return 1
    errors = 0
    restart = False

    # Webmail (Bulwark) läuft unter webmail.<Domain>, spricht JMAP aber direkt mit mail.<Domain>: CORS erlauben.
    # Caddy setzt X-Forwarded-For; ohne dessen Auswertung sperrt die Abwehr nach Fehlversuchen Caddy selbst.
    try:
        j.call('x:Http/set', {'update': {'singleton': {'usePermissiveCors': True, 'clientIpSource': 'xForwardedFor', 'forwardedHops': 1}}})
        restart = True
    except JmapError as e:
        fail(f'HTTP-Einstellungen (CORS, Client-IP) abgelehnt: {e}'); errors += 1
    try:
        have = {a.get('address') for a in j.all('AllowedIp', ['address'])}
        for i, net in enumerate(n for n in PRIVATE_NETS if n not in have):
            j.call('x:AllowedIp/set', {'create': {f'n{i}': {'address': net, 'reason': 'Docker-Netz von CMX One (Caddy, Bulwark, CMX)'}}})
            restart = True
    except JmapError as e:
        fail(f'Ausnahme für das Docker-Netz abgelehnt: {e}'); errors += 1

    try:
        restart |= sync_cert(j)
    except (JmapError, RuntimeError) as e:
        fail(f'Zertifikat nicht übernommen: {e}'); errors += 1

    did = domain_id(j, BASE)
    if not did:
        fail(f'Domain {BASE} fehlt'); return 1
    ok(f'Domain {BASE} mit DKIM')
    existing = accounts(j)

    # Postfach des Administrators (<Name vor dem @ der Admin-E-Mail>@<Domain>, dazu postmaster@ und abuse@)
    admin_email = E.get('CMX_ADMIN_EMAIL', '')
    user = re.sub(r'[^a-z0-9._-]', '', admin_email.split('@')[0].lower()) if admin_email else ''
    boot_user = read('stalwart_admin_user').split('@')[0]
    if user in SYSTEM_NAMES:
        # z. B. Admin-E-Mail cmx@…: kein eigenes Postfach hier, CMX legt es bei der ersten Anmeldung nach dem Namen an
        ok(f'{user}@{BASE} ist ein Systemname – Postfach des Administrators entsteht bei der ersten Anmeldung in CMX')
        user = ''
    if user and user != boot_user:
        pf = f'stalwart_mail_{user}_password'
        if not read(pf):
            write(pf, password())
        try:
            new = ensure_user(j, existing, did, user, read(pf), 'CMX Administrator')
            ok(f'Postfach {user}@{BASE}{" angelegt" if new else ""}, Passwort in secrets/{pf}')
        except JmapError as e:
            fail(f'Postfach {user}@{BASE} nicht angelegt: {e}'); errors += 1
    elif user:
        ok(f'Postfach {user}@{BASE} ist das Administratorkonto von Stalwart (secrets/stalwart_admin_password)')

    try:
        ensure_role_addresses(j, did, user)
        ok(f'postmaster@{BASE} und abuse@{BASE} kommen an')
    except (JmapError, StopIteration) as e:
        fail(f'postmaster@{BASE} und abuse@{BASE} nicht eingerichtet: {e}'); errors += 1

    # Systemkonto cmx@<Domain> für Benachrichtigungen (Installationsübersicht, später Warnungen)
    if not read('stalwart_cmx_password'):
        write('stalwart_cmx_password', password())
    try:
        ensure_user(j, existing, did, 'cmx', read('stalwart_cmx_password'), 'CMX One Systemkonto')
        ok(f'Systemkonto cmx@{BASE}')
    except JmapError as e:
        fail(f'Systemkonto cmx@{BASE} nicht angelegt: {e}'); errors += 1

    # Absender des Newsletters newsletter@<Domain> (Listmonk versendet darüber, 16.12.2026)
    if not read('stalwart_newsletter_password'):
        write('stalwart_newsletter_password', password())
    try:
        ensure_user(j, existing, did, 'newsletter', read('stalwart_newsletter_password'), 'Newsletter (Listmonk)')
        ok(f'Newsletter-Absender newsletter@{BASE}')
    except JmapError as e:
        fail(f'Newsletter-Absender newsletter@{BASE} nicht angelegt: {e}'); errors += 1

    # Postfach je CMX-Benutzer (15.12.2026): die App legt bei der ersten Anmeldung selbst ein Postfach an.
    # Sie bekommt dafür den Verwaltungszugang (nur im internen Docker-Netz erreichbar) und die Passwörter der hier
    # angelegten Postfächer, damit sie das bestehende Postfach des Administrators übernimmt statt ein zweites anzulegen.
    # Webmail ohne zweite Anmeldung (16.12.2026): CMX stellt nach der Anmeldung über Pocket ID ein einmaliges,
    # kurzlebiges Token (HS256) für das eigene Postfach aus; Bulwark (/api/auth/impersonate) meldet damit über den
    # Verwaltungszugang von Stalwart („postfach%admin“) mit einem befristeten App-Passwort an. Die Anmeldung von
    # Mail-Apps (IMAP/SMTP mit Passwort) bleibt unverändert.
    if not read('webmail_sso_secret'):
        write('webmail_sso_secret', password() + password())
    sso = read('webmail_sso_secret')
    env_sso = (f'BULWARK_JWT_AUTH_SECRET={sso}\nBULWARK_JWT_AUTH_ISSUER={SSO_ISSUER}\n'
               f"BULWARK_STALWART_MASTER_USER={read('stalwart_admin_user')}\nBULWARK_STALWART_MASTER_PASSWORD={read('stalwart_admin_password')}\n")
    if read('bulwark-sso.env') != env_sso.strip():
        write('bulwark-sso.env', env_sso)
        (S / 'bulwark-sso.env').chmod(0o600)
        compose('up', '-d', '--force-recreate', 'webmail', check=False)
        ok('Webmail: Anmeldung über CMX (ohne Passwort) eingerichtet')
    try:
        adopt = {}
        if user and user != boot_user and read(f'stalwart_mail_{user}_password'):
            adopt[user] = read(f'stalwart_mail_{user}_password')
        elif user and user == boot_user:
            adopt[user] = read('stalwart_admin_password')
        prov = {
            'url': 'http://stalwart:8080', 'user': read('stalwart_admin_user'), 'password': read('stalwart_admin_password'),
            'domain': BASE, 'imapHost': E.get('CMX_MAIL_HOST', f'mail.{BASE}'), 'imapPort': 993,
            'webmailUrl': f"https://{E.get('CMX_WEBMAIL_HOST', f'webmail.{BASE}')}",
            'scheme': E.get('CMX_MAIL_ADDRESS_SCHEME', 'vorname') or 'vorname', 'adopt': adopt,
            'webmailSso': {'secret': sso, 'issuer': SSO_ISSUER}, 'virusToken': virus_token(),
        }
        f = S / 'stalwart_provision.json'
        f.write_text(json.dumps(prov))
        f.chmod(0o600)  # wie secrets/termix.json: nur für root und die App (Docker-Secret)
        ok(f'Automatische Postfächer für CMX-Benutzer ({prov["scheme"]}@{BASE})')
    except OSError as e:
        fail(f'Zugang für automatische Postfächer nicht geschrieben: {e}'); errors += 1

    try:
        restart |= virus_hook(j)
    except JmapError as e:
        fail(f'Virenprüfung der Mails nicht eingetragen: {e}'); errors += 1

    # DNS-Einträge, die Stalwart für die Domain erwartet (MX, SPF, DKIM, DMARC, SRV …)
    try:
        zone = j.call('x:Domain/get', {'ids': [did], 'properties': ['dnsZoneFile']})['list'][0].get('dnsZoneFile', '')
        lines = zone_lines(zone)
        write(f'mail-dns-{BASE}.txt', '\n'.join(lines) + '\n')
        (S / f'mail-dns-{BASE}.txt').chmod(0o600)
        ok(f'DNS-Einträge für {BASE} in secrets/mail-dns-{BASE}.txt ({len(lines)})')
    except (JmapError, IndexError) as e:
        fail(f'DNS-Einträge nicht abrufbar: {e}'); errors += 1

    if restart:
        sh('docker', 'restart', f'{P}-stalwart-1')
        wait_http(LOCAL + '/')
    return 1 if errors else 0


# ------------------------------------------------------------------ Virenschutz (Regel 188)
VIRUS_URL = 'http://app:8080/api/v1/mail/virus-check'


def virus_token():
    if not read('stalwart_virus_token'):
        write('stalwart_virus_token', password() + password())
    return read('stalwart_virus_token')


def virus_hook(j):
    """Stalwart legt jede Mail vor der Annahme CMX One vor (dort ClamAV). Antwortet CMX One nicht, kommt die Mail trotzdem
    an (tempFailOnError aus). Liefert True, wenn sich etwas geändert hat."""
    mine = [h for h in j.all('MtaHook', ['url']) if h.get('url') == VIRUS_URL]
    want = E.get('CMX_VIRUS') == '1'
    if want == bool(mine):
        return False
    if want:
        j.call('x:MtaHook/set', {'create': {'v': {
            'url': VIRUS_URL, 'stages': {'data': True}, 'enable': {'else': 'true'}, 'timeout': 30000, 'tempFailOnError': False,
            'httpAuth': {'@type': 'Bearer', 'bearerToken': {'@type': 'Value', 'secret': virus_token()}},
        }}})
        ok('Mails werden auf Viren geprüft')
    else:
        j.call('x:MtaHook/set', {'destroy': [h['id'] for h in mine]})
        ok('Virenprüfung der Mails ausgeschaltet')
    return True


def virus():
    if not read('stalwart_admin_password') or (S / 'stalwart_restart_open').exists():
        return 0
    # Installationen von vorher: Schlüssel im Zugang der App nachtragen (gleiche Datei, sie ist in den Container eingehängt)
    f = S / 'stalwart_provision.json'
    if f.is_file() and f.stat().st_size:
        prov = json.loads(f.read_text())
        if prov.get('virusToken') != virus_token():
            f.write_text(json.dumps({**prov, 'virusToken': virus_token()}))
    if not wait_http(LOCAL + '/', 60):
        fail('antwortet nicht, Virenprüfung der Mails nicht abgeglichen')
        return 1
    try:
        if virus_hook(admin()):
            sh('docker', 'restart', f'{P}-stalwart-1')
            wait_http(LOCAL + '/')
    except (JmapError, RuntimeError) as e:
        fail(f'Virenprüfung der Mails nicht abgeglichen: {e}')
        return 1
    return 0


def cert():
    if not read('stalwart_admin_password'):
        return 0
    try:
        if sync_cert(admin()):
            sh('docker', 'restart', f'{P}-stalwart-1')
    except (JmapError, RuntimeError) as e:
        fail(f'Zertifikat nicht übernommen: {e}')
        return 1
    return 0


# ------------------------------------------------------------------ Übernahme aus Stalwart 0.13
def legacy_api(path, secret, method='GET', data=None):
    auth = 'Basic ' + base64.b64encode(f'admin:{secret}'.encode()).decode()
    body = None if data is None else json.dumps(data).encode()
    req = Request(f'http://127.0.0.1:{LEGACY_PORT}/api{path}', data=body, method=method,
                  headers={'Authorization': auth, 'Content-Type': 'application/json'})
    with urlopen(req, timeout=30) as res:
        raw = res.read()
        return json.loads(raw) if raw else {}


def legacy_start():
    sh('docker', 'rm', '-f', LEGACY_NAME, check=False)
    sh('docker', 'run', '-d', '--name', LEGACY_NAME, '--network', f'{P}_internal', '-p', f'127.0.0.1:{LEGACY_PORT}:8080',
       '-v', f'{P}_stalwart_data:/opt/stalwart', '-v', f'{P}_caddy_data:/caddy:ro', LEGACY_IMAGE)
    return wait_http(f'http://127.0.0.1:{LEGACY_PORT}/')


def migrate():
    """Konten und Mails aus Stalwart 0.13 (Volume stalwart_data, bleibt unverändert erhalten) übernehmen.
    Der alte Server läuft dafür kurz als eigener Container ohne öffentliche Ports; gelesen wird per IMAP mit einem
    Master-Benutzer, geschrieben per IMAP in die neuen Postfächer (imapsync). Einmalig, danach secrets/stalwart_migrated."""
    if (S / 'stalwart_migrated').exists():
        return 0
    # nur Installationen, die vor dem Umstieg Stalwart 0.13 hatten (bootstrap.sh hat dessen Passwort umbenannt)
    old = read('stalwart013_admin_password')
    if not old or sh('docker', 'volume', 'inspect', f'{P}_stalwart_data', check=False).returncode != 0:
        return 0
    if not read('stalwart_admin_password'):
        fail('neuer Stalwart noch nicht eingerichtet – zuerst setup')
        return 1
    print('… Stalwart: Übernahme der Postfächer aus Version 0.13', flush=True)
    if not legacy_start():
        fail('alter Stalwart startet nicht'); return 1
    master = read('stalwart013_master_password') or password()
    write('stalwart013_master_password', master)
    try:
        legacy_api('/settings', old, 'POST', [{'type': 'insert', 'prefix': None, 'assert_empty': False, 'values': [
            ['authentication.master.user', 'cmxmigrate'], ['authentication.master.secret', master]]}])
        sh('docker', 'restart', LEGACY_NAME)
        wait_http(f'http://127.0.0.1:{LEGACY_PORT}/')
        items = (legacy_api('/principal?types=individual&limit=1000', old).get('data') or {}).get('items') or []
    except (HTTPError, URLError, OSError) as e:
        fail(f'alter Stalwart antwortet nicht wie erwartet ({e})')
        sh('docker', 'rm', '-f', LEGACY_NAME, check=False)
        return 1

    j = admin()
    did = domain_id(j, BASE)
    existing = accounts(j)
    boot_user = read('stalwart_admin_user').split('@')[0]
    errors, moved = 0, 0
    for p in items:
        name = str(p.get('name') or '')
        emails = [str(x).lower() for x in (p.get('emails') or []) if '@' in str(x)]
        own = [x for x in emails if x.endswith('@' + BASE)]
        if not name or name == 'admin':
            continue
        if emails and not own:
            fail(f'{name}: Adressen ausserhalb von {BASE} ({", ".join(emails)}) – Domain zuerst in Stalwart anlegen, übersprungen'); errors += 1
            continue
        local = (own[0].split('@')[0] if own else name).lower()
        if local == boot_user:
            fail(f'{local}@{BASE} heisst wie das Administratorkonto – übersprungen'); errors += 1
            continue
        pf = 'stalwart_cmx_password' if local == 'cmx' else f'stalwart_mail_{local}_password'
        fresh = not read(pf)
        if fresh:
            write(pf, password())
        aliases = [x.split('@')[0] for x in own[1:]]
        try:
            if ensure_user(j, existing, did, local, read(pf), str(p.get('description') or ''), aliases) and fresh:
                print(f'  ! {local}@{BASE}: neues Passwort in secrets/{pf} (das alte ist nur als Hash gespeichert)', flush=True)
        except JmapError as e:
            fail(f'{local}@{BASE} nicht angelegt: {e}'); errors += 1
            continue
        with tempfile.TemporaryDirectory() as tmp:
            os.chmod(tmp, 0o755)
            Path(tmp, 'p1').write_text(master); Path(tmp, 'p2').write_text(read(pf))
            r = subprocess.run(['docker', 'run', '--rm', '--network', f'{P}_internal', '-v', f'{tmp}:/pw:ro', IMAPSYNC_IMAGE, 'imapsync',
                                '--host1', LEGACY_NAME, '--port1', '993', '--ssl1', '--user1', f'{name}%cmxmigrate', '--passfile1', '/pw/p1',
                                '--host2', 'stalwart', '--port2', '993', '--ssl2', '--user2', f'{local}@{BASE}', '--passfile2', '/pw/p2',
                                '--sslargs1', 'SSL_verify_mode=0', '--sslargs2', 'SSL_verify_mode=0',
                                '--nolog', '--noreleasecheck', '--automap', '--addheader'],
                               capture_output=True, text=True)
        if r.returncode == 0:
            moved += 1
            ok(f'Mails von {local}@{BASE} übernommen')
        else:
            tail = ' | '.join((r.stdout + r.stderr).strip().splitlines()[-3:])[:300]
            fail(f'Mails von {local}@{BASE} nicht übernommen: {tail}'); errors += 1
    sh('docker', 'rm', '-f', LEGACY_NAME, check=False)
    if errors:
        fail(f'Übernahme unvollständig ({moved} Postfächer übernommen) – erneut: python3 services/mail/stalwart.py migrate')
        return 1
    (S / 'stalwart_migrated').write_text(time.strftime('%Y-%m-%dT%H:%M:%S\n'))
    ok(f'Übernahme aus 0.13 abgeschlossen ({moved} Postfächer); altes Volume {P}_stalwart_data bleibt als Sicherung')
    return 0


if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else ''
    if cmd not in ('setup', 'cert', 'migrate', 'virus'):
        print(__doc__); sys.exit(2)
    try:
        sys.exit({'setup': setup, 'cert': cert, 'migrate': migrate, 'virus': virus}[cmd]())
    except (JmapError, RuntimeError, URLError, OSError) as e:
        fail(str(e)); sys.exit(1)
