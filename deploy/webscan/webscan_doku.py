#!/usr/bin/env python3
"""
webscan_doku.py – macht aus einem cmx-webscan-Ergebnis (ZIP oder webscan.json)
den Bericht als PDF im CLOUD-Meister-Look. Gegenstück zu netscan_doku.py.

  python3 webscan_doku.py <scan.zip|webscan.json> [-o ausgabe.pdf]
                             [--vorher letzter-scan.zip] [--html seiten.html]

--vorher zeigt, welche offenen Ports seit dem letzten Scan neu oder weg sind, bei reinen Domain-Scans die Hinweise.
Braucht: pip install playwright, dazu Chrome oder Chromium.
"""
import argparse, base64, datetime, html, json, math, os, re, sys, zipfile

HIER = os.path.dirname(os.path.abspath(__file__))
FONTS = os.path.join(HIER, "schriften")
FIRMA = "CLOUD Meister OÜ"
def klartext(s):
    """HTML-Zeichen (&nbsp; &amp; &#8211;) und die Umlaut-Schreibweise von nmap (\\xC3\\xBC) aus fremden Seitentiteln als normale Zeichen"""
    s = re.sub(r"(?:\\x[0-9A-Fa-f]{2})+", lambda m: bytes.fromhex(m[0].replace("\\x", "")).decode("utf-8", "replace"), str(s))
    return re.sub(r"[ \u00a0\u202f\u2007]+", " ", html.unescape(s).replace("\u00ad", "")).strip()

e = lambda s: html.escape(str(s)) if s is not None else ""

def lade(pfad):
    if zipfile.is_zipfile(pfad):
        with zipfile.ZipFile(pfad) as z:
            kand = [n for n in z.namelist() if n.endswith(("webscan.json", "aussenscan.json"))]   # zweiter Name: Version 1.0
            if not kand: sys.exit("Keine webscan.json in der ZIP-Datei gefunden.")
            d = json.loads(z.read(kand[0]).decode("utf-8"))
    else:
        with open(pfad, encoding="utf-8") as f: d = json.load(f)
    if not str(d.get("format", "")).startswith(("cmx-webscan/", "cmx-aussenscan/")): sys.exit("Das ist kein cmx-webscan-Ergebnis: " + pfad)
    return d

# ── Einordnung der offenen Ports ─────────────────────────────────────────────
# klasse: (Stufe, Bereichsprüfung)
GRUPPEN = {
    "fern": ("DRINGEND", "Fernzugriff offen", "Fernsteuerung ist direkt aus dem Internet erreichbar. Das ist einer der häufigsten Wege für Einbrüche.",
             "Portweiterleitung schliessen und Fernzugriff nur über VPN erlauben.", "Fernzugriff hinter ein VPN legen"),
    "daten": ("DRINGEND", "Dateifreigabe oder Datenbank offen", "Diese Dienste gehören nie ins offene Internet.",
              "Port am Router oder in der Firewall schliessen.", "Dateifreigaben und Datenbanken schliessen"),
    "geraet": ("DRINGEND", "Kamera, Drucker oder Gerätesteuerung offen", "Solche Geräte sind selten gegen Angriffe aus dem Internet gehärtet.",
               "Weiterleitung schliessen, UPnP am Router abschalten.", "Geräte aus dem Internet nehmen"),
    "klartext": ("DRINGEND", "Unverschlüsselter Zugang", "Telnet und FTP übertragen Kennwörter lesbar.",
                 "Dienst abschalten oder durch SSH bzw. SFTP ersetzen.", "Telnet und FTP abschalten"),
    "verwaltung": ("EMPFOHLEN", "Verwaltungsoberfläche offen", "Die Anmeldeseite eines Geräts oder Servers ist für alle erreichbar.",
                   "Nur über VPN zugänglich machen, sonst Zwei-Faktor-Anmeldung einschalten und aktuell halten.", "Verwaltungsoberflächen schützen"),
    "sonst": ("PRÜFEN", "Weitere offene Ports", "Der Zweck dieser Ports ist von aussen nicht eindeutig.",
              "Prüfen, wofür jeder Port gebraucht wird, und den Rest schliessen.", "Weitere offene Ports zuordnen"),
}
NACH_DIENST = {"ms-wbt-server": "fern", "vnc": "fern", "vnc-http": "fern", "x11": "fern", "wsman": "fern", "teamviewer": "fern",
    "telnet": "klartext", "ftp": "klartext", "login": "klartext", "shell": "klartext",
    "microsoft-ds": "daten", "netbios-ssn": "daten", "netbios-ns": "daten", "afp": "daten", "nfs": "daten", "rsync": "daten", "mysql": "daten", "postgresql": "daten",
    "ms-sql-s": "daten", "oracle-tns": "daten", "redis": "daten", "mongodb": "daten", "memcached": "daten", "memcache": "daten", "ldap": "daten", "docker": "daten",
    "rtsp": "geraet", "ipp": "geraet", "jetdirect": "geraet", "printer": "geraet", "snmp": "geraet", "upnp": "geraet", "mqtt": "geraet", "tftp": "geraet", "nat-pmp": "geraet", "mdns": "geraet",
    "ssh": "ssh", "http": "web", "https": "web", "http-proxy": "web", "smtp": "mail", "smtps": "mail", "submission": "mail", "imap": "mail", "imaps": "mail",
    "pop3": "mail", "pop3s": "mail", "domain": "dns", "isakmp": "vpn", "openvpn": "vpn", "wireguard": "vpn", "sieve": "mail", "managesieve": "mail"}
NACH_PORT = {3389: "fern", 5900: "fern", 5901: "fern", 5985: "fern", 5986: "fern", 23: "klartext", 21: "klartext", 135: "daten", 139: "daten", 445: "daten", 548: "daten",
    873: "daten", 1433: "daten", 2049: "daten", 2375: "daten", 3306: "daten", 5432: "daten", 6379: "daten", 9200: "daten", 11211: "daten", 27017: "daten", 111: "daten",
    161: "geraet", 554: "geraet", 515: "geraet", 631: "geraet", 1883: "geraet", 1900: "geraet", 9100: "geraet", 5351: "geraet",
    5000: "verwaltung", 5001: "verwaltung", 8006: "verwaltung", 8443: "verwaltung", 9443: "verwaltung", 10000: "verwaltung",
    22: "ssh", 80: "web", 443: "web", 25: "mail", 110: "mail", 143: "mail", 465: "mail", 587: "mail", 993: "mail", 995: "mail", 4190: "mail", 53: "dns", 500: "vpn", 4500: "vpn", 1194: "vpn", 51820: "vpn"}
NAMEN = {"ms-wbt-server": "Remote Desktop", "vnc": "Bildschirmfreigabe", "telnet": "Telnet", "ftp": "FTP", "microsoft-ds": "Dateifreigabe", "netbios-ssn": "Dateifreigabe",
    "ssh": "SSH", "http": "Web", "https": "Web", "http-proxy": "Web", "smtp": "Mail", "imap": "Mail", "pop3": "Mail", "imaps": "Mail", "domain": "DNS", "rtsp": "Videostream",
    "ipp": "Drucker", "jetdirect": "Drucker", "snmp": "SNMP", "upnp": "UPnP", "mysql": "MySQL", "postgresql": "PostgreSQL", "redis": "Redis", "mongodb": "MongoDB",
    "tcpwrapped": "nicht erkennbar", "isakmp": "VPN", "openvpn": "VPN", "wireguard": "VPN", "sieve": "Mail-Filter", "wsman": "Windows-Verwaltung", "afp": "Dateifreigabe"}
VERWALTUNG = r"synology|diskstation|qnap|qts|fritz!?box|router|firewall|login|anmeld|admin|proxmox|webmin|unifi|pfsense|opnsense|zyxel|sophos|fortinet|portainer|phpmyadmin"

def klasse(p):
    k = (NACH_DIENST.get(p.get("dienst")) if p.get("erkannt") else None) or NACH_PORT.get(p["port"], "sonst")
    if k in ("web", "sonst") and p.get("dienst") in ("http", "https", "http-proxy"):
        titel = (p.get("skripte") or {}).get("http-title", "")
        if p["port"] in (5000, 5001, 8006, 8443, 9443, 10000) or re.search(VERWALTUNG, titel, re.I): return "verwaltung"
        return "web"
    return k

def dienstname(p):
    n = NAMEN.get(p.get("dienst")) or (p.get("dienst") if p.get("erkannt") else None) or "unbekannt"
    return n + (" (https)" if n == "Web" and p.get("tls") else "")

def ssh_passwort(p):
    return "password" in (p.get("skripte") or {}).get("ssh-auth-methods", "")

def titel_kurz(f):
    return re.sub(r"\s*-?\s*\b(Detect|Detection)$", "", klartext(f["titel"]), flags=re.I)

def aufzaehlen(liste, n=3):
    liste = list(dict.fromkeys(liste))
    return ", ".join(liste[:n]) + (" und %d weitere" % (len(liste) - n) if len(liste) > n else "")

# ── Bewertung ────────────────────────────────────────────────────────────────
RANG = {"DRINGEND": 0, "EMPFOHLEN": 1, "PRÜFEN": 2}

STUFEN = {"critical": ("DRINGEND", "kritisch"), "high": ("DRINGEND", "hoch"), "medium": ("EMPFOHLEN", "mittel")}
LUECKEN = {"luecke": ("Bekannte Lücke", "Betroffene Software aktualisieren oder abschalten, danach erneut scannen.", "Gefundene Lücken schliessen"),
           "daten": ("Interne Daten lesbar", "Zugriff im Webserver sperren und die Datei entfernen. Stehen Kennwörter darin, diese ändern.", "Öffentlich lesbare Daten sperren"),
           "einstellung": ("Unsichere Einstellung", "Einstellung am betroffenen Dienst korrigieren oder den Zugang sperren.", "Unsichere Einstellungen korrigieren"),
           "uebernahme": ("Adresse übernehmbar", "DNS-Eintrag löschen oder beim Anbieter wieder belegen.", "Übernehmbare Adressen bereinigen")}
MAX_LUECKEN = 8

def bewerte(d):
    """→ Funde [(stufe, titel, text, tun, schritt)], Prüfungen {bereich: [(titel, True|False|None)]}"""
    F, P = [], {}
    def fund(*x): F.append(x)
    def pruef(bereich, titel, ok): P.setdefault(bereich, []).append((titel, ok))
    ziele, domains = d["ziele"], d["domains"]
    mehrere = len(ziele) > 1

    if ziele:
        B = "Internetanschluss"
        g = {}
        for z in ziele:
            for p in z["dienste"]: g.setdefault(klasse(p), []).append((z, p))
        ort = lambda zp: "%s/%s %s%s" % (zp[1]["port"], zp[1]["proto"], dienstname(zp[1]), " an " + zp[0]["ip"] if mehrere else "")
        for k, (stufe, titel, was, tun, schritt) in GRUPPEN.items():
            if g.get(k): fund(stufe, titel, "%s: %s. %s" % ("Offen", aufzaehlen(map(ort, g[k])), was), tun, schritt)
        # Bei einem gescheiterten oder unbrauchbaren Scan ist "nichts gefunden" kein Bestanden
        klar = not any(z["fehler"] or z["hinweis"] for z in ziele)
        for k, t in (("fern", "Kein Fernzugriff offen"), ("daten", "Keine Dateien oder Datenbanken offen"), ("geraet", "Keine Geräte offen"),
                     ("klartext", "Kein unverschlüsselter Zugang"), ("verwaltung", "Keine Verwaltungsoberfläche offen")):
            pruef(B, t, False if g.get(k) else (True if klar else None))
        pw = [zp for zp in g.get("ssh", []) if ssh_passwort(zp[1])]
        if pw: fund("EMPFOHLEN", "SSH erlaubt Kennwörter", "%s nimmt Anmeldungen mit Kennwort an und lädt damit zum Durchprobieren ein." % aufzaehlen(map(ort, pw)),
                    "Nur noch SSH-Schlüssel erlauben (PasswordAuthentication no) oder SSH hinter ein VPN legen.", "SSH auf Schlüssel umstellen")
        if g.get("ssh"):
            pruef(B, "SSH nur mit Schlüssel", False if pw else (True if all("ssh-auth-methods" in p["skripte"] and "publickey" in p["skripte"]["ssh-auth-methods"] for _, p in g["ssh"]) else None))
        offen_dns = [zp for zp in g.get("dns", []) if "enabled" in (zp[1].get("skripte") or {}).get("dns-recursion", "").lower()]
        if offen_dns: fund("DRINGEND", "Offener DNS-Server", "Der DNS-Server beantwortet Anfragen von allen (%s). Er lässt sich für Angriffe auf Dritte missbrauchen." % aufzaehlen(map(ort, offen_dns)),
                           "Port 53 schliessen oder Anfragen auf das eigene Netz beschränken.", "DNS-Server abschotten")
        bek = [z["bekannt"] for z in ziele]
        luecken = sorted({v for b in bek for v in b.get("vulns", [])}, reverse=True)
        if luecken: fund("DRINGEND", "Bekannte Lücken gemeldet", "Öffentliche Verzeichnisse führen zu dieser Adresse %d bekannte Lücken: %s. Die Angabe beruht auf erkannten Versionen und kann veraltet sein." % (len(luecken), aufzaehlen(luecken, 3)),
                         "Versionen prüfen und Updates einspielen.", "Gemeldete Lücken prüfen und aktualisieren")
        pruef(B, "Keine bekannten Lücken gemeldet", False if luecken else (True if all(b.get("abgefragt") for b in bek) else None))
        for z in ziele:
            if z["hinweis"]: fund("PRÜFEN", "Port-Ergebnis nicht aussagekräftig", z["ip"] + ": " + z["hinweis"], "Regeln direkt in der Firewall prüfen.", "Firewall-Regeln direkt prüfen")
            if z.get("gesperrt"): fund("PRÜFEN", "Scan unvollständig: vermutlich gesperrt", "%s: Offene Ports antworteten während des Scans plötzlich nicht mehr. Die Firewall hat den Scanner vermutlich gesperrt. Weitere offene Ports können fehlen." % z["ip"],
                                          "Scanner für die Dauer des Scans von der automatischen Sperre ausnehmen, ohne Ports zu öffnen. Dann den Scan wiederholen.", "Scanner freigeben, Scan wiederholen")
            elif z["fehler"]: fund("PRÜFEN", "Portscan unvollständig", "%s: Der Scan lief nicht vollständig durch." % z["ip"], "Scan wiederholen.", "Portscan wiederholen")
        alt = [(z, p) for z in ziele for p in z["dienste"] if (p.get("zertifikat") or {}).get("tage") is not None and p["zertifikat"]["tage"] < 0]
        if alt: fund("EMPFOHLEN", "Zertifikat am Anschluss abgelaufen", "Betroffen: %s." % aufzaehlen(map(ort, alt)), "Zertifikat erneuern oder den Port schliessen.", "Abgelaufene Zertifikate erneuern")
        alt = [(z, p) for z in ziele for p in z["dienste"] if (p.get("zertifikat") or {}).get("tls10") or (p.get("zertifikat") or {}).get("tls11")]
        if alt: fund("EMPFOHLEN", "Veraltete Verschlüsselung am Anschluss", "TLS 1.0 oder 1.1 wird noch angenommen: %s." % aufzaehlen(map(ort, alt)), "Nur TLS 1.2 und 1.3 zulassen, Firmware aktualisieren.", "Alte TLS-Versionen abschalten")

        for z in ziele:   # Gegenprobe: früher bekannte Ports, aber jetzt gar keine Antwort
            frueher = z["bekannt"].get("ports") or []
            if frueher and not z["dienste"] and not z["fehler"] and not z["hinweis"]:
                fund("PRÜFEN", "Ergebnis gegenprüfen", "%s: Der Scan fand nichts, öffentliche Verzeichnisse nennen aber offene Ports: %s. Die Firewall kann den Scanner von Anfang an gesperrt haben, oder die Ports sind inzwischen geschlossen." % (z["ip"], aufzaehlen(map(str, frueher))),
                     "Sperrliste der Firewall ansehen und den Scan mit freigegebenem Scanner wiederholen.", "Scan mit Freigabe wiederholen")

    L = d.get("luecken") or {}   # fehlt in Ergebnissen vor Version 1.4
    treffer = L.get("funde") or []
    def geprueft(bereich, passt):
        """Bestanden nur, wenn die Prüfung wirklich ganz durchlief"""
        seiten = [u for u in L.get("geprueft") or [] if passt(re.sub(r"^https?://([^/:]+).*$", r"\1", u))]
        if any(passt(f["name"]) for f in treffer): pruef(bereich, "Keine bekannte Lücke gefunden", False)
        elif seiten: pruef(bereich, "Keine bekannte Lücke gefunden", None if L.get("fehler") or set(seiten) & set(L.get("gesperrt") or []) else True)
    if ziele: geprueft("Internetanschluss", lambda h: h in {z["ip"] for z in ziele})
    gruppen = {}
    for f in treffer: gruppen.setdefault(f["id"], []).append(f)
    gruppen = sorted(gruppen.values(), key=lambda g: ["critical", "high", "medium"].index(g[0]["stufe"]) if g[0]["stufe"] in STUFEN else 3)
    for g in gruppen[:MAX_LUECKEN]:
        art, tun, schritt = LUECKEN[g[0]["art"]]
        stufe, wort = STUFEN.get(g[0]["stufe"], STUFEN["medium"])
        cve = ", ".join(c for c in g[0]["cve"] if c not in g[0]["titel"])
        fund(stufe, "%s: %s" % (art, titel_kurz(g[0])[:80]), "Betroffen: %s. Schweregrad %s%s. Automatisch erkannt, vor grösseren Eingriffen nachprüfen." % (
            aufzaehlen(f["name"] for f in g), wort, ", " + cve if cve else ""), tun, schritt)
    if len(gruppen) > MAX_LUECKEN:
        rest = gruppen[MAX_LUECKEN:]
        fund("DRINGEND" if any(STUFEN.get(g[0]["stufe"], ("",))[0] == "DRINGEND" for g in rest) else "EMPFOHLEN", "%d weitere Lücken" % len(rest), "Alle Funde stehen in der Tabelle „Gefundene Lücken“ weiter hinten.", "Die Tabelle der Reihe nach abarbeiten.", "Gefundene Lücken schliessen")
    if L.get("gesperrt"):
        fund("PRÜFEN", "Lückensuche vermutlich gesperrt", "%s wies den Scanner während der Prüfung ab. Der Schutz der Webseite wirkt also, das Ergebnis ist aber unvollständig." % aufzaehlen(re.sub(r"^https?://", "", u) for u in L["gesperrt"]),
             "Scanner für die Dauer des Scans ausnehmen und den Scan wiederholen.", "Scanner freigeben, Scan wiederholen")
    elif L.get("fehler") and L["fehler"] != "ausgeschaltet":
        fund("PRÜFEN", "Lückensuche unvollständig", "Die Webseiten liessen sich nicht vollständig auf bekannte Lücken prüfen.", "Scan wiederholen.", "Lückensuche wiederholen")

    for x in domains:
        n = x["domain"]
        web = x["web"]
        zusatz = " (%s)" % n if len(domains) > 1 else ""
        if web:
            B = "Webseite" + zusatz
            ohne = [w["name"] for w in web if not w["https"]]
            pruef(B, "Verschlüsselt erreichbar", not ohne)
            if ohne: fund("DRINGEND", "Webseite ohne https", "%s ist nicht verschlüsselt erreichbar." % aufzaehlen(ohne), "Zertifikat einrichten, z. B. kostenlos über Let’s Encrypt.", "Webseite auf https umstellen")
            offen = [w["name"] for w in web if w["http"] and w["https"] and not w.get("umleitung_https")]
            if any(w["https"] for w in web): pruef(B, "Leitet von http auf https um", not offen)
            if offen: fund("EMPFOHLEN", "Keine Umleitung auf https", "%s wird über http auch unverschlüsselt ausgeliefert." % aufzaehlen(offen), "Dauerhafte Umleitung (301) von http auf https einrichten.", "http auf https umleiten")
            # Kopfzeilen dort prüfen, wo die Seite wirklich ausgeliefert wird
            ziel = next((w for w in web if w["https"] and w["https_status"] < 300), None)
            if ziel:
                k = ziel["kopf"]
                m = re.search(r"max-age=\"?(\d+)", k.get("strict-transport-security", ""))
                pk = [("https wird erzwungen (HSTS)", bool(m) and int(m.group(1)) >= 15552000, "HSTS"),
                      ("Schutz vor Einbettung", "x-frame-options" in k or "frame-ancestors" in k.get("content-security-policy", ""), "X-Frame-Options"),
                      ("Inhaltstyp geschützt", "nosniff" in k.get("x-content-type-options", "").lower(), "X-Content-Type-Options")]
                for t, ok, _ in pk: pruef(B, t, ok)
                f = [a for _, ok, a in pk if not ok]
                if f: fund("PRÜFEN", "Schutz-Kopfzeilen fehlen", "%s: %s nicht oder zu schwach gesetzt." % (ziel["name"], ", ".join(f)), "Kopfzeilen im Webserver ergänzen und die Seite danach testen.", "Schutz-Kopfzeilen ergänzen")
                v = " · ".join(t for t in (ziel.get("generator") or "", k.get("server", ""), k.get("x-powered-by", "")) if re.search(r"\d+\.\d+", t))
                if v: fund("PRÜFEN", "Versionen öffentlich sichtbar", "%s verrät: %s." % (ziel["name"], v[:110]), "Prüfen, ob die Version aktuell ist, und die Angabe ausblenden.", "Software-Versionen prüfen")
            eigene = {w["name"] for w in web} | {u["name"] for u in (x.get("unteradressen") or {}).get("liste", [])}
            geprueft(B, lambda h: h in eigene)
            Z = [(w["name"], w["zertifikat"]) for w in web if (w.get("zertifikat") or {}).get("erreichbar")]
            if Z:
                B = "Verschlüsselung" + zusatz
                schlecht = [(a, z) for a, z in Z if z.get("gueltig") is False]
                pruef(B, "Zertifikat gültig", False if schlecht else (True if all(z.get("gueltig") for _, z in Z) else None))
                if schlecht:
                    a, z = schlecht[0]
                    grund = "abgelaufen" if (z.get("tage") or 0) < 0 else "nicht vertrauenswürdig oder auf einen anderen Namen ausgestellt"
                    fund("DRINGEND", "Zertifikat ungültig", "Das Zertifikat von %s ist %s. Browser zeigen eine Warnung." % (aufzaehlen(a for a, _ in schlecht), grund), "Zertifikat neu ausstellen.", "Zertifikat erneuern")
                bald = [(a, z["tage"]) for a, z in Z if z.get("tage") is not None and 0 <= z["tage"] < 14]
                pruef(B, "Zertifikat läuft nicht bald ab", all(z.get("tage", 99) >= 14 for _, z in Z))
                if bald: fund("EMPFOHLEN", "Zertifikat läuft bald ab", "%s: noch %d Tage gültig." % (aufzaehlen(a for a, _ in bald), min(t for _, t in bald)), "Automatische Erneuerung prüfen.", "Zertifikat rechtzeitig erneuern")
                altt = [a for a, z in Z if z.get("tls10") or z.get("tls11")]
                pruef(B, "Nur aktuelle TLS-Versionen", False if altt else (True if all(z.get("tls10") is False and z.get("tls11") is False for _, z in Z) else None))
                if altt: fund("EMPFOHLEN", "Veraltete Verschlüsselung", "%s nimmt noch TLS 1.0 oder 1.1 an." % aufzaehlen(altt), "Im Webserver nur TLS 1.2 und 1.3 zulassen.", "Alte TLS-Versionen abschalten")
        unter = (x.get("unteradressen") or {}).get("liste", [])
        leer = [u for u in unter if u["verwaist"]]
        if leer: fund("EMPFOHLEN", "Unteradresse zeigt ins Leere", "%s verweist auf ein Ziel, das es nicht mehr gibt. Unter Umständen kann es jemand anderes belegen und dort unter deinem Namen auftreten." % aufzaehlen(u["name"] for u in leer),
                      "Nicht mehr gebrauchte DNS-Einträge löschen.", "Verwaiste DNS-Einträge löschen")
        seiten = [u for u in unter if u["web"]]
        if seiten: fund("PRÜFEN", "Weitere Webseiten gefunden", "Zu %s sind %d weitere Adressen mit Webseite öffentlich bekannt: %s." % (n, len(seiten), aufzaehlen(u["name"] for u in seiten)) if len(seiten) > 1 else "Zu %s ist eine weitere Adresse mit Webseite öffentlich bekannt: %s." % (n, seiten[0]["name"]),
                        "Durchsehen und abschalten, was niemand mehr braucht. Alte Test- und Kopieseiten sind ein häufiger Einstieg.", "Unteradressen durchsehen")
        schlecht = [u["name"] for u in seiten if (u["web"].get("zertifikat") or {}).get("gueltig") is False]
        if schlecht: fund("EMPFOHLEN", "Zertifikat einer Unteradresse ungültig", "Browser warnen bei: %s." % aufzaehlen(schlecht), "Zertifikat erneuern oder die Adresse abschalten.", "Zertifikate der Unteradressen erneuern")
        B = "E-Mail" + zusatz
        spf, dm = x["spf"], x["dmarc"]
        ok_spf = None if spf is None else len(spf) == 1 and not re.search(r"\+all\b|\s\?all\b", spf[0])
        pruef(B, "SPF festgelegt", ok_spf)
        if ok_spf is False:
            t = "fehlt" if not spf else "ist mehrfach vorhanden und damit ungültig" if len(spf) > 1 else "erlaubt alle Absender"
            fund("EMPFOHLEN", "SPF schützt nicht", "Der SPF-Eintrag von %s %s. Andere können leichter im Namen der Domain mailen." % (n, t), "Genau einen SPF-Eintrag mit den eigenen Mailservern setzen.", "SPF-Eintrag korrigieren")
        pruef(B, "DMARC vorhanden", None if dm is None else bool(dm))
        if dm == []: fund("EMPFOHLEN", "DMARC fehlt", "%s gibt nicht vor, was mit gefälschten Mails geschehen soll." % n, "DMARC mit p=none starten, Berichte lesen, dann auf quarantine erhöhen.", "DMARC einrichten")
        if dm:
            regel = {k.strip().lower(): w.strip().lower() for k, _, w in (t.partition("=") for t in dm[0].split(";")) if k.strip()}
            p = regel.get("sp", regel.get("p", "")) if x.get("dmarc_von") != n else regel.get("p", "")
            pruef(B, "Gefälschte Mails werden aussortiert", p in ("quarantine", "reject"))
            if p not in ("quarantine", "reject"): fund("PRÜFEN", "DMARC beobachtet nur", "%s meldet gefälschte Mails, lässt sie aber durch (p=none)." % n, "Berichte auswerten und auf p=quarantine umstellen.", "DMARC verschärfen")
        if x["mx"]:
            pruef(B, "DKIM-Signatur gefunden", True if x["dkim"] else None)
            if not x["dkim"]: fund("PRÜFEN", "DKIM nicht gefunden", "Unter den üblichen Namen gibt es für %s keinen DKIM-Schlüssel. Er kann unter einem anderen Namen liegen." % n, "Beim Mailanbieter nachsehen, ob DKIM eingeschaltet ist.", "DKIM beim Mailanbieter prüfen")
        B = "Domain" + zusatz
        pruef(B, "DNSSEC aktiv", x["dnssec"])
        pruef(B, "Zertifikatsstellen festgelegt (CAA)", None if x["caa"] is None else bool(x["caa"]))
        f = [t for t, w in (("DNSSEC", x["dnssec"]), ("CAA", x["caa"])) if w is not None and not w]
        if f: fund("PRÜFEN", "Domain zusätzlich absichern", "Für %s fehlt %s. Das schützt vor umgeleiteten Anfragen und fremden Zertifikaten." % (n, " und ".join(f)), "Beim Domain-Anbieter einschalten bzw. eintragen.", "DNSSEC und CAA einrichten")
        if x["fehler"]: fund("PRÜFEN", "DNS-Abfrage unvollständig", "Zu %s blieben DNS-Abfragen ohne verlässliche Antwort (Anzahl: %d)." % (n, len(x["fehler"])), "Scan wiederholen, sonst den DNS-Anbieter prüfen.", "DNS-Abfrage wiederholen")
    F.sort(key=lambda f: RANG[f[0]])
    return F, P

def vergleiche_domains(neu, alt):
    """Hinweise neu/erledigt, wenn kein Anschluss geprüft wurde. Nur bei gleich vollständigen Scans: Was nicht prüfbar war, gilt nie als erledigt."""
    def stand(d):
        L = d.get("luecken")
        return ["%s %s %s" % (x["domain"], bool(x["web"]), (x.get("unteradressen") or {}).get("abgefragt")) for x in sorted(d["domains"], key=lambda x: x["domain"])], L is None or L.get("fehler") == "ausgeschaltet"
    def offen(d):
        L = d.get("luecken") or {}
        return any(x["fehler"] for x in d["domains"]) or L.get("gesperrt") or L.get("fehler") not in (None, "", "ausgeschaltet")
    if offen(neu) or offen(alt) or stand(neu) != stand(alt): return None
    namen = sorted((x["domain"] for x in neu["domains"]), key=len, reverse=True)
    def menge(d):   # Titel und betroffene Domain; Sammeltitel wie „3 weitere Lücken“ zählen nicht
        return {(f[1], next((n for n in namen if n in f[2]), "") if len(namen) > 1 else "") for f in bewerte(d)[0] if not f[1][0].isdigit()}
    a, b = menge(neu), menge(alt)
    t = lambda m: ["%s%s" % (x, " (%s)" % n if n else "") for x, n in sorted(m)]
    return {"stand": datetime.datetime.fromisoformat(alt["erstellt"]).strftime("%d.%m.%Y"), "neu": t(a - b), "weg": t(b - a)}

def vergleiche(neu, alt):
    """Offene Ports neu/geschlossen. Bei je einem Anschluss zählt die wechselnde IP nicht."""
    if not neu["ziele"] and not alt["ziele"]: return vergleiche_domains(neu, alt)
    einzeln = len(neu["ziele"]) == 1 and len(alt["ziele"]) == 1
    def menge(d, proto): return {("" if einzeln else z["ip"], p["port"], p["proto"]) for z in d["ziele"] for p in z["dienste"] if p["proto"] in proto}
    ok = lambda d: d["ziele"] and not any(z["fehler"] or z["hinweis"] for z in d["ziele"])
    if not ok(neu) or not ok(alt): return None
    proto = ["tcp"] + (["udp"] if all(z.get("udp_geprueft") for d in (neu, alt) for z in d["ziele"]) else [])
    if neu["umfang"] != alt["umfang"]: return None
    a, b = menge(neu, proto), menge(alt, proto)
    t = lambda m: ["%s%d/%s" % (i + ":" if i else "", p, q) for i, p, q in sorted(m)]
    return {"stand": datetime.datetime.fromisoformat(alt["erstellt"]).strftime("%d.%m.%Y"), "neu": t(a - b), "weg": t(b - a)}

# ── Gestaltung ───────────────────────────────────────────────────────────────
def fontface():
    css = ""
    for fam, datei, gew in (("Space Grotesk", "space-grotesk", (500, 700)), ("JetBrains Mono", "jetbrains-mono", (400, 500)), ("Inter", "inter", (400, 500, 600, 700))):
        for w in gew:
            p = os.path.join(FONTS, "%s-latin-%d-normal.woff2" % (datei, w))
            if os.path.exists(p):
                with open(p, "rb") as f: b = base64.b64encode(f.read()).decode()
                css += "@font-face{font-family:'%s';font-weight:%d;src:url(data:font/woff2;base64,%s) format('woff2')}" % (fam, w, b)
    return css

CSS = """
@page{size:1123px 794px;margin:0}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
html,body{margin:0;background:#EDF2FA;color:#0F172A;font-family:Inter,system-ui,sans-serif}
.seite{position:relative;width:1123px;height:794px;overflow:hidden;background:#EDF2FA;padding:34px 56px 0;break-after:page}
.seite:last-child{break-after:auto}
.streifen{position:absolute;left:0;top:0;width:1123px;height:16px;background:#0A1730}
h1{font-family:'Space Grotesk',Inter,sans-serif;font-size:40px;line-height:48px;font-weight:700;letter-spacing:-.02em;margin:0;max-width:640px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
h2{font-family:'Space Grotesk',Inter,sans-serif;font-size:17px;line-height:22px;margin:0 0 10px}
.sub{font-size:13.5px;line-height:21px;color:#55657E}
.kopf{display:flex;justify-content:space-between;align-items:flex-start}
.kopf-r{font-size:12.5px;color:#55657E;margin-top:28px}
.stats{display:flex;gap:10px}
.stat{padding:8px 14px;border:1px solid #D6DFEC;background:#F8FAFE;border-radius:12px;text-align:right}
.stat b{display:block;font-family:'Space Grotesk',Inter,sans-serif;font-size:24px;line-height:28px}
.stat span{font-size:12px;color:#55657E}
.stat.hi{border:1.5px solid #2563EB;background:#EAF1FF}.stat.hi b,.stat.hi span{color:#1D4ED8}
.fuss{position:absolute;left:56px;right:56px;bottom:28px;display:flex;justify-content:space-between;padding-top:12px;border-top:1px solid #E2E8F2;font-size:12px;color:#55657E}
.fuss b{color:#0F172A}
.haupt{display:grid;grid-template-columns:1fr 372px;gap:22px;margin-top:22px}
.inet{margin:0 auto;width:240px;height:38px;border:1.5px dashed #55657E;border-radius:20px;background:#F8FAFE;display:flex;align-items:center;justify-content:center;font-family:'Space Grotesk',sans-serif;font-size:16px;font-weight:500;color:#55657E}
.vline{width:2px;height:16px;background:#2563EB;margin:0 auto}
.box{background:#F8FAFE;border:1px solid #D6DFEC;border-top:4px solid #2563EB;border-radius:16px;padding:12px 15px}
.box+.box{margin-top:12px}
.boxkopf{display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin-bottom:9px}
.boxkopf b{font-family:'Space Grotesk',sans-serif;font-size:17px;white-space:nowrap}
.boxkopf span{font-size:11.5px;color:#55657E;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tueren{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}
.tuer{background:#fff;border:1px solid #D6DFEC;border-radius:9px;padding:5px 9px;font-size:11.5px;line-height:15px;min-width:0}
.tuer b{display:block;font-family:'JetBrains Mono',monospace;font-weight:500;font-size:12.5px}
.tuer i{font-style:normal;display:block;color:#55657E;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tuer.emp{border:1.5px solid #1D4ED8;background:#EAF1FF}
.tuer.dri{border-color:#0A1730;background:#0A1730;color:#fff}.tuer.dri i{color:#D6DFEC}
.leer{font-size:12.5px;line-height:19px;color:#334155}
.legende{display:flex;gap:16px;font-size:11px;color:#55657E;margin-top:12px}
.legende i{display:inline-block;width:12px;height:12px;border-radius:4px;border:1px solid #D6DFEC;background:#fff;vertical-align:-2px;margin-right:5px}
.karte{background:#fff;border:1px solid #D6DFEC;border-radius:16px;padding:14px 18px}
.karte+.karte{margin-top:12px}
.ring{display:flex;gap:16px;align-items:center;margin-bottom:12px}
.ring p{margin:0;font-size:12.5px;line-height:18px;color:#55657E}
.bereich{padding:7px 0;border-top:1px solid #E2E8F2}
.bereich div:first-child{display:flex;justify-content:space-between;font-size:12.5px;line-height:17px}
.bereich div:first-child span:last-child{color:#55657E;white-space:nowrap}
.balken{display:flex;gap:3px;margin-top:5px}
.balken i{flex:1;height:9px;border-radius:3px;background:#fff;border:1.5px solid #0A1730}
.balken i.ok{background:#2563EB;border-color:#2563EB}
.balken i.unklar{background:#EDF2FA;border:1px dashed #94A3B8}
.sgrid{display:grid;grid-template-columns:1fr 1fr 290px;gap:12px;margin-top:18px;align-items:start}
.fund{background:#fff;border:1px solid #D6DFEC;border-radius:14px;padding:11px 14px}
.fund.dri{border:2px solid #0A1730}.fund.emp{border:1.5px solid #2563EB}
.st{display:inline-block;font-family:'JetBrains Mono',monospace;font-size:9.5px;letter-spacing:.06em;border-radius:6px;padding:2px 7px;background:#EAF1FF;color:#1D4ED8;border:1px solid #2563EB}
.dri .st{background:#0A1730;color:#fff;border-color:#0A1730}.emp .st{background:#2563EB;color:#fff}
.fund h3{font-family:'Space Grotesk',Inter,sans-serif;font-size:15.5px;line-height:19px;margin:6px 0 4px}
.fund p{margin:0 0 4px;font-size:11.5px;line-height:16px;color:#55657E;overflow-wrap:anywhere}
.fund p.tun{color:#0F172A}
.seitenbox{background:#fff;border:1px solid #D6DFEC;border-top:4px solid #2563EB;border-radius:14px;padding:14px 16px;font-size:12px;line-height:18px}
.seitenbox.hell{background:#EAF1FF;border-top:1px solid #D6DFEC;color:#334155;margin-top:12px}
.seitenbox ol{margin:0;padding-left:18px}
table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #D6DFEC;font-size:11.5px;margin-top:18px}
th{text-align:left;font-family:'JetBrains Mono',monospace;font-weight:500;font-size:10px;letter-spacing:.06em;text-transform:uppercase;color:#1D4ED8;background:#F8FAFE}
th,td{padding:6px 11px;border-bottom:1px solid #E2E8F2;height:29px;vertical-align:top}
td{max-width:330px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
td.mono{font-family:'JetBrains Mono',monospace;font-size:11px}
"""
KL = {"DRINGEND": "dri", "EMPFOHLEN": "emp", "PRÜFEN": "pr"}

def ring(ok, gesamt):
    r, u = 34, 2 * math.pi * 34
    a = ok / gesamt if gesamt else 0
    return ('<svg width="88" height="88" viewBox="0 0 88 88"><circle cx="44" cy="44" r="%d" fill="none" stroke="#D6DFEC" stroke-width="11"/>'
            '<circle cx="44" cy="44" r="%d" fill="none" stroke="#2563EB" stroke-width="11" stroke-dasharray="%.1f %.1f" transform="rotate(-90 44 44)"/>'
            '<text x="44" y="50" text-anchor="middle" font-family="Space Grotesk" font-weight="700" font-size="18" fill="#0F172A">%d/%d</text></svg>') % (r, r, a * u, u, ok, gesamt)

def tuer(p):
    k = klasse(p)
    stufe = GRUPPEN[k][0] if k in GRUPPEN else "EMPFOHLEN" if k == "ssh" and ssh_passwort(p) else ""
    c = KL[stufe] if stufe in ("DRINGEND", "EMPFOHLEN") else ""
    return (RANG.get(stufe, 3), p["port"], '<div class="tuer %s"><b>%d/%s</b><i>%s</i></div>' % (c, p["port"], p["proto"], e(dienstname(p))))

def baue(d, alt=None):
    name, stand = d["name"], datetime.datetime.fromisoformat(d["erstellt"]).strftime("%d.%m.%Y, %H:%M")
    funde, pruefungen = bewerte(d)
    ziele, domains = d["ziele"], d["domains"]
    ports = [(z, p) for z in ziele for p in z["dienste"]]
    inhalte = []

    # Seite 1 – Aussenansicht
    budget = {1: 28, 2: 12, 3: 8}.get(len(ziele) + len(domains), 4)
    boxen = []
    for z in ziele:
        wer = " · ".join(x for x in (z["ptr"], z["netz"].get("halter") or z["netz"].get("name")) if x)
        t = sorted(tuer(p) for p in z["dienste"])
        sicht = t if len(t) <= budget else t[:budget - 1]
        rest = t[len(sicht):]   # die Sammelkachel trägt die höchste Stufe der verdeckten Ports
        in_ = "".join(x[2] for x in sicht) + ('<div class="tuer %s"><b>+ %d</b><i>weitere offen</i></div>' % ({0: "dri", 1: "emp"}.get(rest[0][0], ""), len(rest)) if rest else "")
        if t: koerper = '<div class="tueren">%s</div>' % in_
        elif z["fehler"] or z["hinweis"]: koerper = '<div class="leer">Kein verlässliches Ergebnis, siehe Hinweise.</div>'
        else: koerper = '<div class="leer">Keine offenen Ports gefunden. Von aussen antwortet nichts.</div>'
        boxen.append('<div class="box"><div class="boxkopf"><b>%s</b><span>%s</span></div>%s</div>' % (e(z["ip"]), e(wer), koerper))
    for x in domains:
        k = []
        for bereich, liste in pruefungen.items():
            if len(domains) > 1 and not bereich.endswith("(%s)" % x["domain"]): continue
            if bereich.startswith("Internetanschluss"): continue
            kurz = bereich.split(" (")[0]; offen = sum(1 for _, ok in liste if ok is False); bekannt = [1 for _, ok in liste if ok is not None]
            k.append('<div class="tuer %s"><b>%s</b><i>%s</i></div>' % ("emp" if offen else "", kurz, "nicht prüfbar" if not bekannt else "%d Punkt%s offen" % (offen, "" if offen == 1 else "e") if offen else "in Ordnung"))
        boxen.append('<div class="box"><div class="boxkopf"><b>%s</b><span>%s</span></div><div class="tueren">%s</div></div>' % (e(x["domain"]), "Webseite und E-Mail", "".join(k)))
    if len(boxen) > 4: boxen[4:] = ['<div class="box"><div class="leer">+ %d weitere, siehe Detailseiten</div></div>' % (len(boxen) - 4)]
    alle = [ok for l in pruefungen.values() for _, ok in l]
    ok, bekannt, unklar = alle.count(True), len(alle) - alle.count(None), alle.count(None)
    # Bei mehreren Domains nach Bereich zusammenfassen
    summe = {}
    for b, l in pruefungen.items(): summe.setdefault(b.split(" (")[0], []).extend(o for _, o in l)
    bereiche = ""
    for b, l in summe.items():
        l = sorted(l, key=lambda o: {True: 0, False: 1, None: 2}[o]); n = len(l) - l.count(None)
        bereiche += '<div class="bereich"><div><span>%s</span><span>%s</span></div><div class="balken">%s</div></div>' % (
            b, "%d von %d" % (l.count(True), n) if n else "nicht prüfbar", "".join('<i class="%s"></i>' % {True: "ok", False: "", None: "unklar"}[o] for o in l))
    v = vergleiche(d, alt) if alt else None
    vtext = ""
    if alt and v is None: vtext = '<div class="karte"><h2>Seit dem letzten Scan</h2><div class="leer">Nicht vergleichbar, weil ein Scan unvollständig war oder einen anderen Umfang hatte.</div></div>'
    elif v:
        vtext = '<div class="karte"><h2>Seit dem Scan vom %s</h2><div class="leer">%s<br>%s</div></div>' % (v["stand"],
            "<b>%s:</b> " % ("Neu offen" if ziele else "Neu") + e(aufzaehlen(v["neu"], 5)) if v["neu"] else "Keine neuen offenen Ports." if ziele else "Keine neuen Hinweise.",
            "<b>%s:</b> " % ("Geschlossen" if ziele else "Erledigt") + e(aufzaehlen(v["weg"], 5)) if v["weg"] else "Keine Ports geschlossen." if ziele else "Nichts erledigt.")
    dring = sum(1 for f in funde if f[0] == "DRINGEND")
    stats = []
    if ziele: stats.append('<div class="stat"><b>%d</b><span>offene Ports</span></div>' % len(ports))
    stats += ['<div class="stat"><b>%d</b><span>dringend</span></div>' % dring, '<div class="stat hi"><b>%d</b><span>Hinweise</span></div>' % len(funde)]
    legende = '<div class="legende"><span><i style="background:#0A1730;border-color:#0A1730"></i>dringend</span><span><i style="background:#EAF1FF;border:1.5px solid #1D4ED8"></i>empfohlen</span><span><i></i>üblich oder zu prüfen</span></div>'
    inhalte.append('''<div class="kopf"><div><h1 style="font-size:%dpx">WebScan %s</h1><div class="sub">So sieht das Internet diesen Standort · Stand %s</div></div><div class="stats">%s</div></div>
<div class="haupt"><div><div class="inet">Internet</div><div class="vline"></div>%s%s</div>
<div><div class="karte"><h2>Schutz nach Bereich</h2><div class="ring">%s<p>%d von %d Prüfungen bestanden.%s</p></div>%s</div>%s</div></div>''' % (
        40 if len(name) < 18 else 30 if len(name) < 28 else 22, e(name), stand, "".join(stats), "".join(boxen), legende, ring(ok, bekannt), ok, bekannt,
        " %d waren nicht prüfbar." % unklar if unklar > 1 else " Eine war nicht prüfbar." if unklar else "", bereiche, vtext))

    # Hinweise
    schritte = list(dict.fromkeys(f[4] for f in funde))[:6] + ["Scan wiederholen und vergleichen"]
    bloecke = [funde[i:i + 6] for i in range(0, max(1, len(funde)), 6)]
    for i, teil in enumerate(bloecke):
        k = "".join('<div class="fund %s"><span class="st">%s</span><h3>%s</h3><p>%s</p><p class="tun"><b>Was tun:</b> %s</p></div>' % (KL[f[0]], f[0], e(f[1]), e(f[2]), e(f[3])) for f in teil)
        if not funde: k = '<div class="fund" style="grid-column:1/3"><span class="st">OK</span><h3>Keine auffälligen Punkte</h3><p>Der Scan hat keine der geprüften Schwachstellen gefunden.</p></div>'
        umfang = ([d["umfang"] + (", wichtigste UDP-Ports" if all(z.get("udp_geprueft") for z in ziele) else "")] if ziele else []) + (["Webseite, Zertifikat, DNS, Mail-Schutz" + (" und Unteradressen" if any((x.get("unteradressen") or {}).get("abgefragt") for x in domains) else "")] if domains else [])
        L = d.get("luecken") or {}
        if L.get("geprueft"): umfang.append("%d Webseite%s auf bekannte Lücken%s" % (len(L["geprueft"]), "" if len(L["geprueft"]) == 1 else "n", ", %d weitere nicht" % L["weitere"] if L.get("weitere") else ""))
        art = "Der Scan liest nur und verändert nichts. Für bekannte Lücken stellt er ungefährliche Testanfragen. Es wurde kein Kennwort probiert." if L.get("geprueft") else "Der Scan liest nur, was öffentlich sichtbar ist. Es wurde kein Kennwort probiert und nichts verändert."
        rechts = ('<div class="seitenbox"><h2>Nächste Schritte</h2><ol>%s</ol></div><div class="seitenbox hell"><h2>Über diesen Scan</h2>Zeitpunkt: %s<br>Geprüft: %s<br>'
                  '%s Er ist eine Momentaufnahme und kein vollständiger Einbruchstest.</div>') % (
                  "".join("<li>%s</li>" % e(s) for s in schritte), stand, "; ".join(umfang), art) if i == 0 else ""
        inhalte.append('<div class="kopf"><h1>Hinweise%s</h1><div class="kopf-r">%s</div></div><div class="sgrid" %s>%s</div>' % (
            " (%d von %d)" % (i + 1, len(bloecke)) if len(bloecke) > 1 else "",
            " · ".join("%d %s" % (sum(1 for f in funde if f[0] == s), s.lower()) for s in RANG),
            "" if rechts else 'style="grid-template-columns:1fr 1fr"', '<div style="grid-column:1/3;display:grid;grid-template-columns:1fr 1fr;gap:12px;align-items:start">%s</div>%s' % (k, "<div>%s</div>" % rechts if rechts else "")))

    # Details als Tabellen, 18 Zeilen pro Seite
    def tabelle(titel, kopf, zeilen, mono):
        for i in range(0, len(zeilen), 18):
            t = "".join("<tr>%s</tr>" % "".join('<td%s>%s</td>' % (" class=mono" if j in mono else "", e(w) or "–") for j, w in enumerate(z)) for z in zeilen[i:i + 18])
            inhalte.append('<div class="kopf"><h1>%s</h1><div class="kopf-r">%s</div></div><table><tr>%s</tr>%s</table>' % (
                titel, "Teil %d von %d" % (i // 18 + 1, (len(zeilen) + 17) // 18) if len(zeilen) > 18 else "", "".join("<th>%s</th>" % k for k in kopf), t))
    L = d.get("luecken") or {}
    if L.get("funde"):
        zeilen = [[f["name"], titel_kurz(f), STUFEN.get(f["stufe"], STUFEN["medium"])[1], ", ".join(f["cve"]), f["fundstelle"]] for f in sorted(L["funde"], key=lambda f: (list(STUFEN).index(f["stufe"]) if f["stufe"] in STUFEN else 3, f["name"]))]
        tabelle("Gefundene Lücken", ["Adresse", "Lücke", "Schweregrad", "Kennung", "Fundstelle"], zeilen, (0, 4))
    if ports:
        zeilen = []
        for z, p in ports:
            c = p.get("zertifikat") or {}
            soft = klartext(" ".join(x for x in (p.get("produkt"), p.get("version")) if x))
            titel = klartext((p.get("skripte") or {}).get("http-title", "").split("\n")[0])
            k = klasse(p)
            zeilen.append([z["ip"], "%d/%s" % (p["port"], p["proto"]), dienstname(p), " · ".join(x for x in (soft, titel) if x),
                           "bis " + datetime.date.fromisoformat(c["gueltig_bis"]).strftime("%d.%m.%Y") if c.get("gueltig_bis") else "",
                           GRUPPEN[k][0].lower() if k in GRUPPEN else "empfohlen" if k == "ssh" and ssh_passwort(p) else "üblich"])
        tabelle("Offene Ports im Detail", ["Adresse", "Port", "Dienst", "Software", "Zertifikat", "Einordnung"], zeilen, (0, 1))
    if domains:
        w = {True: "✓ bestanden", False: "offen", None: "nicht prüfbar"}
        zeilen = [[b, t, w[o]] for b, l in pruefungen.items() if not b.startswith("Internetanschluss") for t, o in l]
        tabelle("Domain-Prüfungen im Detail", ["Bereich", "Prüfung", "Ergebnis"], zeilen, ())
    unter = [u for x in domains for u in (x.get("unteradressen") or {}).get("liste", [])]
    if unter:
        gepr = {re.sub(r"^https?://([^/:]+).*$", r"\1", u) for u in L.get("geprueft") or []}
        def zustand(u):
            if u["verwaist"]: return "zeigt ins Leere"
            if not u["web"]: return "keine Webseite"
            return "https" if u["web"]["https"] else "nur http"
        zeilen = [[u["name"], u["cname"] or ", ".join(u["ips"]), zustand(u), {True: "gültig", False: "ungültig"}.get(((u["web"] or {}).get("zertifikat") or {}).get("gueltig"), ""), "ja" if u["name"] in gepr else "nein"] for u in unter]
        tabelle("Unteradressen", ["Unteradresse", "Zeigt auf", "Webseite", "Zertifikat", "Auf Lücken geprüft"], zeilen, (0, 1))
    seiten = "".join('<section class="seite"><div class="streifen"></div><div class="inhalt">%s</div><div class="fuss"><span><b>%s</b> · WebScan %s · Stand %s</span><span>Seite %d von %d</span></div></section>' % (
        s, FIRMA, e(name), stand, i + 1, len(inhalte)) for i, s in enumerate(inhalte))
    return '<!doctype html><html lang="de"><head><meta charset="utf-8"><title>WebScan %s</title><style>%s%s</style></head><body>%s</body></html>' % (e(name), fontface(), CSS, seiten), len(ports), funde

def pdf(text, ziel):
    from playwright.sync_api import sync_playwright
    chrome = next((c for c in ("/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
                               "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome") if os.path.exists(c)), None)
    with sync_playwright() as p:
        b = p.chromium.launch(**({"executable_path": chrome} if chrome else {}))
        s = b.new_page(viewport={"width": 1123, "height": 794})
        s.set_content(text); s.evaluate("document.fonts.ready.then(() => true)")
        voll = s.evaluate("[...document.querySelectorAll('.seite')].map((x,i)=>x.querySelector('.inhalt').getBoundingClientRect().bottom > x.querySelector('.fuss').getBoundingClientRect().top ? i+1 : 0).filter(Boolean)")
        s.pdf(path=ziel, width="1123px", height="794px", print_background=True)
        b.close()
    if voll: print("ACHTUNG: Inhalt zu lang auf Seite %s, bitte ansehen." % ", ".join(map(str, voll)), file=sys.stderr)

if __name__ == "__main__":
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("eingabe"); a.add_argument("-o", "--ausgabe"); a.add_argument("--vorher"); a.add_argument("--html")
    a.add_argument("--schriften", help="Ordner mit den Schriften"); a.add_argument("--nur-html", action="store_true", help="kein PDF, Kennzahlen als JSON (CMX One druckt selbst)")
    o = a.parse_args()
    if o.schriften: FONTS = o.schriften
    daten = lade(o.eingabe)
    text, anz, funde = baue(daten, lade(o.vorher) if o.vorher else None)
    if o.html:
        with open(o.html, "w", encoding="utf-8") as f: f.write(text)
    if o.nur_html:
        print(json.dumps({"name": daten["name"], "ports": anz, "hinweise": len(funde), "dringend": sum(1 for f in funde if f[0] == "DRINGEND"), "gesperrt": any(z.get("gesperrt") for z in daten["ziele"]) or bool((daten.get("luecken") or {}).get("gesperrt"))}))
        sys.exit(0)
    ziel = o.ausgabe or "WebScan %s.pdf" % re.sub(r"[^\w ._-]", "", daten["name"]).strip()
    pdf(text, ziel)
    print("OK: %s · %d offene Ports · %d Hinweise" % (ziel, anz, len(funde)))
