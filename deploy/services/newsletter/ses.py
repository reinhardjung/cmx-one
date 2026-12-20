#!/usr/bin/env python3
"""
Newsletter über Amazon SES (20.12.2026, Regel 60). Der Newsletter geht nie über Stalwart, nur über SES. Jeder Kunde
hat sein eigenes AWS-Konto; DNS pflegt die Administration selbst. Aufruf aus deploy/, wiederholbar (nach den DNS-Einträgen einfach nochmals ausführen):

  sudo python3 services/newsletter/ses.py [--region eu-central-1] [--antrag] [--neuer-schluessel]

Fragt nach einem AWS-Zugangsschlüssel des Kunden (Access Key ID und Secret, Rechte siehe deploy/README.md
„Newsletter über Amazon SES“). Er wird nicht gespeichert. Das Skript:

1. trägt die Domain des Absenders (CMX_NEWSLETTER_FROM, sonst newsletter@<Domain>) in SES ein (Easy DKIM) und nennt die DNS-Einträge (3 × CNAME), die noch fehlen;
2. legt den IAM-Benutzer cmx-newsletter-smtp an (darf nur ses:SendRawEmail als dieser Absender) und leitet daraus
   die SMTP-Zugangsdaten ab (CMX_NEWSLETTER_SMTP_USER, secrets/newsletter_smtp_password);
3. legt das SNS-Thema cmx-newsletter-ses für Bounces und Beschwerden an und hängt es an die Domain;
4. schaltet erst ein, wenn die Domain bestätigt ist und das Konto die Sandbox verlassen hat:
   CMX_NEWSLETTER_SMTP_HOST=email-smtp.<Region>.amazonaws.com, Listmonk sendet über SES (services/newsletter/listmonk.py), Bounces kommen per SNS an
   https://news.<Domain>/webhooks/service/ses?k=<Schlüssel> (Caddy lässt nur diesen Weg mit Schlüssel durch).

--antrag stellt bei AWS den Antrag auf Produktionszugang (Sandbox verlassen) mit einem Standardtext.
--neuer-schluessel ersetzt den Zugangsschlüssel des SMTP-Benutzers.
Vorher sendet Listmonk gar nicht. Gibt nie Schlüssel oder Passwörter aus.
"""
import argparse
import base64
import getpass
import hashlib
import hmac
import json
import os
import re
import secrets as rnd
import socket
import subprocess
import sys
import tempfile
from pathlib import Path

S = Path('secrets')
AWS_CLI = 'amazon/aws-cli:2.22.35'
IAM_USER = 'cmx-newsletter-smtp'
TOPIC = 'cmx-newsletter-ses'


def env():
    out = {}
    for line in Path('.env').read_text().splitlines():
        m = re.match(r'^([A-Z0-9_]+)=(.*)$', line.strip())
        if m:
            out[m.group(1)] = m.group(2).strip().strip('"')
    return out


def set_env(key, value):
    lines = Path('.env').read_text().splitlines()
    new = [f'{key}={value}' if re.match(rf'^{key}=', l) else l for l in lines]
    if new == lines and not any(re.match(rf'^{key}=', l) for l in lines):
        new.append(f'{key}={value}')
    Path('.env').write_text('\n'.join(new) + '\n')


def read(name):
    p = S / name
    return p.read_text().strip() if p.is_file() else ''


def write(name, value):
    fd = os.open(S / name, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as f:
        f.write(value)


def ok(m):
    print(f'✓ {m}', flush=True)


def todo(m):
    print(f'→ {m}', flush=True)


def smtp_password(secret, region):
    """SMTP-Passwort aus dem geheimen Zugangsschlüssel (Verfahren nach AWS-Doku „Obtaining SES SMTP credentials“)."""
    def sign(key, msg):
        return hmac.new(key, msg.encode(), hashlib.sha256).digest()
    sig = sign(('AWS4' + secret).encode(), '11111111')
    for part in (region, 'ses', 'aws4_request', 'SendRawEmail'):
        sig = sign(sig, part)
    return base64.b64encode(bytes([0x04]) + sig).decode()


class Aws:
    """AWS-CLI im Container; Schlüssel nur über eine temporäre Umgebungsdatei, nie in der Prozessliste."""

    def __init__(self, key, secret, region):
        self.dir = tempfile.TemporaryDirectory()
        self.envf = Path(self.dir.name) / 'aws.env'
        fd = os.open(self.envf, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, 'w') as f:
            f.write(f'AWS_ACCESS_KEY_ID={key}\nAWS_SECRET_ACCESS_KEY={secret}\nAWS_DEFAULT_REGION={region}\n')

    def __call__(self, *args, missing_ok=False):
        r = subprocess.run(['docker', 'run', '--rm', '--env-file', str(self.envf), AWS_CLI, '--output', 'json', *args],
                           capture_output=True, text=True, stdin=subprocess.DEVNULL)
        if r.returncode != 0:
            if missing_ok and re.search(r'NotFound|NoSuchEntity', r.stderr):
                return None
            msg = r.stderr.strip().splitlines()[-1] if r.stderr.strip() else f'Exit {r.returncode}'
            raise SystemExit(f'✗ aws {" ".join(args[:2])}: {msg}')
        return json.loads(r.stdout) if r.stdout.strip() else {}


def main():
    ap = argparse.ArgumentParser(description='Newsletter über Amazon SES einrichten')
    ap.add_argument('--region')
    ap.add_argument('--antrag', action='store_true', help='Produktionszugang (Sandbox verlassen) beantragen')
    ap.add_argument('--neuer-schluessel', action='store_true', help='Zugangsschlüssel des SMTP-Benutzers ersetzen')
    a = ap.parse_args()

    E = env()
    base = E.get('CMX_BASE_DOMAIN', '')
    if not base:
        raise SystemExit('✗ CMX_BASE_DOMAIN fehlt in deploy/.env')
    if ' newsletter ' not in f" {E.get('CMX_SERVICES', '')} ":
        raise SystemExit('✗ Newsletter ist auf diesem Server nicht eingerichtet (services/setup.sh)')
    # Frankfurt: Zürich (eu-central-2) hat SES, aber keinen SMTP-Zugang (email-smtp.eu-central-2 gibt es nicht, 20.12.2026)
    region = a.region or E.get('CMX_SES_REGION') or 'eu-central-1'
    if not re.fullmatch(r'[a-z]{2}(-[a-z]+)+-\d', region):
        raise SystemExit(f'✗ Ungültige Region: {region}')
    try:
        socket.getaddrinfo(f'email-smtp.{region}.amazonaws.com', 587)
    except OSError:
        raise SystemExit(f'✗ SES bietet in {region} keinen SMTP-Zugang (email-smtp.{region}.amazonaws.com); '
                         'andere Region wählen, z. B. --region eu-central-1')
    sender = re.sub(r'^.*<(.+)>.*$', r'\1', E.get('CMX_NEWSLETTER_FROM', '').strip()) or f'newsletter@{base}'
    domain = sender.rsplit('@', 1)[-1].lower()
    if '@' not in sender or not re.fullmatch(r'[a-z0-9.-]+\.[a-z]{2,}', domain):
        raise SystemExit(f'✗ Ungültiger Absender: {sender}')

    print(f'Amazon SES für {sender}, Region {region}. AWS-Zugangsschlüssel des Kunden (wird nicht gespeichert):')
    key = input('Access Key ID: ').strip()
    secret = getpass.getpass('Secret Access Key: ').strip()
    if not re.fullmatch(r'[A-Z0-9]{16,128}', key) or not secret:
        raise SystemExit('✗ Zugangsschlüssel unvollständig')
    aws = Aws(key, secret, region)
    acct = aws('sts', 'get-caller-identity')['Account']
    ok(f'AWS-Konto {acct}')
    set_env('CMX_SES_REGION', region)
    if not E.get('CMX_NEWSLETTER_FROM'):
        set_env('CMX_NEWSLETTER_FROM', sender)

    # 1. Domain in SES (Easy DKIM)
    ident = aws('sesv2', 'get-email-identity', '--email-identity', domain, missing_ok=True)
    if ident is None:
        aws('sesv2', 'create-email-identity', '--email-identity', domain)
        ident = aws('sesv2', 'get-email-identity', '--email-identity', domain)
        ok(f'Domain {domain} in SES eingetragen')
    verified = bool(ident.get('VerifiedForSendingStatus'))
    tokens = (ident.get('DkimAttributes') or {}).get('Tokens') or []
    if verified:
        ok(f'Domain {domain} in SES bestätigt (DKIM)')

    # 2. SMTP-Benutzer, darf nur als newsletter@<Domain> senden
    if aws('iam', 'get-user', '--user-name', IAM_USER, missing_ok=True) is None:
        aws('iam', 'create-user', '--user-name', IAM_USER)
    policy = {'Version': '2012-10-17', 'Statement': [{
        'Effect': 'Allow', 'Action': 'ses:SendRawEmail', 'Resource': '*',
        'Condition': {'StringEquals': {'ses:FromAddress': sender}}}]}
    aws('iam', 'put-user-policy', '--user-name', IAM_USER, '--policy-name', 'cmx-newsletter-send',
        '--policy-document', json.dumps(policy))
    keys = [k['AccessKeyId'] for k in aws('iam', 'list-access-keys', '--user-name', IAM_USER)['AccessKeyMetadata']]
    have = E.get('CMX_NEWSLETTER_SMTP_USER', '')
    if a.neuer_schluessel or have not in keys or not read('newsletter_smtp_password') or region != E.get('CMX_SES_REGION', region):
        for k in keys:  # höchstens 2 Schlüssel je Benutzer; der alte gilt nicht mehr
            aws('iam', 'delete-access-key', '--user-name', IAM_USER, '--access-key-id', k)
        k = aws('iam', 'create-access-key', '--user-name', IAM_USER)['AccessKey']
        set_env('CMX_NEWSLETTER_SMTP_USER', k['AccessKeyId'])
        write('newsletter_smtp_password', smtp_password(k['SecretAccessKey'], region))
        ok(f'SMTP-Zugang für {sender} (IAM-Benutzer {IAM_USER}) abgelegt')
    else:
        ok(f'SMTP-Zugang für {sender} vorhanden')

    # 3. SNS-Thema für Bounces und Beschwerden
    topic = aws('sns', 'create-topic', '--name', TOPIC)['TopicArn']
    if verified:  # SES hängt Benachrichtigungen nur an bestätigte Domains
        for kind in ('Bounce', 'Complaint'):
            aws('ses', 'set-identity-notification-topic', '--identity', domain, '--notification-type', kind, '--sns-topic', topic)
            aws('ses', 'set-identity-headers-in-notifications-enabled', '--identity', domain, '--notification-type', kind,
                '--enabled')
    set_env('CMX_SES_TOPIC_ARN', topic)
    if not read('ses_webhook_key'):
        write('ses_webhook_key', rnd.token_urlsafe(32))
    set_env('CMX_SES_WEBHOOK_KEY', read('ses_webhook_key'))
    ok(f'SNS-Thema {TOPIC} für Bounces und Beschwerden' + ('' if verified else ' (wird nach der Bestätigung angehängt)'))

    # Produktionszugang
    account = aws('sesv2', 'get-account')
    prod = bool(account.get('ProductionAccessEnabled'))
    review = (account.get('Details') or {}).get('ReviewDetails') or {}
    if prod:
        ok('Konto hat Produktionszugang (keine Sandbox)')
    elif a.antrag and not review.get('Status'):
        aws('sesv2', 'put-account-details', '--production-access-enabled', '--mail-type', 'MARKETING',
            '--website-url', f'https://{base}', '--contact-language', 'EN', '--use-case-description',
            f'Newsletter of {base}, sent with Listmonk from {sender}. Recipients subscribe themselves with double opt-in '
            f'(confirmation email) or are existing customers who agreed. Every email has an unsubscribe link and a '
            f'List-Unsubscribe header. Bounces and complaints are processed automatically via SNS: hard bounces and '
            f'complaints are blocklisted immediately.')
        ok('Antrag auf Produktionszugang gestellt (AWS antwortet meist innert 24 Stunden per E-Mail)')
        review = {'Status': 'PENDING'}

    # 4. Umschalten erst, wenn alles bereit ist
    if verified and prod:
        host = f'email-smtp.{region}.amazonaws.com'
        first = E.get('CMX_NEWSLETTER_SMTP_HOST') != host
        set_env('CMX_NEWSLETTER_SMTP_HOST', host)
        set_env('CMX_NEWSLETTER_SMTP_PORT', '587')
        subprocess.run(['bash', 'cmx.sh', 'compose', 'up', '-d', 'web'], capture_output=True)
        r = subprocess.run(['python3', 'services/newsletter/listmonk.py'])
        if r.returncode != 0:
            raise SystemExit('✗ Listmonk nicht umgestellt (Ausgabe oben)')
        endpoint = f'https://news.{base}/webhooks/service/ses?k={read("ses_webhook_key")}'
        subs = aws('sns', 'list-subscriptions-by-topic', '--topic-arn', topic).get('Subscriptions') or []
        for s in subs:  # alte Adressen (z. B. nach neuem Schlüssel) entfernen
            if s.get('Endpoint') != endpoint and s.get('SubscriptionArn', '').startswith('arn:'):
                aws('sns', 'unsubscribe', '--subscription-arn', s['SubscriptionArn'])
        if not any(s.get('Endpoint') == endpoint for s in subs):
            aws('sns', 'subscribe', '--topic-arn', topic, '--protocol', 'https', '--notification-endpoint', endpoint)
        ok('Newsletter sendet über Amazon SES' + (' (neu eingeschaltet)' if first else ''))
        return 0

    print()
    if not verified and tokens:
        todo(f'Im DNS von {domain} eintragen (3 × CNAME), danach dieses Skript erneut ausführen:')
        for t in tokens:
            print(f'    {t}._domainkey.{domain}.  CNAME  {t}.dkim.amazonses.com.')
    elif not verified:
        todo('Domain noch nicht bestätigt; Skript später erneut ausführen')
    if not prod:
        if review.get('Status'):
            todo(f'Produktionszugang beantragt, Stand bei AWS: {review["Status"]}')
        else:
            todo('Konto ist noch in der Sandbox: Produktionszugang mit --antrag beantragen')
    todo('Bis dahin verschickt der Newsletter nichts (nie über Stalwart)')
    return 0


if __name__ == '__main__':
    sys.exit(main())
