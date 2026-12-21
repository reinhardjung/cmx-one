#!/usr/bin/env python3
"""OIDC-Client für CMX One Next in Pocket ID (v2 und v3) anlegen oder abgleichen.

  python3 deploy/pocket-client.py --pocket http://127.0.0.1:1411 --origin https://one.example.ch \\
      --client-id cmx-one --groups cmx_admin,cmx_member,cmx_readonly [--create-groups] [--bootstrap-admins] < api-key

Der API-Schlüssel kommt über stdin (nie als Argument). Das Client-Secret landet ausschliesslich in
deploy/secrets/oidc_client_secret (0600). Ein vorhandenes, in Pocket ID noch aktives Secret wird nicht rotiert.
--bootstrap-admins: ist die erste Gruppe (Admin) leer, werden die Pocket-ID-Administratoren hinzugefügt.
--sync-admins: jeden Pocket-ID-Administrator in die erste Gruppe aufnehmen (auch wenn sie nicht leer ist; niemand wird entfernt).
--admins-only: nur den Abgleich der Administratoren, ohne Client (für den nächtlichen Timer, deploy/cmx.sh admin-sync).
--verify-admin-emails: E-Mail der Mitglieder der Admin-Gruppe als bestätigt markieren. Pocket ID meldet sonst
  email_verified=false, und manche Dienste lehnen die Anmeldung dann ab (sso_error=email_unverified).
Weitere Clients (z. B. Termix): --callback, --logout-callback, --no-backchannel und --secret-file.
--branding: Standardlogo und Anmeldebild (assets/branding) hochladen.
--tool-groups <datei>: Gruppe je Tool (Regel 97, deploy/tool-groups.txt): fehlende Gruppen anlegen und jede Tool-Gruppe bei
  ihrem Client (sofern in Pocket ID vorhanden) und bei cmx-netbird zusätzlich erlauben, ohne Client sonst zu ändern.
  Tool-Gruppen bleiben bei jedem späteren Abgleich eines Clients erhalten (nie entfernt).
  Mit --verify-admin-emails auch die E-Mail der Mitglieder der Tool-Gruppen als bestätigt markieren.
--member-lists <datei>: E-Mail-Adressen der Admin-Gruppe (erste aus --groups) und der Tool-Gruppen als JSON
  {"admins": […], "tools": […]} für NetBird (services/vpn/netbird.py: Administrator oder nur CMX-Server).
Pocket ID 3 (20.12.2026): Verwaltungs-Schnittstelle unter /api/admin/… (users, user-groups, clients statt oidc/clients,
application-assets statt application-images). Die Version wird beim ersten Aufruf erkannt; die Pfade im Skript bleiben v2.
"""
import argparse
import json
import os
import sys
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

SECRET = Path(__file__).resolve().parent / 'secrets' / 'oidc_client_secret'
FRIENDLY = {'admin': 'CMX Administration', 'member': 'CMX Mitarbeit', 'readonly': 'CMX Nur lesen'}
TOOL_PREFIX = 'cmx_tool_'


# v2-Pfad → v3-Pfad (Pocket ID 3 hat die Verwaltung unter /api/admin; Anmelde-Endpunkte unverändert)
V3_PATHS = (('/oidc/clients', '/admin/clients'), ('/user-groups', '/admin/user-groups'), ('/users', '/admin/users'),
            ('/application-images', '/admin/application-assets'))


class Pocket:
    def __init__(self, base, key):
        self.base, self.key = base.rstrip('/') + '/api', key
        self.v3 = None

    def path(self, path):
        """v2-Pfad, bei Pocket ID 3 auf /admin/… umgeschrieben (Version beim ersten Aufruf erkennen)"""
        if self.v3 is None:
            req = Request(self.base + '/admin/users?pagination%5Blimit%5D=1', headers={'X-API-Key': self.key})
            try:
                with urlopen(req, timeout=30) as res:
                    res.read()
                self.v3 = True
            except HTTPError as e:
                if e.code != 404:
                    raise SystemExit(f'Pocket ID: GET /api/admin/users → HTTP {e.code}') from None
                self.v3 = False
        if self.v3:
            for old, new in V3_PATHS:
                if path == old or path.startswith(old + '/') or path.startswith(old + '?'):
                    return new + path[len(old):]
        return path

    def __call__(self, method, path, data=None):
        path = self.path(path)
        body = None if data is None else json.dumps(data).encode()
        req = Request(self.base + path, data=body, method=method,
                      headers={'X-API-Key': self.key, 'Content-Type': 'application/json'})
        try:
            with urlopen(req, timeout=30) as res:
                raw = res.read()
                return json.loads(raw) if raw else None
        except HTTPError as e:
            # Antworttext nicht ausgeben: er kann Secrets enthalten.
            raise SystemExit(f'Pocket ID: {method} /api{path.split("?")[0]} → HTTP {e.code}') from None

    def upload(self, path, file):
        """Bild als multipart/form-data (Feld „file“) hochladen."""
        path = self.path(path)
        boundary = 'cmx' + os.urandom(12).hex()
        name = Path(file).name
        mime = {'.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon'}.get(Path(file).suffix.lower(), 'application/octet-stream')
        body = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\nContent-Type: {mime}\r\n\r\n').encode() + Path(file).read_bytes() + f'\r\n--{boundary}--\r\n'.encode()
        req = Request(self.base + path, data=body, method='PUT', headers={'X-API-Key': self.key, 'Content-Type': f'multipart/form-data; boundary={boundary}'})
        try:
            with urlopen(req, timeout=60) as res:
                res.read()
        except HTTPError as e:
            raise SystemExit(f'Pocket ID: PUT /api{path.split("?")[0]} → HTTP {e.code}') from None

    def all(self, path):
        page, items = 1, []
        while True:
            res = self('GET', path + '?' + urlencode({'pagination[page]': page, 'pagination[limit]': 100}))
            if isinstance(res, list):
                return res
            items += res['data']
            if len(res['data']) < 100:
                return items
            page += 1


def save_secret(value):
    SECRET.parent.mkdir(mode=0o700, exist_ok=True)
    fd = os.open(SECRET, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as f:
        f.write(value)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--pocket', required=True, help='Basis-URL von Pocket ID (intern, z. B. http://127.0.0.1:1411)')
    ap.add_argument('--origin', required=True, help='öffentliche Adresse von CMX One Next (https://…)')
    ap.add_argument('--client-id', default='cmx-one')
    ap.add_argument('--name', default='CMX One')
    ap.add_argument('--groups', default='', help='Gruppen Admin,Mitarbeit,Nur-lesen (Komma-Liste), die sich anmelden dürfen')
    ap.add_argument('--create-groups', action='store_true', help='fehlende Gruppen anlegen')
    ap.add_argument('--bootstrap-admins', action='store_true', help='leere Admin-Gruppe mit den Pocket-ID-Administratoren füllen')
    ap.add_argument('--sync-admins', action='store_true', help='alle Pocket-ID-Administratoren in die Admin-Gruppe aufnehmen')
    ap.add_argument('--admins-only', action='store_true', help='nur Administratoren abgleichen, keinen Client anlegen/ändern')
    ap.add_argument('--verify-admin-emails', action='store_true', help='E-Mail der Admin-Gruppe in Pocket ID als bestätigt markieren')
    ap.add_argument('--branding', default='', help='Ordner mit cmx-logo.png und pocket-id/anmeldung.png: Logo und Anmeldebild hochladen')
    ap.add_argument('--callback', default='', help='Redirect-URI (Standard: <origin>/auth/callback)')
    ap.add_argument('--logout-callback', default='', help='Abmelde-Weiterleitung (Standard: <origin>/)')
    ap.add_argument('--launch', default='', help='Start-Adresse für „Meine Apps“ (Standard: <origin>/)')
    ap.add_argument('--no-backchannel', action='store_true', help='kein Back-Channel-Logout (Client ohne diese Schnittstelle)')
    ap.add_argument('--no-pkce', action='store_true', help='PKCE nicht verlangen (vertraulicher Client, dessen Anmeldung kein PKCE sendet, z. B. Forgejo)')
    ap.add_argument('--friendly', default='', help='Anzeigenamen neuer Gruppen „name=Text;name=Text“ (sonst nach Position Admin/Mitarbeit/Nur lesen)')
    ap.add_argument('--delete', action='store_true', help='Client --client-id löschen, falls vorhanden (z. B. entfernter Dienst), sonst nichts')
    ap.add_argument('--tool-groups', default='', help='Datei Gruppe|Anzeigename|Client (deploy/tool-groups.txt): Gruppen je Tool anlegen und erlauben')
    ap.add_argument('--member-lists', default='', help='Datei für die E-Mail-Listen der Admin- und Tool-Gruppen (JSON, 0600)')
    ap.add_argument('--secret-file', default='', help='Datei für das Client-Secret (Standard: deploy/secrets/oidc_client_secret)')
    a = ap.parse_args()
    global SECRET
    if a.secret_file:
        SECRET = Path(a.secret_file).resolve()
    origin = a.origin.rstrip('/')
    if not origin.startswith('https://'):
        raise SystemExit('--origin muss https verwenden.')
    key = sys.stdin.readline().strip()
    if not key:
        raise SystemExit('API-Schlüssel über stdin fehlt.')
    api = Pocket(a.pocket, key)
    cid = a.client_id
    if a.delete:
        if any(c['id'] == cid for c in api.all('/oidc/clients')):
            api('DELETE', '/oidc/clients/' + cid)
            print(f'Client {cid} gelöscht.')
        else:
            print(f'Client {cid} nicht vorhanden.')
        return

    if a.tool_groups or a.member_lists:
        if a.tool_groups:
            tool_groups(api, read_tool_groups(a.tool_groups))
        if a.verify_admin_emails:
            # wie bei der Admin-Gruppe: Mitglieder legt die Administration selbst an, ihre Adressen gelten als bestätigt
            for g in api.all('/user-groups'):
                if g['name'].startswith(TOOL_PREFIX):
                    verify_emails(api, g['name'], g['id'], warn=False)
        if a.member_lists:
            admin = next((g.strip() for g in a.groups.split(',') if g.strip()), '')
            if not admin:
                raise SystemExit('--member-lists braucht --groups (erste Gruppe = Admin).')
            member_lists(api, admin, a.member_lists)
        return

    # Gruppen
    wanted = [g.strip() for g in a.groups.split(',') if g.strip()]
    groups = {g['name']: g['id'] for g in api.all('/user-groups')}
    for name, role in zip(wanted, ('admin', 'member', 'readonly')):
        if name not in groups and a.create_groups:
            own = dict(x.split('=', 1) for x in a.friendly.split(';') if '=' in x)
            groups[name] = api('POST', '/user-groups', {'name': name, 'friendlyName': own.get(name, FRIENDLY[role])})['id']
            print(f'Gruppe {name} angelegt.')
    missing = [g for g in wanted if g not in groups]
    if missing:
        raise SystemExit('Gruppen fehlen in Pocket ID: ' + ', '.join(missing) + ' (oder --create-groups)')
    if a.admins_only:
        if not wanted:
            raise SystemExit('--admins-only braucht --groups (erste Gruppe = Admin).')
        sync_admins(api, wanted[0], groups[wanted[0]])
        if a.verify_admin_emails:
            verify_emails(api, wanted[0], groups[wanted[0]])
        return

    # Client
    payload = {
        'name': a.name,
        'callbackURLs': [c.strip() for c in a.callback.split(',') if c.strip()] or [origin + '/auth/callback'],
        'logoutCallbackURLs': [a.logout_callback or origin + '/'],
        'launchURL': a.launch or origin + '/',
        'isPublic': False, 'pkceEnabled': not a.no_pkce, 'skipConsent': True,
        'isGroupRestricted': bool(wanted),
    }
    if not a.no_backchannel:
        payload['backchannelLogoutURL'] = origin + '/auth/backchannel-logout'
    existing = next((c for c in api.all('/oidc/clients') if c['id'] == cid), None)
    if existing:
        api('PUT', '/oidc/clients/' + cid, payload)
        print(f'Client {cid} abgeglichen.')
        stored = SECRET.read_text().strip() if SECRET.is_file() else ''
        active = [s for s in api('GET', f'/oidc/clients/{cid}/secrets') or [] if s.get('isActive')]
        if stored and any(s.get('prefix') and stored.startswith(s['prefix']) for s in active):
            print('Client-Secret vorhanden und aktiv, nicht rotiert.')
        else:
            save_secret(api('POST', f'/oidc/clients/{cid}/secrets', {})['secret'])
            print(f'Neues Client-Secret in {SECRET} gespeichert.')
    else:
        created = api('POST', '/oidc/clients', {'id': cid, **payload})
        save_secret(created['createdSecret']['secret'])
        print(f'Client {cid} angelegt, Secret in {SECRET} gespeichert.')
    if wanted:
        # Tool-Gruppen (Regel 97), die tool_groups() dem Client erlaubt hat, bleiben erhalten
        keep = {g['name']: g['id'] for g in allowed_groups(api, cid) if g.get('name', '').startswith(TOOL_PREFIX)}
        ids = {groups[g] for g in wanted} | set(keep.values())
        api('PUT', f'/oidc/clients/{cid}/allowed-user-groups', {'userGroupIds': sorted(ids)})
        print('Anmeldung erlaubt für: ' + ', '.join(wanted + sorted(set(keep) - set(wanted))))

    # Erster Administrator
    if a.bootstrap_admins and wanted:
        admin_group = api('GET', '/user-groups/' + groups[wanted[0]])
        if admin_group.get('users'):
            print(f'{wanted[0]} hat bereits Mitglieder.')
        else:
            admins = [u for u in api.all('/users') if u.get('isAdmin') and not u['username'].startswith('static-api-user')]
            if not admins:
                print('Noch kein Pocket-ID-Administrator – nach der Ersteinrichtung erneut ausführen.')
            for u in admins:
                current = [g['id'] for g in (api('GET', '/users/' + u['id']).get('userGroups') or [])]
                api('PUT', f'/users/{u["id"]}/user-groups', {'userGroupIds': sorted(set(current) | {groups[wanted[0]]})})
                print(f'{u["username"]} → {wanted[0]}')

    if a.sync_admins and wanted:
        sync_admins(api, wanted[0], groups[wanted[0]])

    if a.verify_admin_emails and wanted:
        verify_emails(api, wanted[0], groups[wanted[0]])

    if a.branding:
        upload_branding(api, a.branding)


def allowed_groups(api, cid):
    """Gruppen, die sich beim Client anmelden dürfen ([{id, name, …}], leer wenn nicht eingeschränkt)"""
    return (api('GET', '/oidc/clients/' + cid) or {}).get('allowedUserGroups') or []


def read_tool_groups(file):
    """deploy/tool-groups.txt: Gruppe|Anzeigename|Client je Zeile, # = Kommentar"""
    rows = []
    for line in Path(file).read_text(encoding='utf-8').splitlines():
        if not line.strip() or line.lstrip().startswith('#'):
            continue
        parts = [x.strip() for x in line.split('|')]
        if len(parts) != 3 or not parts[0].startswith(TOOL_PREFIX) or not parts[1]:
            raise SystemExit(f'{file}: ungültige Zeile {line!r}')
        rows.append(tuple(parts))
    return rows


def tool_groups(api, rows):
    """Gruppe je Tool (Regel 97): fehlende Gruppen anlegen (vorhandene bleiben, wie sie sind) und jede Gruppe bei ihrem
    Client und bei cmx-netbird (VPN, nur zum CMX-Server) erlauben. Clients, die es noch nicht gibt, werden übersprungen; ein
    Client ohne Einschränkung (alle dürfen) bleibt so."""
    groups = {g['name']: g['id'] for g in api.all('/user-groups')}
    made = []
    for name, friendly, _ in rows:
        if name not in groups:
            groups[name] = api('POST', '/user-groups', {'name': name, 'friendlyName': friendly})['id']
            made.append(name)
    print(f'Tool-Gruppen: {len(rows)} vorhanden' + (f', neu angelegt: {", ".join(made)}' if made else ''))
    want = {}
    for name, _, client in rows:
        if client != '-':
            want.setdefault(client, set()).add(name)
        want.setdefault('cmx-netbird', set()).add(name)
    clients = {c['id'] for c in api.all('/oidc/clients')}
    for cid, names in sorted(want.items()):
        if cid not in clients:
            continue
        have = allowed_groups(api, cid)
        if not have:
            print(f'{cid}: nicht auf Gruppen eingeschränkt, unverändert')
            continue
        ids = {g['id'] for g in have}
        add = {groups[n] for n in names} - ids
        if add:
            api('PUT', f'/oidc/clients/{cid}/allowed-user-groups', {'userGroupIds': sorted(ids | add)})
            print(f'{cid}: Tool-Gruppen erlaubt ({len(add)} neu)')
        else:
            print(f'{cid}: Tool-Gruppen schon erlaubt')


def member_lists(api, admin, file):
    """E-Mail-Adressen der Admin-Gruppe und aller Tool-Gruppen (klein geschrieben) als JSON, nur für root lesbar"""
    out = {'admins': set(), 'tools': set()}
    for g in api.all('/user-groups'):
        kind = 'admins' if g['name'] == admin else 'tools' if g['name'].startswith(TOOL_PREFIX) else None
        if not kind:
            continue
        for m in api('GET', '/user-groups/' + g['id']).get('users') or []:
            email = (m.get('email') or '').strip().lower()
            if email:
                out[kind].add(email)
    path = Path(file)
    path.parent.mkdir(mode=0o700, exist_ok=True)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as f:
        json.dump({k: sorted(v) for k, v in out.items()}, f)
    print(f'Mitgliederlisten: {len(out["admins"])} Administrator(en), {len(out["tools"])} in Tool-Gruppen')


def sync_admins(api, name, gid):
    """Pocket-ID-Administratoren in die Admin-Gruppe aufnehmen. Fügt nur hinzu, entfernt nie."""
    members = {u['id'] for u in (api('GET', '/user-groups/' + gid).get('users') or [])}
    added = 0
    for u in api.all('/users'):
        if not u.get('isAdmin') or u['username'].startswith('static-api-user') or u['id'] in members:
            continue
        current = [g['id'] for g in (api('GET', '/users/' + u['id']).get('userGroups') or [])]
        api('PUT', f'/users/{u["id"]}/user-groups', {'userGroupIds': sorted(set(current) | {gid})})
        print(f'{u["username"]} → {name}')
        added += 1
    total = len(api('GET', '/user-groups/' + gid).get('users') or [])
    print(f'Administratoren abgeglichen: {added} neu, {total} Mitglied(er) in {name}.')
    warn_empty(name, total)


def verify_emails(api, name, gid, warn=True):
    """E-Mail der Mitglieder der Admin-Gruppe als bestätigt markieren (nur wer eine E-Mail hat; ändert sonst nichts)."""
    done = 0
    members = api('GET', '/user-groups/' + gid).get('users') or []
    for m in members:
        u = api('GET', '/users/' + m['id'])
        if u.get('emailVerified') or not u.get('email') or u['username'].startswith('static-api-user'):
            continue
        body = {k: u.get(k) for k in ('username', 'email', 'firstName', 'displayName', 'isAdmin', 'locale', 'disabled')}
        body['lastName'] = u.get('lastName') or ''
        body['firstName'] = body['firstName'] or ''
        body['displayName'] = body['displayName'] or ''
        body['emailVerified'] = True
        api('PUT', '/users/' + u['id'], body)
        done += 1
    if warn or done:
        print(f'{name}: {len(members)} Mitglied(er), davon {done} E-Mail neu als bestätigt markiert.')
    if warn:
        warn_empty(name, len(members))


def warn_empty(name, total):
    """Deutliche Warnung bei leerer Admin-Gruppe. Macht niemanden automatisch zum Administrator."""
    if total == 0:
        print(f'!!! WARNUNG: Die Gruppe {name} ist leer – niemand kann CMX One und die Dienste verwalten.', file=sys.stderr)
        print(f'!!! In Pocket ID unter Benutzergruppen → {name} die Administratoren von Hand aufnehmen.', file=sys.stderr)


def upload_branding(api, folder):
    """Standardlogo (hell/dunkel), Anmeldebild (Bahnhof: 2 s aus, dann an) und Standard-Avatar in Pocket ID setzen."""
    base = Path(folder)
    logo = base / 'cmx-logo.png'
    # animiertes Anmeldebild (deploy/branding.sh), sonst das beleuchtete Standbild
    login = next((f for f in (base / 'pocket-id' / 'anmeldung.png', base / 'pocket-id' / 'bahnhof-an.png') if f.is_file()),
                 base / 'pocket-id' / 'anmeldung.png')
    if logo.is_file():
        api.upload('/application-images/logo?light=true', logo)
        api.upload('/application-images/logo?light=false', logo)
        print('Logo gesetzt.')
    if login.is_file():
        api.upload('/application-images/background', login)
        print('Anmeldebild gesetzt.')
    avatar = base / 'pocket-id' / 'avatar.png'
    if avatar.is_file():
        # Standard-Profilbild für alle Benutzer ohne eigenes Bild (statt Initialen)
        api.upload('/application-images/default-profile-picture', avatar)
        print('Standard-Avatar gesetzt.')
    elif (base / 'pocket-id').is_dir():
        print('Kein Anmeldebild in assets/branding/pocket-id – Pocket ID zeigt sein Standardbild.')


if __name__ == '__main__':
    main()
