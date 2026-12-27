#!/usr/bin/env python3
"""Zugänge und Übersicht nach services/setup.sh (Aufruf aus deploy/, als root).

  python3 services/install-report.py notes   → secrets/install_notes.json (Tresornotizen für CMX-Administratoren)
  python3 services/install-report.py mail    → Übersicht an CMX_OPERATOR_EMAIL über den eigenen Stalwart (Konto cmx@<Domain>)

Die Mail enthält nie Passwörter oder den Instanzschlüssel – nur Adressen, Benutzernamen, offene DNS-Einträge und
den Hinweis auf den Tresor. Passwörter stehen ausschliesslich in deploy/secrets/ und im CMX-Tresor.
"""
import json, os, re, smtplib, ssl, subprocess, sys
from email.message import EmailMessage
from email.utils import formataddr, make_msgid
from pathlib import Path

S = Path('secrets')

def env():
    e = {}
    for line in Path('.env').read_text().splitlines():
        if '=' in line and not line.lstrip().startswith('#'):
            k, v = line.split('=', 1)
            e[k.strip()] = v.strip().strip('"')
    return e

def secret(name):
    p = S / name
    return p.read_text().strip() if p.is_file() else ''

def mailbox(admin):
    """Name des ersten Postfachs wie in services/mail/stalwart.py; leer, wenn es dort keines gibt (Systemname)."""
    user = re.sub(r'[^a-z0-9._-]', '', admin.split('@')[0].lower())
    return '' if user in ('cmx', 'newsletter', 'postmaster', 'abuse') else user

def notes(e):
    base, admin = e.get('CMX_BASE_DOMAIN', ''), e.get('CMX_ADMIN_EMAIL', '')
    user = mailbox(admin)
    out = []
    def add(key, title, host, lines, pw):
        if not host or not pw:
            return
        out.append({'key': key, 'title': title, 'text': '\n'.join([f'https://{host}', *lines, f'Passwort: {pw}'])})
    add('wazuh', 'Wazuh-Dashboard', e.get('CMX_WAZUH_HOST'), ['Benutzer: admin', 'Vorher Anmeldung über Pocket ID (Schranke).'], secret('wazuh5/admin_password'))
    add('fleet', 'FleetDM', e.get('CMX_FLEET_HOST'), [f'Benutzer: {admin}'], secret('fleet_admin_password'))
    add('stalwart-admin', 'Stalwart (Mailserver-Verwaltung)', e.get('CMX_MAIL_HOST'), [f"Benutzer: {secret('stalwart_admin_user') or 'admin'}", 'Nur für die Verwaltung, vorher Anmeldung über Pocket ID (Schranke).'], secret('stalwart_admin_password'))
    if user:
        add('mailbox', f'Postfach {user}@{base}', e.get('CMX_WEBMAIL_HOST') or e.get('CMX_MAIL_HOST'),
            [f'Benutzer: {user}@{base}', f"Webmail (Bulwark) oben, Mail-Apps: Server {e.get('CMX_MAIL_HOST', '')}, IMAP 993 (SSL), SMTP 465 (SSL)",
             f'Auch postmaster@{base} und abuse@{base}.'], secret(f'stalwart_mail_{user}_password'))
    add('bulwark-admin', 'Webmail-Verwaltung (Bulwark)', (e.get('CMX_WEBMAIL_HOST') or '') + '/admin' if e.get('CMX_WEBMAIL_HOST') else '', ['Nur Einstellungen des Webmails, kein Postfach.'], secret('bulwark_admin_password'))
    add('uptime-kuma', 'Uptime Kuma (Notfallzugang)', e.get('CMX_UPTIME_HOST'), ['Benutzer: admin', 'Normalerweise über Pocket ID (Schranke).'], secret('kuma_admin_password'))
    add('beszel', 'Beszel (Notfallzugang)', e.get('CMX_BESZEL_HOST'), [f'Benutzer: {admin}', 'Normalerweise über Pocket ID (Schranke).'], secret('beszel_admin_password'))
    add('forgejo', 'Forgejo (Git für Websites)', e.get('CMX_GIT_HOST'), ['Benutzer: cmx-admin', 'Repos der Kunden-Websites, Vorlagen cmx/astro-starter und cmx/wordpress-starter.'], secret('forgejo_admin_password'))
    add('patchmon', 'PatchMon (Dienstkonto für die API)', e.get('CMX_PATCHMON_HOST'), ['Benutzer: cmx-dienst', 'Anmeldung als Mensch über Pocket ID.'], secret('patchmon_service_password'))
    return out

def dns_open(base):
    """Vorgaben von Stalwart, die öffentlich noch fehlen (MX, SPF, DKIM, DMARC)."""
    f = S / f'mail-dns-{base}.txt'
    if not f.is_file():
        return []
    missing = []
    for line in f.read_text().splitlines():
        parts = line.split(None, 2)
        if len(parts) < 3 or parts[0] not in ('MX', 'TXT'):
            continue
        typ, name, val = parts
        if typ == 'TXT' and not any(t in val for t in ('DKIM1', 'spf1', 'DMARC1')):
            continue
        try:
            got = subprocess.run(['dig', '+short', '@1.1.1.1', name, typ], capture_output=True, text=True, timeout=10).stdout
        except Exception:
            got = ''
        g = got.replace('"', '').replace(' ', '')
        if typ == 'TXT' and 'spf1' in val and 'spf1' in g:
            continue          # vorhandener SPF bleibt (nicht überschreiben)
        if typ == 'TXT' and 'DMARC1' in val and 'DMARC1' in g:
            continue
        if val.replace(' ', '').rstrip('.') not in g.rstrip('.\n') and val.split()[-1].rstrip('.') not in got:
            missing.append(f'{typ:4} {name}  {val}')
    return missing

def mail(e):
    to = e.get('CMX_OPERATOR_EMAIL', '').strip()
    if not to:
        print('– keine Betreiber-E-Mail (CMX_OPERATOR_EMAIL), keine Übersicht versendet'); return
    base, host = e['CMX_BASE_DOMAIN'], e.get('CMX_MAIL_HOST', '')
    pw = secret('stalwart_cmx_password')
    if not host or not pw:
        print('✗ Übersicht nicht versendet: Mailkonto cmx@ fehlt'); return
    hosts = [('CMX One', e.get('CMX_PUBLIC_ORIGIN', '')), ('Anmeldung (Pocket ID)', e.get('CMX_OIDC_ISSUER', ''))]
    for label, k in [('Uptime Kuma', 'CMX_UPTIME_HOST'), ('Beszel', 'CMX_BESZEL_HOST'), ('PatchMon', 'CMX_PATCHMON_HOST'), ('Wazuh', 'CMX_WAZUH_HOST'),
                     ('FleetDM', 'CMX_FLEET_HOST'), ('Terminal (Termix)', 'CMX_TERMIX_HOST'), ('MiroTalk', 'CMX_MEET_HOST'), ('Frigate', 'CMX_FRIGATE_HOST'),
                     ('Bildschirme (Display)', 'CMX_DISPLAY_HOST'), ('Mail (Stalwart)', 'CMX_MAIL_HOST'), ('Webmail (Bulwark)', 'CMX_WEBMAIL_HOST')]:
        if e.get(k) and (k != 'CMX_TERMIX_HOST' or e.get('CMX_TERMIX') == '1'):
            hosts.append((label, f'https://{e[k]}'))
    admin = e.get('CMX_ADMIN_EMAIL', '')
    user = mailbox(admin)
    todo = dns_open(base)
    lines = [f'Die Installation von CMX One für {base} ist eingerichtet.', '', 'ADRESSEN']
    lines += [f'  {l:24} {u}' for l, u in hosts]
    lines += ['', 'ANMELDUNG',
              f'  Alle Dienste: über Pocket ID mit Passkey ({admin}, Gruppe cmx_admin).',
              '  Wazuh, FleetDM und das Postfach haben zusätzlich eigene Zugänge.',
              f'  Postfach: {user}@{base} (auch postmaster@ und abuse@), Anmeldung mit der vollen Adresse.' if user else '',
              '', 'PASSWÖRTER',
              '  Stehen nicht in dieser Mail. Sie liegen verschlüsselt im CMX-Tresor jedes Administrators',
              '  (CMX → Tresor, Einträge „Wazuh-Dashboard“, „FleetDM“, „Postfach …“ usw.).',
              '', 'INSTANZSCHLÜSSEL (wichtig)',
              *(['  Im Anhang: instance_key.age – nur mit deinem privaten Wiederherstellungsschlüssel lesbar.',
                 '  Mail im Kundenordner aufbewahren. Ablauf im Ernstfall: docs/WIEDERHERSTELLUNGSSCHLUESSEL.md (Teil D).']
                if (S / 'instance_key.age').is_file() else
                ['  Wurde bei der Installation angezeigt und gehört in den Passwort-Manager (plus Kopie ausserhalb).',
                 '  Ohne ihn sind Tresor und Zugangsdaten nach einer Wiederherstellung nicht lesbar.',
                 '  Er steht absichtlich nicht in dieser Mail und nicht im Tresor.']), '']
    if todo:
        lines += ['NOCH ZU ERLEDIGEN: DNS-EINTRÄGE', *[f'  {t}' for t in todo],
                  '  Ausserdem: Reverse-DNS (PTR) der Server-IP beim Hoster auf ' + host + ' setzen.', '']
    else:
        lines += ['DNS: Mail-Einträge vollständig (MX, SPF, DKIM, DMARC).', '']
    lines += ['Diese Nachricht wurde automatisch von services/setup.sh versendet.']
    m = EmailMessage()
    m['Subject'] = f'CMX One {base}: Installation eingerichtet'
    m['From'] = formataddr(('CMX One', f'cmx@{base}'))
    m['To'] = to
    m['Message-ID'] = make_msgid(domain=base)
    m.set_content('\n'.join(l for l in lines if l is not None))
    ka = S / 'instance_key.age'
    if ka.is_file():
        m.add_attachment(ka.read_bytes(), maintype='application', subtype='octet-stream', filename='instance_key.age')
    # Stalwart 1.x öffnet standardmässig nur 465 (SSL) für den Versand, nicht 587
    with smtplib.SMTP_SSL(host, 465, timeout=30, context=ssl.create_default_context()) as s:
        s.login(f'cmx@{base}', pw)
        s.send_message(m)
    print(f'✓ Übersicht an {to} versendet (ohne Passwörter)')

if __name__ == '__main__':
    e = env()
    if sys.argv[1:] == ['notes']:
        data = json.dumps(notes(e), ensure_ascii=False, indent=1)
        p = S / 'install_notes.json'
        fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o644)  # nur im App-Container gelesen; secrets/ selbst ist 700
        with os.fdopen(fd, 'w') as f:
            f.write(data)
        os.chmod(p, 0o644)
        print(f'✓ Zugänge für den Tresor vorbereitet ({len(json.loads(data))} Einträge)')
    elif sys.argv[1:] == ['mail']:
        mail(e)
    else:
        raise SystemExit('notes | mail')
