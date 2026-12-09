#!/usr/bin/env python3
"""Betreiber-Werkzeug (nur auf dem Server des Betreibers, nie auf Kundenservern): Kopia-Ziel je Kunde bei Contabo.

  python3 operator/contabo_backup.py status
  python3 operator/contabo_backup.py provision <kundendomain> [--out secrets/s3_backup-<domain>.env]

provision: legt Bucket cmx-<domain> an, einen Contabo-Benutzer nur für diesen Bucket (Rolle „S3 Read and Write“),
holt dessen S3-Schlüssel und setzt die Bucket-Richtlinien so, dass jeder Backup-Benutzer nur seinen eigenen Bucket
erreicht (Contabo: Deny-Richtlinie je Bucket). Zugangsdaten der Contabo-API: secrets/contabo_api.env (0600).
Ausgaben enthalten nie Schlüssel; der S3-Schlüssel des Kunden landet nur in der --out-Datei (0600).
"""
import json, os, subprocess, sys, tempfile, urllib.parse, urllib.request, uuid
from pathlib import Path

API = 'https://api.contabo.com'
ROLE_RW = 'S3 Read and Write'
PREFIX = 'cmx-'

def env(path='secrets/contabo_api.env'):
    e = {}
    for l in Path(path).read_text().splitlines():
        if '=' in l and not l.lstrip().startswith('#'):
            k, v = l.split('=', 1); e[k.strip()] = v.strip().strip('"')
    return e

class Contabo:
    def __init__(self, e):
        data = urllib.parse.urlencode({'client_id': e['CONTABO_CLIENT_ID'], 'client_secret': e['CONTABO_CLIENT_SECRET'],
                                       'username': e['CONTABO_API_USER'], 'password': e['CONTABO_API_PASSWORD'], 'grant_type': 'password'}).encode()
        req = urllib.request.Request('https://auth.contabo.com/auth/realms/contabo/protocol/openid-connect/token', data=data)
        self.tok = json.load(urllib.request.urlopen(req, timeout=30))['access_token']
        self.api_user = e['CONTABO_API_USER']

    def __call__(self, method, path, body=None):
        req = urllib.request.Request(API + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                     headers={'Authorization': 'Bearer ' + self.tok, 'x-request-id': str(uuid.uuid4()), 'Content-Type': 'application/json'})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                raw = r.read(); return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as x:
            raise SystemExit(f'Contabo-API {method} {path.split("?")[0]} → HTTP {x.code}: {x.read()[:200].decode(errors="replace")}')

    def storage(self):
        s = [o for o in self('GET', '/v1/object-storages')['data'] if o.get('status') == 'READY']
        if not s: raise SystemExit('Kein Object Storage im Status READY.')
        return s[0]

    def users(self):
        return self('GET', '/v1/users?size=100')['data']

    def creds(self, user_id, storage_id):
        for c in self('GET', f'/v1/users/{user_id}/object-storages/credentials?size=100')['data']:
            if c.get('objectStorageId') == storage_id: return c['accessKey'], c['secretKey']
        raise SystemExit('Keine S3-Zugangsdaten für den Benutzer gefunden.')

def s3(endpoint, region, key, secret, *args, policy=None):
    """AWS-CLI im Container; Schlüssel nur über eine temporäre Umgebungsdatei, nie in der Prozessliste."""
    with tempfile.TemporaryDirectory() as d:
        envf = Path(d) / 'aws.env'
        envf.write_text(f'AWS_ACCESS_KEY_ID={key}\nAWS_SECRET_ACCESS_KEY={secret}\nAWS_DEFAULT_REGION={region}\n'); os.chmod(envf, 0o600)
        vol = []
        if policy is not None:
            (Path(d) / 'policy.json').write_text(json.dumps(policy)); vol = ['-v', f'{d}/policy.json:/policy.json:ro']
        r = subprocess.run(['docker', 'run', '--rm', '--env-file', str(envf), *vol, 'amazon/aws-cli:2.22.35', '--endpoint-url', endpoint, *args],
                           capture_output=True, text=True, stdin=subprocess.DEVNULL)
        return r.returncode, r.stdout, r.stderr

def bucket_name(domain):
    b = PREFIX + domain.lower().replace('.', '-')
    if not (3 <= len(b) <= 63) or not all(c.isalnum() or c == '-' for c in b): raise SystemExit(f'Ungültiger Bucket-Name {b}')
    return b

def arn(tenant, customer, user_id):
    return f'arn:aws:iam::{tenant}:user/{customer}:{user_id}'

def main():
    a = sys.argv[1:]
    if not a or a[0] not in ('status', 'provision'): raise SystemExit(__doc__)
    c = Contabo(env())
    st = c.storage()
    sid, endpoint, tenant, customer = st['objectStorageId'], st['s3Url'], st.get('s3TenantId', ''), st.get('customerId', '')
    region = 'default'
    users = c.users()
    owner = next(u for u in users if u.get('email') == c.api_user)
    okey, osec = c.creds(owner['userId'], sid)
    rc, out, err = s3(endpoint, region, okey, osec, 's3api', 'list-buckets', '--output', 'json')
    if rc: raise SystemExit('S3 list-buckets fehlgeschlagen: ' + err[-200:])
    buckets = [b['Name'] for b in json.loads(out).get('Buckets', [])]
    backup_users = {u['email']: u for u in users if u.get('email', '').startswith('backup+')}
    if a[0] == 'status':
        print(f'Object Storage {sid} ({endpoint}), Tenant {tenant or "?"}, Kunde {customer or "?"}')
        print('Buckets:', buckets)
        for b in buckets:
            rc, out, err = s3(endpoint, region, okey, osec, 's3api', 'get-bucket-policy', '--bucket', b, '--output', 'json')
            print(f'  {b}: Richtlinie {"vorhanden" if rc == 0 else "keine"}')
        print('Backup-Benutzer:', sorted(backup_users))
        return
    # ---- provision
    domain = a[1].lower()
    b = bucket_name(domain)
    out_file = Path(a[a.index('--out') + 1]) if '--out' in a else Path(f'secrets/s3_backup-{domain}.env')
    op_domain = c.api_user.split('@')[1] if '@' in c.api_user else domain
    email = os.environ.get('CMX_BACKUP_USER_EMAIL') or f'backup+{domain.replace(".", "-")}@{op_domain}'
    if b not in buckets:
        rc, _, err = s3(endpoint, region, okey, osec, 's3api', 'create-bucket', '--bucket', b)
        if rc: raise SystemExit('Bucket nicht angelegt: ' + err[-200:])
        print(f'✓ Bucket {b} angelegt')
        buckets.append(b)
    u = backup_users.get(email)
    if not u:
        role = next(r for r in c('GET', '/v1/roles?size=100')['data'] if r.get('name') == ROLE_RW)
        c('POST', '/v1/users', {'firstName': 'CMX Backup', 'lastName': domain, 'email': email, 'enabled': True, 'totp': False, 'locale': 'de', 'roles': [role['roleId']]})
        u = next(x for x in c.users() if x.get('email') == email)
        print(f'✓ Contabo-Benutzer {email} angelegt (Rolle {ROLE_RW})')
        backup_users[email] = u
    k, s = c.creds(u['userId'], sid)
    fd = os.open(out_file, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as f:
        f.write(f'S3_ENDPOINT={endpoint}\nS3_BUCKET={b}\nS3_ACCESS_KEY={k}\nS3_SECRET_KEY={s}\n')
    print(f'✓ S3-Zugang für {b} in {out_file}')
    # ---- Richtlinien: jeder Backup-Benutzer nur auf seinem Bucket (Deny für alle anderen Backup-Benutzer)
    own = {bucket_name(x['lastName']) if x.get('lastName') else '': x for x in backup_users.values()}
    for bk in buckets:
        deny = [arn(tenant, customer, x['userId']) for name, x in own.items() if name != bk]
        if not deny: continue
        rc, cur, _ = s3(endpoint, region, okey, osec, 's3api', 'get-bucket-policy', '--bucket', bk, '--output', 'json')
        if rc == 0 and not bk.startswith(PREFIX):
            print(f'– {bk}: hat schon eine eigene Richtlinie, nicht verändert (bitte prüfen)'); continue
        pol = {'Version': '2012-10-17', 'Statement': [{'Sid': 'cmx-backup-isolation', 'Effect': 'Deny', 'Principal': {'AWS': deny}, 'Action': ['s3:*'],
               'Resource': [f'arn:aws:s3:::{bk}', f'arn:aws:s3:::{bk}/*']}]}
        rc, _, err = s3(endpoint, region, okey, osec, 's3api', 'put-bucket-policy', '--bucket', bk, '--policy', 'file:///policy.json', policy=pol)
        print(f'{"✓" if rc == 0 else "✗"} Richtlinie {bk}: {len(deny)} fremde Backup-Benutzer gesperrt' + ('' if rc == 0 else ' – ' + err[-150:]))

if __name__ == '__main__':
    main()
