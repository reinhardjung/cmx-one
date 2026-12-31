/**
 * Alle Module sind aufgebaut wie Kontakte (Regel 176, 30.12.2026, Reiny): Jede Seite ist entweder eine Liste mit
 * `ResourceListPage` oder ein Editor mit `EditorHeader`, `EditorActions` und `EditorAside`. Wer eine neue Route anlegt,
 * braucht beides – oder einen Eintrag in der Ausnahmeliste, und den gibt es nur auf Wunsch des Inhabers.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const WEB = join(__dirname, '../../apps/web/src');
const read = (f: string) => readFileSync(f, 'utf8');

/** Seiten, die bewusst keine Liste sind, mit dem Grund (Regel oder Art der Seite) */
const NO_LIST: Record<string, string> = {
  Dashboard: 'Dashboard (112)', KiDashboard: 'Dashboard', MailPage: 'Dashboard des eigenen Postfachs', SupportOverview: 'Dashboard Tickets', MonitorDashboard: 'Dashboard', MonitorDetailPage: 'Dashboard', VisitorsPage: 'Dashboard (153)',
  CalendarPage: 'Kalender', InventoryUsagePage: 'Im Einsatz (61)', InventoryScanPage: 'Scanner', RemoteSupportPage: 'Fernwartung', NewsletterPage: 'Übersicht von Listmonk', VideoPage: 'Kamerabilder (59)',
  VaultPage: 'Tresor: verschlüsselt, eigene Sichtbarkeit (111)', MeetingCall: 'Videogespräch', AssistantPage: 'Gespräch mit der KI', TrashPage: 'Papierkorb aller Module',
  SystemDashboard: 'Dashboard (185)', BackupPage: 'Datensicherung (57)', SystemDataPage: 'Export und Import', SystemUpdatesPage: 'Updates', SystemPackagesPage: 'Pakete (136)', SystemVpnPage: 'VPN (181)', SystemNetplanPage: 'Netzplan (187)',
  TaskViewRedirect: 'leitet alte Adressen weiter', WebmailLogin: 'leitet ins Webmail weiter',
};
const HEADER = '<EditorHeader';
const ACTIONS = '<EditorActions';
const ASIDE = '<EditorAside';
const NOTES = '<NotesCard';
const RESPONSIBLE = 'Zuständig';
/** Editoren, denen bewusst etwas fehlt */
const EDITOR_LACKS: Record<string, string[]> = {
  // privat bzw. eigene Sichtbarkeit (111); das Adressbuch fragt beim Löschen, wohin seine Kontakte kommen
  VaultNoteEditor: [NOTES, RESPONSIBLE],
  AddressBookEditor: [ACTIONS, NOTES, RESPONSIBLE],
  // Bemerkungen stehen dort verschlüsselt bzw. bewusst gar nicht (106)
  CredentialEditor: [NOTES],
  SshKeyEditor: [NOTES],
  // gehört, wer es angelegt hat bzw. wer eingeladen ist
  AppointmentEditor: [RESPONSIBLE],
  MeetingEditor: [RESPONSIBLE],
  // Einstellungen, keine Datensätze eines Moduls
  TicketInboxEditor: [NOTES],
  ReceiptInboxEditor: [NOTES],
  SenderEditor: [NOTES],
};

/** Quelltext eines Bausteins samt allem, was er selbst darstellt */
function sourceOf(file: string, name: string, seen = new Set<string>()): string {
  const key = `${file}#${name}`;
  if (seen.has(key)) return '';
  seen.add(key);
  const s = read(file);
  const start = s.search(new RegExp(`(?:function|const) ${name}\\b`));
  if (start < 0) return '';
  const end = s.indexOf('\n}', start);
  const body = s.slice(start, end < 0 ? undefined : end);
  let out = body;
  for (const child of new Set([...body.matchAll(/<([A-Z]\w+)/g)].map((m) => m[1]!))) {
    if (/^(ResourceListPage|Editor\w+|PageHeader|OverviewLockButton)$/.test(child)) continue;
    const from = fileOf(s, file, child);
    if (from) out += sourceOf(from, child, seen);
  }
  return out;
}
function fileOf(s: string, file: string, name: string): string | null {
  if (new RegExp(`(?:function|const) ${name}\\b`).test(s)) return file;
  const m = [...s.matchAll(/import (?:type )?\{([^}]*)\} from '(\.[^']+)'/g)].find((x) => new RegExp(`\\b${name}\\b`).test(x[1]!));
  if (!m) return null;
  const base = resolve(dirname(file), m[2]!);
  return [`${base}.tsx`, `${base}.ts`].find((f) => existsSync(f)) ?? null;
}

const ROUTES = join(WEB, 'Routes.tsx');
const text = read(ROUTES);
const routes = [...text.slice(text.indexOf('const ROUTES'), text.indexOf('export function Routes')).matchAll(/^ {2}'?([\w-]+)'?: (\{.*|files\(.*)$/gm)].map((m) => ({ page: m[1]!, def: m[2]! }));
const parts = (def: string) => {
  const names = [...def.matchAll(/<([A-Z]\w+)([^>]*)/g)].map((m) => ({ name: m[1]!, props: m[2]! }));
  return { editors: names.filter((n) => /\bid=\{id/.test(n.props) && /Editor$/.test(n.name)), pages: names.filter((n) => !(/\bid=\{id/.test(n.props) && /Editor$/.test(n.name))) };
};
const src = (name: string) => sourceOf(fileOf(text, ROUTES, name)!, name);

/** «Zuständig» als eigene Kachel oder als Kachel mit anderem Titel auf demselben Platz (104) */
const has = (s: string, what: string) => (what === RESPONSIBLE ? s.includes('title="Zuständig"') || s.includes('slot="responsible"') : s.includes(what));
const editors = routes.flatMap((r) => parts(r.def).editors.map((e) => ({ page: r.page, name: e.name })));
const pages = routes.flatMap((r) => parts(r.def).pages.map((e) => ({ page: r.page, name: e.name })));

describe('Alle Module sind aufgebaut wie Kontakte (Regel 176)', () => {
  it('liest die Routen', () => {
    expect(editors.length).toBeGreaterThan(25);
    expect(pages.length).toBeGreaterThan(40);
  });

  it.each(pages.filter((p) => !(p.name in NO_LIST)))('$page: $name ist eine Liste wie Kontakte', ({ name }) => {
    const s = src(name);
    expect(s, 'ResourceListPage fehlt').toContain('<ResourceListPage');
    // Liste in einer Seite mit eigenem Kopf: Schloss immer da (49), „+“ neben dem Titel (9)
    if (/\bhideHeader\b/.test(s)) {
      expect(s, 'Schloss fehlt').toMatch(/<OverviewLockButton always/);
      if (/\bonNew=/.test(s)) expect(s, '„+“ gehört neben den Titel').toMatch(/registerNew=\{/);
    }
  });

  it.each(editors)('$page: $name ist ein Editor wie Kontakte', ({ name }) => {
    const s = src(name);
    const missing = [HEADER, ACTIONS, ASIDE, NOTES, RESPONSIBLE].filter((x) => !has(s, x));
    expect(missing).toEqual(EDITOR_LACKS[name] ?? []);
  });

  it('die Ausnahmen gibt es noch', () => {
    expect(Object.keys(NO_LIST).filter((n) => !pages.some((p) => p.name === n))).toEqual([]);
    expect(Object.keys(EDITOR_LACKS).filter((n) => !editors.some((e) => e.name === n))).toEqual([]);
  });
});
