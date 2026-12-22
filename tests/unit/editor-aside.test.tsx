import { createElement as h } from 'react';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SectionCard } from '@cmx/core';
import { AsideCard, EditorAside, sortAside } from '../../apps/web/src/modules/shared/EditorAside';
import { ContactCard, CustomFieldsCard } from '../../apps/web/src/modules/shared/fields';
import { RecordFiles } from '../../apps/web/src/modules/shared/RecordFiles';

const card = (title: string) => h(SectionCard, { title, key: title });

describe('Reihenfolge der rechten Spalte (Regel 104)', () => {
  it('Zuständig, Kontakt, Dateien, übrige in ihrer Reihenfolge, Zusatzfelder zuletzt', () => {
    const { container } = render(h(EditorAside, null, card('Zusatzfelder'), card('Status'), null, card('Dateien'), card('KI'), card('Kontakt'), card('Zuständig')));
    const titles = [...container.querySelectorAll('[data-section]')].map((x) => x.getAttribute('data-section'));
    expect(titles).toEqual(['Zuständig', 'Kontakt', 'Dateien', 'Status', 'KI', 'Zusatzfelder']);
  });

  it('erkennt die gemeinsamen Kacheln und AsideCard unabhängig vom Titel', () => {
    const noop = () => undefined;
    const sorted = sortAside([
      h(CustomFieldsCard, { key: 'z', module: 'contacts', values: [], onChange: noop }),
      card('QR-Etikett'),
      h(RecordFiles, { key: 'd', title: 'Bilder und Dateien', fileIds: [], onChange: noop }),
      h(AsideCard, { key: 'a', slot: 'responsible', children: card('Zuordnung') }),
      h(ContactCard, { key: 'k', value: null, onChange: noop }),
      card('Zuständig'),
    ]);
    expect(sorted.map((x) => (x as { type: unknown; props: { title?: string } }).props.title ?? (x as { type: { name: string } }).type.name)).toEqual(['AsideCard', 'Zuständig', 'ContactCard', 'Bilder und Dateien', 'QR-Etikett', 'CustomFieldsCard']);
  });

  it('jeder Editor mit „Zuständig“, Dateien oder Zusatzfeldern nutzt EditorAside', () => {
    const root = join(__dirname, '../../apps/web/src/modules');
    const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith('.tsx') && !f.startsWith('shared'));
    const missing = files.filter((f) => {
      const src = readFileSync(join(root, f), 'utf8');
      return /<SectionCard title="Zuständig"|<RecordFiles |<CustomFieldsCard |<ContactCard /.test(src) && !src.includes('<EditorAside');
    });
    expect(missing).toEqual([]);
  });
});
