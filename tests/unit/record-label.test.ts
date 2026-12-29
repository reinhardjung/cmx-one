import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { recordTarget } from '../../apps/web/src/modules/shared/RecordLabel';

/** Regel 175: Das Label eines Auswahlfelds öffnet den gewählten Datensatz, sonst die Liste */
describe('Label von Auswahlfeldern', () => {
  it('gewählt: der Datensatz; leer: die Liste', () => {
    expect(recordTarget('contact', 'abc')).toEqual({ href: '#/contacts/abc?module=start', title: 'Kontakt in neuem Tab öffnen' });
    expect(recordTarget('contact', null)).toEqual({ href: '#/contacts?module=start', title: 'Alle Kontakte in neuem Tab öffnen' });
  });

  it('Filter gilt nur für die Liste, Variante nur für den Artikel', () => {
    expect(recordTarget('contact', null, { list: { cat: 'Lieferant' } }).href).toBe('#/contacts?module=start&cat=Lieferant');
    expect(recordTarget('contact', 'abc', { list: { cat: 'Lieferant' } }).href).toBe('#/contacts/abc?module=start');
    expect(recordTarget('article', 'a', { open: { variant: 'v' } }).href).toBe('#/articles/a?module=business&variant=v');
  });

  it('nirgends ein eigener Link „Kontakt öffnen“', () => {
    const root = join(__dirname, '../../apps/web/src/modules');
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx'));
    expect(files.length).toBeGreaterThan(100);
    // auch nicht über zwei Zeilen: „öffnen“ mit Pfeil dahinter
    const bad = files.filter((f) => /Kontakt öffnen|öffnen <ArrowUpRight/.test(readFileSync(join(root, f), 'utf8')));
    expect(bad).toEqual([]);
  });
});
