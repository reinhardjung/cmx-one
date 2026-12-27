import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement as h, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { namePaste, splitName } from '../../packages/core/src/name-paste';

afterEach(cleanup);

/** Wie im Kontakt-Editor: beide Werte in einem Objekt, jede Änderung schreibt das ganze Objekt aus dem letzten Rendern */
function Pair({ first = '', last = '', id = '' }) {
  const [d, setD] = useState({ first, last });
  return h('div', null,
    h('span', null, h('input', { 'aria-label': `Vorname${id}`, value: d.first, onChange: (e) => setD({ ...d, first: e.target.value }), ...namePaste('first') })),
    h('span', null, h('input', { 'aria-label': `Nachname${id}`, value: d.last, onChange: (e) => setD({ ...d, last: e.target.value }), ...namePaste('last') })),
  );
}
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
/** true = der Browser fügt normal ein */
const paste = (label: string, text: string) => fireEvent.paste(field(label), { clipboardData: { getData: () => text } });
const values = (id = '') => [field(`Vorname${id}`).value, field(`Nachname${id}`).value];

describe('Name aufteilen (Regel 145)', () => {
  it.each([
    ['Christoph Mayer', 'Christoph', 'Mayer'],
    ['  Christoph \t\n Mayer\u00a0 ', 'Christoph', 'Mayer'],
    ['Mayer, Christoph', 'Christoph', 'Mayer'],
    ['von Allmen,Peter', 'Peter', 'von Allmen'],
    ['Anna Maria Müller', 'Anna Maria', 'Müller'],
    ['Peter von Allmen', 'Peter', 'von Allmen'],
    ['Jan van der Berg', 'Jan', 'van der Berg'],
    ['Angelo Di Maria', 'Angelo', 'Di Maria'],
    ['Hans-Peter Müller-Meier', 'Hans-Peter', 'Müller-Meier'],
  ])('%j', (text, first, last) => expect(splitName(text)).toEqual({ first, last }));

  it.each(['Christoph', 'von Allmen', 'Mayer,', '', 'Christoph Mayer <c.mayer@example.ch>', 'Christoph Mayer, Bahnhofstrasse 1'])('%j bleibt ungeteilt', (text) => expect(splitName(text)).toBeNull());
});

describe('Namen einfügen (Regel 145)', () => {
  it.each(['Vorname', 'Nachname'])('zwei Wörter in „%s“ füllen beide Felder', (label) => {
    render(h(Pair));
    expect(paste(label, 'Christoph Mayer')).toBe(false);
    expect(values()).toEqual(['Christoph', 'Mayer']);
    expect(document.activeElement).toBe(field(label));
  });

  it('überschreibt keinen anderen Namen im zweiten Feld, gleicher Name zählt nicht als anderer', () => {
    render(h(Pair, { last: 'Meier', id: ' A' }));
    expect(paste('Vorname A', 'Christoph Mayer')).toBe(true);
    expect(values(' A')).toEqual(['', 'Meier']);
    render(h(Pair, { last: 'Mayer', id: ' B' }));
    paste('Vorname B', 'Christoph Mayer');
    expect(values(' B')).toEqual(['Christoph', 'Mayer']);
  });

  it('mitten in vorhandenem Text wird normal eingefügt, über markiertem Text geteilt', () => {
    render(h(Pair, { first: 'Anna' }));
    field('Vorname').setSelectionRange(4, 4);
    expect(paste('Vorname', ' Maria Müller')).toBe(true);
    field('Vorname').select();
    paste('Vorname', 'Christoph Mayer');
    expect(values()).toEqual(['Christoph', 'Mayer']);
  });

  it('ein einzelnes Wort verliert nur die Leerzeichen', () => {
    render(h(Pair));
    paste('Nachname', ' Mayer\n');
    expect(values()).toEqual(['', 'Mayer']);
  });

  it('trifft bei mehreren Personen nur die eigene', () => {
    render(h('div', null, h(Pair, { id: ' 1' }), h(Pair, { id: ' 2' })));
    paste('Nachname 2', 'Christoph Mayer');
    expect(values(' 1')).toEqual(['', '']);
    expect(values(' 2')).toEqual(['Christoph', 'Mayer']);
  });

  it('jedes Feld „Vorname“ und „Nachname“ der Oberfläche ist angeschlossen', () => {
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.tsx') ? [join(dir, e.name)] : []));
    const lines = files('apps/web/src')
      .filter((f) => !/[\\/]Catalog\.tsx$/.test(f)) // Musterseite ohne Funktion
      .flatMap((f) => readFileSync(f, 'utf8').split('\n'))
      .filter((l) => /label="(Vorname|Nachname)"|field\('(firstName|lastName)'/.test(l));
    expect(lines.length).toBeGreaterThanOrEqual(6);
    for (const l of lines) expect(l).toContain(/Vorname/.test(l) ? "namePaste('first')" : "namePaste('last')");
  });
});
