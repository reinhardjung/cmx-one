import { describe, expect, it } from 'vitest';
import { deflateSync } from 'node:zlib';
import { compareVersion, daysUntil, fixedInOf, isWordPress, matchAdvisories, parseWpvResponse, severityOf, wpUpdateCount, wpvAffected } from '@cmx/contracts';
import { decodePng, diffPercent } from '../../apps/server/src/wordpress/visual';
import { registrableDomain } from '../../apps/server/src/wordpress/domain-expiry';
import { buildReportPdf, previousMonth } from '../../apps/server/src/wordpress/report';

/** WordPress-Wartung (20.12.2026): Versionsvergleich, WPVulnerability-Format, Bildvergleich, Domain, Bericht */

const crc32 = (b: Buffer) => {
  let c = ~0;
  for (const x of b) {
    c ^= x;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
};
const chunk = (name: string, body: Buffer) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(body.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(name, 'latin1'), body])));
  return Buffer.concat([len, Buffer.from(name, 'latin1'), body, crc]);
};
/** PNG (RGB) mit Zeilenfilter Sub bzw. Paeth, damit das Entfiltern geprüft wird */
function png(w: number, h: number, px: (x: number, y: number) => [number, number, number], filter = 1) {
  const rows: number[] = [];
  for (let y = 0; y < h; y++) {
    rows.push(filter);
    const line: number[] = [];
    for (let x = 0; x < w; x++) line.push(...px(x, y));
    for (let i = 0; i < line.length; i++) {
      const a = i >= 3 ? line[i - 3]! : 0;
      if (filter === 1) rows.push((line[i]! - a) & 0xff);
      else rows.push(line[i]!);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.from(rows))), chunk('IEND', Buffer.alloc(0))]);
}

describe('WordPress-Wartung: Regeln', () => {
  it('Versionen vergleichen wie WordPress', () => {
    expect(compareVersion('5.9.10', '5.9.9')).toBe(1);
    expect(compareVersion('6.7', '6.7.0')).toBe(0);
    expect(compareVersion('1.0-beta', '1.0')).toBe(-1);
    expect(compareVersion('2.10.1', '2.9')).toBe(1);
  });

  it('WPVulnerability: Bereich, Schwere, behoben ab', () => {
    const list = parseWpvResponse({
      data: {
        vulnerability: [
          { uuid: 'x1', name: 'XSS', operator: { max_version: '5.9.5', max_operator: 'lt', unfixed: '0' }, source: [{ id: 'CVE-2024-1234', link: 'https://example.org/a' }], impact: { cvss: { score: '6.1' } } },
          { uuid: 'x2', name: 'RCE', operator: { min_version: '3.0', min_operator: 'ge', max_version: '3.2', max_operator: 'le', unfixed: '1' }, source: [], impact: {} },
          'kaputt',
        ],
      },
    });
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ id: 'x1', cve: 'CVE-2024-1234', cvss: 6.1, severity: 'medium', link: 'https://example.org/a' });
    expect(fixedInOf(list[0]!)).toBe('5.9.5');
    expect(fixedInOf(list[1]!)).toBeNull();
    expect(matchAdvisories('5.9.0', list).map((a) => a.id)).toEqual(['x1']);
    expect(matchAdvisories('5.9.5', list)).toEqual([]);
    expect(matchAdvisories('3.1', list).map((a) => a.id)).toEqual(['x1', 'x2']);
    expect(wpvAffected('3.3', list[1]!.range)).toBe(false);
    expect(parseWpvResponse(null)).toEqual([]);
    expect(parseWpvResponse({ data: { vulnerability: 'nein' } })).toEqual([]);
    expect(severityOf(9.8)).toBe('critical');
    expect(severityOf(null, 'h')).toBe('high');
  });

  it('Hilfen', () => {
    expect(isWordPress('WordPress 6.7')).toBe(true);
    expect(isWordPress('Astro')).toBe(false);
    expect(daysUntil('2027-01-10', '2026-12-20')).toBe(21);
    expect(wpUpdateCount({ coreUpdate: '6.8', plugins: [{ update: '1' }, { update: null }] as never, themes: [] })).toBe(2);
    expect(registrableDomain('www.shop.de')).toBe('shop.de');
    expect(registrableDomain('blog.kunde.co.uk')).toBe('kunde.co.uk');
    expect(previousMonth(new Date('2027-01-01T08:00:00Z'))).toBe('2026-12-01');
    expect(previousMonth(new Date('2026-12-20T08:00:00Z'))).toBe('2026-11-01');
  });
});

describe('WordPress-Wartung: Bildvergleich', () => {
  const a = png(40, 30, (x, y) => [x * 5, y * 7, 100], 1);
  it('liest PNG mit Zeilenfiltern', () => {
    const r = decodePng(a);
    expect([r.width, r.height]).toEqual([40, 30]);
    const i = (10 * 40 + 20) * 4;
    expect(Array.from(r.data.subarray(i, i + 4))).toEqual([100, 70, 100, 255]);
    expect(() => decodePng(Buffer.from('kein png'))).toThrow();
  });
  it('Anteil veränderter Pixel', () => {
    expect(diffPercent(a, png(40, 30, (x, y) => [x * 5, y * 7, 100], 0))).toBe(0);
    // ein Viertel der Fläche deutlich anders
    expect(diffPercent(a, png(40, 30, (x, y) => (x < 20 && y < 15 ? [255, 0, 0] : [x * 5, y * 7, 100])))).toBe(25);
    // Kantenglättung (kleine Abweichung) zählt nicht
    expect(diffPercent(a, png(40, 30, (x, y) => [x * 5 + 5, y * 7, 100]))).toBe(0);
    // andere Höhe: fehlender Teil zählt als verändert
    expect(diffPercent(a, png(40, 15, (x, y) => [x * 5, y * 7, 100]))).toBe(50);
    expect(diffPercent(a, Buffer.from('x'))).toBe(100);
  });
});

describe('WordPress-Wartung: Monatsbericht', () => {
  it('PDF mit allen Teilen', () => {
    const pdf = buildReportPdf(
      {
        domain: 'blog.kunde.ch',
        instanceName: 'Blog',
        customer: 'Kunde AG',
        month: '2026-11-01',
        core: '6.7.1',
        php: '8.3',
        plugins: 12,
        uptime: { up: 43190, total: 43200 },
        responseMs: 180,
        runs: [{ at: new Date('2026-11-05T09:00:00Z'), summary: 'Update: 3 Plugin(s)', state: 'ok' }],
        backups: { count: 14, latest: new Date('2026-11-30T02:00:00Z') },
        snapshots: 1,
        vulns: [{ title: 'XSS', severity: 'high', fixedIn: '2.0', component: 'Foo 1.0' }],
        scan: { at: new Date('2026-11-29T03:00:00Z'), findings: 0 },
        updatesOpen: 2,
        expiry: '2027-05-01',
        installation: 'one.example.ch',
      },
      new Date('2026-12-01T06:00:00Z'),
    );
    const t = pdf.toString('latin1');
    expect(t.startsWith('%PDF-')).toBe(true);
    for (const s of ['Website-Bericht', 'November 2026', 'Verf\\374gbarkeit', '99,98 %', 'Update: 3 Plugin\\(s\\)', 'behoben ab 2.0', 'Kunde AG']) expect(t).toContain(s);
  });
});
