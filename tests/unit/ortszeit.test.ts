import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isoWeek, perDay, readZip, writeZip, zoneDay, zoneFileStamp, zoneParts, zoneTime } from '@cmx/contracts';
import { formatDatePattern, formatTime, nowTime, todayIso } from '@cmx/core';
import { applyRegion } from '../../apps/web/src/app/region';

/** Regel 173: überall die Zeitzone der Installation, nach einem Wechsel sofort die neue; nie UTC, nie jene des Geräts. */
describe('Ortszeit der Installation', () => {
  afterEach(() => {
    vi.useRealTimers();
    applyRegion('CH', 'Europe/Zurich');
  });
  // Reinys Fall: gespeichert um 21:51, im Dateinamen stand 20-50
  const at = new Date('2026-12-29T20:51:07Z');

  it('Dateinamen, Datum und Uhrzeit folgen der Zeitzone, auch über Mitternacht', () => {
    applyRegion('CH', 'Europe/Zurich');
    expect(zoneFileStamp(at)).toBe('2026-12-29-21-51');
    applyRegion('JP', 'Asia/Tokyo');
    expect(zoneFileStamp(at)).toBe('2026-12-30-05-51');
    expect(zoneParts(at)).toEqual({ year: 2026, month: 12, day: 30, hour: 5, minute: 51, second: 7, weekday: 3 });
    applyRegion('US', 'America/New_York');
    expect([zoneDay(at), zoneTime(at)]).toEqual(['2026-12-29', '15:51']);
    // Sommerzeit
    applyRegion('CH', 'Europe/Zurich');
    expect(zoneTime('2026-07-01T10:00:00Z')).toBe('12:00');
  });

  it('die Oberfläche zeigt und rechnet in derselben Zeitzone, unabhängig vom Gerät', () => {
    vi.useFakeTimers({ now: at });
    applyRegion('JP', 'Asia/Tokyo');
    expect([todayIso(), nowTime()]).toEqual(['2026-12-30', '05:51']);
    expect([formatDatePattern(at.toISOString(), 'dd.MM.yyyy'), formatTime(at.toISOString())]).toEqual(['30.12.2026', '05:51']);
    // reine Kalendertage verschieben sich nie
    expect(formatDatePattern('2026-12-29', 'dd.MM.yyyy')).toBe('29.12.2026');
    expect(perDay([at.toISOString()], '2026-12-30', 2).counts).toEqual([0, 1]);
    applyRegion('CH', 'Europe/Zurich');
    expect([todayIso(), nowTime()]).toEqual(['2026-12-29', '21:51']);
    expect(isoWeek(new Date('2027-01-03T23:30:00Z'))).toBe(1);
  });

  it('Einträge in ZIP-Dateien tragen die Ortszeit', async () => {
    const zip = await writeZip([{ name: 'a.txt', data: new Uint8Array([1]) }], at);
    const v = new DataView(zip.buffer, zip.byteOffset);
    const time = v.getUint16(10, true);
    expect([time >> 11, (time >> 5) & 63]).toEqual([21, 51]);
    expect((await readZip(zip)).map((e) => e.name)).toEqual(['a.txt']);
  });

  it('im Code gibt es keine Einzellösung mehr', () => {
    const root = join(__dirname, '../..');
    const files = ['apps/server/src', 'apps/web/src', 'packages/contracts/src', 'packages/core/src'].flatMap((d) =>
      readdirSync(join(root, d), { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && /\.tsx?$/.test(e.name)).map((e) => relative(root, join(e.parentPath, e.name))),
    );
    const rules: [string, RegExp, RegExp][] = [
      // [Grund, verboten, erlaubte Dateien]
      ['UTC statt Ortszeit (zoneDay, zoneTime, zoneFileStamp)', /(new Date\(\)|\bnow)\.toISOString\(\)\s*\.(slice|substring|split)/, /^$/],
      ['Tag der Datenbank statt Ortszeit', /\bcurrent_date\b|now\(\)::date/i, /^$/],
      ['Uhr des Geräts (todayIso, nowTime, fmt)', /\.(getHours|getMinutes)\(\)|toDateString\(\)/, /core\/src\/format\.tsx$/],
      ['Datum ohne Zeitzone (fmt.date, fmt.dateTime)', /toLocale(Date|Time|)String\('de-CH'(?!.*timeZone)(?!.*weekday: 'short')/, /adapters\/mock\//],
      // Schweizer Kalenderdatei, Outlook-Namen, Wetterort Zürich, Fehlertext mit Beispiel
      ['feste Zeitzone (regionTimeZone)', /'Europe\/Zurich'/, /region\.ts$|calendar-sync\.ts$|dashboard-info\.ts$|adapters\/mock\/|receipts\/Delivery\.tsx$/],
    ];
    const hits = files.flatMap((f) =>
      readFileSync(join(root, f), 'utf8').split('\n').flatMap((line, i) => (/^\s*(\/\/|\*|\/\*)/.test(line) ? [] : rules.filter(([, bad, ok]) => bad.test(line) && !ok.test(f)).map(([why]) => `${f}:${i + 1} ${why}`))),
    );
    expect(hits).toEqual([]);
  });
});
