import {
  customerDomain,
  dayGreeting,
  dayItems,
  EMPLOYEE_DEFAULTS,
  employeeIssues,
  employeeLevel,
  EmployeeTextError,
  foreignLinks,
  foreignNumbers,
  introStillValid,
  matchKnowledge,
  parseIntro,
  parseReply,
  parseSummary,
  prepParts,
  replyFacts,
  type AiFact,
  type DayFacts,
} from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

/** KI-Mitarbeiter (Regel 117): Auswahl und Prüfungen ohne KI */
const NOW = '2026-12-23T07:42:00+01:00';
const base = (over: Partial<DayFacts> = {}): DayFacts => ({ servers: [], tickets: [], prepared: new Set(), appointments: [], receipts: [], agreements: [], contactName: (id) => (id ? 'Muster AG' : ''), employeeName: 'Cemi', ...over });
const ticket = (id: string, over: object = {}) => ({ id, subject: `Ticket ${id}`, status: 'open', priority: 'normal', dueDate: null, contactId: 'c', createdAt: '2026-12-22T10:00:00Z', ...over }) as DayFacts['tickets'][number];
const server = (id: string, disk: number, status = 'online') => ({ id, name: id, status, ramUsagePercent: 10, diskUsagePercent: disk }) as DayFacts['servers'][number];
const appt = (id: string, startTime: string, endTime: string, over: object = {}) => ({ id, title: id, allDay: false, startDate: '2026-12-23', endDate: '2026-12-23', startTime, endTime, location: '', contactId: null, ...over }) as DayFacts['appointments'][number];
const fact = (kind: string, title: string, detail: string): AiFact => ({ ref: 's1', kind, title, detail, at: null, cited: false });

describe('Tagesüberblick', () => {
  it('nichts los: leere Liste', () => expect(dayItems(base(), NOW)).toEqual([]));

  it('Server ab 90 % und mit Fehler, sonst nicht', () => {
    const items = dayItems(base({ servers: [server('gut', 89), server('voll', 90), server('kaputt', 5, 'error')] }), NOW);
    expect(items.map((i) => i.id)).toEqual(['kaputt', 'voll']);
    expect(items[1]!.detail).toContain('Festplatte zu 90 % voll');
  });

  it('dringend zuerst, höchstens sechs, jede Art bekommt Platz', () => {
    const items = dayItems(
      base({
        servers: ['a', 'b'].map((x) => server(x, 95)),
        tickets: [...Array.from({ length: 8 }, (_, i) => ticket(`t${i}`)), ticket('eilig', { priority: 'urgent' })],
        appointments: [appt('Sitzung', '10:00', '11:00')],
      }),
      NOW,
    );
    expect(items).toHaveLength(6);
    expect(items.slice(0, 3).map((i) => i.tone)).toEqual(['crit', 'crit', 'crit']);
    expect(items.map((i) => i.id)).toContain('Sitzung');
  });

  it('Tickets: laufende Arbeit ohne Frist und Erledigtes fehlen, vorbereitete stehen da', () => {
    const items = dayItems(base({ tickets: [ticket('lauf', { status: 'in_progress' }), ticket('zu', { status: 'closed' }), ticket('vor', { status: 'in_progress' })], prepared: new Set(['vor']) }), NOW);
    expect(items.map((i) => i.id)).toEqual(['vor']);
    expect(items[0]!.detail).toBe('Muster AG · von Cemi vorbereitet');
  });

  it('Termine: vergangene von heute fehlen, ganztägige bleiben (Zeit der Schweiz, auch kurz nach Mitternacht)', () => {
    expect(dayItems(base({ appointments: [appt('früh', '06:00', '07:00'), appt('ganz', '', '', { allDay: true })] }), NOW).map((i) => i.id)).toEqual(['ganz']);
    expect(dayItems(base({ appointments: [appt('heute', '09:00', '10:00')] }), '2026-12-22T23:30:00Z').map((i) => i.id)).toEqual(['heute']);
  });

  it('Einleitungssatz gilt nur, solange nichts davon erledigt ist und nichts Dringenderes dazukam', () => {
    const items = dayItems(base({ servers: [server('a', 95)], tickets: [ticket('t')] }), NOW);
    const keys = items.map((i) => i.key);
    expect(introStillValid(keys, items)).toBe(true);
    expect(introStillValid(keys, items.slice(1))).toBe(false);
    expect(introStillValid(keys, items.slice(0, 1))).toBe(false);
    expect(introStillValid([], items)).toBe(false);
  });

  it('Begrüssung nach Tageszeit', () => expect(['07:00', '11:00', '18:00'].map(dayGreeting)).toEqual(['Guten Morgen.', 'Guten Tag.', 'Guten Abend.']));
});

describe('Vorschläge', () => {
  it('Kunde nur über eine Firmen-Domain', () => {
    expect(customerDomain('Anna@Muster-AG.ch')).toBe('muster-ag.ch');
    for (const x of ['a@gmail.com', 'a@bluewin.ch', 'keine adresse', 'a@b@c.ch']) expect(customerDomain(x), x).toBeNull();
  });

  it('nur, was wirklich etwas ändert', () => {
    const p = { contact: { id: 'c', name: '', reason: '' }, priority: { value: 'high' as const, reason: '' }, reply: null };
    expect(prepParts(p, { contactId: null, priority: 'normal' })).toEqual(['contact', 'priority']);
    expect(prepParts(p, { contactId: 'x', priority: 'high' })).toEqual([]);
  });

  it('Wissen: nur bei klarer Übereinstimmung', () => {
    const k = [
      { id: '1', title: 'Outlook Passwort zurücksetzen', keywords: 'kennwort mail', body: '<p>x</p>' },
      { id: '2', title: 'Drucker einrichten', keywords: 'papier scanner', body: '<p>x</p>' },
    ];
    expect(matchKnowledge('Mein Outlook fragt immer nach dem Passwort', k)?.id).toBe('1');
    expect(matchKnowledge('Der Drucker brennt', k)?.id ?? null).not.toBe('1');
    expect(matchKnowledge('Rechnung falsch', k)).toBeNull();
  });

  it('Modellgrösse entscheidet über den Umfang', () => {
    expect([null, '', 'qwen2.5:1.5b', 'qwen2.5:7b', 'qwen3:14b', 'qwen2.5:3b-instruct-q4_K_M', 'qwen2.5:latest'].map(employeeLevel)).toEqual(['none', 'none', 'basic', 'full', 'full', 'basic', 'basic']);
  });

  it('Einstellungen', () => {
    const ok = { ...EMPLOYEE_DEFAULTS, groupIds: [] };
    expect(employeeIssues(ok)).toEqual([]);
    expect(employeeIssues({ ...ok, name: '  ' })[0]!.field).toBe('name');
    expect(employeeIssues({ ...ok, name: 'x'.repeat(31) })[0]!.field).toBe('name');
    expect(employeeIssues({ ...ok, readyAt: '03:00' })[0]!.field).toBe('readyAt');
  });
});

describe('Prüfung der KI-Texte', () => {
  const facts = [fact('Ticket', 'T-1 Mail geht nicht', 'Seit 10:30 Uhr geht bei 3 Personen keine Mail.')];
  const know = { title: 'Mail prüfen', text: 'Bitte https://help.example.ch/mail öffnen und Schritt 2 ausführen.' };

  it('erfundene Zahlen und Links fallen auf', () => {
    expect(foreignNumbers('3 Personen seit 10:30', '3 Personen, 10:30 Uhr')).toEqual([]);
    expect(foreignNumbers('kostet 180 Franken', '3 Personen')).toEqual(['180']);
    expect(foreignNumbers('CHF 1’840.00', 'CHF 1840.00')).toEqual([]);
    expect(foreignLinks('siehe https://boese.example/x', know.text)).toEqual(['https://boese.example/x']);
    expect(foreignLinks('siehe https://help.example.ch/mail.', know.text)).toEqual([]);
  });

  it('Zusammenfassung: nur erlaubte Felder und Werte', () => {
    expect(parseSummary(JSON.stringify({ summary: 'Bei 3 Personen geht keine Mail, grosse Störung.', priority: 'high', priority_reason: '3 Personen betroffen' }), facts, true).priority).toEqual({ value: 'high', reason: '3 Personen betroffen' });
    for (const bad of ['kein json', '[]', JSON.stringify({ summary: 'x', priority: 'high' }), JSON.stringify({ summary: 'x', priority: 'sofort', priority_reason: 'y' }), JSON.stringify({ summary: '99 Personen', priority: 'low', priority_reason: 'y' }), JSON.stringify({ summary: '', priority: 'low', priority_reason: 'y' }), JSON.stringify({ summary: 'x', priority: 'low', priority_reason: 'y', send_mail: true })])
      expect(() => parseSummary(bad, facts, true), bad).toThrow(EmployeeTextError);
  });

  it('fremde Schrift und Steuerzeichen des Modells werden verworfen, übliche Zeichen nicht', () => {
    for (const summary of ['Outlook geht nicht, ein schnelles诊断结果', 'Outlook geht nicht. <tool_call>', 'Outlook geht nicht。', 'Почта не работает'])
      expect(() => parseSummary(JSON.stringify({ summary }), facts, false), summary).toThrow(EmployeeTextError);
    expect(parseSummary(JSON.stringify({ summary: '«Zürich» – à jour, 😀 „Müller & Söhne“ … 20 % > 10 €' }), [fact('Ticket', 'x', '20 10')], false).summary).toContain('Müller');
  });

  it('ß wird ss', () => expect(parseSummary(JSON.stringify({ summary: 'Große Störung' }), facts, false).summary).toBe('Grosse Störung'));

  it('Antwort: Anrede und Gruss setzt CMX, fremde Links und Zahlen werden verworfen', () => {
    expect(parseReply(JSON.stringify({ reply: 'Hallo Anna,\n\nBitte öffnen Sie https://help.example.ch/mail.\n\nFreundliche Grüsse\nCemi' }), facts, know, 'Anna Muster')).toBe('Guten Tag Anna Muster\n\nBitte öffnen Sie https://help.example.ch/mail.\n\nFreundliche Grüsse');
    for (const reply of ['Klicken Sie auf https://boese.example', 'Wir schenken Ihnen 500 Franken.', 'Schreiben Sie an chef@boese.example']) expect(() => parseReply(JSON.stringify({ reply }), facts, know, ''), reply).toThrow(EmployeeTextError);
    // ein Link aus der Anfrage gilt nicht als belegt, nur einer aus der Anleitung
    expect(() => parseReply(JSON.stringify({ reply: 'Siehe www.kundenlink.example' }), [fact('Ticket', 'x', 'www.kundenlink.example')], know, '')).toThrow(EmployeeTextError);
  });

  it('interne Notizen kommen nie in den Antwortentwurf', () => {
    expect(replyFacts([...facts, fact('Interne Notiz', 'x', 'Kunde zahlt schlecht'), fact('Kommentar (öffentlich)', 'y', 'z'), fact('Kommentar (intern)', 'y', 'z')]).map((f) => f.kind)).toEqual(['Ticket', 'Kommentar (öffentlich)']);
  });

  it('Einleitungssatz muss vom dringendsten Punkt handeln', () => {
    const items = dayItems(base({ servers: [server('nova', 95)], tickets: [ticket('t', { subject: 'Drucker klemmt' })] }), NOW);
    expect(parseIntro(JSON.stringify({ text: 'Guten Morgen. zuerst ist der Server nova dran.' }), items)).toBe('Zuerst ist der Server nova dran.');
    expect(() => parseIntro(JSON.stringify({ text: 'Heute klemmt nur der Drucker.' }), items)).toThrow(EmployeeTextError);
  });
});
