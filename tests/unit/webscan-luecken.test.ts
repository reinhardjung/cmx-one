/** WebScan ab 1.4 (Reiny 27.12.2026): Unteradressen und bekannte Lücken. Nur lesende Prüfregeln, nur bestätigte Adressen. */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const LADEN = `
import importlib.util, json, os, sys, types
sys.dont_write_bytecode = True
s = importlib.util.spec_from_file_location("w", "deploy/webscan/cmx-webscan.py"); w = importlib.util.module_from_spec(s); s.loader.exec_module(w)
w.OPT = types.SimpleNamespace(werkzeuge="", test=False, dns="", ca=""); w.sag = lambda t: None; w.time.sleep = lambda n: None
ordner = sys.argv[1]
`;
function python(code: string, dir = mkdtempSync(join(tmpdir(), 'cmx-luecken-'))) {
  const r = spawnSync('python3', ['-c', LADEN + code, dir], { encoding: 'utf8' });
  expect(r.stderr).toBe('');
  return JSON.parse(r.stdout);
}

const regel = (x: { stufe?: string; tags?: string; http?: string }) => `id: x\n\ninfo:\n  name: X\n  severity: ${x.stufe ?? 'high'}\n  tags: ${x.tags ?? 'cve,vuln'}\n\n${x.http ?? 'http:\n  - method: GET\n    path:\n      - "{{BaseURL}}/readme.txt"\n'}`;
const raw = (zeile: string) => `http:\n  - raw:\n      - |\n        ${zeile} HTTP/1.1\n        Host: {{Hostname}}\n`;

describe('WebScan – Prüfregeln', () => {
  it('lässt nur lesende Anfragen ohne Befehle, Kennwörter, Überlastung und Rückruf an Dritte zu', () => {
    const erlaubt = [regel({}), regel({ stufe: 'medium' }), regel({ http: raw('GET /.git/config') }), regel({ tags: 'cve,rce', http: raw('GET /version') })];
    const verboten = [
      regel({ stufe: 'info' }),
      ...['dos', 'intrusive', 'default-login', 'fileupload', 'time-based-sqli', 'oast', 'authenticated'].map((t) => regel({ tags: `cve,${t}` })),
      regel({ http: 'http:\n  - method: POST\n    path:\n      - "{{BaseURL}}/"\n' }),
      regel({ http: raw('GET /a') + raw('POST /b').replace('http:\n', '') }),
      regel({ http: raw('PUT /x.txt') }),
      regel({ http: raw('GET /?u=http://{{interactsh-url}}') }),
      regel({ http: raw('GET /?id=1+and+sleep(6)') }),
      regel({ tags: 'cve,rce', http: raw('GET /?cmd=id') }),
      regel({ http: 'http:\n  - method: GET\n    path:\n      - "{{BaseURL}}/{{p}}"\n    payloads:\n      p: helpers/wordlists/x.txt\n' }),
      regel({ http: 'code:\n  - engine:\n      - sh\n    source: id\n' }),
      regel({ http: 'tcp:\n  - host:\n      - "{{Hostname}}"\n' }),
    ];
    const dir = mkdtempSync(join(tmpdir(), 'cmx-regeln-'));
    writeFileSync(join(dir, 'r.json'), JSON.stringify([erlaubt, verboten]));
    const [ja, nein] = python('e, v = json.load(open(ordner + "/r.json")); print(json.dumps([[w.regel_erlaubt(t) for t in e], [w.regel_erlaubt(t) for t in v]]))', dir);
    expect(ja).toEqual(erlaubt.map(() => true));
    expect(nein).toEqual(verboten.map(() => false));
  });

  it('startet nie ein geladenes Programm mit falscher Prüfsumme', () => {
    expect(
      python(`
w.platform.system = lambda: "Linux"; w.platform.machine = lambda: "x86_64"; w.os.geteuid = lambda: 1; w.tempfile.gettempdir = lambda: ordner
w.lade_datei = lambda url, grenze: b"falsch"
try: w.werkzeug("nuclei", ordner); print('"gestartet"')
except w.WerkzeugFehlt as f: print(json.dumps(str(f)))
`),
    ).toBe('Prüfsumme von nuclei stimmt nicht');
  });
});

describe('WebScan – Unteradressen', () => {
  it('behält nur Namen der Domain mit eigener Seite, eigener Adresse oder verwaistem Ziel', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cmx-unter-'));
    writeFileSync(join(dir, 'subfinder'), '#!/bin/sh\nprintf "alt.muster.ch\\nleer.muster.ch\\nsammel.muster.ch\\nwww.muster.ch\\nfremd.ch\\n-x.muster.ch\\nintern.muster.ch\\n"\n');
    chmodSync(join(dir, 'subfinder'), 0o755);
    const r = python(
      `
w.OPT.werkzeuge = ordner
A = {"alt.muster.ch": ["8.8.8.8"], "leer.muster.ch": [], "sammel.muster.ch": ["9.9.9.9"], "intern.muster.ch": ["10.0.0.5"]}
w.dig = lambda n, t: (A.get(n, ["9.9.9.9"]) if t == "A" else ["weg.example."] if (n, t) == ("leer.muster.ch", "CNAME") else [])
w.webseite = lambda n: {"name": n, "ip": "8.8.8.8", "http": True, "https": True} if n == "alt.muster.ch" else {"name": n, "ip": "9.9.9.9", "http": False, "https": False}
print(json.dumps(w.unteradressen("muster.ch", ordner)))`,
      dir,
    );
    expect(r.abgefragt).toBe(true);
    expect(r.liste.map((u: { name: string; verwaist: boolean; web: unknown }) => [u.name, u.verwaist, !!u.web])).toEqual([
      ['alt.muster.ch', false, true],
      ['leer.muster.ch', true, false],
    ]);
  });
});

describe('WebScan – bekannte Lücken', () => {
  it('stellt Testanfragen nur an bestätigte Adressen, nie an Unteradressen bei Dritten', () => {
    expect(
      python(`
w.abruf = lambda ip, name, tls, pfad="/", port=None: {"status": 301, "kopf": {"location": "https://muster.ch/"}, "text": ""} if name == "www.muster.ch" else {"status": 200, "kopf": {}, "text": ""}
seite = lambda n, ip: {"name": n, "ip": ip, "http": True, "https": True}
ziele = [{"ip": "8.8.4.4", "dienste": [{"proto": "tcp", "dienst": "http", "port": 8080, "tls": False}, {"proto": "tcp", "dienst": "ssh", "port": 22, "tls": False}]}]
domains = [{"web": [seite("muster.ch", "8.8.8.8"), seite("www.muster.ch", "8.8.8.8")], "unteradressen": {"liste": [{"web": seite("alt.muster.ch", "8.8.8.8")}, {"web": seite("shop.muster.ch", "1.1.1.1")}, {"web": None}]}}]
print(json.dumps(sorted(w.seiten_zum_pruefen(ziele, domains))))`),
    ).toEqual(['http://8.8.4.4:8080', 'https://alt.muster.ch', 'https://muster.ch']);
  });

  it('übernimmt Funde, erkennt eine Sperre und begrenzt Tempo und Ziele', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cmx-nuclei-'));
    const wz = join(dir, 'wz');
    mkdirSync(wz);
    const fund = { 'template-id': 'git-config', 'template-path': '/tmp/x/regeln/http/exposures/configs/git-config.yaml', info: { name: 'Git Configuration - Detect', severity: 'medium', classification: { 'cve-id': null } }, host: 'muster.ch', url: 'https://muster.ch', 'matched-at': 'https://muster.ch/.git/config' };
    writeFileSync(join(wz, 'nuclei'), `#!/bin/sh\necho "$@" > ${dir}/args\ncat <<'X'\n${JSON.stringify(fund)}\n${JSON.stringify(fund)}\nkein json\n${JSON.stringify({ ...fund, host: 'fremd.ch', url: 'https://fremd.ch' })}\nX\n`);
    chmodSync(join(wz, 'nuclei'), 0o755);
    const r = python(
      `
import zipfile
w.OPT.werkzeuge = ordner + "/wz"
with zipfile.ZipFile(ordner + "/wz/regeln.zip", "w") as z:
    z.writestr("n-1/http/exposures/configs/git-config.yaml", ${JSON.stringify(regel({ stufe: 'medium' }))})
    z.writestr("n-1/http/cves/boese.yaml", ${JSON.stringify(regel({ tags: 'cve,intrusive' }))})
    z.writestr("n-1/code/x.yaml", ${JSON.stringify(regel({}))})
w.abruf = lambda ip, name, tls, pfad="/", port=None: {"status": 403, "kopf": {}, "text": ""}
print(json.dumps(w.luecken_pruefen({"https://muster.ch": {"name": "muster.ch", "ip": "8.8.8.8", "tls": True, "port": None, "vorher": 200}}, ordner)))`,
      dir,
    );
    expect(r.funde).toEqual([expect.objectContaining({ seite: 'https://muster.ch', id: 'git-config', stufe: 'medium', art: 'daten', cve: [], fundstelle: 'https://muster.ch/.git/config' })]);
    expect(r.gesperrt).toEqual(['https://muster.ch']);
    expect(readFileSync(join(dir, 'regeln.txt'), 'utf8').trim().split('\n')).toEqual([join(dir, 'regeln/http/exposures/configs/git-config.yaml')]);
    const args = readFileSync(join(dir, 'args'), 'utf8');
    for (const a of ['-rl 30', '-ni', '-lna', '-dut']) expect(args).toContain(a);
  });

  it('Bericht zeigt Funde und Unteradressen, nennt keine Werkzeuge und zählt eine Sperre nicht als bestanden', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cmx-bericht-'));
    const web = { name: 'muster.ch', ip: '8.8.8.8', http: true, https: true, umleitung_https: true, https_status: 200, kopf: {}, generator: '', zertifikat: null };
    const lauf = (luecken: object) => {
      const domain = { domain: 'muster.ch', fehler: [], mx: [], caa: [], dnssec: true, spf: [], dmarc: [], dmarc_von: '', dkim: [], web: [web], unteradressen: { abgefragt: true, weitere: 0, liste: [{ name: 'test.muster.ch', ips: [], cname: 'weg.example', verwaist: true, web: null }] } };
      writeFileSync(join(dir, 'webscan.json'), JSON.stringify({ format: 'cmx-webscan/1', name: 'Muster', erstellt: '2026-12-27T03:00:00+01:00', umfang: '', ziele: [], domains: [domain], luecken }));
      const r = spawnSync('python3', ['deploy/webscan/webscan_doku.py', join(dir, 'webscan.json'), '--nur-html', `--html=${join(dir, 'x.html')}`, `--schriften=${dir}`], { encoding: 'utf8' });
      expect(r.stderr).toBe('');
      return { zahlen: JSON.parse(r.stdout), html: readFileSync(join(dir, 'x.html'), 'utf8') };
    };
    const basis = { geprueft: ['https://muster.ch'], weitere: 0, funde: [], fehler: '', gesperrt: [] };
    const mit = lauf({ ...basis, funde: [{ seite: 'https://muster.ch', name: 'muster.ch', ip: '8.8.8.8', id: 'a', titel: 'Plugin <= 1.2 - <b>SQL</b> Injection', stufe: 'critical', cve: ['CVE-2026-1'], art: 'luecke', fundstelle: 'https://muster.ch/x' }] });
    expect(mit.zahlen.dringend).toBe(1);
    expect(mit.html).toContain('Bekannte Lücke: Plugin &lt;= 1.2 - &lt;b&gt;SQL&lt;/b&gt; Injection');
    expect(mit.html).toContain('Unteradresse zeigt ins Leere');
    expect(mit.html).not.toMatch(/nuclei|subfinder/i);
    expect(lauf(basis).html).toContain('<td>Keine bekannte Lücke gefunden</td><td>✓ bestanden</td>');
    const zu = lauf({ ...basis, gesperrt: ['https://muster.ch'] });
    expect(zu.zahlen.gesperrt).toBe(true);
    expect(zu.html).toContain('<td>Keine bekannte Lücke gefunden</td><td>nicht prüfbar</td>');
  });
});
