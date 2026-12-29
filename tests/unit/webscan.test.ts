/** WebScan auf einem anderen Server (Reiny 24.12.2026): geprüfte Werte, Lauf und Aufräumen des Termix-Plugins */
import { webscanEntries } from '@cmx/contracts';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { titelAusWeb } from '../../apps/server/src/netscan/doku';
import { scriptDir } from '../../apps/server/src/webscan/run';
// @ts-expect-error – Plugin-Modul ohne Typen
import { validateWebscan, validateWebscanRun, webscanScript, webscanStopScript } from '../../deploy/termix-plugin/backend.mjs';

const RUN = '11111111-2222-4333-8444-555555555555';
const base = { installation: 'x', host_id: 1, fingerprint: 'SHA256:' + 'a'.repeat(43), run: RUN };
const job = { ...base, name: "Müller & Söhne $(id) 'AG'", targets: ['203.0.113.10', '2001:db8::1'], domains: ['muster.ch'], script: '#!/usr/bin/env python3\n' };

describe('WebScan – Eingaben', () => {
  it('trennt Einträge und entfernt Doppelte', () => {
    expect(webscanEntries(' 203.0.113.10, 203.0.113.11\n203.0.113.10 ')).toEqual(['203.0.113.10', '203.0.113.11']);
    expect(webscanEntries('  ')).toEqual([]);
  });
  it('Plugin nimmt nur geprüfte Werte an', () => {
    expect(validateWebscan({ ...job })).toMatchObject({ run: RUN });
    for (const bad of [{ targets: ['--script=x'] }, { targets: ['203.0.113.0/8'] }, { targets: ['a.ch'] }, { targets: ['1;id'] }, { domains: ['-x.ch'] }, { domains: ['a b.ch'] }, { targets: [], domains: [] }, { name: 'a\nb' }, { name: '' }, { run: '../x' }, { script: 'id' }, { keep: ['x'] }, { extra: 1 }])
      expect(() => validateWebscan({ ...job, ...bad }), JSON.stringify(bad)).toThrow();
    expect(() => validateWebscanRun({ ...base, offset: -1 }, ['offset'])).toThrow();
  });
});

describe('WebScan – Skripte finden', () => {
  it('im Abbild neben dist, auch wenn der Build den Code nach dist/assets legt', () => {
    const app = mkdtempSync(join(tmpdir(), 'webscan-app-'));
    mkdirSync(join(app, 'dist/assets'), { recursive: true });
    const at = (p: string) => pathToFileURL(join(app, p)).href;
    expect(() => scriptDir(at('dist/main.js'))).toThrow(/nicht installiert/);
    mkdirSync(join(app, 'webscan'));
    writeFileSync(join(app, 'webscan/cmx-webscan.py'), '');
    for (const p of ['dist/main.js', 'dist/assets/backup-x.js']) expect(scriptDir(at(p))).toBe(join(app, 'webscan') + sep);
    expect(existsSync(join(scriptDir(), 'cmx-webscan.py'))).toBe(true);
  });
});

describe('WebScan – Lauf auf dem Scanner', () => {
  it('startet losgelöst, liefert die ZIP im Protokoll und lässt nach dem Aufräumen nichts zurück', () => {
    const d = mkdtempSync(join(tmpdir(), 'webscan-'));
    const bin = join(d, 'bin');
    const jobs = join(d, 'jobs');
    mkdirSync(bin);
    // Ersatz für python3: schreibt die Argumente ins Protokoll und eine „ZIP“
    writeFileSync(join(bin, 'python3'), '#!/bin/bash\nshift 2\nprintf "ARG %s\\n" "$@"\nfor a in "$@"; do case "$a" in --ausgabe=*) printf PK > "${a#--ausgabe=}/a.zip";; esac; done\n', { mode: 0o755 });
    for (const t of ['nmap', 'dig', 'openssl']) writeFileSync(join(bin, t), '#!/bin/sh\n', { mode: 0o755 });
    writeFileSync(join(bin, 'sudo'), '#!/bin/sh\nshift\nexec "$@"\n', { mode: 0o755 });
    const sh = (s: string, input = '') => spawnSync('bash', ['-c', s.replaceAll('/var/lib/cmx-jobs', jobs).replaceAll('/var/tmp/', d + '/')], { input, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    mkdirSync(jobs);
    // Rest eines unterbrochenen eigenen Laufs verschwindet beim nächsten Start; der Lauf eines anderen CMX One auf demselben
    // Scanner bleibt (29.12.2026), ausser er ist über einen Tag alt
    const own = `webscan-${createHash('sha256').update('x').digest('hex').slice(0, 12)}-`;
    const other = join(jobs, `webscan-${createHash('sha256').update('y').digest('hex').slice(0, 12)}-1.log`);
    const old = join(jobs, 'webscan-alt.log');
    // ein anderer laufender Scan desselben CMX One bleibt (bis zu drei gleichzeitig)
    const RUNNING = '22222222-2222-4333-8444-555555555555';
    const running = join(jobs, `${own}${RUNNING}.log`);
    for (const f of [join(jobs, `${own}1.log`), running, other, old]) writeFileSync(f, 'Kundendaten');
    for (const x of ['1', RUNNING]) mkdirSync(join(d, `cmx-${own}${x}`));
    const twoDaysAgo = Date.now() / 1000 - 2 * 86400;
    utimesSync(old, twoDaysAgo, twoDaysAgo);
    const r = sh(webscanScript(validateWebscan({ ...job, keep: [RUNNING] })), job.script);
    expect(r.stdout).toContain('CMX_JOB_STARTED');
    const rc = join(jobs, `${own}${RUN}.rc`);
    for (let i = 0; i < 100 && !(existsSync(rc) && readFileSync(rc, 'utf8')); i++) spawnSync('sleep', ['0.05']);
    expect(readFileSync(rc, 'utf8').trim()).toBe('0');
    const log = readFileSync(join(jobs, `${own}${RUN}.log`), 'utf8');
    expect(log).toContain("ARG --name=Müller & Söhne $(id) 'AG'\nARG --ziel=203.0.113.10\nARG --ziel=2001:db8::1\nARG --domain=muster.ch\n");
    expect(log).toContain('CMX_WEBSCAN_ZIP:UEs=\n');
    expect([join(jobs, `${own}1.log`), running, other, old].map((f) => existsSync(f))).toEqual([false, true, true, false]);
    expect(sh(webscanStopScript({ ...base })).status).toBe(0);
    expect(readdirSync(jobs).map((f) => join(jobs, f)).sort()).toEqual([other, running].sort());
    expect(readdirSync(d).sort()).toEqual(['bin', `cmx-${own}${RUNNING}`, 'jobs']);
  });
});

describe('WebScan-Bericht', () => {
  it('zeigt HTML-Zeichen aus fremden Seitentiteln als normale Zeichen, ohne Markup durchzulassen', () => {
    const d = mkdtempSync(join(tmpdir(), 'cmx-webscan-doku-'));
    const dienst = {
      port: 443, proto: 'tcp', status: 'open', dienst: 'http', erkannt: true, tls: true, produkt: 'nginx', version: null, info: null,
      skripte: { 'http-title': 'M\\xC3\\xBCller&nbsp;&amp;&nbsp;S&ouml;hne &#8211; &lt;b&gt;Portal&lt;/b&gt;' },
    };
    const ziel = { ip: '203.0.113.10', ptr: '', netz: {}, bekannt: { abgefragt: true, ports: [], vulns: [] }, dienste: [dienst], fehler: [], hinweis: '', gesperrt: false, udp_geprueft: true };
    writeFileSync(join(d, 'webscan.json'), JSON.stringify({ format: 'cmx-webscan/1', erstellt_von: 'cmx-webscan 1.3', name: 'Muster AG', erstellt: '2026-12-24T23:08:00+01:00', dauer_sekunden: 360, umfang: 'alle 65535 TCP-Ports', scanner: { rechner: 'x', oeffentliche_ip: '198.51.100.7' }, ziele: [ziel], domains: [] }));
    const r = spawnSync('python3', ['deploy/webscan/webscan_doku.py', join(d, 'webscan.json'), '--nur-html', `--html=${join(d, 'x.html')}`, `--schriften=${d}`], { encoding: 'utf8' });
    expect(r.stderr).toBe('');
    expect(readFileSync(join(d, 'x.html'), 'utf8')).toContain('nginx · Müller &amp; Söhne – &lt;b&gt;Portal&lt;/b&gt;');
  });
});

describe('WebScan-Bericht: Vergleich reiner Domain-Scans', () => {
  const domain = (o: Record<string, unknown> = {}) => ({ domain: 'muster.ch', web: [], unteradressen: { liste: [] }, spf: ['v=spf1 -all'], dmarc: ['v=DMARC1; p=reject'], dmarc_von: 'muster.ch', mx: [], dkim: [], dnssec: true, caa: ['0 issue "x"'], fehler: [], ...o });
  const report = (now: Record<string, unknown>, before: Record<string, unknown>) => {
    const d = mkdtempSync(join(tmpdir(), 'cmx-webscan-vergleich-'));
    const scan = (file: string, x: Record<string, unknown>) => writeFileSync(join(d, file), JSON.stringify({ format: 'cmx-webscan/1', erstellt_von: 'cmx-webscan 1.4', name: 'Muster AG', erstellt: '2026-12-24T23:08:00+01:00', dauer_sekunden: 60, umfang: 'alle 65535 TCP-Ports', scanner: { rechner: 'x', oeffentliche_ip: '198.51.100.7' }, ziele: [], domains: [domain(x)] }));
    scan('neu.json', now);
    scan('alt.json', before);
    const r = spawnSync('python3', ['deploy/webscan/webscan_doku.py', join(d, 'neu.json'), '--nur-html', `--html=${join(d, 'x.html')}`, `--schriften=${d}`, `--vorher=${join(d, 'alt.json')}`], { encoding: 'utf8' });
    expect(r.stderr).toBe('');
    return readFileSync(join(d, 'x.html'), 'utf8');
  };
  it('nennt neue und erledigte Hinweise statt offener Ports', () => {
    const html = report({ dmarc: [] }, { spf: [] });
    expect(html).toContain('Seit dem Scan vom 24.12.2026');
    expect(html).toContain('<b>Neu:</b> DMARC fehlt');
    expect(html).toContain('<b>Erledigt:</b> SPF schützt nicht');
    expect(html).not.toContain('offenen Ports.<br>');
    expect(report({}, {})).toContain('Keine neuen Hinweise.<br>Nichts erledigt.');
  });
  it('vergleicht nicht, wenn DNS-Abfragen offen blieben', () => {
    expect(report({ fehler: ['TXT muster.ch'] }, { spf: [] })).toContain('Nicht vergleichbar');
  });
});

describe('NetScan-Bericht', () => {
  it('liest den Gerätenamen aus einem Seitentitel mit HTML-Zeichen', () => {
    expect(titelAusWeb({ dienste: [{ port: 80, skripte: { 'http-title': 'Xerox&nbsp;B230 &amp; Co' } }] } as never)).toBe('Xerox B230 & Co');
  });
});
