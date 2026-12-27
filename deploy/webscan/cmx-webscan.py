#!/usr/bin/env python3
"""
cmx-webscan – prüft einen Internetanschluss und Domains von aussen.
Gegenstück zu cmx-netscan (Innensicht). Läuft auf Linux und macOS.

Muss AUSSERHALB des geprüften Netzes laufen, z. B. auf einem VPS.
Braucht: Python 3.9+, nmap, dig, openssl
  Linux:  sudo apt install nmap bind9-dnsutils openssl
  macOS:  brew install nmap

Beispiele:
  sudo python3 cmx-webscan.py --name "Zuhause" --ziel 203.0.113.10
  sudo python3 cmx-webscan.py --name "Muster AG" --ziel 203.0.113.8/29 --domain muster.ch

--ziel    öffentliche IP, Hostname oder Netz bis 16 Adressen: Portscan
--domain  DNS, Mail-Schutz, Webseite, Zertifikat und Unteradressen, kein Portscan
Beides ist mehrfach möglich. Webseiten auf den bestätigten Adressen werden zusätzlich auf bekannte
Lücken geprüft (--ohne-luecken schaltet das ab). Dafür braucht es das Einverständnis des Betreibers.

Ergebnis: cmx-webscan-<name>-<datum>.zip mit webscan.json, ports.csv, domains.csv
Die Testanfragen lesen nur: kein Passwort wird probiert, nichts hochgeladen, verändert oder überlastet.
"""
import argparse, concurrent.futures, csv, datetime, hashlib, http.client, io, ipaddress, json, os, platform
import re, shutil, socket, ssl, struct, subprocess, sys, tempfile, threading, time, unicodedata, urllib.request, zipfile
import xml.etree.ElementTree as ET

VERSION = "1.4"
MAX_ADRESSEN = 16
UDP_PORTS = "53,69,123,137,161,500,1194,1900,3478,4500,5060,5351,5353,11211,51820"
# Nur lesende Skripte: Titel, Schlüssel, angebotene Anmeldearten. Kein Passwort wird probiert.
SKRIPTE = "http-title,ssh-auth-methods"
DKIM_SELEKTOREN = ["default", "dkim", "mail", "google", "selector1", "selector2", "k1", "k2", "k3", "s1", "s2",
                   "key1", "key2", "smtp", "mx", "sig1", "fm1", "fm2", "fm3", "protonmail", "zoho", "mailjet",
                   "brevo", "hosttech", "ed25519", "rsa"]
# Unteradressen (subfinder) und bekannte Lücken (nuclei), beide MIT-Lizenz: festgelegte Version mit Prüfsumme je Prozessor.
# Beim Anheben Version und alle Prüfsummen aus <name>_<version>_checksums.txt des Releases übernehmen.
WERKZEUGE = {
    "nuclei": ("3.11.1", {"linux_amd64": "ea63d4ae232808cd7c6bc00d0142428e231fab59dae01042246097d195835ab6",
                          "linux_arm64": "8044e3d9768ba0a744b2872c1a87e813006f013da97ca9f50f7661a4203bec07",
                          "macOS_amd64": "75c47ce11e9dbd4288a1c895ed85e3c4df9f4acb8237d6d178da6dccd1628f2a",
                          "macOS_arm64": "7d7e291addd1fc29a9bf8d089afe878a9799b20229cbea2fb1693fc40fd4c5f0"}),
    "subfinder": ("2.17.0", {"linux_amd64": "a39c3e5c7a26ef3c430915c4d6cbf7716a00f26769a75e9405aba796142eba37",
                             "linux_arm64": "24913d49dddc1d3a5e99a4a7580da5be980959b9415b96f52c4f7f4124392190"}),
}
QUELLE = "https://github.com/projectdiscovery/"
MAX_UNTERADRESSEN, MAX_SEITEN = 200, 10
LUECKEN_ZEIT = 3600   # Sekunden für alle Webseiten zusammen
LUECKEN_TEMPO = 30    # höchstens so viele Anfragen pro Sekunde, über alle Webseiten zusammen
# Prüfregeln mit diesen Merkmalen laufen nie: überlasten, verändern, Kennwörter probieren oder Daten an Dritte senden
NIE = {"dos", "intrusive", "fuzz", "fuzzing", "bruteforce", "brute-force", "default-login", "default-logins", "credential-stuffing", "token-spray",
       "file-upload", "fileupload", "time-based-sqli", "time-based", "oast", "oob", "authenticated", "phishing", "local", "txt-service", "osint", "honeypot"}
BEFEHLE = r"cmd=|command=|exec|system\(|passthru|phpinfo|md5\(|\$\{|\$%7b|%24%7b|sleep|\bid\b|cat[ $+%]|whoami|expr"
AGENT = "Mozilla/5.0 (compatible; cmx-webscan/%s)" % VERSION
OPT = None

def sag(text): print(text, file=sys.stderr, flush=True)
def stopp(text): sag("\nAbbruch: " + text); sys.exit(1)

def lauf(befehl, timeout=60, wache=None):
    """wache: Waechter, der den Befehl vorzeitig beendet, sobald die Gegenseite sperrt."""
    p = subprocess.Popen(befehl, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if wache: wache.prozess = p
    try:
        aus, fehler = p.communicate(timeout=timeout)
        return p.returncode, aus.decode("utf-8", "replace"), fehler.decode("utf-8", "replace")
    except subprocess.TimeoutExpired:
        p.kill(); p.communicate()
        return 124, "", "Zeit abgelaufen"
    finally:
        if wache: wache.prozess = None

def hole(url, timeout=10):
    try:
        req = urllib.request.Request(url, headers={"User-Agent": AGENT, "Accept": "application/json, text/plain"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read(500000).decode("utf-8", "replace")
    except urllib.error.HTTPError as f:
        return f.code, ""
    except Exception:
        return 0, ""

# ── DNS ──────────────────────────────────────────────────────────────────────
class DnsFehler(Exception): pass

def dig(name, typ):
    """Liste der Antworten; leere Liste = gibt es nicht. DnsFehler = keine verlässliche Antwort."""
    b = ["dig", "+time=4", "+tries=2", "+noall", "+comments", "+answer"]
    if OPT.dns:
        server, _, port = OPT.dns.partition("#")
        b += ["@" + server] + (["-p", port] if port else [])
    if typ == "PTR": b += ["-x", name]
    else: b += [name, typ]
    code, aus, _ = lauf(b, 30)
    m = re.search(r"status: (\w+)", aus)
    if code or not m or m.group(1) not in ("NOERROR", "NXDOMAIN"):
        raise DnsFehler("%s %s: %s" % (name, typ, m.group(1) if m else "keine Antwort"))
    werte = []
    for z in aus.splitlines():
        if not z.strip() or z.startswith(";"): continue
        t = z.split(None, 4)
        if len(t) == 5 and t[3] == typ:
            w = t[4]
            if typ == "TXT": w = "".join(re.findall(r'"((?:[^"\\]|\\.)*)"', w))
            werte.append(w.rstrip(".") if typ in ("PTR", "CNAME") else w)
    return werte

def dig_still(name, typ):
    try: return dig(name, typ)
    except DnsFehler: return []

# ── Ziel bestimmen und absichern ─────────────────────────────────────────────
def ziele_aufloesen(eingaben):
    ziele, gesehen = [], set()
    for ein in eingaben:
        try:
            netz = ipaddress.ip_network(ein, strict=False)
            if netz.num_addresses > MAX_ADRESSEN:
                stopp("%s umfasst %d Adressen, erlaubt sind höchstens %d." % (ein, netz.num_addresses, MAX_ADRESSEN))
            ips = [str(i) for i in netz]
        except ValueError:
            if "/" in ein: stopp("Ziel nicht verstanden: " + ein)
            try: ips = dig(ein, "A")
            except DnsFehler as f: stopp("DNS-Abfrage fehlgeschlagen (%s)" % f)
            if not ips: stopp("Zu %s gibt es keine IPv4-Adresse." % ein)
        for ip in ips:
            if ip not in gesehen:
                gesehen.add(ip); ziele.append({"ip": ip, "eingabe": ein})
    return ziele

def rohdaten_erlaubt():
    """root, oder nmap hat das Recht selbst (setcap, Umgebungsvariable NMAP_PRIVILEGED wie im CMX-Abbild)."""
    return (hasattr(os, "geteuid") and os.geteuid() == 0) or bool(os.environ.get("NMAP_PRIVILEGED"))

def netzinfo(ip):
    """Wem gehört die Adresse? Öffentliches Register (RDAP)."""
    code, text = hole("https://rdap.org/ip/" + ip, 15)
    if code != 200: return {}
    try: d = json.loads(text)
    except ValueError: return {}
    halter = ""
    for en in d.get("entities", []):
        for f in (en.get("vcardArray") or [None, []])[1]:
            if f[0] == "fn" and not halter: halter = str(f[3])
    return {"name": d.get("name") or "", "halter": halter, "land": d.get("country") or ""}

def weg_zum_ziel(ip):
    """Netzwerkkarte, über die das Ziel erreicht wird (VPN wäre keine Aussensicht)."""
    if platform.system() == "Darwin":
        _, aus, _ = lauf(["route", "-n", "get"] + (["-inet6"] if ":" in ip else []) + [ip], 10)
        m = re.search(r"interface:\s*(\S+)", aus)
    else:
        _, aus, _ = lauf(["ip", "route", "get", ip], 10) if shutil.which("ip") else (1, "", "")
        m = re.search(r"\bdev (\S+)", aus)
    return m.group(1) if m else ""

def absichern(ziele, eigene_ip):
    for z in ziele:
        ip = ipaddress.ip_address(z["ip"])
        if not ip.is_global and not OPT.test:
            grund = "CGNAT-Adresse des Anbieters" if ip.version == 4 and ip in ipaddress.ip_network("100.64.0.0/10") else "keine öffentliche Adresse"
            stopp("%s ist %s. Von aussen ist sie nicht prüfbar." % (ip, grund))
        if OPT.fern: continue   # gescannt wird von einem anderen Rechner, der selbst noch einmal prüft
        if z["ip"] == eigene_ip and not OPT.test:
            stopp("Dieser Rechner hat selbst die Adresse %s, er steht also im geprüften Netz.\n"
                  "Das Ergebnis wäre falsch. Der Scan muss von einem anderen Ort aus laufen." % ip)
        karte = weg_zum_ziel(z["ip"])
        if re.match(r"(wt|wg|tun|tap|utun|nb-|tailscale|ppp)", karte) and not OPT.test:
            stopp("Der Weg zu %s läuft über %s, also durch ein VPN (z. B. NetBird).\n"
                  "Das ist keine Aussensicht. VPN trennen oder die Route entfernen." % (ip, karte))

def bestaetigen(ziele, domains):
    sag("\nDas wird geprüft:")
    for z in ziele:
        n = z["netz"]
        sag("  %-39s %s" % (z["ip"], " · ".join(x for x in [z["ptr"], n.get("halter") or n.get("name"), n.get("land")] if x) or "keine Angaben im Register"))
    for d in domains: sag("  %-39s DNS, Mail, Webseite und Unteradressen" % d)
    if not ziele: return
    if OPT.ja: return
    sag("\nBei Privatanschlüssen wechselt die Adresse oft. Vergleiche sie mit der Anzeige von")
    sag("  curl -4 https://api.ipify.org   (auf einem Rechner IM geprüften Netz)")
    if not sys.stdin.isatty(): stopp("Keine Bestätigung möglich. Für geplante Läufe --ja angeben.")
    soll = ziele[0]["ip"]
    if input("\nZur Bestätigung %s eintippen: " % soll).strip() != soll: stopp("Nicht bestätigt, es wurde nichts gescannt.")

# ── Ports ────────────────────────────────────────────────────────────────────
def nmap(ip, argumente, timeout, wache=None):
    fd, pfad = tempfile.mkstemp(suffix=".xml"); os.close(fd)
    try:
        code, _, fehler = lauf(["nmap", "-n", "-Pn"] + (["-6"] if ":" in ip else []) + argumente + ["-oX", pfad, ip], timeout, wache)
        if code: return None, (fehler.strip().splitlines() or ["nmap-Fehler"])[-1]
        return ET.parse(pfad).getroot(), ""
    except ET.ParseError:
        return None, "nmap-Ausgabe unlesbar"
    finally:
        os.unlink(pfad)

def lies_ports(wurzel):
    liste = []
    for p in wurzel.iter("port"):
        if p.find("state").get("state") != "open": continue
        s = p.find("service")
        g = (lambda k: s.get(k) if s is not None else None)
        liste.append({"port": int(p.get("portid")), "proto": p.get("protocol"), "status": "open",
                      "dienst": g("name"), "erkannt": g("method") == "probed", "tls": g("tunnel") == "ssl",
                      "produkt": g("product"), "version": g("version"), "info": g("extrainfo"),
                      "skripte": {x.get("id"): (x.get("output") or "").strip() for x in p.iter("script")}})
    return liste

def antwortet(ip, port):
    """Drei Versuche über rund zehn Sekunden: ein einzelner Aussetzer ist noch keine Sperre."""
    for pause in (0, 3, 6):
        time.sleep(pause)
        try:
            socket.create_connection((ip, port), 4).close(); return True
        except OSError: pass
    return False

class Waechter:
    """Prüft laufend, ob bereits gefundene Ports noch antworten. Schweigen sie, hat die Gegenseite
    den Scanner vermutlich gesperrt, und "nichts gefunden" wäre kein gutes Ergebnis."""
    def __init__(self, ip, ports):
        self.ip, self.ports, self.weg, self.ende, self.prozess = ip, ports, [], threading.Event(), None
        self.faden = threading.Thread(target=self.lauf, daemon=True)
    def pruefe(self):
        self.weg = self.weg or [p for p in self.ports if not antwortet(self.ip, p)]
        return bool(self.weg)
    def lauf(self):
        while not self.ende.wait(20):
            if self.pruefe():   # weiterscannen bringt nichts mehr und dauert gegen eine Sperre Stunden
                p = self.prozess
                if p: p.kill()
                return
    def __enter__(self): self.faden.start(); return self
    def __exit__(self, *_): self.ende.set(); self.faden.join(); self.pruefe()

def scanne(z):
    ip, root = z["ip"], rohdaten_erlaubt()
    z.update(dienste=[], fehler=[], hinweis="", gesperrt=False)
    def gesperrt(w):
        if w.weg and not z["gesperrt"]:
            z["gesperrt"] = True
            z["fehler"].append("Sperre: Port %s antwortete zuerst und dann nicht mehr" % ", ".join(map(str, w.weg)))
        return z["gesperrt"]
    umfang = ["--top-ports", "1000"] if OPT.schnell else ["-p-"]
    art = "-sS" if root else "-sT"
    sag("  %s: %s TCP-Ports …" % (ip, "1000 wichtigste" if OPT.schnell else "alle 65535"))
    grund = [art, "-T4", "--max-retries", "2", "--max-rate", str(OPT.tempo)]
    # Zuerst die häufigsten Ports: sie dienen dem Wächter als Messpunkte
    x, _ = nmap(ip, grund + ["--top-ports", "100"], 600)
    zuerst = lies_ports(x) if x is not None else []
    with Waechter(ip, [p["port"] for p in zuerst[:3]]) as w: x, f = nmap(ip, grund + umfang, 3600, w)
    if x is None and not w.weg: z["fehler"].append("TCP: " + f)
    offen = lies_ports(x) if x is not None else []
    offen += [p for p in zuerst if p["port"] not in {q["port"] for q in offen}]
    if gesperrt(w): sag("  %s: antwortet nicht mehr, vermutlich gesperrt." % ip)
    if gesperrt(w) or x is None:
        z["dienste"], z["udp_geprueft"] = offen[:200], False
        return z
    if len(offen) > 200:
        z["hinweis"] = "Die Gegenstelle meldet %d Ports als offen. Das ist typisch für eine Firewall, die jede Anfrage annimmt." % len(offen)
        offen = []
    if offen:
        sag("  %s: %d offen, Dienste erkennen …" % (ip, len(offen)))
        with Waechter(ip, [p["port"] for p in offen[:3]]) as w:
            x, f = nmap(ip, [art, "-sV", "--version-intensity", "5", "--script", SKRIPTE, "-p", ",".join(str(p["port"]) for p in offen)], 1800, w)
        gesperrt(w)
        if x is None and not w.weg: z["fehler"].append("Dienste: " + f)
        elif x is None: pass
        else:
            genau = {p["port"]: p for p in lies_ports(x)}
            offen = [genau.get(p["port"], p) for p in offen]
    if root and not z["gesperrt"]:
        sag("  %s: wichtigste UDP-Ports …" % ip)
        x, f = nmap(ip, ["-sU", "-sV", "--version-intensity", "2", "--script", "dns-recursion", "--max-retries", "2", "-p", UDP_PORTS], 900)
        if x is None: z["fehler"].append("UDP: " + f)
        else: offen += lies_ports(x)
    z["udp_geprueft"] = root and not z["gesperrt"] and not any(f.startswith("UDP") for f in z["fehler"])
    for p in offen:
        if p["tls"]: p["zertifikat"] = tls_pruefen(ip, p["port"])
    z["dienste"] = offen
    return z

def internetdb(ip):
    """Bereits öffentlich bekannte Angaben zur Adresse, ohne eigenen Scan."""
    code, text = hole("https://internetdb.shodan.io/" + ip)
    if code == 404: return {"abgefragt": True, "ports": [], "vulns": []}
    if code != 200: return {"abgefragt": False}
    try: d = json.loads(text)
    except ValueError: return {"abgefragt": False}
    return {"abgefragt": True, "ports": d.get("ports", []), "vulns": sorted(d.get("vulns", [])), "hostnamen": d.get("hostnames", [])}

# ── TLS ──────────────────────────────────────────────────────────────────────
def alte_tls(ip, port, sni, minor):
    """Nimmt der Server TLS 1.0 (minor 1) oder 1.1 (2) an? Eigenes ClientHello, unabhängig vom lokalen OpenSSL."""
    suiten = [0xC014, 0xC013, 0xC00A, 0xC009, 0x0039, 0x0033, 0x0035, 0x002F, 0xC012, 0xC008, 0x0016, 0x000A, 0x0005]
    erw = b""
    if sni:
        n = sni.encode()
        erw += struct.pack("!HHHBH", 0, len(n) + 5, len(n) + 3, 0, len(n)) + n
    erw += bytes.fromhex("000a00080006001d00170018") + bytes.fromhex("000b00020100")
    k = bytes([3, minor]) + os.urandom(32) + b"\0" + struct.pack("!H", len(suiten) * 2) + b"".join(struct.pack("!H", s) for s in suiten) + b"\1\0" + struct.pack("!H", len(erw)) + erw
    h = b"\1" + struct.pack("!I", len(k))[1:] + k
    try:
        with socket.create_connection((ip, port), 8) as s:
            s.settimeout(8)
            s.sendall(b"\x16\x03\x01" + struct.pack("!H", len(h)) + h)
            a = b""
            while len(a) < 11:
                t = s.recv(4096)
                if not t: break
                a += t
        return len(a) >= 11 and a[0] == 0x16 and a[5] == 2 and a[9:11] == bytes([3, minor])
    except (ConnectionResetError, BrokenPipeError): return False
    except OSError: return None

def tls_pruefen(ip, port=443, name=None):
    r = {"erreichbar": False}
    offen = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT); offen.check_hostname = False; offen.verify_mode = ssl.CERT_NONE
    try: offen.set_ciphers("ALL:@SECLEVEL=0")
    except ssl.SSLError: pass
    try:
        with socket.create_connection((ip, port), 10) as s, offen.wrap_socket(s, server_hostname=name) as t:
            der = t.getpeercert(True); r["protokoll"] = t.version(); r["erreichbar"] = True
    except (OSError, ValueError) as f:
        r["fehler"] = str(f); return r
    with tempfile.NamedTemporaryFile(suffix=".der") as f:
        f.write(der); f.flush()
        _, aus, _ = lauf(["openssl", "x509", "-inform", "der", "-in", f.name, "-noout", "-subject", "-issuer", "-enddate"], 10)
    for zeile in aus.splitlines():
        k, _, w = zeile.partition("=")
        cn = re.search(r"CN\s*=\s*([^,/]+)", w); o = re.search(r"\bO\s*=\s*([^,/]+)", w)
        if k == "subject": r["inhaber"] = (cn or o).group(1).strip() if (cn or o) else w.strip()
        if k == "issuer": r["aussteller"] = " · ".join(m.group(1).strip() for m in (o, cn) if m) or w.strip()
        if k == "notAfter":
            ende = datetime.datetime.strptime(w.strip().replace(" GMT", ""), "%b %d %H:%M:%S %Y").replace(tzinfo=datetime.timezone.utc)
            r["gueltig_bis"] = ende.date().isoformat()
            r["tage"] = (ende - datetime.datetime.now(datetime.timezone.utc)).days
    pfade = ssl.get_default_verify_paths()
    if name and (pfade.cafile or (pfade.capath and os.listdir(pfade.capath))):
        try:
            c = ssl.create_default_context()
            if OPT.ca: c.load_verify_locations(OPT.ca)
            with socket.create_connection((ip, port), 10) as s, c.wrap_socket(s, server_hostname=name): r["gueltig"] = True
        except ssl.SSLCertVerificationError as f: r["gueltig"] = False; r["grund"] = f.verify_message
        except OSError: r["gueltig"] = None
    r["tls10"] = alte_tls(ip, port, name, 1); r["tls11"] = alte_tls(ip, port, name, 2)
    return r

# ── Webseite und Domain ──────────────────────────────────────────────────────
def abruf(ip, name, tls, pfad="/", port=None):
    """Ein normaler Seitenaufruf an genau diese IP."""
    c = None
    try:
        s = socket.create_connection((ip, port or (443 if tls else 80)), 10)
        if tls:
            k = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT); k.check_hostname = False; k.verify_mode = ssl.CERT_NONE
            s = k.wrap_socket(s, server_hostname=name)
        c = http.client.HTTPConnection(name, timeout=10); c.sock = s
        c.request("GET", pfad, headers={"User-Agent": AGENT, "Accept": "text/html"})
        a = c.getresponse()
        kopf = {}
        for k2, w in a.getheaders(): kopf[k2.lower()] = (kopf[k2.lower()] + ", " + w) if k2.lower() in kopf else w
        return {"status": a.status, "kopf": kopf, "text": a.read(200000).decode("utf-8", "replace")}
    except (OSError, http.client.HTTPException, ValueError):
        return None
    finally:
        if c: c.close()

def oeffentlich(ip):
    try: return ipaddress.ip_address(ip).is_global
    except ValueError: return False   # dig nennt vor der Adresse auch CNAME-Ziele

def webseite(name):
    # nur öffentliche Adressen: eine Domain darf den Scan nicht ins eigene Netz des Servers lenken
    ips = [i for i in dig_still(name, "A") if OPT.test or oeffentlich(i)]
    if not ips: return None
    ip = ips[0]
    r = {"name": name, "ip": ip, "https": False, "http": False}
    h = abruf(ip, name, False)
    if h:
        r["http"] = True; r["http_status"] = h["status"]
        r["umleitung_https"] = h["status"] in (301, 302, 303, 307, 308) and h["kopf"].get("location", "").lower().startswith("https://")
    s = abruf(ip, name, True)
    if s:
        r["https"] = True; r["https_status"] = s["status"]
        r["leitet_weiter_auf"] = s["kopf"].get("location", "") if 300 <= s["status"] < 400 else ""
        r["kopf"] = {k: s["kopf"][k][:300] for k in ("strict-transport-security", "content-security-policy", "x-frame-options",
                     "x-content-type-options", "referrer-policy", "permissions-policy", "server", "x-powered-by") if k in s["kopf"]}
        m = re.search(r'<meta[^>]+name=["\']generator["\'][^>]+content=["\']([^"\']+)', s["text"], re.I)
        r["generator"] = m.group(1)[:80] if m else ""
        r["zertifikat"] = tls_pruefen(ip, 443, name)
    return r

def domain_pruefen(d):
    r = {"domain": d, "fehler": []}
    def frag(n, t):
        try: return dig(n, t)
        except DnsFehler as f: r["fehler"].append(str(f)); return None
    r["a"], r["aaaa"], r["ns"] = frag(d, "A"), frag(d, "AAAA"), frag(d, "NS")
    r["mx"], r["caa"], ds = frag(d, "MX"), frag(d, "CAA"), frag(d, "DS")
    r["dnssec"] = None if ds is None else bool(ds)
    txt = frag(d, "TXT")
    r["spf"] = None if txt is None else [t for t in txt if t.lower().startswith("v=spf1")]
    teile, r["dmarc"], r["dmarc_von"] = d.split("."), [], ""
    for i in range(0, max(1, len(teile) - 1)):   # gilt auch von der übergeordneten Domain
        n = ".".join(teile[i:]); t = frag("_dmarc." + n, "TXT")
        if t is None: r["dmarc"] = None; break
        t = [x for x in t if x.lower().startswith("v=dmarc1")]
        if t: r["dmarc"], r["dmarc_von"] = t, n; break
    with concurrent.futures.ThreadPoolExecutor(6) as ex:
        treffer = ex.map(lambda s: (s, dig_still("%s._domainkey.%s" % (s, d), "TXT") or dig_still("%s._domainkey.%s" % (s, d), "CNAME")), DKIM_SELEKTOREN)
        r["dkim"] = [s for s, t in treffer if t]
    r["mta_sts"] = bool([t for t in dig_still("_mta-sts." + d, "TXT") if t.lower().startswith("v=stsv1")])
    r["web"] = [w for w in (webseite(n) for n in ([d] if d.startswith("www.") else [d, "www." + d])) if w]
    return r

# ── Unteradressen und bekannte Lücken ────────────────────────────────────────
class WerkzeugFehlt(Exception): pass

def lade_datei(url, grenze):
    req = urllib.request.Request(url, headers={"User-Agent": AGENT})
    with urllib.request.urlopen(req, timeout=60) as r: inhalt = r.read(grenze + 1)
    if len(inhalt) > grenze: raise WerkzeugFehlt("Download zu gross: " + url)
    return inhalt

def werkzeug(name, ordner):
    """Pfad zum Programm. Es wird einmal geladen, bleibt als ZIP liegen und wird vor jedem Lauf gegen die Prüfsumme gehalten."""
    if OPT.werkzeuge: return os.path.join(OPT.werkzeuge, name)
    version, summen = WERKZEUGE[name]
    rechner = "%s_%s" % ({"Linux": "linux", "Darwin": "macOS"}.get(platform.system()), {"x86_64": "amd64", "aarch64": "arm64", "arm64": "arm64"}.get(platform.machine()))
    if rechner not in summen: raise WerkzeugFehlt("%s gibt es für diesen Rechner nicht" % name)
    datei = "%s_%s_%s.zip" % (name, version, rechner)
    ablage = "/var/cache/cmx-webscan" if os.geteuid() == 0 else os.path.join(tempfile.gettempdir(), "cmx-webscan-werkzeuge-%d" % os.geteuid())
    os.makedirs(ablage, mode=0o700, exist_ok=True)
    gemerkt, inhalt = os.path.join(ablage, datei), b""
    if os.path.exists(gemerkt):
        with open(gemerkt, "rb") as f: inhalt = f.read()
    if hashlib.sha256(inhalt).hexdigest() != summen[rechner]:
        inhalt = lade_datei("%s%s/releases/download/v%s/%s" % (QUELLE, name, version, datei), 100_000_000)
        if hashlib.sha256(inhalt).hexdigest() != summen[rechner]: raise WerkzeugFehlt("Prüfsumme von %s stimmt nicht" % name)
        for alt in os.listdir(ablage):
            if alt.startswith(name + "_"): os.unlink(os.path.join(ablage, alt))
        with open(gemerkt, "wb") as f: f.write(inhalt)
    ziel = os.path.join(ordner, name)
    with zipfile.ZipFile(io.BytesIO(inhalt)) as z, open(ziel, "wb") as f: f.write(z.read(name))
    os.chmod(ziel, 0o700)
    return ziel

def umgebung(ordner):
    """Eigenes Heimverzeichnis: die Programme legen dort Einstellungen ab, die nach dem Lauf verschwinden."""
    return {**os.environ, "HOME": ordner, "XDG_CONFIG_HOME": ordner, "XDG_CACHE_HOME": ordner}

def unteradressen(d, ordner):
    """Öffentlich bekannte Unteradressen (z. B. aus Zertifikatslisten). Die Domain wird dafür bei öffentlichen Verzeichnissen abgefragt."""
    wurzel = d[4:] if d.startswith("www.") else d
    r = {"abgefragt": False, "liste": [], "weitere": 0}
    try:
        p = subprocess.run([werkzeug("subfinder", ordner), "-d", wurzel, "-silent", "-nc", "-duc", "-timeout", "20", "-max-time", "3"],
                           stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL, timeout=300, env=umgebung(ordner))
    except (OSError, WerkzeugFehlt, KeyError, zipfile.BadZipFile, subprocess.TimeoutExpired) as f:
        sag("  Unteradressen nicht abgefragt: %s" % f); return r
    namen = sorted({n.strip().lower().rstrip(".") for n in p.stdout.decode("utf-8", "replace").splitlines()} - {""})
    # Auch wenn kein einziges Verzeichnis erreichbar war, endet das Programm ohne Fehler und ohne Namen
    if p.returncode or not namen: sag("  %s: keine Angaben zu Unteradressen erhalten" % wurzel); return r
    r["abgefragt"] = True
    namen = [n for n in namen if re.match(r"^[a-z0-9_]([a-z0-9_.-]*[a-z0-9])?$", n) and len(n) <= 253 and n.endswith("." + wurzel) and n not in (d, "www." + wurzel)]
    r["weitere"] = max(0, len(namen) - MAX_UNTERADRESSEN)
    # Ein Sammeleintrag (*.muster.ch) beantwortet jeden Namen: dann zählt nur, was eine eigene Seite hat
    sammel = set(dig_still("cmx-%s.%s" % (os.urandom(6).hex(), wurzel), "A"))
    def einzeln(n):
        try: a = dig(n, "A")
        except DnsFehler: a = None
        ips = [i for i in a or [] if OPT.test or oeffentlich(i)]
        x = {"name": n, "ips": ips, "cname": (dig_still(n, "CNAME") or [""])[0], "verwaist": False, "web": None}
        x["verwaist"] = bool(x["cname"]) and a == [] and not dig_still(n, "AAAA")
        if ips: x["web"] = webseite(n)
        if x["web"] and not (x["web"]["http"] or x["web"]["https"]): x["web"] = None
        return x if x["web"] or x["verwaist"] or (ips and not set(ips) <= sammel) else None
    with concurrent.futures.ThreadPoolExecutor(8) as ex: r["liste"] = [x for x in ex.map(einzeln, namen[:MAX_UNTERADRESSEN]) if x]
    return r

def seiten_zum_pruefen(ziele, domains):
    """Webseiten auf bestätigten Adressen und auf der Adresse der Domain selbst. Unteradressen bei anderen Anbietern gehören
    oft Dritten: Sie stehen im Bericht, bekommen aber keine Testanfragen."""
    seiten, eigene = {}, {z["ip"] for z in ziele}
    def dazu(name, ip, tls, port=None):
        a = abruf(ip, name, tls, "/", port)
        if not a: return
        ort = a["kopf"].get("location", "") if 300 <= a["status"] < 400 else ""
        m = re.match(r"https?://([^/:?#]+)", ort, re.I)
        if m and m.group(1).lower() != name.lower(): return   # leitet nur weiter: geprüft wird, wo die Seite wirklich liegt
        if not tls and ort.lower().startswith("https://"): return
        host = name if port is None or port == (443 if tls else 80) else "%s:%d" % (name, port)
        seiten.setdefault("%s://%s" % ("https" if tls else "http", host), {"name": name, "ip": ip, "tls": tls, "port": port, "vorher": a["status"]})
    for d in domains:
        haupt = [w for w in d["web"] if w["http"] or w["https"]]
        eigene |= {w["ip"] for w in haupt}
        for w in haupt + [u["web"] for u in (d.get("unteradressen") or {}).get("liste", []) if u["web"]]:
            if w["ip"] in eigene: dazu(w["name"], w["ip"], w["https"])
    benannt = {(s["ip"], 443 if s["tls"] else 80) for s in seiten.values()}
    for z in ziele:
        for p in z["dienste"]:
            if p["proto"] == "tcp" and p["dienst"] in ("http", "https", "http-proxy") and (z["ip"], p["port"]) not in benannt and ":" not in z["ip"]:
                dazu(z["ip"], z["ip"], p["tls"], p["port"])
    return seiten

def regel_erlaubt(text):
    """Nur Prüfregeln, die ausschliesslich lesen und keine Befehle auslösen."""
    stufe = re.search(r"^  severity:\s*(\w+)", text, re.M)
    if not stufe or stufe.group(1) not in ("critical", "high", "medium"): return False
    merkmale = {t.strip().lower() for m in re.findall(r"^  tags:\s*(.+)$", text, re.M) for t in m.split(",")}
    if merkmale & NIE or re.search(r"^(code|headless|javascript|file|network|tcp|dns|ssl|websocket|whois|workflows):", text, re.M): return False
    if re.search(r"interactsh|helpers/|\bpayloads:|\bfuzzing:|\bunsafe:|\brace:", text): return False
    anfragen = text[(re.search(r"^http:", text, re.M) or re.search(r"\Z", text)).start():]
    arten = {a.upper() for a in re.findall(r"^\s+(?:- )?method:\s*[\"']?(\w+)", anfragen, re.M)}
    arten |= set(re.findall(r"^\s*(?:- )?(?:\|[-+]?\s*)?([A-Z]{3,}) \S.*HTTP/", anfragen, re.M))
    if not arten or not arten <= {"GET", "HEAD", "OPTIONS"}: return False
    if re.search(r"sleep\(|benchmark\(|waitfor", anfragen, re.I): return False
    if "rce" in merkmale:
        wege = re.findall(r"\{\{(?:BaseURL|RootURL)\}\}.*|^\s*(?:GET|HEAD) .*", anfragen, re.M)
        if any(re.search(BEFEHLE, w, re.I) for w in wege): return False
    return True

def regeln(ordner):
    """Aktuelle Prüfregeln laden und auf die ungefährlichen beschränken → Liste der Dateien"""
    ziel = os.path.join(ordner, "regeln"); os.makedirs(ziel)
    if OPT.werkzeuge: paket = open(os.path.join(OPT.werkzeuge, "regeln.zip"), "rb").read()
    else:
        paket = b""
        try:   # letzte veröffentlichte Fassung, sonst der aktuelle Stand
            with urllib.request.urlopen(urllib.request.Request(QUELLE + "nuclei-templates/releases/latest", headers={"User-Agent": AGENT}), timeout=20) as a:
                m = re.search(r"/tag/(v[\w.-]+)$", a.geturl())
            if m: paket = lade_datei("%snuclei-templates/archive/refs/tags/%s.zip" % (QUELLE, m.group(1)), 100_000_000)
        except OSError: pass
        if not paket: paket = lade_datei(QUELLE + "nuclei-templates/archive/refs/heads/main.zip", 100_000_000)
    liste = []
    with zipfile.ZipFile(io.BytesIO(paket)) as z:
        for i in z.infolist():
            m = re.match(r"^[^/]+/http/([\w./-]+)\.yaml$", i.filename)
            if not m or ".." in i.filename or i.file_size > 500_000: continue
            inhalt = z.read(i)
            if not regel_erlaubt(inhalt.decode("utf-8", "replace")): continue
            pfad = os.path.join(ziel, "http", m.group(1) + ".yaml")
            os.makedirs(os.path.dirname(pfad), exist_ok=True)
            with open(pfad, "wb") as f: f.write(inhalt)
            liste.append(pfad)
    if not liste: raise WerkzeugFehlt("keine Prüfregeln gefunden")
    return liste

ARTEN = {"cves": "luecke", "cnvd": "luecke", "vulnerabilities": "luecke", "exposures": "daten", "exposed-panels": "daten", "misconfiguration": "einstellung", "takeovers": "uebernahme"}

def luecken_pruefen(seiten, ordner, hoechstens=MAX_SEITEN, tempo=LUECKEN_TEMPO, gleichzeitig=5):
    """hoechstens = Webseiten, tempo = Anfragen pro Sekunde über alle, gleichzeitig = Webseiten nebeneinander (cmx-netscan prüft mehr Geräte)"""
    r = {"geprueft": [], "weitere": max(0, len(seiten) - hoechstens), "funde": [], "fehler": "", "gesperrt": []}
    if not seiten: return r
    auswahl = dict(list(seiten.items())[:hoechstens])
    try:
        programm, liste = werkzeug("nuclei", ordner), regeln(ordner)
        dateien = {n: os.path.join(ordner, n) for n in ("seiten.txt", "regeln.txt", "funde.jsonl")}
        with open(dateien["seiten.txt"], "w") as f: f.write("\n".join(auswahl) + "\n")
        with open(dateien["regeln.txt"], "w") as f: f.write("\n".join(liste) + "\n")
        sag("  %d Webseite(n) auf bekannte Lücken prüfen, rund %d Minuten …" % (len(auswahl), max(3, len(auswahl) * 90 // tempo)))
        befehl = [programm, "-l", dateien["seiten.txt"], "-t", dateien["regeln.txt"], "-jsonl", "-silent", "-nc", "-duc", "-ni", "-dut", "-or", "-ot",
                  "-rl", str(tempo), "-c", "10", "-bs", str(gleichzeitig), "-timeout", "8", "-retries", "0", "-H", "User-Agent: " + AGENT] + ([] if OPT.test else ["-lna"])
        with open(dateien["funde.jsonl"], "wb") as aus:
            try:
                p = subprocess.run(befehl, stdout=aus, stderr=subprocess.PIPE, stdin=subprocess.DEVNULL, timeout=LUECKEN_ZEIT, env=umgebung(ordner))
                if p.returncode: r["fehler"] = "Prüfung abgebrochen"; sag("  " + p.stderr.decode("utf-8", "replace").strip()[-300:])
            except subprocess.TimeoutExpired: r["fehler"] = "Zeit abgelaufen"
        with open(dateien["funde.jsonl"], encoding="utf-8", errors="replace") as f: zeilen = f.read().splitlines()
    except (OSError, WerkzeugFehlt, KeyError, zipfile.BadZipFile) as f:
        r["fehler"] = "Prüfung nicht möglich"; sag("  Bekannte Lücken nicht geprüft: %s" % f); return r
    r["geprueft"] = list(auswahl)
    gesehen = set()
    for z in zeilen:
        try: x = json.loads(z)
        except ValueError: continue
        info, url = x.get("info") or {}, str(x.get("url") or x.get("host") or "")
        seite = next((u for u in auswahl if url == u or url.startswith(u + "/")), None) or next((u for u in auswahl if str(x.get("host") or "").split(":")[0] == auswahl[u]["name"]), "")
        if not seite or (x.get("template-id"), seite) in gesehen: continue
        gesehen.add((x.get("template-id"), seite))
        r["funde"].append({"seite": seite, "name": auswahl[seite]["name"], "ip": auswahl[seite]["ip"], "id": str(x.get("template-id") or ""), "titel": str(info.get("name") or "")[:200],
                           "stufe": info.get("severity") or "", "cve": [c.upper() for c in ((info.get("classification") or {}).get("cve-id") or [])][:3],
                           "art": ARTEN.get((str(x.get("template-path") or "").split("/regeln/http/") + [""])[1].split("/")[0], "luecke"), "fundstelle": str(x.get("matched-at") or url)[:300]})
    # Antwortet eine Seite danach nicht mehr oder weist sie ab, hat die Gegenseite den Scanner vermutlich gesperrt
    for u, s in auswahl.items():
        a = next((x for x in (abruf(s["ip"], s["name"], s["tls"], "/", s["port"]) for pause in (0, 3) if not time.sleep(pause)) if x), None)
        if not a or (a["status"] in (403, 429, 503) and a["status"] != s["vorher"]): r["gesperrt"].append(u)
    return r

# ── Ausgabe ──────────────────────────────────────────────────────────────────
def als_csv(kopf, zeilen):
    def sicher(w):   # fremde Texte dürfen in Excel/Numbers keine Formel werden
        w = "" if w is None else str(w)
        return "'" + w if w[:1] in ("=", "+", "-", "@", "\t", "\r") else w
    f = io.StringIO(); s = csv.writer(f, delimiter=";"); s.writerow(kopf)
    for z in zeilen: s.writerow([sicher(w) for w in z])
    return "\ufeff" + f.getvalue()

def schreibe(daten, ordner):
    kurz = unicodedata.normalize("NFKD", daten["name"].replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss"))
    kurz = re.sub(r"[^a-z0-9]+", "-", kurz.encode("ascii", "ignore").decode().lower()).strip("-") or "scan"
    stamm = "cmx-webscan-%s-%s" % (kurz, datetime.datetime.now().strftime("%y%m%d-%H%M"))
    ports = [[z["ip"], z["ptr"], p["port"], p["proto"], p["dienst"], p["produkt"], p["version"], "ja" if p["tls"] else "nein"] for z in daten["ziele"] for p in z["dienste"]]
    jn = lambda w: "unbekannt" if w is None else "ja" if w else "nein"
    dom = []
    for d in daten["domains"]:
        z = next((w["zertifikat"] for w in d["web"] if w.get("zertifikat")), {})
        dom.append([d["domain"], ", ".join(d["mx"] or []), jn(d["spf"]), " ".join(d["dmarc"] or []) or jn(d["dmarc"]), ", ".join(d["dkim"]),
                    jn(d["dnssec"]), jn(z.get("gueltig")), z.get("gueltig_bis", "")])
    pfad = os.path.join(ordner, stamm + ".zip")
    with zipfile.ZipFile(pfad, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr(stamm + "/webscan.json", json.dumps(daten, ensure_ascii=False, indent=2))
        z.writestr(stamm + "/ports.csv", als_csv(["IP", "Hostname", "Port", "Protokoll", "Dienst", "Produkt", "Version", "TLS"], ports))
        z.writestr(stamm + "/unteradressen.csv", als_csv(["Domain", "Unteradresse", "IP", "Zeigt auf", "Webseite", "Ins Leere"],
                   [[d["domain"], u["name"], ", ".join(u["ips"]), u["cname"], jn(bool(u["web"])), jn(u["verwaist"])] for d in daten["domains"] for u in d["unteradressen"]["liste"]]))
        z.writestr(stamm + "/luecken.csv", als_csv(["Seite", "Lücke", "Stufe", "CVE", "Fundstelle"], [[x["seite"], x["titel"], x["stufe"], ", ".join(x["cve"]), x["fundstelle"]] for x in daten["luecken"]["funde"]]))
        z.writestr(stamm + "/domains.csv", als_csv(["Domain", "Mailserver", "SPF", "DMARC", "DKIM-Selektoren", "DNSSEC", "Zertifikat gültig", "Zertifikat bis"], dom))
    os.chmod(pfad, 0o600)
    uid, gid = os.environ.get("SUDO_UID"), os.environ.get("SUDO_GID")
    if uid and gid and os.geteuid() == 0: os.chown(pfad, int(uid), int(gid))   # sonst gehört die Datei root
    return pfad

def main():
    global OPT
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("--name", required=True, help="Kunde oder Standort, erscheint im PDF")
    a.add_argument("--ziel", action="append", default=[], metavar="IP")
    a.add_argument("--domain", action="append", default=[], metavar="DOMAIN")
    a.add_argument("--schnell", action="store_true", help="nur die 1000 wichtigsten TCP-Ports")
    a.add_argument("--tempo", type=int, default=500, help="höchstens so viele Pakete pro Sekunde (Standard 500)")
    a.add_argument("--ja", action="store_true", help="ohne Rückfrage, für geplante Läufe mit fester IP")
    a.add_argument("--ausgabe", default=".", help="Zielordner")
    a.add_argument("--nur-ziel", action="store_true", help="nur zeigen, wem die Adressen gehören (JSON), kein Scan")
    a.add_argument("--fern", action="store_true", help="mit --nur-ziel: der Scan läuft später auf einem anderen Rechner")
    a.add_argument("--ohne-luecken", action="store_true", help="keine Prüfung auf bekannte Lücken")
    a.add_argument("--werkzeuge", default="", help=argparse.SUPPRESS)   # Ordner mit nuclei, subfinder und regeln.zip statt Download
    a.add_argument("--test", action="store_true", help=argparse.SUPPRESS)   # erlaubt lokale Adressen, keine Abfragen im Internet
    a.add_argument("--dns", default="", help=argparse.SUPPRESS)
    a.add_argument("--ca", default="", help=argparse.SUPPRESS)
    OPT = a.parse_args()
    if not OPT.ziel and not OPT.domain: a.error("mindestens --ziel oder --domain angeben")
    if OPT.fern and not OPT.nur_ziel: a.error("--fern gibt es nur zusammen mit --nur-ziel")
    if OPT.tempo < 1: a.error("--tempo muss mindestens 1 sein")
    for w in OPT.ziel + OPT.domain:
        if w.startswith("-") or not re.match(r"^[\w.:/-]+$", w): a.error("ungültiges Ziel: " + w)
    if not os.path.isdir(OPT.ausgabe): a.error("Ordner fehlt: " + OPT.ausgabe)
    fehlt = [p for p in ["dig", "openssl"] + (["nmap"] if OPT.ziel else []) if not shutil.which(p)]
    if fehlt:
        stopp("Es fehlt: %s\n  Linux:  sudo apt install nmap bind9-dnsutils openssl\n  macOS:  brew install nmap bind openssl" % ", ".join(fehlt))
    domains = []
    for d in OPT.domain:
        try: d = d.strip().rstrip(".").lower().encode("idna").decode()
        except UnicodeError: a.error("ungültige Domain: " + d)
        if "/" in d or ":" in d: a.error("nur die Domain angeben, ohne https:// und Pfad: " + d)
        if d not in domains: domains.append(d)

    eigene = "" if OPT.test else hole("https://api.ipify.org")[1].strip()
    if OPT.ziel and not eigene and not OPT.test: sag("Hinweis: Die eigene öffentliche Adresse liess sich nicht feststellen.")
    ziele = ziele_aufloesen(OPT.ziel)
    absichern(ziele, eigene)
    for z in ziele:
        z["ptr"] = (dig_still(z["ip"], "PTR") or [""])[0]
        z["netz"] = {} if OPT.test else netzinfo(z["ip"])
    if OPT.nur_ziel:
        print(json.dumps({"eigene_ip": eigene, "ziele": [{"ip": z["ip"], "ptr": z["ptr"], "halter": z["netz"].get("halter") or z["netz"].get("name") or "", "land": z["netz"].get("land") or ""} for z in ziele]}, ensure_ascii=False))
        return
    bestaetigen(ziele, domains)
    if ziele and not rohdaten_erlaubt(): sag("\nHinweis: Ohne sudo werden UDP-Ports nicht geprüft.")

    beginn = datetime.datetime.now()
    sag("\nScan läuft …")
    with concurrent.futures.ThreadPoolExecutor(2) as ex: ziele = list(ex.map(scanne, ziele))
    for z in ziele: z["bekannt"] = {"abgefragt": False} if OPT.test else internetdb(z["ip"])
    ergebnis = []
    with tempfile.TemporaryDirectory(prefix="cmx-webscan-") as ordner:
        for d in domains:
            sag("  %s …" % d); x = domain_pruefen(d)
            sag("  %s: Unteradressen suchen …" % d)
            x["unteradressen"] = unteradressen(d, ordner) if not OPT.test or OPT.werkzeuge else {"abgefragt": False, "liste": [], "weitere": 0}
            ergebnis.append(x)
        aus = OPT.ohne_luecken or (OPT.test and not OPT.werkzeuge)
        luecken = {"geprueft": [], "weitere": 0, "funde": [], "fehler": "ausgeschaltet", "gesperrt": []} if aus else luecken_pruefen(seiten_zum_pruefen(ziele, ergebnis), ordner)
    daten = {"format": "cmx-webscan/1", "erstellt_von": "cmx-webscan " + VERSION, "name": OPT.name,
             "erstellt": beginn.astimezone().isoformat(timespec="seconds"), "dauer_sekunden": int((datetime.datetime.now() - beginn).total_seconds()),
             "umfang": "1000 wichtigste TCP-Ports" if OPT.schnell else "alle 65535 TCP-Ports",
             "scanner": {"rechner": socket.gethostname(), "oeffentliche_ip": eigene}, "ziele": ziele, "domains": ergebnis, "luecken": luecken}
    pfad = schreibe(daten, OPT.ausgabe)
    fehler = ["%s: %s" % (z["ip"], f) for z in ziele for f in z["fehler"]] + [f for d in ergebnis for f in d["fehler"]]
    if luecken["geprueft"] and luecken["fehler"]: fehler.append("Bekannte Lücken: " + luecken["fehler"])
    sag("\nFertig: %d offene Ports an %d Adresse(n), %d Domain(s) geprüft." % (sum(len(z["dienste"]) for z in ziele), len(ziele), len(ergebnis)))
    for f in fehler: sag("  Unvollständig: " + f)
    print(pfad)

if __name__ == "__main__":
    try: main()
    except KeyboardInterrupt: stopp("vom Benutzer beendet.")
