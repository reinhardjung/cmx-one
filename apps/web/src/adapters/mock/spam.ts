/** Spamfilter (Regel 124) in der Frontend Edition: gleiche Regeln wie der Server, Postfach und KI sind simuliert. */
import { ApiError, can, spamSenderMatches, spamSenderValue, type AuditEntry, type CmxApi, type Id, type MailboxSettings, type SessionUser, type SpamItem, type SpamMode, type SpamSender, type SpamStatus } from '@cmx/contracts';
import type { MockDb } from './db';
import { MOCK_AI_MODEL } from './employee';

export interface MockSpam {
  mode: SpamMode;
  blocked: SpamSender[];
  allowed: Record<Id, SpamSender[]>;
  restored: Id[];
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

export function mockSpam({ db, gate, user, audit, mailbox }: Deps): CmxApi['spam'] {
  const state = (): MockSpam => (db.state.spam ??= { mode: 'off', blocked: [], allowed: {}, restored: [] });
  const sender = (value: string): SpamSender => ({ id: crypto.randomUUID(), value, createdAt: new Date().toISOString() });
  const status = (): SpamStatus => {
    const s = state();
    const m = mailbox();
    const items: SpamItem[] = m.configured && s.mode !== 'off' ? SAMPLES.map((x, i) => ({ ...x, action: s.restored.includes(x.id) ? 'restored' : s.mode === 'move' ? 'moved' : 'none', createdAt: new Date(Date.now() - (i + 1) * 3 * 3600_000).toISOString() })) : [];
    return structuredClone({
      mode: s.mode,
      model: MOCK_AI_MODEL,
      blocked: can(user(), 'settings.manage') ? [...s.blocked].sort((a, b) => a.value.localeCompare(b.value)) : [],
      server: 'active',
      serverError: '',
      mailbox: { configured: m.configured, checkedAt: m.configured && s.mode !== 'off' ? new Date().toISOString() : null, error: '' },
      allowed: s.allowed[user().id] ?? [],
      checkedWeek: items.length ? 14 : 0,
      spamWeek: items.filter((x) => x.action !== 'restored').length,
      items,
    });
  };
  return {
    async status() {
      await gate(null, 'read');
      return status();
    },
    async saveMode(mode) {
      await gate('settings.manage', 'write');
      state().mode = mode;
      audit('spam', '1', 'update', `Spamfilter: ${{ off: 'aus', observe: 'nur beobachten', move: 'aussortieren' }[mode]}`);
      db.persist();
      return status();
    },
    async block(input) {
      await gate('settings.manage', 'write');
      const value = spamSenderValue(input);
      if (!value) throw new ApiError('validation', 'Bitte eine E-Mail-Adresse oder Domain eingeben, z. B. werbung@beispiel.ch oder beispiel.ch.');
      if (spamSenderMatches(value, mailbox().username)) throw new ApiError('validation', `${value} gehört zu einem eigenen Postfach und lässt sich nicht sperren.`);
      if (state().blocked.some((b) => b.value === value)) throw new ApiError('validation', `${value} ist schon gesperrt.`);
      state().blocked.push(sender(value));
      audit('spam', '1', 'update', `Absender ${value} gesperrt`);
      db.persist();
      return status();
    },
    async removeSender(id) {
      await gate(null, 'write');
      const s = state();
      const mine = s.allowed[user().id] ?? [];
      if (mine.some((x) => x.id === id)) s.allowed[user().id] = mine.filter((x) => x.id !== id);
      else {
        await gate('settings.manage', 'write');
        if (!s.blocked.some((x) => x.id === id)) throw new ApiError('not_found', 'Eintrag nicht gefunden.');
        s.blocked = s.blocked.filter((x) => x.id !== id);
      }
      db.persist();
      return status();
    },
    async restore(id) {
      await gate(null, 'write');
      const s = state();
      const item = SAMPLES.find((x) => x.id === id);
      if (!item) throw new ApiError('not_found', 'Eintrag nicht gefunden.');
      if (!s.restored.includes(id)) {
        s.restored.push(id);
        (s.allowed[user().id] ??= []).push(sender(item.fromAddress));
      }
      db.persist();
      return status();
    },
  };
}
