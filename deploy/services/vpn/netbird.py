#!/usr/bin/env python3
"""NetBird (VPN) für CMX One einrichten und abfragen (20.12.2026). Aufruf als root aus deploy/, wiederholbar.

  python3 services/vpn/netbird.py setup     Konto + Zugriffs-Token, Pocket ID als Anmeldung, Gruppe und Regel der
                                            Server, Einrichtungsschlüssel für diesen Server (secrets/netbird_setup_key)
                                            und die Hosting-Server (secrets/netbird_hosting_setup_key)
  python3 services/vpn/netbird.py dns <ip>  DNS-Zone der Basisdomain für die Geräte: Verwaltungsadressen → <ip>
                                            (NetBird-IP des CMX-Servers); Namen aus CMX_VPN_NAMES (Leerzeichen)
  python3 services/vpn/netbird.py users     Benutzer aus Pocket ID (nur cmx_admin) zu NetBird-Administratoren machen
  python3 services/vpn/netbird.py pflege    wie users, dazu Zugriffs-Token und Einrichtungsschlüssel rechtzeitig erneuern
                                            (alle 5 Minuten über cmx.sh vpn-sperre)
  python3 services/vpn/netbird.py status    JSON: {"ok", "devices"} – Geräte der Administratoren (Gruppe CMX-Admins),
                                            die schon einmal verbunden waren (für die Sperre, lock.sh)

Zugriff (Richtlinien „CMX: Verwaltung“ und „CMX: Hosting-Server“, nur in eine Richtung): Administratoren → CMX-Server und Hosting-Server,
CMX-Server → Hosting-Server (Termix). Hosting-Server erreichen den CMX-Server und einander nicht; Geräte einander nicht.

Werte aus deploy/.env: CMX_BASE_DOMAIN, CMX_VPN_HOST, CMX_OIDC_ISSUER, CMX_NETBIRD_PORT (Management lokal).
Geheimnisse nur in deploy/secrets/ (0600), nie in der Ausgabe: netbird_pat, netbird_owner_password,
netbird_oidc_secret (Client cmx-netbird in Pocket ID), netbird_setup_key, netbird_hosting_setup_key.
"""
import json
import os
import secrets as rnd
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
POLICIES = ('CMX: Verwaltung', 'CMX: Hosting-Server')
OLD_POLICIES = ('Default', 'CMX: Zugriff auf die Server')
KEYS = {SERVER_GROUP: 'netbird_setup_key', HOSTING_GROUP: 'netbird_hosting_setup_key'}
IDP_NAME = 'Pocket ID'
ZONE_NAME = 'CMX One'
RENEW_DAYS = 60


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
        POLICIES[0]: ('Administratoren erreichen den CMX-Server', [gids[ADMIN_GROUP]], [gids[SERVER_GROUP]]),
        POLICIES[1]: ('Administratoren und der CMX-Server (Termix) erreichen die Hosting-Server',
                      [gids[ADMIN_GROUP], gids[SERVER_GROUP]], [gids[HOSTING_GROUP]]),
    }
    pols = call('GET', '/api/policies', token=pat) or []
    for name, (desc, src, dst) in want.items():
        rule = {'name': name, 'enabled': True, 'action': 'accept', 'bidirectional': False, 'protocol': 'all',
                'sources': src, 'destinations': dst}
        body = {'name': name, 'description': desc, 'enabled': True, 'rules': [rule]}
        mine = [p for p in pols if p.get('name') == name]
        if mine:
            call('PUT', f"/api/policies/{mine[0]['id']}", body, token=pat)
        else:
            call('POST', '/api/policies', body, token=pat)
    # Vorgabe „alle mit allen“ entfernen, sobald die eigenen Regeln stehen
    for p in pols:
        if p.get('name') in OLD_POLICIES:
            call('DELETE', f"/api/policies/{p['id']}", token=pat, ok404=True)


def groups(pat):
    return {n: group_id(pat, n) for n in (SERVER_GROUP, HOSTING_GROUP, ADMIN_GROUP)}


def ensure_setup_keys(pat, gids):
    keys = call('GET', '/api/setup-keys', token=pat) or []
    for name, file in KEYS.items():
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


def promote_users(pat, admin_gid):
    """Benutzer aus Pocket ID (dort dürfen nur cmx_admin sich bei NetBird anmelden): NetBird-Administrator, ihre Geräte in
    die Gruppe CMX-Admins (auch Geräte, die vor diesem Lauf verbunden wurden)"""
    n, users = 0, set()
    for u in call('GET', '/api/users', token=pat) or []:
        if u.get('is_service_user') or u.get('is_blocked') or u.get('idp_id') in (None, '', 'local'):
            continue
        users.add(u['id'])
        groups_now = u.get('auto_groups') or []
        if u.get('role') in ('owner', 'admin') and admin_gid in groups_now:
            continue
        role = u.get('role') if u.get('role') in ('owner', 'admin') else 'admin'
        call('PUT', f"/api/users/{u['id']}", {'role': role, 'auto_groups': sorted(set(groups_now) | {admin_gid}), 'is_blocked': False}, token=pat)
        n += 1
    if n:
        print(f'✓ NetBird: {n} Benutzer aus Pocket ID als Administrator')
    g = call('GET', f'/api/groups/{admin_gid}', token=pat) or {}
    have = {p.get('id') for p in g.get('peers') or []}
    want = have | {p['id'] for p in call('GET', '/api/peers', token=pat) or [] if p.get('user_id') in users}
    if want != have:
        call('PUT', f'/api/groups/{admin_gid}', {'name': ADMIN_GROUP, 'peers': sorted(want)}, token=pat)


def cmd_setup():
    pat, _ = token()
    ensure_idp(pat)
    gids = groups(pat)
    ensure_policy(pat, gids)
    ensure_setup_keys(pat, gids)
    promote_users(pat, gids[ADMIN_GROUP])
    print('✓ NetBird: Gruppen und Regel, Einrichtungsschlüssel für diesen Server und die Hosting-Server bereit')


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
    admin_gid = group_id(pat, ADMIN_GROUP)
    zones = [z for z in call('GET', '/api/dns/zones', token=pat) or [] if z.get('domain') == base]
    body = {'name': ZONE_NAME, 'domain': base, 'enabled': True, 'enable_search_domain': False, 'distribution_groups': [admin_gid]}
    zone = call('PUT', f"/api/dns/zones/{zones[0]['id']}", body, token=pat) if zones else call('POST', '/api/dns/zones', body, token=pat)
    zid = zone['id']
    have = {r['name'].rstrip('.'): r for r in call('GET', f'/api/dns/zones/{zid}/records', token=pat) or []}
    for n in names:
        r = have.pop(n, None)
        rec = {'name': n, 'type': 'A', 'content': ip, 'ttl': 300}
        if not r:
            call('POST', f'/api/dns/zones/{zid}/records', rec, token=pat)
        elif r.get('content') != ip or r.get('type') != 'A':
            call('PUT', f"/api/dns/zones/{zid}/records/{r['id']}", rec, token=pat)
    for r in have.values():
        call('DELETE', f"/api/dns/zones/{zid}/records/{r['id']}", token=pat, ok404=True)
    print(f'✓ NetBird: {len(names)} Verwaltungsadressen zeigen im NetBird-Netz auf {ip}')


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
    elif a[0] == 'users':
        pat = token()[0]
        promote_users(pat, group_id(pat, ADMIN_GROUP))
    elif a[0] == 'pflege':
        pat = token()[0]
        gids = groups(pat)
        promote_users(pat, gids[ADMIN_GROUP])
        ensure_setup_keys(pat, gids)
    elif a[0] == 'status':
        cmd_status()
    else:
        print(__doc__)
        sys.exit(2)
