import { execFileSync } from 'node:child_process';
import { alarmTicketText, isLightHtml, lightFromHtml, lightToPlain, normalizeAlarm } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

/** Regel 163: Wazuh-Meldungen in einfachen Worten, ein Ticket je Server mit allen Sicherheitslücken (deploy/services/wazuh/alarms.py) */
const HARNESS = `
import json, sys, runpy, datetime as dt, builtins, io, urllib.error
m = runpy.run_path('deploy/services/wazuh/alarms.py')
g = m['main'].__globals__
x = json.load(sys.stdin)
if x['fn'] == 'finding':
    print(json.dumps([g['finding'](h) for h in x['hits']]))
elif x['fn'] == 'program':
    print(json.dumps([[g['program'](a), g['fix_state'](b)] for a, b in x['rows']]))
else:
    # ganze Läufe gegen einen nachgebildeten Indexer; der Stand liegt wie auf dem Server in einer Datei
    files, out, start = {}, [], dt.datetime(2026, 12, 29, 6, 0, tzinfo=dt.timezone.utc)
    real = builtins.open
    class W(io.StringIO):
        def __init__(self, p): super().__init__(); self.p = p
        def close(self): files[self.p] = self.getvalue(); super().close()
    def fake_open(p, mode='r', *a, **k):
        if str(p).startswith('/run/'): return io.StringIO('geheim')
        if str(p).startswith('/state/'):
            if 'w' in mode: return W(p)
            if p not in files: raise FileNotFoundError(p)
            return io.StringIO(files[p])
        return real(p, mode, *a, **k)
    builtins.open = fake_open
    g['os'].replace = lambda a, b: files.__setitem__(b, files.pop(a))
    g['ssl'].create_default_context = lambda cafile=None: None
    def down(*a, **k): raise urllib.error.URLError('aus')
    g['urllib'].request.urlopen = down
    for step in x['steps']:
        g['NOW'] = start + dt.timedelta(minutes=step['min'])
        sent = []
        def http(method, url, body=None, headers=None):
            if url == g['CMX']:
                if step.get('down'): raise urllib.error.URLError('aus')
                sent.append(body); return {}
            if 'inventory-packages' in url: return {'aggregations': {'a': {'buckets': [{'key': k} for k in step.get('scanned', ['web1'])]}}}
            if 'states-vulnerabilities' in url:
                if step.get('broken'): return {'timed_out': False, '_shards': {'failed': 1}, 'hits': {'hits': []}}
                
                hits = step['vulns']
                at = next((i + 1 for i, h in enumerate(hits) if h['sort'] == body.get('search_after')), 0)
                return {'hits': {'hits': hits[at:at + body['size']]}}
            if 'findings' in url:
                assert body['query']['bool']['must_not'] == [{'term': {'event.dataset': 'wazuh.vd'}}]
            return {'hits': {'hits': []}}
        g['http'] = http
        code = g['main']()
        out.append({'code': code, 'sent': sent})
    print(json.dumps(out))
`;
const py = (input: unknown) => JSON.parse(execFileSync('python3', ['-B', '-c', HARNESS], { input: JSON.stringify(input), encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim().split('\n').at(-1)!);

interface Sent { event_id: string; incident_key: string; summary: string; what: string; todo: string; details: string[]; raw: string; news?: string; notify_again?: boolean; channels?: string[]; state: string; message: string; link: string }
type Step = { min: number; vulns?: unknown[]; broken?: boolean; down?: boolean; scanned?: string[] };
const NO_FIX = 'All versions affected; no fixed version yet';
const vuln = (cve: string, pkg = 'linux-image-6.8.0-155-generic', o: { fix?: boolean; severity?: string; agent?: string } = {}) => ({
  _id: `${cve}-${pkg}`,
  sort: [cve, `${cve}-${pkg}`],
  _source: { wazuh: { agent: { id: '001', name: o.agent ?? 'web1' } }, vulnerability: { id: cve, severity: o.severity ?? 'High', scanner: { condition: o.fix ? 'Package less than 6.8.0-160.160' : NO_FIX } }, package: { name: pkg, version: '1' } },
});
const run = (steps: Step[]): { code: number; sent: Sent[] }[] => py({ fn: 'main', steps: steps.map((s) => ({ vulns: [], ...s })) });

describe('Sicherheitslücken: ein Ereignis je Server mit dem ganzen Bestand', () => {
  it('Lücke ohne Update: verständlicher Text, Rohdaten getrennt, erst bei gleichbleibendem Bestand', () => {
    const [a, b, c] = run([{ min: 0, vulns: [vuln('CVE-2026-146241')] }, { min: 10, vulns: [vuln('CVE-2026-146241')] }, { min: 20, vulns: [vuln('CVE-2026-146241')] }]);
    expect(a!.sent).toEqual([]);
    expect(c!.sent).toEqual([]);
    expect(b!.sent).toHaveLength(1);
    const e = b!.sent[0]!;
    expect(e).toMatchObject({
      incident_key: 'vulns:web1',
      summary: 'Sicherheitslücke im Linux-Kern (web1)',
      what: 'Auf dem Server «web1» ist eine Sicherheitslücke im Linux-Kern bekannt, eingestuft als «hoch».',
      todo: 'Es gibt noch kein Update dafür, du musst im Moment nichts tun. Das Ticket schliesst sich von selbst, sobald alle Lücken behoben sind.',
      details: ['linux-image-6.8.0-155-generic: CVE-2026-146241 (noch kein Update)'],
      link: '/cmx/agent/001',
      news: '',
    });
    expect(e.what + e.todo + e.details.join()).not.toContain('{');
    expect(JSON.parse(e.raw)).toMatchObject({ vulnerability: { id: 'CVE-2026-146241' } });
  });

  it('gemischt: Update vorhanden und nicht vorhanden; hunderte Lücken bleiben kurz', () => {
    const many = [
      vuln('CVE-1', 'openssl', { fix: true, severity: 'Critical' }),
      ...Array.from({ length: 700 }, (_, i) => vuln(`CVE-2-${i}`)),
      ...Array.from({ length: 30 }, (_, i) => vuln(`CVE-3-${i}`, `paket-${i}`)),
    ];
    // gleiche Lücke in zwei Paketen zählt einmal
    many.push(vuln('CVE-1', 'libssl3', { fix: true, severity: 'Critical' }));
    const e = run([{ min: 0, vulns: many }, { min: 10, vulns: many }])[1]!.sent[0]!;
    expect(e.summary).toBe('Sicherheitslücken (web1)');
    expect(e.what).toContain('sind 731 Sicherheitslücken in 33 Programmen bekannt, 1 davon als «kritisch» eingestuft');
    expect(e.todo).toContain('Für 1 Sicherheitslücke gibt es ein Update. Installiere die offenen Updates und starte den Server danach neu. Für 730 weitere Lücken gibt es noch kein Update');
    expect(e.details).toHaveLength(21);
    expect(e.details[0]).toBe('libssl3: CVE-1 (Update vorhanden)');
    expect(e.raw.length).toBeLessThanOrEqual(60_000);
    expect(e.raw).toMatch(/weitere Einträge in Wazuh$/);
    expect(normalizeAlarm('wazuh', e, 0).what).toBe(e.what);
  });

  it('Neues und neue Updates werden genannt, höchstens eine weitere Mail am Tag; neuer Kern mit alten Lücken ist nichts Neues', () => {
    const one = [vuln('CVE-1')];
    const two = [vuln('CVE-1'), vuln('CVE-2')];
    const next = [vuln('CVE-1', 'linux-image-6.8.0-160-generic'), vuln('CVE-2', 'linux-image-6.8.0-160-generic')];
    const fixed = [vuln('CVE-1', 'linux-image-6.8.0-160-generic', { fix: true }), next[1]!];
    const DAY = 24 * 60;
    const r = run([
      { min: 0, vulns: one }, { min: 10, vulns: one },
      { min: 20, vulns: two }, { min: 30, vulns: two },
      { min: 40, vulns: next }, { min: 50, vulns: next },
      { min: DAY, vulns: next },
      { min: DAY + 10, vulns: fixed }, { min: DAY + 20, vulns: fixed },
    ]).map((x) => x.sent.map((e) => [e.news, e.notify_again]));
    expect(r).toEqual([[], [['', false]], [], [['Neu dazugekommen: 1 Sicherheitslücke (CVE-2).', false]], [], [['', false]], [['', false]], [], [['Neu gibt es ein Update für 1 Sicherheitslücke (CVE-1).', true]]]);
  });

  it('SMS genau einmal je neuer kritischer Lücke, auch wenn am selben Tag schon eine Mail ging; hohe Lücken nur per Mail', () => {
    const c = (id: string) => vuln(id, 'openssl', { severity: 'Critical' });
    const stock = [
      [vuln('CVE-1')],
      [vuln('CVE-1'), c('CVE-2')],
      [vuln('CVE-1'), c('CVE-2'), vuln('CVE-3')],
      [c('CVE-1'), vuln('CVE-3')], // CVE-1 neu als kritisch eingestuft, CVE-2 weg
      [c('CVE-1'), c('CVE-2'), vuln('CVE-3')], // CVE-2 wieder da
    ];
    const r = run(stock.flatMap((vulns, i) => [{ min: i * 20, vulns }, { min: i * 20 + 10, vulns }])).flatMap((x) => x.sent.map((e) => [e.channels, e.notify_again, e.news]));
    expect(r).toEqual([
      [['email'], false, ''],
      [['email', 'sms'], true, 'Neue kritische Sicherheitslücke: CVE-2.'],
      [['email'], false, 'Neu dazugekommen: 1 Sicherheitslücke (CVE-3).'],
      [['email', 'sms'], true, 'Neue kritische Sicherheitslücke: CVE-1.'],
      [['email'], false, 'Neu dazugekommen: 1 Sicherheitslücke (CVE-2).'],
    ]);
    // erste Meldung eines Servers mit kritischen Lücken: eine einzige SMS
    const first = [c('CVE-7'), c('CVE-8')];
    expect(run([{ min: 0, vulns: first }, { min: 10, vulns: first }]).flatMap((x) => x.sent.map((e) => e.channels))).toEqual([['email', 'sms']]);
  });

  it('behoben: erst nach 30 Minuten ohne Lücke; unvollständige Antwort oder unbekannter Server schliesst nichts', () => {
    const v = [vuln('CVE-1')];
    const r = run([{ min: 0, vulns: v }, { min: 10, vulns: v }, { min: 20 }, { min: 30, broken: true }, { min: 40 }, { min: 50 }, { min: 60 }]);
    expect(r.map((x) => x.sent.length)).toEqual([0, 1, 0, 0, 0, 1, 0]);
    expect(r[5]!.sent[0]).toMatchObject({ incident_key: 'vulns:web1', state: 'resolved', close_ticket: true, message: 'Auf dem Server «web1» ist keine kritische oder hohe Sicherheitslücke mehr bekannt.' });
    const gone = run([{ min: 0, vulns: v }, { min: 10, vulns: v }, { min: 20, scanned: [] }, { min: 60, scanned: [] }, { min: 100, scanned: [] }]);
    expect(gone.map((x) => x.sent.length)).toEqual([0, 1, 0, 0, 0]);
  });

  it('CMX nicht erreichbar: nächster Lauf meldet dasselbe Ereignis', () => {
    const v = [vuln('CVE-1')];
    const r = run([{ min: 0, vulns: v }, { min: 10, vulns: v, down: true }, { min: 11, vulns: v }]);
    expect(r.map((x) => [x.code, x.sent.length])).toEqual([[0, 0], [1, 0], [0, 1]]);
  });

  it('Programmnamen und „gibt es ein Update?“', () => {
    expect(py({ fn: 'program', rows: [['linux-modules-6.8', NO_FIX], ['openssl', 'Package less than 3.0'], ['linuxptp', 'Package less than or equal to 3'], ['x', 'Package default status'], ['', '']] })).toEqual([
      ['Linux-Kern', 'nein'], ['openssl', 'ja'], ['linuxptp', 'unklar'], ['x', 'nein'], ['unbekanntes Programm', 'unklar'],
    ]);
  });
});

describe('Übrige Wazuh-Meldungen', () => {
  const hit = (title: string, level = 'high', extra = {}) => ({ _index: '.ds-wazuh-findings-v5-x-1', _id: 'a1', _source: { '@timestamp': '2026-12-29T05:00:00Z', wazuh: { agent: { name: 'web1' }, rule: { id: 'r1', level, title } }, event: { original: '{"roh":1}' }, ...extra } });
  it('deutscher Betreff je Art, Originaltitel nur in den Einzelheiten, Rohdaten getrennt', () => {
    const t = ['SSH brute force attempt', 'Successful login after multiple failed attempts', 'Possible rootkit detected', 'SQL injection attempt', 'New user account created', 'Audit log cleared', 'Unusual sudo usage', 'Etwas ganz anderes'];
    const e = py({ fn: 'finding', hits: t.map((x) => hit(x, 'high', { source: { ip: '203.0.113.9' } })) }) as Sent[];
    expect(e.map((x) => x.summary)).toEqual(['Jemand probiert Kennwörter aus (web1)', 'Anmeldung nach vielen Fehlversuchen (web1)', 'Verdacht auf Schadsoftware (web1)', 'Angriff auf eine Website (web1)', 'Neuer Benutzer (web1)', 'Protokolle gelöscht (web1)', 'Administratorrechte benutzt (web1)', 'Auffälliges Ereignis (web1)']);
    for (const x of e) expect(x.what && x.todo && !/[{}]/.test(x.what + x.todo + x.details.join())).toBe(true);
    expect(e[0]!.details).toEqual(['Meldung von Wazuh: SSH brute force attempt', 'Stufe: hoch', 'Adresse des Absenders: 203.0.113.9']);
    expect(e[0]!.raw).toContain('roh');
  });
  it('Tickettext: Aufbau, Links im Text, Fremdes maskiert, beim Speichern unverändert', () => {
    const t = alarmTicketText({ what: 'A <b>x</b>', todo: 'B', details: ['<script>1</script>'] }, [{ url: 'https://secure.example.ch/a?b=1&c="2', label: 'In Wazuh ansehen' }]);
    expect(isLightHtml(t)).toBe(true);
    expect(lightFromHtml(t)).toBe(t);
    expect(t).not.toMatch(/<script|<b>/);
    expect(lightToPlain(t, { links: false })).toBe('Was ist los: A <b>x</b>\n\nWas tun: B\n\nEinzelheiten:\n• <script>1</script>\n• In Wazuh ansehen');
  });
});
