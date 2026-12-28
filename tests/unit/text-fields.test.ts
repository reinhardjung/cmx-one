import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Regel 102 (27.12.2026): Alle mehrzeiligen Textfelder nutzen den einfachen Editor (`LightTextField`). Schlicht bleiben
 * nur Felder, deren Inhalt eine Maschine Zeichen für Zeichen liest. Neue Einträge hier nur mit Freigabe des Inhabers.
 */
const PLAIN: Record<string, string> = {
  'apps/web/src/modules/contacts/Sms.tsx': 'SMS kennt keine Formatierung',
  'apps/web/src/modules/misc/Meetings.tsx': 'Empfängerliste der Einladung',
  'apps/web/src/modules/projects/TicketInboxEditor.tsx': 'Liste zugelassener Absender',
  // Freigabe Reiny 28.12.2026
  'apps/web/src/modules/receipts/ReceiptMailEditor.tsx': 'HTML-Signatur der Beleg-Mails, mit Logo und Tabellen',
  'apps/web/src/modules/receipts/Receipts.tsx': 'Postanschrift: Adressfeld im PDF und QR-Rechnung',
  'apps/web/src/modules/server/Hosting.tsx': 'SSH-Schlüssel',
  'apps/web/src/modules/server/SnippetEditor.tsx': 'Snippet wird ausgeführt',
  // Bausteine
  'apps/web/src/modules/shared/RichTextField.tsx': 'HTML-Ansicht des Editors',
  'packages/core/src/controls.tsx': 'Baustein TextArea für die Felder oben',
};

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.name === 'node_modules' || e.name.startsWith('dist') ? [] : e.isDirectory() ? files(join(dir, e.name)) : /\.tsx$/.test(e.name) ? [join(dir, e.name)] : []));

describe('Mehrzeilige Textfelder (Regel 102)', () => {
  it('nur die erlaubten Felder sind schlicht, je Datei genau eines', () => {
    const root = process.cwd();
    const found: Record<string, number> = {};
    for (const f of ['apps/web/src', 'packages/core/src'].flatMap((d) => files(join(root, d)))) {
      const n = readFileSync(f, 'utf8').match(/<(?:textarea|TextArea)\b/g)?.length ?? 0;
      if (n) found[relative(root, f).replace(/\\/g, '/')] = n;
    }
    expect(found, 'Neues mehrzeiliges Feld? Bitte LightTextField verwenden (DESIGN-DECISIONS.md, Regel 102).').toEqual(Object.fromEntries(Object.keys(PLAIN).map((k) => [k, 1])));
  });
});
