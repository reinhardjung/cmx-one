#!/usr/bin/env python3
"""NetBird (VPN) für CMX One einrichten und abfragen (20.12.2026). Aufruf als root aus deploy/, wiederholbar.

  python3 services/vpn/netbird.py setup     Konto + Zugriffs-Token, Pocket ID als Anmeldung, Gruppe und Regel der
                                            Server, Einrichtungsschlüssel für diesen Server (secrets/netbird_setup_key)
                                            und die Hosting-Server (secrets/netbird_hosting_setup_key)
  python3 services/vpn/netbird.py dns <ip>  DNS-Zone der Basisdomain für die Geräte: Verwaltungsadressen → <ip>
                                            (NetBird-IP des CMX-Servers); Namen aus CMX_VPN_NAMES (Leerzeichen)
  python3 services/vpn/netbird.py users     Benutzer aus Pocket ID: cmx_admin → NetBird-Administrator (Gruppe CMX-Admins),
                                            Tool-Gruppen (cmx_tool_*, Regel 97) → nur CMX-Server (Gruppe CMX-Tools)
  python3 services/vpn/netbird.py pflege    wie users, dazu Zugriffs-Token und Einrichtungsschlüssel rechtzeitig erneuern
                                            (alle 5 Minuten über cmx.sh vpn-sperre)
  python3 services/vpn/netbird.py code <domain>   nur gemeinsamer VPN-Server (Regel 181): Beitrittscode für den CMX-One-Server
                                            dieser Hauptdomain (letzte Zeile „code=…“); gilt einmal und 7 Tage
  python3 services/vpn/netbird.py zonen     nur gemeinsamer VPN-Server: Verwaltungsadressen aller beigetretenen CMX-One-Server
                                            zeigen im VPN auf deren NetBird-IP
  python3 services/vpn/netbird.py server    nur gemeinsamer VPN-Server: aufgenommene CMX-One-Server auflisten
  python3 services/vpn/netbird.py status    JSON: {"ok", "devices"} – Geräte der Administratoren (Gruppe CMX-Admins),
                                            die schon einmal verbunden waren (für die Sperre, lock.sh)

Zugriff (Richtlinien „CMX: Verwaltung“, „CMX: Hosting-Server“, „CMX: Tools“, nur in eine Richtung): Administratoren → CMX-Server
und Hosting-Server, CMX-Server → Hosting-Server (Termix), Mitglieder der Tool-Gruppen → CMX-Server nur Web (TCP 80/443, Regel 97).
Hosting-Server erreichen den CMX-Server und einander nicht; Geräte einander nicht.
Wer Administrator ist, steht in secrets/netbird_users.json (E-Mail-Listen aus Pocket ID, cmx.sh tool-groups/admin-sync). Fehlt
die Datei (vor der ersten Tool-Gruppen-Einrichtung), gilt wie bisher jeder Benutzer aus Pocket ID als Administrator; sonst gilt
nur, wer in der Admin-Liste steht – alle anderen (auch noch unbekannte) erreichen nur den CMX-Server.

Gemeinsamer VPN-Server (Regel 181, deploy/vpn-server, CMX_ROLLE=vpn): mehrere eigene CMX-One-Server in einem Netz. Je
Hauptdomain eigene Gruppen („CMX-Server <domain>“, „CMX-Hosting <domain>“) und eine eigene Regel: Ein CMX-One-Server erreicht
nur seine eigenen Website-Server, nie die eines anderen und nie einen anderen CMX-One-Server.

Werte aus deploy/.env: CMX_BASE_DOMAIN, CMX_VPN_HOST, CMX_OIDC_ISSUER, CMX_NETBIRD_PORT (Management lokal).
Geheimnisse nur in deploy/secrets/ (0600), nie in der Ausgabe: netbird_pat, netbird_owner_password,
netbird_oidc_secret (Client cmx-netbird in Pocket ID), netbird_setup_key, netbird_hosting_setup_key.
"""
import base64
import json
import os
import re
import secrets as rnd
import socket
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

DEPLOY = Path(__file__).resolve().parents[2]
SECRETS = DEPLOY / 'secrets'
SERVER_GROUP = 'CMX-Server'     # der CMX-One-Server selbst
HOSTING_GROUP = 'CMX-Hosting'   # Hosting-Server (Websites, WordPress)
ADMIN_GROUP = 'CMX-Admins'      # Geräte der Administratoren (Benutzer aus Pocket ID, Gruppe cmx_admin)
TOOLS_GROUP = 'CMX-Tools'       # Geräte der Mitglieder von Tool-Gruppen (cmx_tool_*, Regel 97): nur CMX-Server, nur Web
POLICIES = ('CMX: Verwaltung', 'CMX: Hosting-Server', 'CMX: Tools')
OLD_POLICIES = ('Default', 'CMX: Zugriff auf die Server')
KEYS = {SERVER_GROUP: 'netbird_setup_key', HOSTING_GROUP: 'netbird_hosting_setup_key'}
IDP_NAME = 'Pocket ID'
ZONE_NAME = 'CMX One'
RENEW_DAYS = 60
CODE_DAYS = 7
CODE_PREFIX = 'CMXVPN1.'
DOMAIN_RE = re.compile(r'(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}')
# Adressen hinter der Sperre (Sites mit „import …/vpn/…“); gleich halten mit services/vpn/setup.sh
LOCKED_NAMES = ('term', 'uptime', 'beszel', 'patch', 'secure', 'fleet', 'video', 'mail', 'webmail', 'news', 'stats')


def env():
    vals = dict(os.environ)
    f = DEPLOY / '.env'
    if f.exists():
        for line in f.read_text().splitlines():
            if '=' in line and not line.lstrip().startswith('#'):
                k, v = line.split('=', 1)
                vals.setdefault(k.strip(), v.strip().strip('"'))
    return vals


E = env()
SHARED = E.get('CMX_ROLLE') == 'vpn'
MGMT = os.environ.get('CMX_NETBIRD_URL') or f"http://127.0.0.1:{E.get('CMX_NETBIRD_PORT', '1412')}"


def die(msg):
    print(f'✗ NetBird: {msg}')
    sys.exit(1)


def secret(name):
    p = SECRETS / name
    return p.read_text().strip() if p.exists() else ''


def put_secret(name, value):
    p = SECRETS / name
    umask = os.umask(0o077)
    try:
        p.write_text(value)
    finally:
        os.umask(umask)
    os.chmod(p, 0o600)


def call(method, path, body=None, token=None, ok404=False):
    req = Request(MGMT + path, method=method, data=None if body is None else json.dumps(body).encode())
    req.add_header('Accept', 'application/json')
    if body is not None:
        req.add_header('Content-Type', 'application/json')
    if token:
        req.add_header('Authorization', f'Token {token}')
    try:
        with urlopen(req, timeout=20) as r:
            data = r.read()
            return json.loads(data) if data.strip() else None
    except HTTPError as e:
        if ok404 and e.code == 404:
            return None
        text = e.read().decode(errors='replace')[:300]
        die(f'{method} {path} → {e.code} {text}')
    except URLError as e:
        die(f'Management nicht erreichbar ({MGMT}): {e.reason}')


def wait_ready(limit=180):
    end = time.time() + limit
    while True:
        try:
            with urlopen(MGMT + '/api/instance', timeout=5) as r:
                return json.loads(r.read())
        except Exception:
            if time.time() > end:
                die(f'Management antwortet nach {limit} s nicht')
            time.sleep(3)


def days_left(iso):
    try:
        t = datetime.fromisoformat(iso.replace('Z', '+00:00'))
    except Exception:
        return 0
    return (t - datetime.now(timezone.utc)).days


def token():
    """Zugriffs-Token des CMX-Kontos (Ersteinrichtung, danach jährlich erneuert)."""
    inst = wait_ready()
    pat = secret('netbird_pat')
    if inst.get('setup_required'):
        base = E.get('CMX_BASE_DOMAIN', '')
        if not base:
            die('CMX_BASE_DOMAIN fehlt')
        pw = secret('netbird_owner_password') or rnd.token_urlsafe(32)
        put_secret('netbird_owner_password', pw)
        r = call('POST', '/api/setup', {'email': f'netbird@{base}', 'name': 'CMX One', 'password': pw, 'create_pat': True, 'pat_expire_in': 365})
        pat = (r or {}).get('personal_access_token') or ''
        if not pat:
            die('Ersteinrichtung lieferte kein Zugriffs-Token (NB_SETUP_PAT_ENABLED?)')
        put_secret('netbird_pat', pat)
        print('✓ NetBird: Konto eingerichtet')
    if not pat:
        die('Zugriffs-Token fehlt (secrets/netbird_pat) – NetBird wurde ausserhalb von CMX eingerichtet')
    me = call('GET', '/api/users/current', token=pat)
    toks = call('GET', f"/api/users/{me['id']}/tokens", token=pat) or []
    cur = [t for t in toks if days_left(t.get('expiration_date', '')) > RENEW_DAYS]
    if not cur:
        r = call('POST', f"/api/users/{me['id']}/tokens", {'name': 'CMX One', 'expires_in': 365}, token=pat)
        new = (r or {}).get('plain_token') or ''
        if not new:
            die('neues Zugriffs-Token fehlt')
        put_secret('netbird_pat', new)
        for t in toks:
            call('DELETE', f"/api/users/{me['id']}/tokens/{t['id']}", token=new, ok404=True)
        pat = new
        print('✓ NetBird: Zugriffs-Token erneuert (1 Jahr)')
    return pat, me


def group_id(pat, name, create=True):
    for g in call('GET', '/api/groups', token=pat) or []:
        if g.get('name') == name:
            return g['id']
    if not create:
        return None
    return call('POST', '/api/groups', {'name': name}, token=pat)['id']


def ensure_idp(pat):
    issuer = E.get('CMX_OIDC_ISSUER', '').rstrip('/')
    client_secret = secret('netbird_oidc_secret')
    if not issuer or not client_secret:
        die('Pocket ID (CMX_OIDC_ISSUER, secrets/netbird_oidc_secret) fehlt')
    want = {'type': 'pocketid', 'name': IDP_NAME, 'issuer': issuer, 'client_id': 'cmx-netbird', 'client_secret': client_secret}
    have = [i for i in call('GET', '/api/identity-providers', token=pat) or [] if i.get('name') == IDP_NAME]
    # Secret ist nicht lesbar: bei jedem Lauf setzen (gleicher Wert ändert nichts)
    if have:
        call('PUT', f"/api/identity-providers/{have[0]['id']}", want, token=pat)
    else:
        call('POST', '/api/identity-providers', want, token=pat)
    print('✓ NetBird: Anmeldung über Pocket ID')


def ensure_policy(pat, gids):
    """je Regel eine eigene Richtlinie (NetBird übernimmt nur die erste Regel einer Richtlinie)"""
    want = {
        POLICIES[0]: ('Administratoren erreichen den CMX-Server', [gids[ADMIN_GROUP]], [gids[SERVER_GROUP]], None),
        POLICIES[1]: ('Administratoren und der CMX-Server (Termix) erreichen die Hosting-Server',
                      # im gemeinsamen Netz bekommt jeder CMX-One-Server seine eigene Regel (cmd_code)
                      [gids[ADMIN_GROUP]] + ([] if SHARED else [gids[SERVER_GROUP]]), [gids[HOSTING_GROUP]], None),
        POLICIES[2]: ('Mitglieder der Tool-Gruppen erreichen nur die Weboberflächen des CMX-Servers (Regel 97)',
                      [gids[TOOLS_GROUP]], [gids[SERVER_GROUP]], ['80', '443']),
    }
    pols = call('GET', '/api/policies', token=pat) or []
    put_policies(pat, pols, want)
    # Vorgabe „alle mit allen“ entfernen, sobald die eigenen Regeln stehen
    for p in pols:
        if p.get('name') in OLD_POLICIES:
            call('DELETE', f"/api/policies/{p['id']}", token=pat, ok404=True)


def put_policies(pat, pols, want):
    for name, (desc, src, dst, ports) in want.items():
        rule = {'name': name, 'enabled': True, 'action': 'accept', 'bidirectional': False, 'protocol': 'tcp' if ports else 'all',
                'sources': src, 'destinations': dst}
        if ports:
            rule['ports'] = ports
        body = {'name': name, 'description': desc, 'enabled': True, 'rules': [rule]}
        mine = [p for p in pols if p.get('name') == name]
        if mine:
            call('PUT', f"/api/policies/{mine[0]['id']}", body, token=pat)
        else:
            call('POST', '/api/policies', body, token=pat)


def groups(pat):
    return {n: group_id(pat, n) for n in (SERVER_GROUP, HOSTING_GROUP, ADMIN_GROUP, TOOLS_GROUP)}


def ensure_setup_keys(pat, gids):
    keys = call('GET', '/api/setup-keys', token=pat) or []
    for name, file in KEYS.items():
        if SHARED and name == HOSTING_GROUP:
            continue  # Website-Server bekommen den Schlüssel ihres CMX-One-Servers (cmd_code)
        mine = [k for k in keys if k.get('name') == name and not k.get('revoked') and k.get('valid', True)]
        good = [k for k in mine if days_left(k.get('expires', '')) > RENEW_DAYS and k.get('auto_groups') == [gids[name]]]
        if good and secret(file):
            continue
        r = call('POST', '/api/setup-keys', {'name': name, 'type': 'reusable', 'expires_in': 31536000, 'auto_groups': [gids[name]],
                                             'usage_limit': 0, 'ephemeral': False}, token=pat)
        if not (r or {}).get('key'):
            die('Einrichtungsschlüssel fehlt')
        put_secret(file, r['key'])
        for k in mine:
            call('PUT', f"/api/setup-keys/{k['id']}", {'revoked': True, 'auto_groups': k.get('auto_groups') or [gids[name]]}, token=pat)
        print(f'✓ NetBird: Einrichtungsschlüssel {name} erneuert (1 Jahr)')


def member_lists():
    """E-Mail-Listen aus Pocket ID (cmx.sh tool-groups/admin-sync) oder None, solange es sie noch nicht gibt"""
    p = SECRETS / 'netbird_users.json'
    if not p.exists():
        return None
    try:
        d = json.loads(p.read_text())
        return {k: {str(e).strip().lower() for e in d.get(k) or []} for k in ('admins', 'tools')}
    except Exception:
        die('secrets/netbird_users.json ist ungültig (sudo ./cmx.sh tool-groups)')


def promote_users(pat, gids):
    """Benutzer aus Pocket ID (bei NetBird anmelden dürfen cmx_admin und die Tool-Gruppen): Administratoren werden
    NetBird-Administrator mit Geräten in CMX-Admins (alle Server); alle anderen normale Benutzer mit Geräten in CMX-Tools
    (nur Web des CMX-Servers). Gilt auch für Geräte, die vor diesem Lauf verbunden wurden; wer kein Administrator mehr
    ist, verliert die Rolle und seine Geräte kommen aus CMX-Admins (Regel 97)."""
    admin_gid, tools_gid = gids[ADMIN_GROUP], gids[TOOLS_GROUP]
    lists = member_lists()
    n, admins, tools = 0, set(), set()
    for u in call('GET', '/api/users', token=pat) or []:
        if u.get('is_service_user') or u.get('is_blocked') or u.get('idp_id') in (None, '', 'local'):
            continue
        email = str(u.get('email') or '').strip().lower()
        if lists is not None and not email:
            continue  # ohne E-Mail nicht zuzuordnen: unverändert lassen
        is_admin = lists is None or email in lists['admins'] or u.get('role') == 'owner'
        (admins if is_admin else tools).add(u['id'])
        groups_now = set(u.get('auto_groups') or [])
        if is_admin:
            role = u.get('role') if u.get('role') in ('owner', 'admin') else 'admin'
            want = (groups_now | {admin_gid}) - {tools_gid}
        else:
            role = 'user'
            want = (groups_now | {tools_gid}) - {admin_gid}
        if u.get('role') == role and groups_now == want:
            continue
        call('PUT', f"/api/users/{u['id']}", {'role': role, 'auto_groups': sorted(want), 'is_blocked': False}, token=pat)
        n += 1
    if n:
        print(f'✓ NetBird: {n} Benutzer aus Pocket ID abgeglichen ({len(admins)} Administrator(en), {len(tools)} nur CMX-Server)')
    peers = call('GET', '/api/peers', token=pat) or []
    for gid, name, mine, other in ((admin_gid, ADMIN_GROUP, admins, tools), (tools_gid, TOOLS_GROUP, tools, admins)):
        g = call('GET', f'/api/groups/{gid}', token=pat) or {}
        have = {p.get('id') for p in g.get('peers') or []}
        want = (have | {p['id'] for p in peers if p.get('user_id') in mine}) - {p['id'] for p in peers if p.get('user_id') in other}
        if want != have:
            call('PUT', f'/api/groups/{gid}', {'name': name, 'peers': sorted(want)}, token=pat)


def cmd_setup():
    pat, _ = token()
    ensure_idp(pat)
    gids = groups(pat)
    ensure_policy(pat, gids)
    ensure_setup_keys(pat, gids)
    promote_users(pat, gids)
    print('✓ NetBird: Gruppen und Regel, Einrichtungsschlüssel für diesen Server und die Hosting-Server bereit')


def put_zone(pat, domain, records):
    """DNS-Zone einer Domain für die Geräte; records: Name → IP. None = Eintrag lassen, wie er ist"""
    groups_ = [group_id(pat, ADMIN_GROUP), group_id(pat, TOOLS_GROUP)]
    zones = [z for z in call('GET', '/api/dns/zones', token=pat) or [] if z.get('domain') == domain]
    body = {'name': ZONE_NAME if not SHARED else f'{ZONE_NAME} {domain}', 'domain': domain, 'enabled': True, 'enable_search_domain': False,
            'distribution_groups': groups_}
    if zones and all(zones[0].get(k) == v for k, v in body.items() if k != 'distribution_groups') and sorted(zones[0].get('distribution_groups') or []) == sorted(groups_):
        zid = zones[0]['id']
    else:
        zid = (call('PUT', f"/api/dns/zones/{zones[0]['id']}", body, token=pat) if zones else call('POST', '/api/dns/zones', body, token=pat))['id']
    have = {r['name'].rstrip('.'): r for r in call('GET', f'/api/dns/zones/{zid}/records', token=pat) or []}
    for n, ip in records.items():
        r = have.pop(n, None)
        if ip is None:
            continue
        rec = {'name': n, 'type': 'A', 'content': ip, 'ttl': 300}
        if not r:
            call('POST', f'/api/dns/zones/{zid}/records', rec, token=pat)
        elif r.get('content') != ip or r.get('type') != 'A':
            call('PUT', f"/api/dns/zones/{zid}/records/{r['id']}", rec, token=pat)
    for r in have.values():
        call('DELETE', f"/api/dns/zones/{zid}/records/{r['id']}", token=pat, ok404=True)


def cmd_dns(ip):
    import ipaddress
    try:
        if not ipaddress.ip_address(ip) in ipaddress.ip_network('100.64.0.0/10'):
            die(f'{ip} ist keine NetBird-Adresse')
    except ValueError:
        die(f'ungültige Adresse {ip!r}')
    base = E.get('CMX_BASE_DOMAIN', '')
    names = sorted({n.strip().lower().rstrip('.') for n in E.get('CMX_VPN_NAMES', '').split() if n.strip()})
    names = [n for n in names if n == base or n.endswith('.' + base)]
    pat, _ = token()
    put_zone(pat, base, {n: ip for n in names})
    print(f'✓ NetBird: {len(names)} Verwaltungsadressen zeigen im NetBird-Netz auf {ip}')


# ---------------------------------------------------------------- gemeinsamer VPN-Server (Regel 181)
def members(pat):
    """aufgenommene CMX-One-Server: {domain: [Geräte der Gruppe „CMX-Server <domain>“]}"""
    pre = SERVER_GROUP + ' '
    peers = call('GET', '/api/peers', token=pat) or []
    out = {}
    for g in call('GET', '/api/groups', token=pat) or []:
        name = g.get('name') or ''
        if name.startswith(pre) and DOMAIN_RE.fullmatch(name[len(pre):]):
            out[name[len(pre):]] = [p for p in peers if g['id'] in [x.get('id') for x in p.get('groups') or []]]
    return out


def new_key(pat, name, gids, **kw):
    r = call('POST', '/api/setup-keys', {'name': name, 'auto_groups': gids, 'ephemeral': False, **kw}, token=pat) or {}
    if not r.get('key'):
        die('Einrichtungsschlüssel fehlt')
    return r['key']


def cmd_code(domain):
    if not SHARED:
        die('Beitrittscodes gibt nur der gemeinsame VPN-Server aus')
    if not DOMAIN_RE.fullmatch(domain):
        die(f'ungültige Hauptdomain {domain!r}')
    pat, _ = token()
    gids = groups(pat)
    srv, web = f'{SERVER_GROUP} {domain}', f'{HOSTING_GROUP} {domain}'
    sid, wid = group_id(pat, srv), group_id(pat, web)
    put_policies(pat, call('GET', '/api/policies', token=pat) or [], {
        f'{POLICIES[1]} {domain}': (f'CMX One von {domain} (Termix) erreicht nur seine eigenen Website-Server', [sid], [wid], None)})
    # frühere, noch nicht benutzte Codes dieses Servers ungültig machen; der Schlüssel der Website-Server bleibt gültig, weil
    # ein schon beigetretener CMX-One-Server ihn noch braucht
    for k in call('GET', '/api/setup-keys', token=pat) or []:
        if k.get('name') == srv and not k.get('revoked') and k.get('valid', True):
            call('PUT', f"/api/setup-keys/{k['id']}", {'revoked': True, 'auto_groups': k.get('auto_groups') or [sid]}, token=pat)
    data = {'u': f"https://{E['CMX_VPN_HOST']}", 'd': domain,
            's': new_key(pat, srv, [gids[SERVER_GROUP], sid], type='one-off', expires_in=CODE_DAYS * 86400, usage_limit=1),
            'h': new_key(pat, web, [gids[HOSTING_GROUP], wid], type='reusable', expires_in=0, usage_limit=0)}
    print(f'✓ Beitrittscode für {domain}: gilt einmal, {CODE_DAYS} Tage')
    print('code=' + CODE_PREFIX + base64.urlsafe_b64encode(json.dumps(data, separators=(',', ':')).encode()).decode().rstrip('='))


def resolve(name):
    """öffentliche IPv4 eines Namens; '' = gibt es nicht, None = keine Auskunft"""
    try:
        return socket.gethostbyname(name)
    except socket.gaierror as e:
        return '' if e.errno in (socket.EAI_NONAME, getattr(socket, 'EAI_NODATA', -5)) else None


def cmd_zonen():
    """Nur Adressen, die öffentlich auf denselben Server zeigen wie one.<domain>: Liegt z. B. mail.<domain> bei einem anderen
    Anbieter, bleibt sie auch im VPN dort."""
    pat, _ = token()
    n = 0
    for domain, peers in members(pat).items():
        if not peers:
            continue
        best = max(peers, key=lambda p: (bool(p.get('connected')), str(p.get('last_seen') or '')))
        home = resolve(f'one.{domain}')
        rec = {}
        for x in LOCKED_NAMES:
            name = f'{x}.{domain}'
            at = resolve(name) if home else None
            if at is None:
                rec[name] = None      # keine Auskunft: bestehenden Eintrag nicht anrühren
            elif at == home:
                rec[name] = best['ip'].split('/')[0]
        put_zone(pat, domain, rec)
        n += 1
    # der VPN-Server selbst für seine Wartung: ssh <benutzer>@server.netz.<domain>
    host = E.get('CMX_VPN_HOST', '')
    mine = [p for p in call('GET', '/api/peers', token=pat) or [] if str(p.get('hostname') or p.get('name') or '').endswith('-vpn')]
    if host and mine:
        put_zone(pat, f'server.{host}', {f'server.{host}': max(mine, key=lambda p: bool(p.get('connected')))['ip'].split('/')[0]})
    print(f'✓ NetBird: Verwaltungsadressen von {n} CMX-One-Server(n) abgeglichen')


def cmd_server():
    for domain, peers in sorted(members(token()[0]).items()):
        print(f"{domain}: {'verbunden' if any(p.get('connected') for p in peers) else 'aufgenommen, nicht verbunden' if peers else 'Code ausgegeben, noch nicht beigetreten'}")


def cmd_status():
    try:
        pat, _ = token()
        gid = group_id(pat, ADMIN_GROUP, create=False)
        peers = call('GET', '/api/peers', token=pat) or []
    except SystemExit:
        print(json.dumps({'ok': False, 'devices': 0}))
        return
    dev = [p for p in peers if gid and gid in [g.get('id') for g in p.get('groups') or []]
           and (p.get('connected') or not str(p.get('last_seen', '')).startswith('0001'))]
    print(json.dumps({'ok': True, 'devices': len(dev)}))


if __name__ == '__main__':
    a = sys.argv[1:] or ['setup']
    if a[0] == 'setup':
        cmd_setup()
    elif a[0] == 'dns' and len(a) == 2:
        cmd_dns(a[1])
    elif a[0] == 'code' and len(a) == 2:
        cmd_code(a[1].strip().lower())
    elif a[0] == 'zonen' and SHARED:
        cmd_zonen()
    elif a[0] == 'server' and SHARED:
        cmd_server()
    elif a[0] == 'users':
        pat = token()[0]
        promote_users(pat, groups(pat))
    elif a[0] == 'pflege':
        pat = token()[0]
        gids = groups(pat)
        promote_users(pat, gids)
        ensure_setup_keys(pat, gids)
    elif a[0] == 'status':
        cmd_status()
    else:
        print(__doc__)
        sys.exit(2)
