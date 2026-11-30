#!/usr/bin/env python3
"""OIDC-Client für CMX One Next in Pocket ID (v2) anlegen oder abgleichen.

  python3 deploy/pocket-client.py --pocket http://127.0.0.1:1411 --origin https://one.example.ch \\
      --client-id cmx-one --groups cmx_admin,cmx_member,cmx_readonly [--create-groups] [--bootstrap-admins] < api-key

Der API-Schlüssel kommt über stdin (nie als Argument). Das Client-Secret landet ausschliesslich in
deploy/secrets/oidc_client_secret (0600). Ein vorhandenes, in Pocket ID noch aktives Secret wird nicht rotiert.
--bootstrap-admins: ist die erste Gruppe (Admin) leer, werden die Pocket-ID-Administratoren hinzugefügt.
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


class Pocket:
    def __init__(self, base, key):
        self.base, self.key = base.rstrip('/') + '/api', key

    def __call__(self, method, path, data=None):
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
    a = ap.parse_args()
    origin = a.origin.rstrip('/')
    if not origin.startswith('https://'):
        raise SystemExit('--origin muss https verwenden.')
    key = sys.stdin.readline().strip()
    if not key:
        raise SystemExit('API-Schlüssel über stdin fehlt.')
    api = Pocket(a.pocket, key)
    cid = a.client_id

    # Gruppen
    wanted = [g.strip() for g in a.groups.split(',') if g.strip()]
    groups = {g['name']: g['id'] for g in api.all('/user-groups')}
    for name, role in zip(wanted, ('admin', 'member', 'readonly')):
        if name not in groups and a.create_groups:
            groups[name] = api('POST', '/user-groups', {'name': name, 'friendlyName': FRIENDLY[role]})['id']
            print(f'Gruppe {name} angelegt.')
    missing = [g for g in wanted if g not in groups]
    if missing:
        raise SystemExit('Gruppen fehlen in Pocket ID: ' + ', '.join(missing) + ' (oder --create-groups)')

    # Client
    payload = {
        'name': a.name,
        'callbackURLs': [origin + '/auth/callback'],
        'logoutCallbackURLs': [origin + '/'],
        'launchURL': origin + '/',
        'backchannelLogoutURL': origin + '/auth/backchannel-logout',
        'isPublic': False, 'pkceEnabled': True, 'skipConsent': True,
        'isGroupRestricted': bool(wanted),
    }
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
        api('PUT', f'/oidc/clients/{cid}/allowed-user-groups', {'userGroupIds': sorted(groups[g] for g in wanted)})
        print('Anmeldung erlaubt für: ' + ', '.join(wanted))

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


if __name__ == '__main__':
    main()
