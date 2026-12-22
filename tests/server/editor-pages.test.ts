import { sid } from '@cmx/fixtures';
import { describe, expect, it } from 'vitest';
import { loginAs, setupOidc } from './oidc-helpers';

/** Regel 110: Kontakt und Zuständige an Snippets und Transaktionen sind reine Zuordnungen. */
describe('Snippets und Transaktionen: Kontakt und Zuständige', () => {
  it('speichern, leeren und unbekannte Bezüge abweisen', async () => {
    const { srv, idp } = await setupOidc();
    const ada = await loginAs(srv, idp, 'ada', 'cmx_member', 'Ada');
    const chef = await loginAs(srv, idp, 'chef', 'cmx_admin', 'Chef');

    const data = { name: 'Uptime', scope: 'general' as const, targetId: null, content: 'uptime' };
    const s = await chef.api.snippets.save({ data });
    expect(s).toMatchObject({ contactId: null, responsibleUserId: null });
    const s2 = await chef.api.snippets.save({ id: s.id, expectedVersion: s.version, data: { ...data, contactId: sid(3, 1), responsibleUserId: ada.id } });
    expect(s2).toMatchObject({ contactId: sid(3, 1), responsibleUserId: ada.id });
    await expect(chef.api.snippets.save({ id: s.id, expectedVersion: s2.version, data: { ...data, contactId: sid(3, 999) } })).rejects.toMatchObject({ code: 'conflict' });

    const tx = { bankAccountId: null, bookingDate: '2026-12-01', amount: 100, currency: 'CHF', counterparty: 'Muster', reference: '', receiptId: null, allocations: [], externalRef: '', camtImportId: null, reversalOfId: null };
    const t = await chef.api.transactions.save({ data: tx });
    expect(t).toMatchObject({ contactId: null, responsibleUserId: null });
    const t2 = await chef.api.transactions.save({ id: t.id, expectedVersion: t.version, data: { ...tx, contactId: sid(3, 1), responsibleUserId: ada.id } });
    expect(t2).toMatchObject({ contactId: sid(3, 1), responsibleUserId: ada.id, amount: 100 });
    const t3 = await chef.api.transactions.save({ id: t.id, expectedVersion: t2.version, data: { ...tx, contactId: null, responsibleUserId: null } });
    expect(t3).toMatchObject({ contactId: null, responsibleUserId: null });
  });
});
