/** Visitenkarte am eigenen Kontakt (Regel 116) in der Frontend Edition: gleiche Angaben und Prüfungen wie im Server, ohne öffentliche Seite. */
import { ApiError, businessCardIssues, cardData, cardMailIssues, cardNameBase, newBusinessCard, type AuditEntry, type BusinessCard, type CmxApi, type SessionUser } from '@cmx/contracts';
import type { MockDb } from './db';

interface Deps {
  db: MockDb;
  gate: (perm: 'contacts.read', kind: 'read' | 'write') => Promise<void>;
  user: () => SessionUser;
  requireMail: () => void;
  audit: (entity: string, entityId: string, action: AuditEntry['action'], summary: string) => void;
}

export function mockBusinessCard({ db, gate, user, requireMail, audit }: Deps): CmxApi['businessCard'] {
  const card = (contactId: string): BusinessCard | null => {
    const contacts = db.state.collections.contacts.filter((c) => !c.deletedAt);
    const self = contacts.find((c) => c.id === contactId && c.isMe);
    if (!self) return null;
    const firm = contacts.find((c) => c.id === self.organizationId) ?? contacts.find((c) => c.isOwnCompany) ?? null;
    const logoFileId = firm?.logoFileId ?? firm?.photoFileId ?? null;
    const data = cardData(user(), self, firm, { photo: !!self.photoFileId, logo: !!logoFileId });
    const row = db.state.businessCard;
    const saved = row?.contactId === contactId;
    const { enabled, slug, shown, color, center } = row && saved ? row : newBusinessCard(data, row?.slug);
    return { enabled, slug, shown, color, center, saved, data, baseUrl: 'https://karte.example.ch/', url: `https://one.example.ch/user/${cardNameBase(self)}`, photoFileId: self.photoFileId, logoFileId, photoCurrent: !row || row.photoFileId === self.photoFileId, version: row?.version ?? 0 };
  };
  return {
    async get(contactId) {
      await gate('contacts.read', 'read');
      return structuredClone(card(contactId));
    },
    async save(contactId, input, version) {
      await gate('contacts.read', 'write');
      const issues = businessCardIssues(input);
      if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
      return db.transaction(() => {
        const old = card(contactId);
        if (!old) throw new ApiError('forbidden', 'Die Visitenkarte gehört einer anderen Person.');
        if (old.version !== version) throw new ApiError('conflict', 'Die Visitenkarte wurde inzwischen geändert. Bitte neu laden.');
        db.state.businessCard = { ...structuredClone(input), contactId, photoFileId: input.photo ? old.photoFileId : null, version: version + 1 };
        audit('contact', contactId, 'update', 'Visitenkarte geändert');
        return structuredClone(card(contactId)!);
      });
    },
    async send(contactId, to) {
      await gate('contacts.read', 'write');
      const issues = cardMailIssues(to);
      if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
      if (!card(contactId)?.enabled) throw new ApiError('validation', 'Die Visitenkarte ist nicht öffentlich.');
      requireMail();
      audit('contact', contactId, 'export', `Visitenkarte per E-Mail an ${to}`);
    },
  };
}
