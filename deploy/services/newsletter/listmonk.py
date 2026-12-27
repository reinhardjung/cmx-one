#!/usr/bin/env python3
"""
Listmonk nach dem Start einrichten (16.12.2026, Regel 60). Aufruf aus deploy/ durch services/newsletter/bootstrap.sh,
wiederholbar. Spricht nur mit http://127.0.0.1:<CMX_LISTMONK_LOCAL_PORT> (nicht von aussen erreichbar).

1. Token des API-Benutzers „cmx“ sichern: Listmonk legt ihn beim ersten Start an (LISTMONK_ADMIN_API_USER) und
   schreibt das Token einmalig ins Protokoll; es landet in secrets/listmonk_api_token (für CMX).
2. Einstellungen: Adresse (news.<Domain>), Versand nur über Amazon SES (Reiny 20.12.2026: nie über Stalwart), sobald
   CMX_NEWSLETTER_SMTP_HOST gesetzt ist (services/newsletter/ses.py; Passwort in secrets/newsletter_smtp_password,
   Absender CMX_NEWSLETTER_FROM, Bounces über SNS). Vorher zeigt der einzige eingeschaltete SMTP-Block auf eine nie
   auflösbare Adresse (Listmonk verlangt einen eingeschalteten Block), es wird also nichts versendet. Ein in CMX One
   gewähltes Konto (Einstellungen → E-Mail-Absender) hat Vorrang und bleibt stehen,
   Anmeldung über Pocket ID (OIDC, neue Konten als Super Admin – nur cmx_admin kommt durch Pocket ID),
   List-Unsubscribe-Kopfzeile.
Gibt nie Passwörter oder Tokens aus.
"""
import base64
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

S = Path('secrets')


def env():
    out = {}
    for line in Path('.env').read_text().splitlines():
        m = re.match(r'^([A-Z0-9_]+)=(.*)$', line.strip())
        if m:
            out[m.group(1)] = m.group(2).strip().strip('"')
    return out


E = env()
BASE = E.get('CMX_BASE_DOMAIN', '')
P = E.get('COMPOSE_PROJECT_NAME', 'cmx-one')
LOCAL = f"http://127.0.0.1:{E.get('CMX_LISTMONK_LOCAL_PORT', '19000')}"


def ok(m):
    print(f'✓ {m}')


def fail(m):
    print(f'✗ {m}')


def read(name):
    p = S / name
    return p.read_text().strip() if p.is_file() else ''


def write(name, value):
    p = S / name
    fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as f:
        f.write(value)


def wait(seconds=180):
    end = time.time() + seconds
    while time.time() < end:
        try:
            with urllib.request.urlopen(LOCAL + '/health', timeout=5) as r:
                if r.status == 200:
                    return True
        except (urllib.error.URLError, OSError):
            pass
        time.sleep(3)
    return False


def api(method, path, body=None):
    auth = base64.b64encode(f"cmx:{read('listmonk_api_token')}".encode()).decode()
    req = urllib.request.Request(LOCAL + '/api' + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={'Authorization': f'Basic {auth}', 'Content-Type': 'application/json', 'Accept': 'application/json'})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read() or b'null').get('data')


def unmask(v):
    """Listmonk liefert Passwörter als „••••“ und speichert genau das, wenn man es zurückschickt; leer = unverändert."""
    if isinstance(v, dict):
        return {k: unmask(x) for k, x in v.items()}
    if isinstance(v, list):
        return [unmask(x) for x in v]
    return '' if isinstance(v, str) and v and not v.strip('•') else v


def chosen_in_cmx(s):
    """In CMX One ist ein Absender-Konto für den Newsletter gewählt (Einstellungen → E-Mail-Absender, Regel 146)."""
    return any(x.get('enabled') and x.get('name') == 'email-cmx-absender' for x in s.get('smtp') or [])


def token_from_logs():
    """Token des API-Benutzers aus dem Protokoll des ersten Starts (export LISTMONK_ADMIN_API_TOKEN="…")."""
    try:
        out = subprocess.run(['docker', 'logs', f'{P}-listmonk-1'], capture_output=True, text=True, timeout=60)
    except (OSError, subprocess.TimeoutExpired):
        return ''
    m = re.findall(r'LISTMONK_ADMIN_API_TOKEN="([^"]+)"', out.stdout + out.stderr)
    return m[-1] if m else ''


def main():
    if not BASE:
        fail('CMX_BASE_DOMAIN fehlt in deploy/.env'); return 1
    if not wait():
        fail('Listmonk startet nicht (./cmx.sh logs listmonk)'); return 1
    restart_app = False
    if not read('listmonk_api_token'):
        t = token_from_logs()
        if not t:
            fail('Token des API-Benutzers „cmx“ nicht gefunden (nur beim allerersten Start im Protokoll). '
                 'In Listmonk unter Admin → Benutzer einen API-Benutzer „cmx“ (Super Admin) anlegen und das Token in '
                 'deploy/secrets/listmonk_api_token ablegen.')
            return 1
        write('listmonk_api_token', t)
        (S / 'listmonk_api_token').chmod(0o644)  # Docker-Secret für die App (wie die übrigen Schlüssel)
        restart_app = True
        ok('Listmonk: API-Benutzer „cmx“ für CMX')
    try:
        api('GET', '/lists?per_page=1')
    except urllib.error.HTTPError as e:
        fail(f'Listmonk lehnt den API-Benutzer ab (HTTP {e.code})'); return 1

    errors = 0
    try:
        s = unmask(api('GET', '/settings'))
        cmx = chosen_in_cmx(s)
        s['app.root_url'] = f'https://news.{BASE}'
        if not cmx:
            s['app.from_email'] = f'Newsletter <newsletter@{BASE}>'
        s['privacy.unsubscribe_header'] = True
        relay = E.get('CMX_NEWSLETTER_SMTP_HOST', '').strip()
        relay_pw = read('newsletter_smtp_password')
        ready = bool(relay and E.get('CMX_NEWSLETTER_SMTP_USER') and relay_pw)
        if cmx:
            pass  # Versandweg und Absender aus CMX One stehen lassen
        elif ready:
            # Amazon SES im eigenen AWS-Konto des Kunden (eingerichtet von services/newsletter/ses.py)
            sender = E.get('CMX_NEWSLETTER_FROM', '').strip() or f'newsletter@{BASE}'
            s['app.from_email'] = sender if '<' in sender else f'Newsletter <{sender}>'
            smtp = (s.get('smtp') or [{}])[0]
            smtp.update({'name': 'Amazon SES', 'enabled': True, 'host': relay,
                         'port': int(E.get('CMX_NEWSLETTER_SMTP_PORT', '587') or 587), 'auth_protocol': 'login',
                         'username': E['CMX_NEWSLETTER_SMTP_USER'], 'password': relay_pw, 'tls_type': 'STARTTLS',
                         'tls_skip_verify': False, 'hello_hostname': f'news.{BASE}'})
            smtp.setdefault('max_conns', 5); smtp.setdefault('max_msg_retries', 2); smtp.setdefault('idle_timeout', '15s')
            smtp.setdefault('wait_timeout', '5s'); smtp.setdefault('msg_retry_delay', '5s'); smtp.setdefault('email_headers', [])
            s['smtp'] = [smtp] + [dict(x, enabled=False) for x in (s.get('smtp') or [])[1:]]
        else:
            # Nie über Stalwart (20.12.2026): ohne SES sendet Listmonk gar nicht. Listmonk verlangt aber einen
            # eingeschalteten SMTP-Block (sonst HTTP 400 „At least one SMTP block should be enabled“): der erste zeigt
            # darum auf eine nie auflösbare Adresse (.invalid, RFC 2606), alle anderen sind aus.
            blocks = s.get('smtp') or [{}]
            off = dict(blocks[0])
            off.update({'name': 'Kein Versand (Amazon SES fehlt)', 'enabled': True, 'host': 'ses-nicht-eingerichtet.invalid',
                        'port': 25, 'auth_protocol': 'none', 'username': '', 'password': '', 'tls_type': 'none',
                        'tls_skip_verify': False, 'hello_hostname': f'news.{BASE}'})
            off.setdefault('max_conns', 1); off.setdefault('max_msg_retries', 0); off.setdefault('idle_timeout', '15s')
            off.setdefault('wait_timeout', '5s'); off.setdefault('msg_retry_delay', '5s'); off.setdefault('email_headers', [])
            s['smtp'] = [off] + [dict(x, enabled=False) for x in blocks[1:]]
            print('! Newsletter-Versand aus, bis Amazon SES eingerichtet ist (sudo python3 services/newsletter/ses.py)')
        # Bounces und Beschwerden von SES über SNS (Empfehlung der Listmonk-Doku); Caddy lässt den Webhook nur mit
        # Schlüssel durch (CMX_SES_WEBHOOK_KEY)
        ses_bounce = ready and relay.endswith('.amazonaws.com') and bool(E.get('CMX_SES_WEBHOOK_KEY'))
        s['bounce.ses_enabled'] = ses_bounce
        if ses_bounce:
            s['bounce.enabled'] = True
            s['bounce.webhooks_enabled'] = True
            s['bounce.actions'] = {'soft': {'count': 2, 'action': 'none'}, 'hard': {'count': 1, 'action': 'blocklist'},
                                   'complaint': {'count': 1, 'action': 'blocklist'}}
        sec = read('newsletter_oidc_secret')
        if sec:
            roles = api('GET', '/roles/users') or []
            admin = next((r for r in roles if str(r.get('name', '')).lower() == 'super admin'), roles[0] if roles else None)
            s['security.oidc'] = {**(s.get('security.oidc') or {}), 'enabled': True, 'provider_url': f'https://login.{BASE}',
                                  'provider_name': 'CMX One', 'client_id': 'cmx-newsletter', 'client_secret': sec,
                                  'auto_create_users': True, 'default_user_role_id': admin.get('id') if admin else None}
        api('PUT', '/settings', s)
        via = 'über das Konto aus CMX One' if cmx else f'über {relay}' if ready else '(Versand aus)'
        ok(f'Listmonk: https://news.{BASE}, Absender {s["app.from_email"]} {via}, Anmeldung über Pocket ID')
    except (urllib.error.URLError, OSError, ValueError, KeyError, TypeError) as e:
        fail(f'Listmonk-Einstellungen nicht gesetzt: {e}'); errors += 1
    if restart_app:
        subprocess.run(['./cmx.sh', 'compose', 'up', '-d', '--force-recreate', 'app'], capture_output=True)
        ok('CMX neu gestartet (Newsletter angebunden)')
    return 1 if errors else 0


if __name__ == '__main__':
    sys.exit(main())
