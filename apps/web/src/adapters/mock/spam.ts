/** MailScan (Regel 125) in der Frontend Edition: gleiche Regeln wie der Server, Postfächer und KI sind simuliert. */
import { ApiError, can, spamMailboxIssues, spamSenderMatches, spamSenderValue, type AuditEntry, type CmxApi, type Id, type MailboxSettings, type SessionUser, type SpamItem, type SpamMailbox, type SpamMailboxInput, type SpamMode, type SpamSender } from '@cmx/contracts';
import type { MockDb } from './db';
import { MOCK_AI_MODEL } from './employee';

/** Schlüssel je Postfach: Benutzer-ID (eigenes) oder ID des Kundenpostfachs */
export interface MockSpam {
  mode: SpamMode;
  ticketOnFailure: boolean;
  blocked: SpamSender[];
  boxes: (Omit<SpamMailboxInput, 'password'> & { id: Id; version: number })[];
  allowed: Record<Id, SpamSender[]>;
  restored: Record<Id, Id[]>;
}
interface Deps {
  db: MockDb;
  gate: (perm: 'settings.manage' | null, kind: 'read' | 'write') => Promise<void>;
  user: () => SessionUser;
  audit: (entity: string, entityId: string, action: AuditEntry['action'], summary: string) => void;
  mailbox: () => MailboxSettings;
}
const SAMPLES: Omit<SpamItem, 'action' | 'createdAt'>[] = [
  { id: '00000000-0000-4000-8000-00000000f001', verdict: 'phishing', fromAddress: 'service@paket-info.example', fromName: 'Die Post', subject: 'Ihr Paket konnte nicht zugestellt werden', reason: 'Gibt sich als Post aus, der Link führt zu einer fremden Domain.' },
  { id: '00000000-0000-4000-8000-00000000f002', verdict: 'spam', fromAddress: 'mark@seo-boost.example', fromName: 'Mark', subject: 'Page 1 on Google – guaranteed', reason: 'Unverlangte Werbung für Suchmaschinen-Optimierung.' },
];

const MAIL = { domain: 'cmx.example', imapHost: 'mail.cmx.example', imapPort: 993 };

export function mockSpam({ db, gate, user, audit, mailbox }: Deps): CmxApi['spam'] {
  const state = (): MockSpam => (db.state.spam ??= { mode: 'off', ticketOnFailure: true, blocked: [], boxes: [], allowed: {}, restored: {} });
  const sender = (value: string): SpamSender => ({ id: crypto.randomUUID(), value, createdAt: new Date().toISOString() });
  const missing = () => new ApiError('not_found', 'Eintrag nicht gefunden.');
  /** Ergebnisse eines Postfachs; die ID enthält das Postfach, damit „Kein Spam“ es wiederfindet */
  const itemsOf = (key: Id, on: boolean): SpamItem[] => {
    const s = state();
    if (!on || s.mode === 'off') return [];
    return SAMPLES.map((x, i) => ({ ...x, id: `${key}:${x.id}`, action: s.restored[key]?.includes(x.id) ? 'restored' : s.mode === 'move' ? 'moved' : 'none', createdAt: new Date(Date.now() - (i + 1) * 3 * 3600_000).toISOString() }));
  };
  const numbers = (items: SpamItem[]) => {
    const found = items.filter((x) => x.action !== 'restored');
    return { checkedWeek: items.length ? 14 : 0, spamWeek: found.length, phishingWeek: found.filter((x) => x.verdict === 'phishing').length };
  };
  const checkedAt = (on: boolean) => (on && state().mode !== 'off' ? new Date().toISOString() : null);
  const boxDto = (b: MockSpam['boxes'][number]): SpamMailbox => ({ ...b, own: false, external: b.imapHost !== MAIL.imapHost, name: db.state.collections.contacts.find((c) => c.id === b.contactId)?.displayName ?? '', checkedAt: checkedAt(b.active), error: '', ...numbers(itemsOf(b.id, b.active)) });
  return {
    async status() {
      await gate(null, 'read');
      const m = mailbox();
      const items = itemsOf(user().id, m.configured);
      const { checkedWeek, spamWeek } = numbers(items);
      return structuredClone({ mode: state().mode, model: MOCK_AI_MODEL, mailbox: { configured: m.configured, checkedAt: checkedAt(m.configured), error: '' }, allowed: state().allowed[user().id] ?? [], checkedWeek, spamWeek, items });
    },
    async restore(id) {
      await gate(null, 'write');
      const s = state();
      const [key, sample] = id.split(':') as [Id, Id];
      const item = SAMPLES.find((x) => x.id === sample);
      if (!item || (key !== user().id && !(can(user(), 'settings.manage') && s.boxes.some((b) => b.id === key)))) throw missing();
      if (!s.restored[key]?.includes(sample)) {
        (s.restored[key] ??= []).push(sample);
        (s.allowed[key] ??= []).push(sender(item.fromAddress));
      }
      db.persist();
    },
    async removeSender(id) {
      await gate(null, 'write');
      const s = state();
      const key = Object.keys(s.allowed).find((k) => s.allowed[k]!.some((x) => x.id === id));
      if (key !== user().id) await gate('settings.manage', 'write');
      if (key) s.allowed[key] = s.allowed[key]!.filter((x) => x.id !== id);
      else if (s.blocked.some((x) => x.id === id)) s.blocked = s.blocked.filter((x) => x.id !== id);
      else throw missing();
      db.persist();
    },
    async overview() {
      await gate('settings.manage', 'read');
      const s = state();
      const m = mailbox();
      const own: SpamMailbox[] = m.configured ? [{ id: user().id, own: true, external: false, contactId: null, name: user().displayName, imapHost: m.imapHost, imapPort: m.imapPort, imapTls: m.imapTls, username: m.username, folder: m.folder, active: true, version: 1, checkedAt: checkedAt(true), error: '', ...numbers(itemsOf(user().id, true)) }] : [];
      return structuredClone({ mode: s.mode, model: MOCK_AI_MODEL, ticketOnFailure: s.ticketOnFailure, blocked: [...s.blocked].sort((a, b) => a.value.localeCompare(b.value)), server: 'active' as const, serverError: '', mailboxes: [...s.boxes.map(boxDto).sort((a, b) => a.name.localeCompare(b.name) || a.username.localeCompare(b.username)), ...own] });
    },
    async candidates() {
      await gate('settings.manage', 'read');
      const used = new Set(state().boxes.map((b) => b.username.toLowerCase()));
      const items = [{ address: `info@${MAIL.domain}`, name: 'Info', contactId: null as Id | null, own: true }];
      for (const c of db.state.collections.contacts) {
        if (c.deletedAt || c.archived) continue;
        for (const ch of [...c.channels, ...c.persons.flatMap((p) => p.channels)]) {
          const address = ch.value.trim().toLowerCase();
          if (ch.type === 'email' && address.includes('@') && !items.some((i) => i.address === address)) items.push({ address, name: c.displayName, contactId: c.organizationId ?? c.id, own: false });
        }
      }
      const known = state().boxes.filter((b) => b.username.includes('@')).map((b) => ({ domain: b.username.toLowerCase().split('@')[1]!, imapHost: b.imapHost, imapPort: b.imapPort, imapTls: b.imapTls }));
      return structuredClone({ items: items.filter((i) => !used.has(i.address)), server: MAIL, known });
    },
    async saveSettings({ mode, ticketOnFailure }) {
      await gate('settings.manage', 'write');
      Object.assign(state(), { mode, ticketOnFailure });
      audit('spam', '1', 'update', `MailScan: ${{ off: 'aus', observe: 'nur beobachten', move: 'aussortieren' }[mode]}`);
      db.persist();
    },
    async block(input) {
      await gate('settings.manage', 'write');
      const value = spamSenderValue(input);
      if (!value) throw new ApiError('validation', 'Bitte eine E-Mail-Adresse oder Domain eingeben, z. B. werbung@beispiel.ch oder beispiel.ch.');
      if ([mailbox().username, ...state().boxes.map((b) => b.username)].some((u) => spamSenderMatches(value, u))) throw new ApiError('validation', `${value} gehört zu einem geprüften Postfach und lässt sich nicht sperren.`);
      if (state().blocked.some((b) => b.value === value)) throw new ApiError('validation', `${value} ist schon gesperrt.`);
      state().blocked.push(sender(value));
      audit('spam', '1', 'update', `Absender ${value} gesperrt`);
      db.persist();
    },
    async mailbox(id) {
      await gate('settings.manage', 'read');
      const b = state().boxes.find((x) => x.id === id);
      if (!b) throw new ApiError('not_found', 'Postfach nicht gefunden.');
      return structuredClone({ ...boxDto(b), items: itemsOf(id, b.active), allowed: state().allowed[id] ?? [] });
    },
    async saveMailbox(id, { password, expectedVersion, ...input }) {
      await gate('settings.manage', 'write');
      const s = state();
      const issues = spamMailboxIssues({ ...input, password });
      if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
      const cur = id ? s.boxes.find((x) => x.id === id) : undefined;
      if (id && !cur) throw new ApiError('not_found', 'Postfach nicht gefunden.');
      if (cur && cur.version !== expectedVersion) throw new ApiError('conflict', 'Das Postfach wurde inzwischen geändert. Bitte neu laden.');
      const same = cur && cur.imapHost.toLowerCase() === input.imapHost.toLowerCase() && cur.imapPort === input.imapPort && cur.username === input.username;
      if (!password && !same) throw new ApiError('validation', 'Bitte das Kennwort eingeben.', [{ field: 'password', message: cur ? 'Anderer Server oder Benutzer: Kennwort neu eingeben.' : 'Bitte das Kennwort eingeben.' }]);
      if (s.boxes.some((b) => b.id !== id && b.imapHost.toLowerCase() === input.imapHost.toLowerCase() && b.username.toLowerCase() === input.username.toLowerCase() && b.folder === input.folder)) throw new ApiError('validation', 'Dieses Postfach gibt es schon.', [{ field: 'username', message: 'Dieses Postfach gibt es schon.' }]);
      if (input.active && db.controls.servicesDown) throw new ApiError('validation', 'Verbindung fehlgeschlagen: Server nicht erreichbar (simuliert).');
      const next = { ...input, id: id ?? crypto.randomUUID(), version: (cur?.version ?? 0) + 1 };
      s.boxes = [...s.boxes.filter((b) => b.id !== next.id), next];
      audit('spam', next.id, cur ? 'update' : 'create', `MailScan-Postfach ${input.username} (${input.imapHost})`);
      db.persist();
      return { id: next.id };
    },
    async removeMailbox(id) {
      await gate('settings.manage', 'write');
      const s = state();
      const b = s.boxes.find((x) => x.id === id);
      if (!b) throw new ApiError('not_found', 'Postfach nicht gefunden.');
      s.boxes = s.boxes.filter((x) => x.id !== id);
      delete s.allowed[id];
      delete s.restored[id];
      audit('spam', id, 'delete', `MailScan-Postfach ${b.username} (${b.imapHost}) entfernt`);
      db.persist();
    },
  };
}
