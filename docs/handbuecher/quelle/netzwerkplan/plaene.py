#!/usr/bin/env python3
"""Zeichnet die Pläne als SVG. Aufruf: python3 plaene.py  -> uebersicht.svg, cmx-server.svg, website-server.svg, vpn.svg"""
import html, re
B, G, O, X, INK, LINE = '#2F7BFF', '#0E8A77', '#B7791F', '#5B6676', '#172033', '#C9D4E2'
class S:
    def __init__(s, w, h): s.w, s.h, s.o = w, h, []
    def rect(s, x, y, w, h, fill='#fff', stroke=LINE, r=7, dash=False, sw=1.2):
        s.o.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"' + (' stroke-dasharray="5 4"' if dash else '') + '/>')
    def text(s, x, y, t, size=11, bold=False, fill=INK, anchor='middle'):
        s.o.append(f'<text x="{x}" y="{y}" font-size="{size}" font-weight="{600 if bold else 400}" fill="{fill}" text-anchor="{anchor}">{html.escape(t)}</text>')
    def box(s, x, y, w, h, title, lines=(), fill='#fff', stroke=LINE, tfill=INK, lfill=X, size=12, lsize=9.6, dash=False):
        s.rect(x, y, w, h, fill, stroke, dash=dash)
        lh = lsize * 1.33; total = size + len(lines) * lh
        ty = y + (h - total) / 2 + size * .86
        s.text(x + w / 2, ty, title, size, True, tfill)
        for i, l in enumerate(lines): s.text(x + w / 2, ty + (i + 1) * lh + 1, l, lsize, False, lfill)
    def path(s, pts, c, dash=False, both=False):
        d = 'M' + ' L'.join(f'{a} {b}' for a, b in pts); k = {B: 'b', G: 'g', O: 'o', X: 'x'}[c]
        s.o.append(f'<path d="{d}" fill="none" stroke="{c}" stroke-width="2.2" stroke-linejoin="round" marker-end="url(#{k})"' + (f' marker-start="url(#{k})"' if both else '') + (' stroke-dasharray="6 4"' if dash else '') + '/>')
    def num(s, x, y, n, c):
        s.o.append(f'<circle cx="{x}" cy="{y}" r="9.5" fill="{c}" stroke="#fff" stroke-width="1.5"/>'); s.text(x, y + 3.7, str(n), 10.5, True, '#fff')
    def save(s, name):
        m = ''.join(f'<marker id="{k}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="{c}"/></marker>' for k, c in dict(b=B, g=G, o=O, x=X).items())
        open(name, 'w').write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 -1 {s.w + 2} {s.h + 2}" width="100%" font-family="Inter, sans-serif"><defs>{m}<linearGradient id="gr"><stop offset="0" stop-color="#5AAEFF"/><stop offset="1" stop-color="#2F7BFF"/></linearGradient></defs>' + ''.join(s.o) + '</svg>')
FW = dict(fill='#FFF4DF', stroke=O)
WAF = dict(fill='#EAF4FF', stroke=B)

# ------------------------------------------------------------------ Übersicht
s = S(680, 878)
top = [('Dein Team', ['Browser, Handy', 'Anmeldung mit Passkey']), ('Administration', ['Geräte mit', 'NetBird-App']), ('Geräte und Apps', ['Mail-Apps, Meetings,', 'Fernwartung, Agenten']), ('Besucher und Kunden', ['Websites, Shop, Portal,', 'Rechnungen, Formulare'])]
for i, (t, l) in enumerate(top): s.box(i * 174, 0, 158, 62, t, l, fill='url(#gr)', stroke='none', tfill='#fff', lfill='#fff', size=12.5, lsize=10)
s.rect(0, 86, 680, 22, '#F3F7FC', 'none', 11); s.text(340, 101, 'I N T E R N E T', 10, True, X)
Y = 160
s.box(0, Y, 430, 40, 'Firewall beim Anbieter', ['lässt nur die nötigen Ports durch, alles andere bleibt zu'], **FW)
s.box(510, Y, 170, 40, 'Firewall beim Anbieter', ['80, 443 · 22 nur vom CMX-Server'], size=11.5, lsize=9, **FW)
s.path([(60, 62), (60, Y - 2)], B); s.num(60, 134, 1, B)
s.path([(253, 62), (253, Y - 2)], G); s.num(253, 134, 2, G)
s.path([(400, 62), (400, Y - 2)], O); s.num(400, 134, 3, O)
s.path([(545, 62), (545, 124), (425, 124), (425, Y - 2)], B); s.num(485, 124, 4, B)
s.path([(610, 62), (610, Y - 2)], B); s.num(610, 134, 5, B)
# CMX-Server
s.rect(0, 210, 430, 356, '#F8FAFD', LINE, 9); s.text(14, 230, 'CMX-Server', 13.5, True, anchor='start'); s.text(416, 230, 'one.beispiel.ch · 203.0.113.10', 9.6, False, X, 'end')
s.box(14, 240, 402, 34, 'ufw und CrowdSec', ['Ports auf dem Server · Sperre für auffällige Adressen'], size=11, lsize=9, **FW)
s.box(14, 282, 402, 34, 'Caddy mit Web-Firewall Coraza', ['nimmt alle Webadressen an, macht HTTPS'], size=11, lsize=9, **WAF)
s.box(14, 326, 196, 62, 'CMX One', ['Kontakte, Belege, Tickets,', 'Server, Websites'], fill='url(#gr)', stroke='none', tfill='#fff', lfill='#fff', size=13)
s.box(220, 326, 94, 62, 'Pocket ID', ['Anmeldung', 'mit Passkey'], **WAF)
s.box(322, 326, 94, 62, 'NetBird', ['VPN für die', 'Verwaltung'], fill='#E3F5F1', stroke=G)
s.box(14, 396, 402, 74, 'Zusatzdienste je nach Paket', ['Guard: Uptime Kuma, Beszel, PatchMon, Wazuh, FleetDM · Web: Git, Newsletter,', 'Formulare, Statistik · Team: Meetings, Fernwartung · Mail: Mailserver, Webmail', 'Display: Bildschirme, Kameras · Shop · Business: Kundenportal'], size=11.5, lsize=9.2)
s.box(14, 478, 196, 36, 'Terminal (Termix)', ['einziger SSH-Weg von CMX One'], size=11, lsize=9)
s.box(220, 478, 196, 36, 'Datenbank und Dateien', ['von aussen nie erreichbar'], size=11, lsize=9)
s.box(14, 522, 402, 34, 'Sicherungen, täglich', ['heute auf demselben Server'], size=11, lsize=9)
# Website-Server
s.rect(510, 210, 170, 356, '#F8FAFD', LINE, 9); s.text(522, 230, 'Website-Server', 13.5, True, anchor='start'); s.text(522, 243, '203.0.113.20', 9.6, False, X, 'start')
s.box(520, 252, 150, 46, 'ufw und CrowdSec', ['80, 443 offen, SSH', 'nur über das VPN'], size=11, lsize=9, **FW)
s.box(520, 306, 150, 46, 'Caddy mit Coraza', ['Web-Firewall je Website', 'einstellbar'], size=11, lsize=9, **WAF)
s.box(520, 362, 150, 44, 'Astro-Websites', ['fertige Seiten'], fill='url(#gr)', stroke='none', tfill='#fff', lfill='#fff')
s.box(520, 414, 150, 44, 'WordPress', ['jede für sich abgeschottet'], fill='url(#gr)', stroke='none', tfill='#fff', lfill='#fff')
s.box(520, 466, 150, 38, 'Datenbank', ['nur intern'], size=11, lsize=9)
s.box(520, 512, 150, 44, 'Sicherungen, täglich', ['auf demselben Server'], size=11, lsize=9)
s.path([(430, 460), (508, 460)], G); s.num(469, 460, 6, G)
s.path([(510, 510), (432, 510)], O); s.num(471, 510, 7, O)
# unten
Z = 640
s.box(0, Z, 190, 34, 'Firewall beim Anbieter', ['22 nur vom CMX-Server'], size=11, lsize=9, **FW)
s.box(0, Z + 40, 190, 62, 'Scanner', ['prüft Anschlüsse von aussen', '203.0.113.30'])
s.box(270, Z, 160, 102, 'Netz des Kunden', ['Router, Domains', '', 'NetScan läuft dort', 'auf einem Computer'], fill='#F3F7FC')
s.box(510, Z, 170, 102, 'Dienste im Internet', ['Updates, Zertifikate,', 'Mailversand, DNS'], fill='#F3F7FC')
s.path([(95, 566), (95, Z - 2)], G); s.num(95, 603, 8, G)
s.path([(190, Z + 72), (268, Z + 72)], X); s.num(229, Z + 72, 9, X)
s.path([(350, Z), (350, 568)], B); s.num(350, 603, 10, B)
s.path([(410, 566), (410, 603), (595, 603), (595, Z - 2)], X); s.num(505, 603, 11, X)
# Legende
s.o.append(f'<line x1="0" x2="680" y1="760" y2="760" stroke="{LINE}"/>')
leg = [(1, B, 'CMX One: 443, bei aktiver VPN-Sperre nur durch 2'), (2, G, 'VPN, darin Verwaltung und SSH: 443, UDP 3478'), (3, O, 'Mail, Meetings, Fernwartung, Agenten: eigene Ports'), (4, B, 'Shop, Portal, Links: 80, 443'), (5, B, 'Websites: 80, 443'), (6, G, 'CMX One steuert Server: SSH (22) durch das VPN'),
       (7, O, 'Agenten melden sich: 443, 1517'), (8, G, 'Scan starten, Bericht holen: SSH (22)'), (9, X, 'Prüfung mit Einverständnis des Kunden'), (10, B, 'NetScan lädt sein Ergebnis hoch: 443'), (11, X, 'Ausgehend: der CMX-Server fragt selbst an')]
for i, (n, c, t) in enumerate(leg):
    x, y = (10, 780 + i * 16.5) if i < 6 else (370, 780 + (i - 6) * 16.5)
    s.o.append(f'<circle cx="{x}" cy="{y}" r="7" fill="{c}"/>'); s.text(x, y + 2.9, str(n), 8.2, True, '#fff'); s.text(x + 13, y + 3.4, t, 9.8, anchor='start')
s.save('uebersicht.svg')

# ------------------------------------------------------------------ Schutzschichten
s = S(680, 330)
s.box(0, 118, 92, 70, 'Anfrage', ['aus dem', 'Internet'], fill='url(#gr)', stroke='none', tfill='#fff', lfill='#fff')
L = [('Anbieter-Firewall', 'Ist die Tür offen?', 'vor dem Server', FW), ('ufw', 'Zweite Tür', 'auf dem Server', FW), ('CrowdSec', 'Ist die Adresse', 'als Angreifer bekannt?', FW), ('Coraza', 'Sieht der Inhalt nach', 'einem Angriff aus?', WAF), ('Anmeldung', 'Passkey und', 'richtige Gruppe?', dict(fill='#E3F5F1', stroke=G))]
for i, (t, a, b, k) in enumerate(L):
    x = 116 + i * 114
    s.box(x, 88, 108, 130, t, [a, b], size=11.6, lsize=9.2, **k); s.num(x + 54, 88, i + 1, k['stroke'])
s.path([(92, 153), (114, 153)], B)
s.box(116, 252, 108, 50, 'Geschlossener Port', ['Anfrage endet hier'], size=9.6, lsize=9, dash=True); s.path([(170, 218), (170, 250)], X)
s.box(344, 252, 108, 50, 'Gesperrte Adresse', ['Anfrage endet hier'], size=9.6, lsize=9, dash=True); s.path([(398, 218), (398, 250)], X)
s.box(458, 252, 108, 50, 'Angriff', ['notiert oder abgewiesen'], size=9.6, lsize=8.6, dash=True); s.path([(512, 218), (512, 250)], X)
s.box(572, 252, 108, 50, 'Nicht angemeldet', ['zur Anmeldeseite'], size=9.6, lsize=9, dash=True); s.path([(626, 218), (626, 250)], X)
s.box(572, 10, 108, 44, 'CMX One', fill='url(#gr)', stroke='none', tfill='#fff'); s.path([(664, 88), (664, 56)], B)
s.save('schichten.svg')

# ------------------------------------------------------------------ VPN
s = S(680, 300)
s.rect(196, 0, 484, 300, '#F1FAF8', G, 12, True); s.text(438, 22, 'Verschlüsseltes NetBird-Netz', 11.5, True, G)
s.box(0, 44, 166, 60, 'Administration', ['Mac, iPhone, PC', 'mit NetBird-App'], fill='url(#gr)', stroke='none', tfill='#fff', lfill='#fff')
s.box(0, 196, 166, 60, 'Mitglied einer Tool-Gruppe', ['z. B. nur Überwachung,', 'mit NetBird-App'], fill='url(#gr)', stroke='none', tfill='#fff', lfill='#fff', size=11)
s.box(290, 116, 160, 72, 'CMX-Server', ['CMX One, Terminal,', 'Verwaltung der Dienste'], stroke=B)
s.box(514, 82, 152, 56, 'Website-Server 1', ['SSH'], stroke=B); s.box(514, 188, 152, 56, 'Website-Server 2', ['SSH'], stroke=B)
s.path([(166, 88), (340, 88), (340, 114)], G); s.text(268, 82, 'alles', 9.6, True, G)
s.path([(166, 56), (590, 56), (590, 80)], G); s.text(268, 50, 'alles', 9.6, True, G)
s.path([(166, 226), (370, 226), (370, 190)], O); s.text(268, 241, 'nur Webseiten: 80, 443', 9.6, True, O)
s.path([(450, 140), (480, 140), (480, 110), (512, 110)], G); s.path([(450, 166), (480, 166), (480, 216), (512, 216)], G); s.text(484, 156, 'SSH', 9.6, True, G, 'start')
s.text(438, 281, 'Nicht erlaubt: Server untereinander, Server zum CMX-Server, Geräte untereinander', 9.6, False, X)
s.save('vpn.svg')
