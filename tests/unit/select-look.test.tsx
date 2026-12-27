import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { createElement } from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SelectField } from '@cmx/core';

/**
 * Regel 140 (Reiny 27.12.2026): Feste Werte zeigen eine Marke mit Punkt und Pfeil, Werte aus Nachschlagetabellen und
 * Datensätzen ein Suchfeld. Woher die Werte kommen, sagt `searchable` (oder `onCreate`/`onFreeText`/`action`).
 */
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.tsx') ? [join(dir, e.name)] : []));

type Field = { at: string; tag: string; attrs: Map<string, string> };
function fields(): Field[] {
  return walk('apps/web/src').flatMap((file) => {
    const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const out: Field[] = [];
    const visit = (n: ts.Node) => {
      if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
        const tag = n.tagName.getText();
        if (tag === 'SelectField' || tag === 'select') {
          const attrs = new Map<string, string>();
          for (const p of n.attributes.properties) if (ts.isJsxAttribute(p)) attrs.set(p.name.getText(), p.initializer?.getText() ?? 'true');
          out.push({ at: `${file.replace('apps/web/src/', '')}:${src.getLineAndCharacterOfPosition(n.getStart()).line + 1}`, tag, attrs });
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(src);
    return out;
  });
}

const all = fields();
const isSearch = (f: Field) => ['searchable', 'onCreate', 'onFreeText', 'action'].some((a) => f.attrs.has(a));
/** Optionen aus Variablen, die nachweislich feste Werte enthalten; Neues hier nur eintragen, wenn es nicht aus Tabellen oder Datensätzen kommt */
const FIXED_VARIABLES = ['currencyOptions', 'countryOptions', 'zoneOptions', 'healthOptions', 'levelOptions', 'sourceOptions', 'metricOptions', 'options'];

describe('Optik der Auswahlfelder', () => {
  afterEach(cleanup);

  it('Datensätze und Nachschlagetabellen haben überall die Suchfeld-Optik', () => {
    const wrong = all.filter((f) => {
      if (f.tag !== 'SelectField' || isSearch(f)) return false;
      const o = (f.attrs.get('options') ?? '').slice(1, -1).trim();
      if (/lookup|wf\.options/i.test(o.replace(/LOOKUP_KIND_TEXT/g, ''))) return true;
      // Konstanten in Grossbuchstaben sind feste Werte, auch wenn sie eine `id` haben
      if (/value:\s*`?\$?\{?\w+\.id\b/.test(o)) return !/^[A-Z][A-Z_]+\.map/.test(o);
      return /^[a-z]\w*$/.test(o) && !FIXED_VARIABLES.includes(o);
    });
    expect(wrong.map((f) => `${f.at} ${f.attrs.get('label') ?? f.attrs.get('aria-label')}`)).toEqual([]);
  });

  it('keine Browser-Auswahl (<select>) ausserhalb der Ausnahmen', () => {
    // Stundensatz: Pfeil in einem Zahlenfeld mit freier Eingabe; Shop: eigene Oberfläche für Kunden
    const allowed = ['modules/projects/TimeEntryEditor.tsx', 'shop/ShopApp.tsx'];
    expect(all.filter((f) => f.tag === 'select' && !allowed.some((a) => f.at.startsWith(a))).map((f) => f.at)).toEqual([]);
  });

  const options = Array.from({ length: 9 }, (_, i) => ({ value: `v${i}`, label: `Wert ${i}`, tone: i === 2 ? ('danger' as const) : undefined }));
  const show = (props: object) => render(createElement(SelectField<string>, { label: 'Feld', value: 'v2', onChange: () => undefined, options, 'data-testid': 'f', ...props }));

  it('feste Werte: Marke in der Farbe des Werts, auch bei langen Listen', () => {
    show({});
    const chip = within(screen.getByTestId('f')).getByTitle('Wert 2').parentElement!;
    expect(chip.className).toContain('--danger-soft');
    expect(within(screen.getByTestId('f')).queryByRole('combobox')).toBeNull();
  });

  it('ohne Bewertung neutral', () => {
    show({ value: 'v1' });
    expect(within(screen.getByTestId('f')).getByTitle('Wert 1').parentElement!.className).toContain('--default');
  });

  it('aus Nachschlagetabellen: Suchfeld, auch bei wenigen Werten', () => {
    show({ options: options.slice(0, 3), searchable: true });
    expect(within(screen.getByTestId('f')).getByRole('combobox')).toBeTruthy();
  });
});
