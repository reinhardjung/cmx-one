/** Digitale Visitenkarte (Regel 116) in der Frontend Edition: gleiche Vorgaben und Prüfungen wie im Server, ohne öffentliche Seite. */
import { ApiError, businessCardIssues, cardDefaults, newBusinessCard, type AuditEntry, type BusinessCard, type CmxApi, type SessionUser, type UserSummary } from '@cmx/contracts';
import type { MockDb } from './db';

interface Deps {
  db: MockDb;
  gate: (perm: null, kind: 'read' | 'write') => Promise<void>;
  user: () => SessionUser;
  audit: (entity: string, entityId: string, action: AuditEntry['action'], summary: string) => void;
  users: readonly UserSummary[];
}
const BASE = 'https://karte.example.ch/';

export function mockBusinessCard({ db, gate, user, audit, users }: Deps): CmxApi['businessCard'] {
  const team = () => (db.state.teamCards ??= users.filter((u) => u.id !== user().id).slice(0, 1).map((u) => ({ userId: u.id, name: u.displayName, url: `${BASE}k7mq2xw9rtbn` })));
  const out = (): BusinessCard => {
    const contacts = db.state.collections.contacts.filter((c) => !c.deletedAt);
    const self = contacts.find((c) => c.isMe) ?? null;
    const own = contacts.find((c) => c.isOwnCompany) ?? null;
    const defaults = cardDefaults(user(), self, own);
    const saved = db.state.businessCard;
    return { ...(saved ?? { ...newBusinessCard(defaults), saved: false, baseUrl: BASE, version: 0 }), defaults, contactPhotoFileId: self?.photoFileId ?? null, logoFileId: own?.logoFileId ?? own?.photoFileId ?? null };
  };
  const admin = () => {
    if (user().role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
  };
  return {
    async get() {
      await gate(null, 'read');
      return structuredClone(out());
    },
    async save(input, version) {
      await gate(null, 'write');
      const issues = businessCardIssues(input);
      if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
      if (team().some((t) => t.url === BASE + input.slug)) throw new ApiError('validation', 'Diese Adresse ist schon vergeben.', [{ field: 'slug', message: 'Diese Adresse ist schon vergeben.' }]);
      return db.transaction(() => {
        const old = db.state.businessCard;
        if ((old?.version ?? 0) !== version) throw new ApiError('conflict', 'Die Visitenkarte wurde inzwischen geändert. Bitte neu laden.');
        const { enabled, slug, values, hidden, links, color, center, photo } = structuredClone(input);
        db.state.businessCard = { enabled, slug, values, hidden, links, color, center, photo, saved: true, baseUrl: BASE, version: version + 1 };
        audit('business_card', user().id, old ? 'update' : 'create', `Visitenkarte ${old ? 'geändert' : 'angelegt'}`);
        return structuredClone(out());
      });
    },
    async team() {
      await gate(null, 'read');
      admin();
      return structuredClone(team());
    },
    async disable(userId) {
      await gate(null, 'write');
      admin();
      db.transaction(() => {
        const t = team().find((x) => x.userId === userId);
        if (!t) throw new ApiError('not_found', 'Visitenkarte nicht gefunden.');
        db.state.teamCards = team().filter((x) => x.userId !== userId);
        audit('business_card', userId, 'update', `Visitenkarte von ${t.name} durch die Administration ausgeschaltet`);
      });
    },
  };
}
