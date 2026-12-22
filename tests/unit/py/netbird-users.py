# Prüft promote_users von deploy/services/vpn/netbird.py (Regel 97) mit nachgebildeter NetBird-API.
# Aufruf: python3 tests/unit/py/netbird-users.py deploy/services/vpn/netbird.py (über tests/unit/tool-groups-deploy.test.ts)
import importlib.util, json, os, sys, tempfile
from pathlib import Path
spec = importlib.util.spec_from_file_location('nb', sys.argv[1]); nb = importlib.util.module_from_spec(spec); spec.loader.exec_module(nb)
nb.SECRETS = Path(tempfile.mkdtemp())
def world():
    return {
        'users': [
            {'id': 'u-admin', 'email': 'Admin1@X.ch', 'role': 'admin', 'auto_groups': ['g-admins'], 'idp_id': 'pocket'},
            {'id': 'u-mia', 'email': 'mia@x.ch', 'role': 'user', 'auto_groups': [], 'idp_id': 'pocket'},
            {'id': 'u-alt', 'email': 'alt@x.ch', 'role': 'admin', 'auto_groups': ['g-admins'], 'idp_id': 'pocket'},  # war Admin, nur noch Tool-Gruppe
            {'id': 'u-local', 'email': 'netbird@x.ch', 'role': 'owner', 'auto_groups': [], 'idp_id': 'local'},
            {'id': 'u-svc', 'is_service_user': True, 'idp_id': 'pocket'},
        ],
        'peers': [{'id': 'p-admin', 'user_id': 'u-admin'}, {'id': 'p-mia', 'user_id': 'u-mia'}, {'id': 'p-alt', 'user_id': 'u-alt'}, {'id': 'p-srv', 'user_id': 'u-local'}],
        'groups': {'g-admins': {'p-admin', 'p-alt'}, 'g-tools': set()},
    }
W = None
def call(method, path, body=None, token=None, ok404=False):
    if method == 'GET' and path == '/api/users': return json.loads(json.dumps(W['users']))
    if method == 'GET' and path == '/api/peers': return W['peers']
    if method == 'GET' and path.startswith('/api/groups/'): return {'peers': [{'id': p} for p in W['groups'][path.split('/')[-1]]]}
    if method == 'PUT' and path.startswith('/api/groups/'): W['groups'][path.split('/')[-1]] = set(body['peers']); return {}
    if method == 'PUT' and path.startswith('/api/users/'):
        u = next(x for x in W['users'] if x['id'] == path.split('/')[-1]); u.update(role=body['role'], auto_groups=body['auto_groups']); return u
    raise AssertionError((method, path))
nb.call = call
gids = {nb.ADMIN_GROUP: 'g-admins', nb.TOOLS_GROUP: 'g-tools'}
role = lambda i: next(u for u in W['users'] if u['id'] == i)
# 1. ohne Listen: wie bisher alle Pocket-ID-Benutzer Administrator
W = world(); nb.promote_users('pat', gids)
assert role('u-mia')['role'] == 'admin' and 'g-admins' in role('u-mia')['auto_groups'], role('u-mia')
assert W['groups']['g-admins'] == {'p-admin', 'p-alt', 'p-mia'} and W['groups']['g-tools'] == set()
# 2. mit Listen: Mia und Alt nur CMX-Server, Admin bleibt (Gross-/Kleinschreibung egal), lokale/Dienst-Benutzer unberührt
W = world(); (nb.SECRETS / 'netbird_users.json').write_text(json.dumps({'admins': ['admin1@x.ch'], 'tools': ['mia@x.ch', 'alt@x.ch']}))
nb.promote_users('pat', gids)
assert role('u-admin')['role'] == 'admin' and role('u-admin')['auto_groups'] == ['g-admins']
for i in ('u-mia', 'u-alt'):
    assert role(i)['role'] == 'user' and role(i)['auto_groups'] == ['g-tools'], role(i)
assert W['groups']['g-admins'] == {'p-admin'}, W['groups']
assert W['groups']['g-tools'] == {'p-mia', 'p-alt'}, W['groups']
assert role('u-local')['role'] == 'owner' and role('u-local')['auto_groups'] == []
# 3. unbekannte Person (noch nicht in den Listen) bekommt nur den CMX-Server
W['users'].append({'id': 'u-neu', 'email': 'neu@x.ch', 'role': 'user', 'auto_groups': [], 'idp_id': 'pocket'}); W['peers'].append({'id': 'p-neu', 'user_id': 'u-neu'})
nb.promote_users('pat', gids)
assert role('u-neu')['auto_groups'] == ['g-tools'] and 'p-neu' in W['groups']['g-tools'] and 'p-neu' not in W['groups']['g-admins']
# 4. wird Admin → volle Rechte, Gerät wechselt die Gruppe
(nb.SECRETS / 'netbird_users.json').write_text(json.dumps({'admins': ['admin1@x.ch', 'mia@x.ch'], 'tools': ['alt@x.ch']}))
nb.promote_users('pat', gids)
assert role('u-mia')['role'] == 'admin' and role('u-mia')['auto_groups'] == ['g-admins'] and 'p-mia' in W['groups']['g-admins'] and 'p-mia' not in W['groups']['g-tools']
print('NetBird-Benutzerabgleich: alle Fälle ok')
