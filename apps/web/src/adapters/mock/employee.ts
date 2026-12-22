/**
 * KI-Mitarbeiter „Cemi“ (Regel 117) in der Frontend Edition: gleiche Regeln wie der Server (nur eigene Tickets der
 * gewählten Gruppen, gleiche Liste und gleiche Prüfungen), die Texte der KI sind simuliert.
 */
import {
  aiFitFacts,
  ApiError,
  customerDomain,
  DASHBOARD_DAYS,
  dayItems,
  EMPLOYEE_DEFAULTS,
  employeeIssues,
  can,
  contactChannels,
  INTRO_ITEMS,
  introStillValid,
  lightToPlain,
  matchKnowledge,
  perDay,
  prepParts,
  richTextToPlain,
  zurichParts,
  type AiSource,
  type AuditEntry,
  type CmxApi,
  type DayItem,
  type EmployeeSettings,
  type Id,
  type PreparedTicket,
  type SessionUser,
  type Ticket,
  type TicketPrep,
  type TicketPrepPart,
} from '@cmx/contracts';
import type { MockDb } from './db';

export const MOCK_AI_MODEL = 'qwen2.5:7b';
export interface MockPrep extends TicketPrep {
  userId: Id;
  fingerprint: string;
  usedAt: string | null;
}
interface Deps {
  db: MockDb;
  gate: (perm: 'settings.manage' | 'tickets.read' | null, kind: 'read' | 'write') => Promise<void>;
  user: () => SessionUser;
  audit: (entity: string, entityId: string, action: AuditEntry['action'], summary: string) => void;
  /** gleiche Rechte wie Liste und Editor */
  api: () => CmxApi;
  sources: (ticketId: Id) => Promise<AiSource[]>;
}

export function mockEmployee({ db, gate, user, audit, api, sources }: Deps): CmxApi['employee'] {
  const now = () => new Date().toISOString();
  const settings = (): EmployeeSettings => db.state.employee ?? { ...EMPLOYEE_DEFAULTS, groupIds: db.state.lookups.filter((l) => l.type === 'ticket.group' && l.label.toLowerCase() === 'support').map((l) => l.id) };
  const preps = (): MockPrep[] => (db.state.ticketPreps ??= []);
  const comments = (id: Id) => (db.state.comments ?? []).filter((c) => c.entity === 'ticket' && c.entityId === id && c.visibility === 'public').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const contactName = (id: Id | null | undefined) => {
    const c = id && can(user(), 'contacts.read') ? db.state.collections.contacts.find((x) => x.id === id && !x.deletedAt) : null;
    return c ? (c.kind === 'person' ? [c.firstName, c.lastName].filter(Boolean).join(' ') || c.displayName : c.companyName || c.displayName) : '';
  };
  const fingerprint = (t: Ticket) => [t.subject, t.description, comments(t.id).filter((c) => c.externalEmail).at(-1)?.id ?? ''].join('\n');
  const mine = () => db.state.collections.tickets.filter((t) => !t.deletedAt && !t.archived && t.responsibleUserId === user().id && (t.status === 'open' || t.status === 'in_progress'));
  const publicPrep = (p: MockPrep): TicketPrep => {
    const { userId: _u, fingerprint: _f, usedAt: _a, ...out } = p;
    return structuredClone(out);
  };

  async function prepare(t: Ticket): Promise<MockPrep> {
    const { facts, skipped } = aiFitFacts(await sources(t.id));
    const mail = comments(t.id).filter((c) => c.externalEmail).at(-1);
    const text = [t.subject, lightToPlain(t.description), mail ? lightToPlain(mail.text) : ''].join('\n');
    const domain = customerDomain(mail?.externalEmail ?? '');
    const orgs = domain && !t.contactId && can(user(), 'contacts.read') ? db.state.collections.contacts.filter((c) => c.kind !== 'person' && !c.deletedAt && !c.archived && contactChannels(c).some((x) => x.type === 'email' && x.value.trim().toLowerCase().endsWith(`@${domain}`))) : [];
    const k = matchKnowledge(text, (db.state.collections.knowledge ?? []).filter((x) => !x.deletedAt && !x.archived));
    const urgent = /dringend|sofort|ausfall|niemand|mehrere|alle /i.test(text);
    const p: MockPrep = {
      ticketId: t.id,
      userId: user().id,
      fingerprint: fingerprint(t),
      state: 'queued',
      summary: facts.length ? `Simulierte Zusammenfassung: ${t.subject}` : null,
      contact: orgs.length === 1 ? { id: orgs[0]!.id, name: contactName(orgs[0]!.id), reason: `E-Mail endet auf @${domain}` } : null,
      priority: facts.length ? (urgent ? { value: 'high', reason: 'Mehrere Personen betroffen' } : { value: 'normal', reason: 'Kein Hinweis auf Dringlichkeit' }) : null,
      reply: k && facts.some((f) => f.kind === 'Ticket') ? `Guten Tag\n\n${richTextToPlain(k.body).replace(/\{[^{}\n]{2,20}\}/g, '').trim()}\n\nFreundliche Grüsse` : null,
      knowledge: k ? { id: k.id, title: k.title } : null,
      facts,
      skipped,
      used: [],
      error: '',
      preparedAt: now(),
      usedAt: null,
    };
    const old = preps().findIndex((x) => x.ticketId === t.id && x.userId === user().id);
    if (old >= 0) preps().splice(old, 1, { ...p, usedAt: preps()[old]!.usedAt });
    else preps().push(p);
    db.persist();
    return preps().find((x) => x.ticketId === t.id && x.userId === user().id)!;
  }
  /** wie der Minutentakt des Servers: neue Tickets und neue Nachrichten vorbereiten */
  async function tick() {
    const s = settings();
    if (!s.enabled || !s.tickets || !can(user(), 'tickets.read')) return;
    for (const t of mine()) {
      if (!t.groupId || !s.groupIds.includes(t.groupId)) continue;
      const last = comments(t.id).at(-1);
      if (last && !last.externalEmail) continue;
      const p = preps().find((x) => x.ticketId === t.id && x.userId === user().id);
      if (p?.fingerprint === fingerprint(t)) p.state = 'done';
      else (await prepare(t)).state = 'done';
    }
    db.persist();
  }
  const open = (): PreparedTicket[] =>
    mine()
      .flatMap((t) => {
        const p = preps().find((x) => x.ticketId === t.id && x.userId === user().id);
        if (!p?.preparedAt || comments(t.id).some((c) => !c.externalEmail && c.createdAt > p.preparedAt!)) return [];
        const parts = prepParts(p, t).filter((x) => !p.used.includes(x));
        return parts.length ? [{ ticketId: t.id, subject: t.subject, customer: contactName(t.contactId ?? p.contact?.id), parts, preparedAt: p.preparedAt }] : [];
      })
      .sort((a, b) => b.preparedAt.localeCompare(a.preparedAt));
  function items(): DayItem[] {
    const c = db.state.collections;
    const live = <T extends { deletedAt?: string | null; archived?: boolean }>(perm: string, xs: T[] | undefined) => (can(user(), perm as never) ? (xs ?? []).filter((x) => !x.deletedAt && !x.archived) : []);
    return dayItems(
      {
        servers: live('servers.read', c.servers),
        tickets: can(user(), 'tickets.read') ? mine() : [],
        prepared: new Set(open().map((p) => p.ticketId)),
        appointments: live('tasks.read', c.appointments).filter((a) => a.userIds.includes(user().id)),
        receipts: live('receipts.read', c.receipts),
        agreements: live('receipts.read', c.agreements),
        contactName,
        employeeName: settings().name,
      },
      now(),
    );
  }
  async function own(id: Id): Promise<MockPrep | null> {
    const s = settings();
    const t = await api().tickets.get(id);
    if (!s.enabled || !s.tickets || t.deletedAt || t.status === 'closed' || t.responsibleUserId !== user().id) return null;
    return preps().find((x) => x.ticketId === id && x.userId === user().id) ?? null;
  }
  const must = async (id: Id) => {
    const p = await own(id);
    if (!p) throw new ApiError('not_found', 'Zu diesem Ticket liegt kein Vorschlag vor.');
    return p;
  };
  const status = () => {
    const today = zurichParts(now()).date;
    return {
      settings: structuredClone(settings()),
      configured: true,
      model: MOCK_AI_MODEL,
      lastRunAt: preps().map((p) => p.preparedAt).sort().at(-1) ?? null,
      preparedToday: preps().filter((p) => p.preparedAt && zurichParts(p.preparedAt).date === today).length,
    };
  };
  return {
    async info() {
      await gate(null, 'read');
      const { enabled, name, avatar, dayOverview, tickets } = settings();
      return { enabled, name, avatar, dayOverview, tickets };
    },
    async status() {
      await gate('settings.manage', 'read');
      return status();
    },
    async save(input) {
      await gate('settings.manage', 'write');
      const issues = employeeIssues(input);
      if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
      const { enabled, avatar, dayOverview, readyAt, tickets, groupIds } = input;
      if (groupIds.some((g) => !db.state.lookups.some((l) => l.id === g && l.type === 'ticket.group'))) throw new ApiError('validation', 'Unbekannte Ticketgruppe.');
      db.state.employee = { enabled, name: input.name.trim(), avatar, dayOverview, readyAt, tickets, groupIds: [...new Set(groupIds)] };
      audit('ai_employee', '1', 'update', `KI-Mitarbeiter ${input.name.trim()}: ${enabled ? 'eingeschaltet' : 'ausgeschaltet'}`);
      db.persist();
      return status();
    },
    async day() {
      await gate(null, 'read');
      const s = settings();
      if (!s.enabled || !s.dayOverview) throw new ApiError('not_found', 'Der Tagesüberblick ist ausgeschaltet.');
      await tick();
      const xs = items();
      const keys = xs.slice(0, INTRO_ITEMS).map((i) => i.key);
      return { items: xs, intro: introStillValid(keys, xs) ? `Am dringendsten ist „${xs[0]!.title}“.${xs[1] ? ` Danach kommt „${xs[1].title}“.` : ''}` : null, at: now() };
    },
    async ticket(id) {
      await gate('tickets.read', 'read');
      await tick();
      const p = await own(id);
      if (!p) return null;
      const out = publicPrep(p);
      // simulierte Laufzeit: die nächste Abfrage liefert das Ergebnis
      p.state = 'done';
      return out;
    },
    async prepare(id) {
      await gate('tickets.read', 'write');
      await must(id);
      return publicPrep(await prepare(await api().tickets.get(id)));
    },
    async used(id, part: TicketPrepPart) {
      await gate('tickets.read', 'write');
      const p = await must(id);
      if (!p[part]) throw new ApiError('validation', 'Dieser Vorschlag liegt nicht vor.');
      if (!p.used.includes(part)) p.used.push(part);
      p.usedAt = now();
      db.persist();
      return publicPrep(p);
    },
    async dashboard() {
      await gate(null, 'read');
      await tick();
      const today = zurichParts(now()).date;
      const own14 = preps().filter((p) => p.userId === user().id);
      const offered = own14.filter((p) => p.contact || p.priority || p.reply);
      const prepared = open();
      const used = offered.filter((p) => p.usedAt).length;
      const waiting = offered.filter((p) => !p.usedAt && prepared.some((x) => x.ticketId === p.ticketId)).length;
      const a = perDay(own14.map((p) => p.preparedAt), today, DASHBOARD_DAYS);
      const b = perDay(own14.map((p) => p.usedAt), today, DASHBOARD_DAYS);
      return {
        prepared,
        days: a.days.map((day, i) => ({ day, prepared: a.counts[i]!, used: b.counts[i]! })),
        used,
        unused: offered.length - used - waiting,
        open: waiting,
        queue: 0,
        model: MOCK_AI_MODEL,
        configured: true,
        reachable: true,
        checkedAt: now(),
        avgSeconds: own14.length ? 1 : null,
        lastRunAt: own14.map((p) => p.preparedAt).sort().at(-1) ?? null,
      };
    },
  };
}
