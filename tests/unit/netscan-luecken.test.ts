/** NetScan ab 3.3 (Reiny 27.12.2026, Regel 124): bekannte Lücken aus Versionsnummern und Testanfragen, Skript aus CMX One. */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { NETSCAN_VERSION } from '@cmx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { netscanSkript } from '../../apps/server/src/netscan/create';
import { baueDoku, type Geraet, type Inventur } from '../../apps/server/src/netscan/doku';
import { lueckenFuer, software, vergleiche, vergleicheVersionen, versionenHooks, type NvdEintrag } from '../../apps/server/src/netscan/versionen';

const eintrag = (id: string, match: object, x: Partial<NvdEintrag> & { wert?: number; vektor?: string } = {}): NvdEintrag => ({
  id,
  metrics: { cvssMetricV31: [{ cvssData: { baseScore: x.wert ?? 9.8, attackVector: x.vektor ?? 'NETWORK' } }] },
  configurations: [{ nodes: [{ cpeMatch: [{ vulnerable: true, criteria: 'cpe:2.3:a:samba:samba:*:*:*:*:*:*:*:*', ...match }] }] }],
  ...x,
});
const geraet = (ip: string, produkt: string, version: string, x: object = {}) => ({ ip, dienste: [{ port: 1, proto: 'tcp', produkt, version }], ...x }) as Geraet;
const CPE = ['a:samba:samba'];

afterEach(() => {
  versionenHooks.lade = undefined;
});

describe('NetScan – Versionsvergleich', () => {
  it('vergleicht Versionen wie Zahlen, auch mit Buildnummer', () => {
    expect(vergleiche('4.10.18', '4.9')).toBeGreaterThan(0);
    expect(vergleiche('7.1-42661', '7.1.1-42962')).toBeLessThan(0);
    expect(vergleiche('7.1.1-42962', '7.1.1-42951')).toBeGreaterThan(0);
    expect(vergleiche('8.2p1', '8.2')).toBe(0);
  });

  it('nimmt nur Lücken, die für genau diese Version belegt und über das Netz ausnutzbar sind', () => {
    const ids = lueckenFuer(
      [
        eintrag('CVE-1', { versionStartIncluding: '4.0.0', versionEndExcluding: '4.11.0' }),
        eintrag('CVE-2', { versionEndExcluding: '4.10.18' }),
        eintrag('CVE-3', {}), // ohne Versionsangabe
        eintrag('CVE-4', { criteria: 'cpe:2.3:a:samba:samba:4.10.18:*:*:*:*:*:*:*' }, { wert: 7.5 }),
        eintrag('CVE-5', { criteria: 'cpe:2.3:a:samba:samba:-:*:*:*:*:*:*:*' }),
        eintrag('CVE-6', { versionEndIncluding: '4.10.18' }, { vektor: 'LOCAL' }),
        eintrag('CVE-7', { versionEndIncluding: '4.10.18' }, { wert: 5 }),
        eintrag('CVE-8', { versionEndIncluding: '4.10.18' }, { wert: 5, cisaExploitAdd: '2022-01-01' }),
        eintrag('CVE-9', { versionEndIncluding: '4.10.18', vulnerable: false }),
        eintrag('CVE-10', { versionEndIncluding: '4.10.18' }, { vulnStatus: 'Rejected' }),
        eintrag('CVE-11', { criteria: 'cpe:2.3:a:samba:cifs:*:*:*:*:*:*:*:*', versionEndIncluding: '9' }),
        eintrag('CVE-12', {}, { configurations: [{ operator: 'AND', nodes: [{ cpeMatch: [{ vulnerable: true, criteria: 'cpe:2.3:a:samba:samba:*:*', versionEndIncluding: '9' }] }, { cpeMatch: [{ vulnerable: false, criteria: 'cpe:2.3:o:x:y:-' }] }] }] }),
      ],
      CPE,
      '4.10.18',
    ).map((l) => l.id);
    expect(ids).toEqual(['CVE-8', 'CVE-1', 'CVE-4']);
  });

  it('erkennt Firmware, lässt Linux-Verteilungen und ungenaue Versionen aus', () => {
    const nas = geraet('10.0.0.1', 'Samba smbd', '4.10.18', { hersteller: 'Synology Incorporated', details: { 'upnp-info': 'Model Version: DS220+ 7.1-42661' } });
    const r = software(
      [nas, geraet('10.0.0.2', 'OpenSSH', '8.2p1 Ubuntu 4ubuntu0.5'), geraet('10.0.0.3', 'Samba smbd', '3.X - 4.X'), geraet('10.0.0.4', 'Samba smbd', '4', { details: { 'smb-os-discovery': 'OS: Unix (Samba 4.9.5)' } }), geraet('10.0.0.5', 'nginx', '1.18.0')],
      { '10.0.0.5': { produkt: 'QTS', version: '5.1.0' } },
    );
    expect(r.map((s) => [s.ip, s.produkt, s.version])).toEqual([['10.0.0.1', 'DSM', '7.1-42661'], ['10.0.0.4', 'Samba', '4.9.5'], ['10.0.0.5', 'QTS', '5.1.0']]);
  });

  it('fragt jedes Produkt einmal ab und zählt fehlende Antworten nicht als geprüft', async () => {
    const gefragt: string[] = [];
    versionenHooks.lade = async (cpe) => {
      gefragt.push(cpe);
      if (cpe.includes('dropbear')) throw new Error('keine Verbindung');
      return [eintrag('CVE-1', { versionEndExcluding: '4.11' })];
    };
    const r = await vergleicheVersionen([geraet('10.0.0.1', 'Samba smbd', '4.10.18'), geraet('10.0.0.2', 'Samba smbd', '4.20.1'), geraet('10.0.0.3', 'Dropbear sshd', '2012.55')]);
    expect(gefragt).toEqual(['a:samba:samba', 'a:dropbear_ssh_project:dropbear_ssh']);
    expect(r).toMatchObject({ geprueft: 2, offen: 1, treffer: [{ ip: '10.0.0.1', version: '4.10.18' }] });
  });
});

describe('NetScan – Bericht', () => {
  const inventur = () => JSON.parse(readFileSync(resolve(__dirname, '../fixtures/netscan-inventur.json'), 'utf8')) as Inventur;
  it('zeigt Lücken beim Gerät, als Karte und als Liste; ältere Ergebnisse bleiben unverändert', () => {
    const alt = baueDoku(inventur());
    expect(alt.hinweise).toBe(13);
    expect(alt.html).not.toContain('Gefundene Lücken');
    const inv = { ...inventur(), luecken: { geprueft: ['http://192.168.10.42'], gesperrt: ['http://192.168.10.70'], fehler: '', funde: [{ ip: '192.168.10.42', seite: 'http://192.168.10.42', titel: '<b>Kamera</b> Auth Bypass - Detect', stufe: 'critical', cve: ['CVE-2026-9'], fundstelle: 'http://192.168.10.42/x' }] } };
    const { html, hinweise } = baueDoku(inv, 'Netz', { geprueft: 3, offen: 1, treffer: [{ ip: '192.168.10.30', produkt: 'Samba', version: '3.6.25', luecken: [{ id: 'CVE-2017-7494', wert: 9.8, ausgenutzt: true }] }] });
    // drei neue Karten; die allgemeine zum alten Samba bleibt, weil sie auch den Router betrifft
    expect(hinweise).toBe(16);
    expect(html).toContain('HINWEIS · BEKANNTE LÜCKEN');
    expect(html).toContain('&lt;b&gt;Kamera&lt;/b&gt; Auth Bypass');
    expect(html).toContain('Samba 3.6.25: 1 bekannte Lücke, z. B. CVE-2017-7494. Sie wird bereits für Angriffe benutzt.');
    expect(html).toContain('Gerät antwortet nicht mehr');
    expect(html).toContain('<h1>Gefundene Lücken</h1>');
    expect(html).toContain('3, 1 ohne Antwort');
  });
});

describe('NetScan – Skript', () => {
  it('ist gültig, enthält das Prüfprogramm und trägt die angezeigte Version', () => {
    const skript = netscanSkript('https://one.example.ch/netscan/0b8f7c1e-1111-4222-8333-444455556666');
    expect(skript).toContain('CMX_LINK="https://one.example.ch/netscan/0b8f7c1e-1111-4222-8333-444455556666"');
    expect(skript).not.toContain('@LINK@');
    const datei = join(mkdtempSync(join(tmpdir(), 'cmx-netscan-')), 'n.sh');
    writeFileSync(datei, skript);
    expect(spawnSync('bash', ['-n', datei], { encoding: 'utf8' }).stderr).toBe('');
    expect(skript).toContain(`VERSION="${NETSCAN_VERSION}"`);
    const b64 = /^PRUEFUNG="([^"]+)"$/m.exec(skript)?.[1] ?? '';
    expect(Buffer.from(b64, 'base64').toString()).toBe(readFileSync(resolve(__dirname, '../../deploy/webscan/cmx-webscan.py'), 'utf8'));
    // ein einzelnes Argument darf unter Linux höchstens 128 KB lang sein
    expect(b64.length).toBeLessThan(120_000);
    expect(skript).not.toContain('netscan@cloudmeister.ch"');
  });
});
