#!/usr/bin/env python3
"""OIDC-Client für CMX One Next in Pocket ID anlegen oder abgleichen.

  python3 deploy/pocket-client.py --pocket http://127.0.0.1:1411 --origin https://one.example.ch \
      --client-id cmx-one-next --groups cmx_admins,cmx_users  < api-key

Der API-Schlüssel kommt über stdin (nie als Argument). Das Client-Secret wird nur erzeugt, wenn
deploy/secrets/oidc_client_secret fehlt; es landet ausschliesslich in dieser Datei (0600).
Bestehende Secrets werden nicht rotiert.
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


class Pocket:
    def __init__(self, base, key):
        self.base, self.key = base.rstrip('/'), key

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
            raise SystemExit(f'Pocket ID: {method} {path.split("?")[0]} → HTTP {e.code}') from None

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
    ap.add_argument('--pocket', required=True, help='Basis-URL der Pocket-ID-API')
    ap.add_argument('--origin', required=True, help='öffentliche Adresse von CMX One Next (https://…)')
    ap.add_argument('--client-id', default='cmx-one-next')
    ap.add_argument('--name', default='CMX One')
    ap.add_argument('--groups', default='', help='Pocket-ID-Gruppen, die sich anmelden dürfen (Komma-Liste)')
    a = ap.parse_args()
    origin = a.origin.rstrip('/')
    if not origin.startswith('https://'):
        raise SystemExit('--origin muss https verwenden.')
    key = sys.stdin.readline().strip()
    if not key:
        raise SystemExit('API-Schlüssel über stdin fehlt.')
    api = Pocket(a.pocket, key)

    payload = {
        'id': a.client_id, 'name': a.name,
        'callbackURLs': [origin + '/auth/callback'],
        'logoutCallbackURLs': [origin + '/'],
        'launchURL': origin + '/',
        'isPublic': False, 'pkceEnabled': True, 'skipConsent': True,
        'isGroupRestricted': bool(a.groups),
        'backchannelLogoutURL': origin + '/auth/backchannel-logout',
    }
    existing = next((c for c in api.all('/api/oidc/clients') if c['id'] == a.client_id), None)
    if existing:
        api('PUT', '/api/oidc/clients/' + a.client_id, payload)
        print(f'Client {a.client_id} aktualisiert.')
    else:
        api('POST', '/api/oidc/clients', payload)
        print(f'Client {a.client_id} angelegt.')

    if a.groups:
        wanted = [g.strip() for g in a.groups.split(',') if g.strip()]
        groups = {g['name']: g['id'] for g in api.all('/api/user-groups')}
        missing = [g for g in wanted if g not in groups]
        if missing:
            raise SystemExit('Gruppen fehlen in Pocket ID: ' + ', '.join(missing))
        api('PUT', f'/api/oidc/clients/{a.client_id}/allowed-user-groups', {'userGroupIds': sorted(groups[g] for g in wanted)})
        print('Freigegebene Gruppen: ' + ', '.join(wanted))

    if SECRET.is_file() and SECRET.read_text().strip() and existing:
        print('Client-Secret vorhanden, nicht rotiert.')
    else:
        res = api('POST', f'/api/oidc/clients/{a.client_id}/secret')
        if not isinstance(res, dict) or not res.get('secret'):
            raise SystemExit('Pocket ID lieferte kein Client-Secret.')
        save_secret(res['secret'])
        print(f'Client-Secret in {SECRET} gespeichert.')
    current = api('GET', '/api/oidc/clients/' + a.client_id)
    if current.get('backchannelLogoutURL', payload['backchannelLogoutURL']) != payload['backchannelLogoutURL']:
        print('Hinweis: Diese Pocket-ID-Version übernimmt keine Back-Channel-Logout-URL.')


if __name__ == '__main__':
    main()
