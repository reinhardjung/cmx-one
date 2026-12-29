/**
 * Vertragstests (Phase 4): identische Fälle gegen Mock-Adapter und HTTP-Adapter + Backend + PostgreSQL.
 * Grundlage sind die synthetischen Daten aus @cmx/fixtures.
 */
import { newArticleVariant, partInUse, type Article, type ArticlePart, type ArticleVariant, type Receipt, type ReceiptPart, type ReceiptPosition, type Note, type RecordMeta, type ResourceService, allocationSummary, ApiError, createE2EVault, decryptE2EBytes, decryptE2EText, E2EPassphraseError, encryptE2EBytes, encryptE2EText, PdfDocument, pdfSignatureParts, rewrapE2EVault, unlockE2EVault, receiptTotals, recordsToTables, transactionState, type PaymentTransaction, type PaymentTransactionInput, tablesToRecords, toCsv, type CmxApi, type Role } from '@cmx/contracts';
import { ORG, sid } from '@cmx/fixtures';
import { camt053 } from '@cmx/fixtures/camt';
import { beforeEach, describe, expect, it } from 'vitest';

export interface Harness {
  api: CmxApi;
  setRole(role: Role): Promise<void>;
  signOut(): Promise<void>;
}

export const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return (e as ApiError).code;
  }
};

export function contractSuite(make: () => Promise<Harness>) {
  let harness: Harness;
  const h = () => harness;
  let api: CmxApi;
  beforeEach(async () => {
    harness = await make();
    api = harness.api;
  });

  describe('Belege verschicken (Regel 151)', () => {
    it('Vorlage je Belegtyp und Signatur: einzeln änderbar, Signatur bereinigt', async () => {
      const before = (await api.settings.get()).receiptMail;
      expect(before.types.invoice.subject).toBe('{Belegart} {Nummer} {Betreff}');
      const s = await api.settings.update({ receiptMail: { signature: '<b>Gruss</b><script>x</script>', types: { quote: { subject: 'Offerte', body: 'Hallo' } } } } as never);
      expect(s.receiptMail.signature).toBe('<b>Gruss</b>');
      expect(s.receiptMail.types.quote).toEqual({ subject: 'Offerte', body: 'Hallo' });
      expect(s.receiptMail.types.invoice).toEqual(before.types.invoice);
    });
    it('Rechnung über 0 ist sofort bezahlt, mit Betrag wieder offen', async () => {
      const r = await api.receipts.get(sid(5, 2));
      const save = (x: Receipt, unitPrice: number) =>
        api.receipts.save({ id: x.id, expectedVersion: x.version, data: { ...x, type: 'invoice', area: 'sales', origin: 'created', status: 'draft', paymentStatus: 'open', paidOn: null, partialPayments: [], manualAmount: null, positions: [{ ...r.positions.find((p) => p.kind === 'article')!, quantity: 1, unitPrice, discountPercent: null, discountAmount: null }] } as never });
      const free = await save(r, 0);
      expect(free).toMatchObject({ paymentStatus: 'paid', paidOn: free.receiptDate });
      expect(await save(free, 10)).toMatchObject({ paymentStatus: 'open', paidOn: null });
    });
    it('Link zur Rechnung erst nach dem Versand', async () => {
      expect(await api.deliveries.online(sid(5, 2))).toBeNull();
      const r = await api.receipts.get(sid(5, 2));
      await api.receipts.save({ id: r.id, expectedVersion: r.version, data: { ...r, type: 'invoice', area: 'sales', origin: 'created', status: 'sent' } as never });
      expect(await api.deliveries.online(r.id)).toMatchObject({ url: expect.stringMatching(/\/beleg\/[0-9a-f-]{36}$/), views: [] });
    });
    it('Link auch bei Offerten, bei Auftragsbestätigung und Lieferschein nicht', async () => {
      const save = async (type: Receipt['type'], status: Receipt['status']) => {
        const r = await api.receipts.get(sid(5, 1));
        await api.receipts.save({ id: r.id, expectedVersion: r.version, data: { ...r, type, area: 'sales', origin: 'created', status } as never });
        return api.deliveries.online(r.id);
      };
      expect(await save('quote', 'draft')).toBeNull();
      expect(await save('quote', 'sent')).toMatchObject({ url: expect.stringMatching(/\/beleg\/[0-9a-f-]{36}$/), views: [] });
      expect(await save('quote', 'cancelled')).toBeNull();
      expect(await save('order_confirmation', 'sent')).toBeNull();
      expect(await save('delivery_note', 'sent')).toBeNull();
    });
  });

  describe('Beleg als anderen Typ duplizieren (Regel 165)', () => {
    const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Zurich' }).format(new Date());
    const edit = async (id: string, patch: Partial<Receipt>) => {
      const r = await api.receipts.get(id);
      return api.receipts.save({ id, expectedVersion: r.version, data: { ...r, ...patch } as never });
    };

    it('Offerte → Rechnung: Entwurf von heute mit eigener Nummer, Original unverändert, Link in beiden', async () => {
      const src = await edit(sid(5, 1), { status: 'accepted', receiptDate: '2026-11-02', dueDate: '2026-11-12', validUntil: '2026-11-30', partialPayments: [{ id: crypto.randomUUID(), date: '2026-11-05', amount: 100, note: '' }], paymentStatus: 'partial', filingYear: 2025 });
      const [r, ...more] = await api.receipts.duplicateAs(src.id, ['invoice']);
      expect(more).toEqual([]);
      const due = new Date(`${today()}T12:00:00Z`);
      due.setUTCDate(due.getUTCDate() + 10);
      expect(r).toMatchObject({ type: 'invoice', status: 'draft', receiptDate: today(), dueDate: due.toISOString().slice(0, 10), validUntil: null, paymentStatus: 'not_recorded', paidOn: null, partialPayments: [], filingYear: null, subject: src.subject, contactId: src.contactId, createdFrom: { id: src.id, type: 'quote', number: src.number } });
      expect(r!.number).toMatch(/^RE-/);
      expect(r!.positions.map((p) => [p.kind, p.title, p.quantity, p.unitPrice])).toEqual(src.positions.map((p) => [p.kind, p.title, p.quantity, p.unitPrice]));
      expect(r!.positions[0]!.id).not.toBe(src.positions[0]!.id);
      const after = await api.receipts.get(src.id);
      expect(after).toMatchObject({ version: src.version, type: 'quote', status: 'accepted', receiptDate: '2026-11-02', number: src.number, partialPayments: src.partialPayments, copies: [{ id: r!.id, type: 'invoice', number: r!.number }] });
      expect(after.createdFrom).toBeUndefined();
      // gelöschte Kopie: kein Link mehr
      await api.receipts.remove(r!.id);
      expect((await api.receipts.get(src.id)).copies).toBeUndefined();
    });

    it('Rechnung und Lieferschein auf einmal; eigener oder nicht angebotener Typ wird abgelehnt', async () => {
      const both = await api.receipts.duplicateAs(sid(5, 1), ['invoice', 'delivery_note']);
      expect(both.map((r) => [r.type, r.number.slice(0, 3), r.createdFrom?.id])).toEqual([['invoice', 'RE-', sid(5, 1)], ['delivery_note', 'LS-', sid(5, 1)]]);
      expect((await api.receipts.get(sid(5, 1))).copies?.map((c) => c.type).sort()).toEqual(['delivery_note', 'invoice']);
      const n = (await api.receipts.list({ page: 1, pageSize: 1 })).total;
      for (const types of [['quote'], ['credit_note'], ['receipt'], [], ['invoice', 'invoice']]) expect(await code(api.receipts.duplicateAs(sid(5, 1), types as never)), types.join()).toBe('validation');
      expect((await api.receipts.list({ page: 1, pageSize: 1 })).total).toBe(n);
      await h().setRole('readonly');
      expect(await code(api.receipts.duplicateAs(sid(5, 1), ['invoice']))).toBe('forbidden');
    });

    it('Lieferschein nimmt die Lieferadresse, die Rechnung daraus wieder die Rechnungsadresse (Regel 141)', async () => {
      const src = await api.receipts.get(sid(5, 1));
      const { id, version, ...c } = await api.contacts.get(src.contactId!);
      const delivery = crypto.randomUUID();
      const billing = c.addresses.find((a) => a.id === src.billingAddressId)!;
      await api.contacts.save({ id, expectedVersion: version, data: { ...c, addresses: [...c.addresses.map((a) => ({ ...a, isDelivery: false })), { ...billing, id: delivery, kind: 'delivery', street: 'Lagerweg', houseNumber: '9', isDelivery: false }] } as never });
      const [note] = await api.receipts.duplicateAs(src.id, ['delivery_note']);
      expect(note!.billingAddressId).toBe(delivery);
      expect(note!.postalAddress).toContain('Lagerweg 9');
      const [bill] = await api.receipts.duplicateAs(note!.id, ['invoice']);
      expect(bill!.billingAddressId).toBe(src.billingAddressId);
      expect(bill!.postalAddress).not.toContain('Lagerweg');
    });

    it('Kette: von jedem Beleg führt ein Verweis zu allen zugehörigen, auch über einen gelöschten hinweg', async () => {
      const quote = sid(5, 1);
      const [ab] = await api.receipts.duplicateAs(quote, ['order_confirmation']);
      const [re, ls] = await api.receipts.duplicateAs(ab!.id, ['invoice', 'delivery_note']);
      const all = [quote, ab!.id, re!.id, ls!.id];
      const links = async (id: string) => {
        const r = await api.receipts.get(id);
        return { from: r.createdFrom?.id, copies: r.copies?.map((x) => x.id).sort(), related: r.related?.map((x) => x.id) };
      };
      expect(await links(quote)).toEqual({ from: undefined, copies: [ab!.id], related: expect.arrayContaining([re!.id, ls!.id]) });
      expect(await links(ab!.id)).toEqual({ from: quote, copies: [re!.id, ls!.id].sort(), related: undefined });
      expect(await links(re!.id)).toEqual({ from: ab!.id, copies: undefined, related: expect.arrayContaining([quote, ls!.id]) });
      for (const id of all) {
        const l = await links(id);
        expect([id, l.from, ...(l.copies ?? []), ...(l.related ?? [])].filter(Boolean).sort()).toEqual([...all].sort());
      }
      await api.receipts.remove(ab!.id);
      expect(await links(re!.id)).toEqual({ from: undefined, copies: undefined, related: expect.arrayContaining([quote, ls!.id]) });
      expect((await links(quote)).related).toHaveLength(2);
    });

    it('Betreff = alte Nummer wird zur neuen; reines Duplizieren bleibt ohne Link', async () => {
      const src = await edit(sid(5, 1), { subject: '' });
      const [r] = await api.receipts.duplicateAs(src.id, ['order_confirmation']);
      expect(r!.number).toMatch(/^AB-/);
      expect(r!.subject).toBe(r!.number);
      const copy = await api.receipts.duplicate(r!.id);
      expect(copy.createdFrom).toBeUndefined();
      expect((await api.receipts.get(r!.id)).copies).toBeUndefined();
    });

    it('Leistungen der Offerte sind mit der Rechnung verrechnet, aber nie zweimal (Regel 109)', async () => {
      const x = await api.workItems.save({ data: { date: '2026-11-20', articleId: null, variantId: null, title: 'Netzteil', quantity: 2, unitId: null, unitPrice: 45.5, note: '', taskId: null, ticketId: null, projectId: sid(6, 4) } });
      const { position } = (await api.services.open({ projectId: sid(6, 4) })).services.find((s) => s.key === `item:${x.id}`)!;
      const offer = await edit(sid(5, 1), { positions: [{ ...position, id: crypto.randomUUID() }] });
      const [confirmed] = await api.receipts.duplicateAs(offer.id, ['order_confirmation']);
      expect((await api.workItems.get(x.id)).receiptId).toBeNull();
      const [first] = await api.receipts.duplicateAs(confirmed!.id, ['invoice', 'delivery_note']);
      expect((await api.workItems.get(x.id)).receiptId).toBe(first!.id);
      const [second] = await api.receipts.duplicateAs(offer.id, ['invoice']);
      expect(second!.positions[0]).toMatchObject({ title: 'Netzteil', quantity: 2, unitPrice: 45.5 });
      expect(second!.positions[0]!.workItemId ?? null).toBeNull();
      expect((await api.workItems.get(x.id)).receiptId).toBe(first!.id);
      const [offer2] = await api.receipts.duplicateAs(first!.id, ['quote']);
      expect(offer2!.positions[0]!.workItemId ?? null).toBeNull();
    });
  });

  describe('R13 Nachschlagewerte beim Speichern', () => {
    it('legt neuen Wert atomar an und ersetzt die temporäre ID', async () => {
      const c = await api.contacts.get(sid(3, 1));
      const { id, version, ...rest } = c;
      const saved = await api.contacts.save({ id, expectedVersion: version, data: { ...rest, categoryIds: ['tmp:x1'] } as never, pendingLookups: [{ tempId: 'tmp:x1', type: 'contact.category', label: 'Neukunde' }] });
      const lv = (await api.lookups.list('contact.category')).find((l) => l.label === 'Neukunde');
      expect(lv).toBeTruthy();
      expect(saved.categoryIds).toEqual([lv!.id]);
    });
    it('verwendet gleichwertigen bestehenden Wert statt Duplikat', async () => {
      const before = (await api.lookups.list('contact.category')).length;
      const c = await api.contacts.get(sid(3, 1));
      const { id, version, ...rest } = c;
      const saved = await api.contacts.save({ id, expectedVersion: version, data: { ...rest, categoryIds: ['tmp:y'] } as never, pendingLookups: [{ tempId: 'tmp:y', type: 'contact.category', label: '  kunde ' }] });
      expect((await api.lookups.list('contact.category')).length).toBe(before);
      expect(saved.categoryIds).toHaveLength(1);
    });
    it('legt bei Validierungsfehler nichts an (Rollback)', async () => {
      const before = (await api.lookups.all()).length;
      const c = await api.contacts.get(sid(3, 1));
      const { id, version, ...rest } = c;
      const r = await code(api.contacts.save({ id, expectedVersion: version, data: { ...rest, firstName: '', lastName: '', displayName: '', categoryIds: ['tmp:z'] } as never, pendingLookups: [{ tempId: 'tmp:z', type: 'contact.category', label: 'Nie' }] }));
      expect(r).toBe('validation');
      expect((await api.lookups.all()).length).toBe(before);
    });
    it('deaktivierter Wert wird wieder aktiviert statt doppelt angelegt (sofort und vorgemerkt)', async () => {
      const v = await api.lookups.create('article.color', 'Türkis');
      await api.lookups.update(v.id, { active: false });
      const before = (await api.lookups.all()).length;
      expect(await api.lookups.create('article.color', '  türkis ')).toMatchObject({ id: v.id, label: 'Türkis', active: true });
      expect(await code(api.lookups.create('article.color', 'TÜRKIS'))).toBe('duplicate');
      const cat = (await api.lookups.list('contact.category'))[0]!;
      await api.lookups.update(cat.id, { active: false });
      const { id, version, ...rest } = await api.contacts.get(sid(3, 1));
      const saved = await api.contacts.save({ id, expectedVersion: version, data: { ...rest, categoryIds: ['tmp:r'] } as never, pendingLookups: [{ tempId: 'tmp:r', type: 'contact.category', label: cat.label.toUpperCase() }] });
      expect(saved.categoryIds).toEqual([cat.id]);
      expect((await api.lookups.list('contact.category')).some((l) => l.id === cat.id)).toBe(true);
      expect((await api.lookups.all()).length).toBe(before);
    });
    it('nicht verwendete Vormerkungen werden nicht angelegt', async () => {
      const before = (await api.lookups.all()).length;
      const c = await api.contacts.get(sid(3, 1));
      const { id, version, ...rest } = c;
      await api.contacts.save({ id, expectedVersion: version, data: rest as never, pendingLookups: [{ tempId: 'tmp:unused', type: 'contact.category', label: 'Verworfen' }] });
      expect((await api.lookups.all()).length).toBe(before);
    });
    it('ohne Recht kein Anlegen', async () => {
      await h().setRole('readonly');
      expect(await code(api.lookups.create('contact.category', 'X'))).toBe('forbidden');
    });
    it('feste Typen sind nicht erweiterbar', async () => {
      const c = await api.contacts.get(sid(3, 1));
      const { id, version, ...rest } = c;
      expect(await code(api.contacts.save({ id, expectedVersion: version, data: { ...rest, levelId: 'tmp:r' } as never, pendingLookups: [{ tempId: 'tmp:r', type: 'role.system', label: 'Root' }] }))).toBe('validation');
    });
  });

  describe('Konkurrenz, Rechte, Papierkorb', () => {
    it('veraltete Version → Konflikt', async () => {
      const c = await api.contacts.get(sid(3, 1));
      const { id, version, ...rest } = c;
      await api.contacts.save({ id, expectedVersion: version, data: rest as never });
      expect(await code(api.contacts.save({ id, expectedVersion: version, data: rest as never }))).toBe('conflict');
    });
    it('Leser darf nicht schreiben, Abgemeldet darf nichts', async () => {
      await h().setRole('readonly');
      const c = await api.contacts.get(sid(3, 1));
      const { id, version, ...rest } = c;
      expect(await code(api.contacts.save({ id, expectedVersion: version, data: rest as never }))).toBe('forbidden');
      await h().signOut();
      expect(await code(api.contacts.list({ page: 1, pageSize: 10 }))).toBe('unauthenticated');
    });
    it('Löschen → Papierkorb → Wiederherstellen', async () => {
      await api.contacts.remove(sid(3, 2));
      expect((await api.contacts.list({ page: 1, pageSize: 100 })).items.some((c) => c.id === sid(3, 2))).toBe(false);
      expect((await api.trash.list()).some((t) => t.id === sid(3, 2))).toBe(true);
      await api.trash.restore('contact', sid(3, 2));
      expect((await api.contacts.list({ page: 1, pageSize: 100 })).items.some((c) => c.id === sid(3, 2))).toBe(true);
    });
    it('G34 Export: markierte, gefilterte oder alle – gleiches Verhalten in Mock und Server', async () => {
      const marked = await api.portability.exportCsv('contacts', { ids: [sid(3, 2), sid(3, 3)] });
      expect(marked.count).toBe(2);
      const persons = await api.portability.exportCsv('contacts', { query: { filters: { kind: 'person' } } });
      expect(persons.count).toBe(6);
      const all = await api.portability.exportCsv('contacts');
      expect(all.count).toBeGreaterThan(persons.count);
    });
    it('G39 Standardbank: höchstens eine, neue Standardbank löst die bisherige ab, inaktiv nicht erlaubt', async () => {
      const qr = await api.bankAccounts.get(sid(8, 2));
      const { id, version, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, ...data } = qr;
      await api.bankAccounts.save({ id, expectedVersion: version, data: { ...data, isDefault: true } });
      const all = (await api.bankAccounts.list({ page: 1, pageSize: 50 })).items;
      expect(all.filter((b) => b.isDefault).map((b) => b.id)).toEqual([sid(8, 2)]);
      const now = await api.bankAccounts.get(sid(8, 2));
      expect(await code(api.bankAccounts.save({ id, expectedVersion: now.version, data: { ...data, isDefault: true, active: false } }))).toBe('validation');
    });
    it('G03 QR-Standard: manuelle Wahl wird gegen Bankverbindung, Währung und SEPA-Fähigkeit geprüft', async () => {
      const r = await api.receipts.get(sid(5, 2)); // Bank sid(8,1): CH-IBAN, SEPA-fähig
      const { id, version, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, ...data } = r;
      expect(r.qrStandard).toBe('auto');
      // CHF + EPC → abgewiesen (EPC nur EUR)
      expect(await code(api.receipts.save({ id, expectedVersion: version, data: { ...data, qrStandard: 'epc' } }))).toBe('validation');
      // EUR + EPC auf SEPA-fähiger CH-IBAN → erlaubt
      const saved = await api.receipts.save({ id, expectedVersion: version, data: { ...data, currency: 'EUR', qrStandard: 'epc' } });
      expect(saved.qrStandard).toBe('epc');
      // QR-IBAN (nicht SEPA) + EPC → abgewiesen; ohne QR immer möglich
      expect(await code(api.receipts.save({ id, expectedVersion: saved.version, data: { ...data, currency: 'EUR', bankAccountId: sid(8, 2), qrStandard: 'epc' } }))).toBe('validation');
      const none = await api.receipts.save({ id, expectedVersion: saved.version, data: { ...data, currency: 'EUR', bankAccountId: sid(8, 2), qrStandard: 'none' } });
      expect(none.qrStandard).toBe('none');
      await api.receipts.save({ id, expectedVersion: none.version, data });
    });
    it('Länder je Fachbereich (Altversion): Auswahl pflegen, Währungen folgen, historische Werte bleiben gültig', async () => {
      const s0 = await api.settings.get();
      expect(s0.moduleCountries.receipts).toEqual(expect.arrayContaining(['CH', 'DE', 'US', 'GB']));
      expect(await code(api.settings.update({ moduleCountries: { ...s0.moduleCountries, receipts: [] } }))).toBe('validation');
      expect(await code(api.settings.update({ moduleCountries: { ...s0.moduleCountries, receipts: ['CH', 'XX'] } }))).toBe('validation');
      expect(await code(api.settings.update({ moduleCountries: { ...s0.moduleCountries, receipts: ['CH', 'CH'] } }))).toBe('validation');
      const r = await api.receipts.get(sid(5, 2));
      const { id, version, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, ...data } = r;
      // JPY gehört zu keinem gewählten Land → abgewiesen; nach Aufnahme von Japan erlaubt
      expect(await code(api.receipts.save({ id, expectedVersion: version, data: { ...data, currency: 'JPY' } }))).toBe('validation');
      const s1 = await api.settings.update({ moduleCountries: { ...s0.moduleCountries, receipts: [...s0.moduleCountries.receipts, 'JP'] } });
      expect(s1.moduleCountries.receipts).toContain('JP');
      expect(s1.moduleCountries.articles).toEqual(s0.moduleCountries.articles); // andere Fachbereiche unberührt
      const jp = await api.receipts.save({ id, expectedVersion: version, data: { ...data, currency: 'JPY' } });
      expect(jp.currency).toBe('JPY');
      // Japan wieder entfernen: der bestehende Beleg bleibt unverändert speicherbar (historischer Wert)
      await api.settings.update({ moduleCountries: s0.moduleCountries });
      const again = await api.receipts.save({ id, expectedVersion: jp.version, data: { ...data, currency: 'JPY', subject: data.subject + ' ' } });
      expect(again.currency).toBe('JPY');
      await api.receipts.save({ id, expectedVersion: again.version, data });
      // Kontaktadresse mit Land ausserhalb der Auswahl → abgewiesen
      const c = (await api.contacts.list({ page: 1, pageSize: 50 })).items.find((x) => x.addresses.length)!;
      const { id: cid, version: cv, createdAt: _c2, updatedAt: _u2, createdBy: _cb2, updatedBy: _ub2, deletedAt: _d2, archived: _a2, ...cdata } = c;
      const res = await code(api.contacts.save({ id: cid, expectedVersion: cv, data: { ...cdata, addresses: cdata.addresses.map((a, i) => (i === 0 ? { ...a, countryCode: 'JP' } : a)) } as never }));
      expect(res).toBe('validation');
      // Standardwährung je Fachbereich muss zur Länderauswahl passen
      expect(await code(api.settings.update({ moduleCurrencies: { articles: 'JPY', receipts: 'CHF' } }))).toBe('validation');
      const cur = await api.settings.update({ moduleCurrencies: { articles: 'EUR', receipts: 'CHF' } });
      expect(cur.moduleCurrencies).toEqual({ articles: 'EUR', receipts: 'CHF' });
      await api.settings.update({ moduleCurrencies: { articles: 'CHF', receipts: 'CHF' } });
    });
    it('Land der Installation (Regel 140): Währung, Zeitzone und erste Stelle folgen, bestehende Belege bleiben', async () => {
      const s0 = await api.settings.get();
      expect([s0.defaultCountry, s0.timeZone, s0.defaultCurrency]).toEqual(['CH', 'Europe/Zurich', 'CHF']);
      expect(await code(api.settings.update({ defaultCountry: 'XX' }))).toBe('validation');
      const before = await api.receipts.get(sid(5, 2));
      try {
        const s1 = await api.settings.update({ defaultCountry: 'EE' });
        expect([s1.defaultCountry, s1.timeZone, s1.defaultCurrency]).toEqual(['EE', 'Europe/Tallinn', 'EUR']);
        expect(s1.moduleCurrencies).toEqual({ articles: 'EUR', receipts: 'EUR' });
        expect(Object.values(s1.moduleCountries).map((x) => x[0])).toEqual(['EE', 'EE', 'EE']);
        expect([...s1.moduleCountries.receipts].sort()).toEqual([...s0.moduleCountries.receipts].sort());
        expect((await api.settings.get()).defaultCountry).toBe('EE');
        expect(await api.receipts.get(sid(5, 2))).toEqual(before);
        // Listen mit „heute“ in der neuen Zeitzone laufen weiter
        await api.agreements.list({ page: 1, pageSize: 10, sort: { field: 'state', direction: 'asc' } });
        // eigene Vorgabe je Bereich bleibt möglich und übersteht erneutes Speichern desselben Landes
        await api.settings.update({ moduleCurrencies: { articles: 'CHF', receipts: 'EUR' } });
        expect((await api.settings.update({ defaultCountry: 'EE' })).moduleCurrencies.articles).toBe('CHF');
      } finally {
        await api.settings.update({ defaultCountry: 'CH' });
      }
      const s2 = await api.settings.get();
      expect([s2.defaultCountry, s2.timeZone, s2.moduleCurrencies.receipts]).toEqual(['CH', 'Europe/Zurich', 'CHF']);
    });
    it('G40 Druckvorlage: Standardtexte des Originals, Briefprofil/Fusstext je Belegart speicherbar, ungültige Werte abgewiesen', async () => {
      const s0 = await api.settings.get();
      expect(s0.receiptPrint.types.invoice).toEqual({ profile: 'dl_left', footer: '**Vielen Dank für den Auftrag und das Vertrauen in meine Dienstleistungen**' });
      expect(s0.receiptPrint.types.order_confirmation.footer).toBe('');
      const s1 = await api.settings.update({ receiptPrint: { ...s0.receiptPrint, terms: 'AGB unter example.invalid', types: { ...s0.receiptPrint.types, quote: { profile: 'c5_right', footer: 'Danke für Ihre Anfrage' } } } });
      expect(s1.receiptPrint.types.quote).toEqual({ profile: 'c5_right', footer: 'Danke für Ihre Anfrage' });
      expect(s1.receiptPrint.terms).toBe('AGB unter example.invalid');
      expect((await api.settings.get()).receiptPrint.types.invoice.profile).toBe('dl_left');
      expect(await code(api.settings.update({ receiptPrint: { ...s0.receiptPrint, types: { ...s0.receiptPrint.types, quote: { profile: 'a4_top' as never, footer: '' } } } }))).toBe('validation');
      // 3.6 Payrexx: Instanz normalisiert (Name oder https://<name>.payrexx.com), Terminal-ID begrenzt
      expect(s0.receiptPrint).toMatchObject({ payrexxInstance: '', payrexxTerminalId: '' });
      const s2 = await api.settings.update({ receiptPrint: { ...s0.receiptPrint, payrexxInstance: 'https://Meine-Firma.payrexx.com/', payrexxTerminalId: ' 4711 ' } });
      expect(s2.receiptPrint).toMatchObject({ payrexxInstance: 'meine-firma', payrexxTerminalId: '4711' });
      expect((await api.settings.get()).receiptPrint.payrexxInstance).toBe('meine-firma');
      for (const bad of ['http://firma.payrexx.com', 'https://firma.example.com', 'firma payrexx']) expect(await code(api.settings.update({ receiptPrint: { ...s0.receiptPrint, payrexxInstance: bad } }))).toBe('validation');
      expect(await code(api.settings.update({ receiptPrint: { ...s0.receiptPrint, payrexxTerminalId: 'x'.repeat(256) } }))).toBe('validation');
      await api.settings.update({ receiptPrint: s0.receiptPrint });
    });
    it('G37 Datensicherung: Export → Tabellen → Import stellt geänderte, gelöschte und fehlende Datensätze exakt wieder her', async () => {
      const strip = (r: Record<string, unknown>) => {
        const { version: _v, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, isMe: _m, ...rest } = r;
        return rest;
      };
      for (const res of ['contacts', 'receipts'] as const) {
        const svc = api[res] as unknown as { list: (q: object) => Promise<{ items: Record<string, unknown>[] }>; get: (id: string) => Promise<Record<string, unknown>>; save: (c: object) => Promise<unknown>; remove: (id: string) => Promise<void> };
        const before = (await svc.list({ page: 1, pageSize: 500, includeArchived: true })).items;
        const tables = recordsToTables(res, JSON.parse(JSON.stringify(before)));
        const files = new Map(tables.map((t) => [t.name, toCsv(t.header, t.rows)]));
        const back = tablesToRecords(res, (n) => files.get(n) ?? null);
        // Nach dem Export: einen ändern, einen löschen (Papierkorb)
        const [a, b] = before.filter((x) => !x.isOwnCompany && !x.archived);
        const cur = await svc.get(a!.id as string);
        const { id, version, ...rest } = cur;
        const { createdAt: _c2, updatedAt: _u2, createdBy: _cb2, updatedBy: _ub2, deletedAt: _d2, ...editable } = rest as Record<string, unknown>;
        await svc.save({ id, expectedVersion: version, data: { ...editable, ...(res === 'contacts' ? { companyName: 'GEÄNDERT', displayName: 'GEÄNDERT' } : { subject: 'GEÄNDERT' }) } });
        await svc.remove(b!.id as string);
        const existing = await api.portability.existing(res, back.map((x) => String(x.id)));
        expect(existing.length).toBe(before.length);
        expect(existing.find((x) => x.id === b!.id)?.deleted).toBe(true);
        expect(await api.portability.importRecords(res, back, 'skip')).toMatchObject({ created: 0, updated: 0, skipped: before.length, errors: [] });
        const r = await api.portability.importRecords(res, back, 'overwrite');
        expect(r).toMatchObject({ created: 0, updated: before.length, errors: [] });
        const after = (await svc.list({ page: 1, pageSize: 500, includeArchived: true })).items;
        const norm = (xs: Record<string, unknown>[]) => xs.map(strip).sort((x, y) => String(x.id).localeCompare(String(y.id)));
        expect(norm(after)).toEqual(norm(before));
      }
    });
    it('Filter, Sortierung, Pagination', async () => {
      const r = await api.contacts.list({ page: 1, pageSize: 2, filters: { kind: 'person' }, sort: { field: 'name', direction: 'desc' } });
      expect(r.total).toBe(6);
      expect(r.items.map((c) => c.firstName)).toEqual(['Toni', 'Sam']);
    });
  });

  describe('Fachregeln', () => {
    it('R05: nur ein Belegaussteller', async () => {
      const c = await api.contacts.get(ORG.bergwerk);
      const { id, version, ...rest } = c;
      const err = await api.contacts.save({ id, expectedVersion: version, data: { ...rest, isOwnCompany: true } as never }).catch((e) => e as ApiError);
      expect((err as ApiError).fieldErrors[0]?.field).toBe('isOwnCompany');
    });
    it('R16: Videokonferenz erzeugt nicht verrechenbare Tätigkeit', async () => {
      const c = await api.contacts.recordVideoConference(sid(3, 1), new Date().toISOString(), 30);
      expect(c.activities[0]).toMatchObject({ info: 'Meeting', billable: false, durationHours: 0.5, source: 'videoconference' });
    });
    it('R11: Inventarnummer automatisch', async () => {
      const i = await api.inventory.save({ data: { name: 'Neu', categoryId: null, subcategoryId: null, manufacturerId: null, model: '', serialNumber: '', description: '', conditionId: null, partStatus: 'stock', purchaseDate: null, purchasePrice: null, supplierContactId: null, warrantyUntil: null, fileIds: [], contactId: null, locationId: null, assignedToUserId: null, responsibleUserId: null, tags: [], notes: [], diskCount: null, sizeGb: 256, osId: null, ipAddress: '', deviceId: null } });
      expect(i.inventoryNumber).toBe('INV-00005');
    });
    it('R12: Rückgabe setzt Komponenten auf Lager', async () => {
      await api.handovers.save({ data: { kind: 'return', deviceId: null, itemIds: [sid(15, 1)], contactId: null, userId: null, plannedDate: null, actualDate: '2026-11-26', performedByUserId: null, accessories: '', note: '' } });
      const item = await api.inventory.get(sid(15, 1));
      expect(item.partStatus).toBe('stock');
      expect(item.contactId).toBeNull();
    });
    it('Belegnummer wird beim Anlegen vergeben: Typkürzel + JJMMTT + hhmmss (G18)', async () => {
      const r = await api.receipts.get(sid(5, 1));
      const { id, version, ...rest } = r;
      void id, version;
      const copy = await api.receipts.save({ data: { ...rest, number: '', type: 'invoice', receiptDate: '2026-11-26' } as never });
      expect(copy.number).toMatch(/^RE-\d{6}-\d{6}$/);
      const again = await api.receipts.save({ data: { ...rest, number: '', type: 'invoice', receiptDate: '2026-11-26' } as never });
      expect(again.number.startsWith(copy.number.slice(0, 9))).toBe(true);
      expect(again.number).not.toBe(copy.number);
      // 14.12.2026: vor dem Versand passt sich das Kürzel dem Belegtyp an, der Zeitstempel bleibt; Eingabe „X“ wird ignoriert
      const changed = await api.receipts.save({ id: copy.id, expectedVersion: copy.version, data: { ...rest, number: 'X', type: 'quote', status: 'draft', subject: 'anders' } as never });
      expect(changed.number).toBe(copy.number.replace(/^RE-/, 'OF-'));
      // versendet: Nummer unveränderlich
      const sent = await api.receipts.save({ id: changed.id, expectedVersion: changed.version, data: { ...rest, type: 'quote', status: 'sent', subject: 'anders' } as never });
      const after = await api.receipts.save({ id: sent.id, expectedVersion: sent.version, data: { ...rest, type: 'invoice', status: 'sent', subject: 'anders' } as never });
      expect(after.number).toBe(changed.number);
      // leerer Betreff übernimmt die Belegnummer
      const blank = await api.receipts.save({ data: { ...rest, number: '', type: 'invoice', subject: '' } as never });
      expect(blank.subject).toBe(blank.number);
    });
    it('Upload: gefährliche Dateitypen werden abgewiesen', async () => {
      const f = new File(['x'], 'tool.exe');
      expect(await code(api.files.upload(f, {}))).toBe('validation');
    });
    it('Suche respektiert Rechte', async () => {
      expect((await api.search('Sommer')).length).toBeGreaterThan(0);
    });
  });

  describe('1.13 Videokonferenzen (MiroTalk)', () => {
    it('planen, starten, beenden: Tätigkeit mit Notiz bei allen Kontakten; Regeln für Status und Löschen', async () => {
      const cfg = await api.meetings.config();
      expect(typeof cfg.configured).toBe('boolean');
      expect((await code(api.meetings.save(null, { title: ' ', plannedAt: null, contactIds: [], notes: [] })))).toBe('validation');
      expect((await code(api.meetings.save(null, { title: 'x', plannedAt: null, contactIds: [sid(3, 1), sid(3, 1)], notes: [] })))).toBe('validation');
      const m = await api.meetings.save(null, { title: 'Projektbesprechung', plannedAt: '2026-12-03T09:00:00.000Z', contactIds: [sid(3, 1)], notes: [] });
      expect(m).toMatchObject({ state: 'planned', startedAt: null, contactIds: [sid(3, 1)], invites: [] });
      expect(m.room).toMatch(/^cmx-[a-f0-9]{32}$/);
      if (cfg.configured) expect(m.inviteUrl).toBe(`${cfg.origin}/join?room=${m.room}`);
      expect(await code(api.meetings.end(m.id, [], m.version))).toBe('validation');
      const running = await api.meetings.start(m.id);
      expect(running.state).toBe('running');
      expect((await api.meetings.start(m.id)).state).toBe('running'); // erneutes Beitreten
      expect(await code(api.meetings.remove(m.id))).toBe('validation');
      const two = await api.meetings.save(m.id, { title: 'Projektbesprechung', plannedAt: running.plannedAt, contactIds: [sid(3, 1), sid(3, 2)], notes: [] }, running.version);
      if (cfg.configured) expect((await api.meetings.joinUrl(m.id)).url).toContain(`room=${m.room}`);
      expect(await code(api.meetings.end(m.id, [{ id: crypto.randomUUID(), subjectId: null, date: '2026-12-03', time: '', text: 'x' }], two.version - 1))).toBe('conflict');
      const ended = await api.meetings.end(m.id, [{ id: crypto.randomUUID(), subjectId: null, date: '2026-12-03', time: '', text: 'Offerte bis Freitag' }], two.version);
      expect(ended).toMatchObject({ state: 'ended', notes: [{ text: 'Offerte bis Freitag' }] });
      expect(ended.durationMinutes).toBeGreaterThanOrEqual(1);
      for (const cid of [sid(3, 1), sid(3, 2)]) {
        const a = (await api.contacts.get(cid)).activities[0]!;
        expect(a).toMatchObject({ billable: false, source: 'videoconference', info: 'Meeting: Projektbesprechung\nOfferte bis Freitag' });
      }
      expect(await code(api.meetings.start(m.id))).toBe('validation');
      expect(await code(api.meetings.save(m.id, { title: 'P', plannedAt: null, contactIds: [], notes: [] }, ended.version))).toBe('validation');
      expect(await code(api.meetings.invite(m.id, { recipients: [{ email: 'kein-mail', name: '' }], message: '' }))).toBe('validation');
      // Neustart (16.12.2026): neuer Eintrag im selben Raum, Gästelink bleibt
      const again = await api.meetings.save(null, { title: 'Projektbesprechung', plannedAt: null, contactIds: [], notes: [], reuseRoomOf: m.id });
      expect(again.id).not.toBe(m.id);
      expect(again.room).toBe(m.room);
      expect(again.inviteUrl).toBe(ended.inviteUrl);
      await api.meetings.remove(again.id);
      expect((await api.meetings.list()).map((x) => x.id)).toContain(m.id);
      await api.meetings.remove(m.id);
      expect(await code(api.meetings.get(m.id))).toBe('not_found');
    });
  });

  describe('Belege: Preise inkl. MWST und Belegbetrag (Altversion)', () => {
    it('werden gespeichert und geladen', async () => {
      const r = await api.receipts.get(sid(5, 2));
      const { id, version, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, ...data } = r;
      const saved = await api.receipts.save({ id, expectedVersion: version, data: { ...data, vatIncluded: true, manualAmount: 123.45 } });
      expect(saved).toMatchObject({ vatIncluded: true, manualAmount: 123.45 });
      expect((await api.receipts.get(id)).vatIncluded).toBe(true);
    });
  });

  describe('Inventar: Unterkategorien je Kategorie, Tag-Vorschläge (Altversion)', () => {
    it('Unterkategorie einer Kategorie zuordnen; nur Unterkategorien, nur echte Kategorien', async () => {
      const all = await api.lookups.all();
      const rack = all.find((l) => l.type === 'inventory.subcategory' && l.label === 'Rack')!;
      const server = all.find((l) => l.type === 'inventory.category' && l.label === 'Server')!;
      const notebook = all.find((l) => l.type === 'inventory.category' && l.label === 'Notebook')!;
      expect(rack.parentId).toBe(server.id);
      expect((await api.lookups.update(rack.id, { parentId: notebook.id })).parentId).toBe(notebook.id);
      expect((await api.lookups.update(rack.id, { parentId: null })).parentId).toBeNull();
      expect(await code(api.lookups.update(rack.id, { parentId: rack.id }))).toBe('validation');
      expect(await code(api.lookups.update(server.id, { parentId: notebook.id }))).toBe('validation');
      expect(all.filter((l) => l.type === 'inventory.tag').map((l) => l.label)).toEqual(expect.arrayContaining(['Produktion', 'Test', 'Kritisch']));
    });
  });

  describe('Spaltenfilter mit fester Auswahl (27.12.2026)', () => {
    it('Zahlungsstatus wie angezeigt: „Bezahlt“ ohne „Teilweise bezahlt“, überfällig nach Fälligkeit; Bearbeitungsstatus als Text', async () => {
      const { id: _i, version: _v, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, ...data } = await api.receipts.get(sid(5, 2));
      const make = async (subject: string, x: object) => (await api.receipts.save({ data: { ...data, number: '', subject, type: 'invoice', dueDate: null, partialPayments: [], ...x } as never })).id;
      const paid = await make('F bezahlt', { paymentStatus: 'paid', paidOn: '2026-11-20' });
      const partial = await make('F teilweise', { paymentStatus: 'partial' });
      const open = await make('F offen', { paymentStatus: 'open', dueDate: '2099-01-01' });
      const late = await make('F spät', { paymentStatus: 'open', dueDate: '2020-01-01' });
      const by = async (filters: Record<string, string>) => {
        const ids = (await api.receipts.list({ page: 1, pageSize: 200, filters })).items.map((x) => x.id);
        return [paid, partial, open, late].filter((x) => ids.includes(x));
      };
      expect(await by({ paymentStatus: 'Bezahlt paid' })).toEqual([paid]);
      expect(await by({ paymentStatus: 'bezahlt' })).toEqual([paid, partial]);
      expect(await by({ paymentStatus: 'Offen open' })).toEqual([open]);
      expect(await by({ paymentStatus: 'Überfällig overdue' })).toEqual([late]);
      expect(await by({ type: 'Rechnung invoice', currency: data.currency })).toEqual([paid, partial, open, late]);
      const all = (await api.receipts.list({ page: 1, pageSize: 200 })).items;
      const drafts = (await api.receipts.list({ page: 1, pageSize: 200, filters: { status: 'Entwurf draft' } })).items;
      expect(drafts.length).toBe(all.filter((x) => x.status === 'draft').length);
    });

    it('Artikelstatus wie angezeigt: Standardvariante, inaktive „Ausgelaufen“, „Lieferbar“ ohne „Nicht lieferbar“', async () => {
      const { id: _i, version: _v, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, ...base } = (await api.articles.list({ page: 1, pageSize: 1 })).items[0]!;
      const make = async (title: string, status: ArticleVariant['status'], over: Partial<Article> = {}) => (await api.articles.save({ data: { ...base, title, number: '', structure: 'variants', variants: [newArticleVariant(crypto.randomUUID(), { status, isDefault: true })], active: true, ...over } })).id;
      const available = await make('F lieferbar', 'available');
      const limited = await make('F begrenzt', 'limited');
      const unavailable = await make('F nicht', 'unavailable');
      const gone = await make('F ausgelaufen', 'discontinued');
      const inactive = await make('F inaktiv', 'available', { active: false });
      // die zweite Variante ist Standard: ihr Status zählt
      const second = await make('F zweite', 'available', { variants: [newArticleVariant(crypto.randomUUID(), { name: 'A', status: 'available', isDefault: false }), newArticleVariant(crypto.randomUUID(), { name: 'B', status: 'limited', isDefault: true })] });
      const by = async (status: string) => {
        const ids = (await api.articles.list({ page: 1, pageSize: 200, filters: { status } })).items.map((x) => x.id);
        return [available, limited, unavailable, gone, inactive, second].filter((x) => ids.includes(x));
      };
      expect(await by('Lieferbar available')).toEqual([available]);
      expect(await by('Begrenzt lieferbar limited')).toEqual([limited, second]);
      expect(await by('Nicht lieferbar unavailable')).toEqual([unavailable]);
      expect(await by('Ausgelaufen discontinued')).toEqual([gone, inactive]);
    });

    it('Status von Kontakten und Sets wie angezeigt: „Aktiv“ ohne „Inaktiv“, Sets nach ihren Geräten', async () => {
      const contacts = (await api.contacts.list({ page: 1, pageSize: 200, filters: { status: 'Aktiv active' } })).items;
      const everyone = (await api.contacts.list({ page: 1, pageSize: 200 })).items;
      expect(contacts.map((x) => x.id).sort()).toEqual(everyone.filter((x) => x.status === 'active').map((x) => x.id).sort());

      const { id: _i, version: _v, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, ...base } = (await api.inventory.list({ page: 1, pageSize: 1 })).items[0]!;
      const item = async (partStatus: typeof base.partStatus) => (await api.inventory.save({ data: { ...base, name: `F ${partStatus}`, partStatus, deviceId: null } as never })).id;
      const set = async (name: string, componentIds: string[]) => (await api.devices.save({ data: { name, description: '', componentIds } as never })).id;
      const empty = await set('F leer', []);
      const stock = await set('F lager', [await item('stock'), await item('stock')]);
      const mixed = await set('F gemischt', [await item('stock'), await item('repair')]);
      const by = async (state: string) => {
        const ids = (await api.devices.list({ page: 1, pageSize: 200, filters: { state } })).items.map((x) => x.id);
        return [empty, stock, mixed].filter((x) => ids.includes(x));
      };
      expect(await by('Leer empty')).toEqual([empty]);
      expect(await by('Lager stock')).toEqual([stock]);
      expect(await by('Gemischt mixed')).toEqual([mixed]);
      expect(await by('In Reparatur repair')).toEqual([]);
    });

    it('Verrechnung der Zeiterfassung: genau der angezeigte Zustand', async () => {
      const all = (await api.timeEntries.list({ page: 1, pageSize: 500 })).items;
      const state = (x: (typeof all)[number]) => (x.runningSince ? 'läuft' : x.receiptId ? 'verrechnet' : x.covered ? 'festpreis' : x.billable ? 'verrechenbar' : 'intern');
      expect(all.length).toBeGreaterThan(0);
      for (const s of ['läuft', 'verrechnet', 'festpreis', 'verrechenbar', 'intern'])
        expect((await api.timeEntries.list({ page: 1, pageSize: 500, filters: { billable: `=${s}` } })).items.map((x) => x.id).sort()).toEqual(all.filter((x) => state(x) === s).map((x) => x.id).sort());
    });
  });

  describe('Belegherkunft und Originalbeleg (Altversion)', () => {
    it('Fremdbeleg mit genau einem Original (PDF/PNG/JPEG); Eigenbeleg ohne; Duplikat ohne Original', async () => {
      const r = await api.receipts.get(sid(5, 2));
      expect(r.origin).toBe('created');
      const { id, version, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, ...data } = r;
      const pdf = await api.files.upload(new File(['%PDF-1.4 Lieferantenrechnung'], 'lieferant.pdf', { type: 'application/pdf' }), { area: 'business' });
      const txt = await api.files.upload(new File(['notiz'], 'notiz.txt', { type: 'text/plain' }), { area: 'business' });
      expect(await code(api.receipts.save({ id, expectedVersion: version, data: { ...data, originalFileId: pdf.id } }))).toBe('validation');
      expect(await code(api.receipts.save({ id, expectedVersion: version, data: { ...data, origin: 'received', originalFileId: txt.id } }))).toBe('validation');
      const saved = await api.receipts.save({ id, expectedVersion: version, data: { ...data, area: 'purchase', origin: 'received', originalFileId: pdf.id } });
      expect(saved).toMatchObject({ origin: 'received', originalFileId: pdf.id });
      expect((await api.receipts.list({ page: 1, pageSize: 50, filters: { origin: 'Fremdbeleg' } })).items.map((x) => x.id)).toContain(id);
      const copy = await api.receipts.duplicate(id);
      expect(copy.originalFileId).toBeNull();
      expect(copy.origin).toBe('received');
    });
  });

  describe('Dateien: Typfilter mit Mehrfachauswahl (15.12.2026)', () => {
    it('„dokument,bild“ liefert genau Dokumente und Bilder', async () => {
      const n = async (kind: string) => (await api.files.list({ page: 1, pageSize: 200, filters: { kind } })).total;
      const doc = await n('dokument');
      const img = await n('bild');
      expect(await n('dokument,bild')).toBe(doc + img);
      expect(await n('dokument,bild,video')).toBe((await api.files.list({ page: 1, pageSize: 200 })).total);
    });
  });

  describe('Dateien: Ordner und Verschieben (Altversion CMX Files)', () => {
    it('Ordner anlegen, Unterordner, eindeutige Namen, verschieben, nur leere löschen, keine Kreise', async () => {
      const file = (await api.files.list({ page: 1, pageSize: 50 })).items[0]!;
      const area = file.area;
      const other = area === 'images' ? 'videos' : 'images';
      const top = await api.folders.save({ name: 'Verträge', parentId: null, area });
      const sub = await api.folders.save({ name: '2026', parentId: top.id, area });
      expect(await code(api.folders.save({ name: 'verträge', parentId: null, area }))).toBe('duplicate');
      expect(await code(api.folders.save({ id: top.id, name: 'Verträge', parentId: sub.id, area }))).toBe('validation');
      expect((await api.folders.list(area)).map((f) => f.name)).toEqual(expect.arrayContaining(['Verträge', '2026']));
      expect(await api.files.move([file.id], sub.id)).toBe(1);
      expect((await api.files.get(file.id)).folderId).toBe(sub.id);
      expect((await api.files.list({ page: 1, pageSize: 50, filters: { folder: sub.id } })).items.map((f) => f.id)).toEqual([file.id]);
      expect(await code(api.folders.remove(sub.id))).toBe('conflict');
      expect(await code(api.folders.remove(top.id))).toBe('conflict');
      // Ordner eines anderen Bereichs: Verschieben übernimmt dessen Ablage
      const foreign = await api.folders.save({ name: 'Fremd', parentId: null, area: other });
      expect(await api.files.move([file.id], foreign.id)).toBe(1);
      expect(await api.files.get(file.id)).toMatchObject({ folderId: foreign.id, area: other });
      await api.files.move([file.id], null);
      expect((await api.files.get(file.id)).folderId).toBeNull();
      await api.folders.remove(sub.id);
      await api.folders.remove(top.id);
      await api.folders.remove(foreign.id);
      expect((await api.folders.list(area)).some((f) => f.id === top.id)).toBe(false);
    });
  });

  describe('6.4 Dateiversionen (Altversion CMX Files, Office lokal bearbeiten)', () => {
    it('neue Version ersetzt den Inhalt, frühere bleibt abrufbar und wiederherstellbar; veraltete Version → Konflikt', async () => {
      const f1 = await api.files.upload(new File(['eins'], 'Budget.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), { area: 'office' });
      expect(f1.revision).toBe(1);
      const f2 = await api.files.replaceContent(f1.id, new File(['zwei!'], 'irgendwas.xlsx'), f1.version);
      expect(f2).toMatchObject({ id: f1.id, name: 'Budget.xlsx', area: 'office', revision: 2, sizeBytes: 5 });
      expect(f2.version).toBeGreaterThan(f1.version);
      expect(await code(api.files.replaceContent(f1.id, new File(['drei'], 'x.xlsx'), f1.version))).toBe('conflict');
      expect((await api.files.revisions(f1.id)).map((r) => [r.revision, r.current, r.sizeBytes])).toEqual([
        [2, true, 5],
        [1, false, 4],
      ]);
      expect(await (await api.files.revisionContent(f1.id, 1)).text()).toBe('eins');
      expect(await code(api.files.revisionContent(f1.id, 7))).toBe('not_found');
      const f3 = await api.files.restoreRevision(f1.id, 1, f2.version);
      expect(f3).toMatchObject({ revision: 3, sizeBytes: 4 });
      expect(await (await api.files.content(f1.id)).text()).toBe('eins');
      expect((await api.files.revisions(f1.id)).map((r) => r.revision)).toEqual([3, 2, 1]);
      expect(await code(api.files.restoreRevision(f1.id, 1, f2.version))).toBe('conflict');
      expect((await api.audit('file', f1.id)).map((h) => h.summary)).toEqual(expect.arrayContaining(['Neue Version 2 hochgeladen', 'Version 1 wiederhergestellt (neue Version 3)']));
    });
  });

  describe('8.5 SMS-Einstellungen (Altversion SMSly)', () => {
    it('Absender prüfen, Schlüssel nie zurückgeben, Versionskonflikt; Versand ohne Einrichtung abgelehnt', async () => {
      const s0 = await api.sms.settings();
      expect(s0).toMatchObject({ configured: false, apiKeyConfigured: false });
      expect(await code(api.sms.send({ idempotencyKey: 'contract-1', recipient: '+41791234567', message: 'x' }))).toBe('unavailable');
      expect(await code(api.sms.saveSettings({ sender: 'x', expectedVersion: s0.version }))).toBe('validation');
      const s1 = await api.sms.saveSettings({ sender: 'CMXOne', apiKey: 'k'.repeat(24), expectedVersion: s0.version });
      expect(s1).toMatchObject({ sender: 'CMXOne', apiKeyConfigured: true, configured: true, version: s0.version + 1 });
      expect(JSON.stringify(s1)).not.toContain('kkkkkkkk');
      expect(await code(api.sms.saveSettings({ sender: 'CMXOne', expectedVersion: s0.version }))).toBe('conflict');
      const s2 = await api.sms.saveSettings({ sender: 'CMXOne', clearApiKey: true, expectedVersion: s1.version });
      expect(s2).toMatchObject({ apiKeyConfigured: false, configured: false });
      expect(await code(api.sms.send({ idempotencyKey: 'contract-2', recipient: '0791', message: 'x' }))).toBe('validation');
    });
  });

  describe('8.5 Alarmierung (Altversion Alarmempfänger, Monitoring-Schlüssel)', () => {
    it('Empfänger prüfen und normalisieren, Schlüssel einmal sichtbar, widerrufen, Test ohne Empfänger', async () => {
      const s0 = await api.alarms.settings();
      expect(await code(api.alarms.saveSettings({ email: 'kein-mail', phone: '', expectedVersion: s0.version }))).toBe('validation');
      const s1 = await api.alarms.saveSettings({ email: 'alarm@example.invalid', phone: '079 123 45 67', expectedVersion: s0.version });
      expect(s1).toMatchObject({ email: 'alarm@example.invalid', phone: '+41791234567', version: s0.version + 1 });
      expect(await code(api.alarms.saveSettings({ email: '', phone: '', expectedVersion: s0.version }))).toBe('conflict');
      const s2 = await api.alarms.saveSettings({ email: '', phone: '', expectedVersion: s1.version });
      expect(await api.alarms.test('email')).toMatchObject({ state: 'not_configured' });
      void s2;
      const r = await api.alarms.createKey('Kuma', 'uptime-kuma');
      expect(r.key).toMatch(/^cmxa_[A-Za-z0-9_-]{40,}$/);
      expect(JSON.stringify(await api.alarms.keys())).not.toContain(r.key);
      expect(await code(api.alarms.createKey('X', 'unbekannt' as never))).toBe('validation');
      await api.alarms.revokeKey(r.item.id);
      expect((await api.alarms.keys()).some((k) => k.id === r.item.id)).toBe(false);
      expect(Array.isArray(await api.alarms.incidents())).toBe(true);
    });
  });

  describe('6.4 Anwendungspasswörter für WebDAV (Altversion CMX Files)', () => {
    it('erstellen (Passwort nur einmal), auflisten ohne Passwort, widerrufen', async () => {
      const before = (await api.appPasswords.list()).length;
      const r = await api.appPasswords.create('Arbeitsplatz');
      expect(r.password).toMatch(/^[a-z2-9]{5}(-[a-z2-9]{5}){4}$/);
      expect(r.username).toContain('@');
      expect(r.item).toMatchObject({ label: 'Arbeitsplatz', lastUsedAt: null });
      const list = await api.appPasswords.list();
      expect(list).toHaveLength(before + 1);
      expect(JSON.stringify(list)).not.toContain(r.password);
      expect(await code(api.appPasswords.create(''))).toBe('validation');
      await api.appPasswords.revoke(r.item.id);
      expect((await api.appPasswords.list()).some((p) => p.id === r.item.id)).toBe(false);
      expect(await code(api.appPasswords.revoke(r.item.id))).toBe('not_found');
    });
  });

  describe('Portal: Kachelgrösse und Lieblinks (Altversion)', () => {
    it('persönlich gespeichert, geprüft und in Reihenfolge', async () => {
      const p = await api.preferences.update({ tileSizes: { recentContacts: 'large' }, favoriteLinks: [{ id: '', title: 'Wiki', url: 'https://wiki.example.invalid' }, { id: '', title: 'Status', url: 'http://status.example.invalid/' }] });
      expect(p.tileSizes).toEqual({ recentContacts: 'large' });
      expect(p.favoriteLinks!.map((l) => l.title)).toEqual(['Wiki', 'Status']);
      expect(p.favoriteLinks!.every((l) => /^[0-9a-f-]{36}$/.test(l.id))).toBe(true);
      expect((await api.preferences.get()).favoriteLinks!.map((l) => l.url)).toEqual(['https://wiki.example.invalid', 'http://status.example.invalid/']);
      expect(await code(api.preferences.update({ favoriteLinks: [{ id: '', title: 'Böse', url: 'javascript:alert(1)' }] }))).toBe('validation');
      expect(await code(api.preferences.update({ tileSizes: { recentContacts: 'riesig' as never } }))).toBe('validation');
    });
  });

  describe('Zusatzfelder: Ganzzahl und geschützter Wert (Altversion)', () => {
    it('Ganzzahl geprüft; geschützter Wert nur für Berechtigte lesbar und änderbar, sonst unverändert übernommen', async () => {
      const int = await api.customFields.save({ module: 'contacts', label: 'Mitarbeitende', type: 'integer', sortOrder: 1 });
      const sec = await api.customFields.save({ module: 'contacts', label: 'Tresorcode', type: 'secret', sortOrder: 2 });
      const strip = (c: Awaited<ReturnType<typeof api.contacts.get>>) => {
        const { id, version, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, ...data } = c;
        return { id, version, data };
      };
      let { id, version, data } = strip(await api.contacts.get(sid(3, 1)));
      expect(await code(api.contacts.save({ id, expectedVersion: version, data: { ...data, customFields: [{ fieldId: int.id, value: '2.5' }] } }))).toBe('validation');
      const saved = await api.contacts.save({ id, expectedVersion: version, data: { ...data, customFields: [{ fieldId: int.id, value: '12' }, { fieldId: sec.id, value: '4711-geheim' }] } });
      expect(saved.customFields.find((v) => v.fieldId === sec.id)?.value).toBe('4711-geheim');
      expect(saved.customFields.find((v) => v.fieldId === int.id)?.value).toBe('12');
      // Mitglied ohne Verwaltungsrecht: Inhalt ausgeblendet
      await h().setRole('member');
      ({ id, version, data } = strip(await api.contacts.get(sid(3, 1))));
      expect(data.customFields.find((v) => v.fieldId === sec.id)).toEqual({ fieldId: sec.id, value: '', redacted: true });
      // unverändert speichern behält den Wert; ändern ist verboten
      const kept = await api.contacts.save({ id, expectedVersion: version, data: { ...data, firstName: data.firstName + 'x' } });
      expect(await code(api.contacts.save({ id, expectedVersion: kept.version, data: { ...data, customFields: [{ fieldId: sec.id, value: 'anders' }] } }))).toBe('forbidden');
      await h().setRole('admin');
      expect((await api.contacts.get(sid(3, 1))).customFields.find((v) => v.fieldId === sec.id)?.value).toBe('4711-geheim');
      await api.customFields.remove(sec.id);
      await api.customFields.remove(int.id);
    });
  });

  describe('Tickets: Durchlauf- und Wartezeit (Altversion)', () => {
    it('jeder Statuswechsel landet in der Historie; Abschluss beendet die Durchlaufzeit', async () => {
      const base = { subject: 'Zeitmessung', description: '', status: 'open' as const, priority: 'normal' as const, contactId: null, projectId: null, fileIds: [], responsibleUserId: null, timeSpentMinutes: 999 };
      const t = await api.tickets.save({ data: base });
      expect(t.timeSpentMinutes).toBe(0); // G26: nur lesend, Summe der Zeiteinträge
      await api.timeEntries.save({ data: { userId: null, date: '2026-11-26', minutes: 30, description: 'Analyse', billable: false, rate: null, taskId: null, ticketId: t.id, projectId: null } });
      const w = await api.tickets.save({ id: t.id, expectedVersion: t.version, data: { ...base, status: 'waiting' } });
      const again = await api.tickets.save({ id: t.id, expectedVersion: w.version, data: { ...base, status: 'waiting', description: 'unverändert wartend' } });
      const c = await api.tickets.save({ id: t.id, expectedVersion: again.version, data: { ...base, status: 'closed' } });
      const timing = await api.tickets.timing(c.id);
      expect(timing.history.map((h) => h.status)).toEqual(['open', 'waiting', 'closed']);
      expect(timing.closedAt).toBe(timing.history[2]!.at);
      expect(timing.workMinutes).toBe(30);
      expect(timing.elapsedSeconds).toBeGreaterThanOrEqual(timing.waitingSeconds);
      expect(await code(api.tickets.timing('00000000-0000-4000-8000-000000000000'))).toBe('not_found');
    });
  });

  describe('Artikelpreise (Altversion)', () => {
    it('SK wird beim Speichern aus EK + Aufwand abgeleitet', async () => {
      const a = (await api.articles.list({ page: 1, pageSize: 1 })).items[0]!;
      const { id, version, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, ...data } = a;
      const variants = data.variants.map((v, i) => (i === 0 ? { ...v, purchasePrice: 40, effort: 12.5, costPrice: 999 } : v));
      const saved = await api.articles.save({ id, expectedVersion: version, data: { ...data, variants } });
      expect(saved.variants[0]!.costPrice).toBe(52.5);
    });
  });

  describe('Ansprechpartner als verknüpfte Kontakte (Altversion)', () => {
    it('verknüpfen, sortieren (erste = Hauptkontakt), lösen ohne Löschen; nur Personen', async () => {
      // Seed: Alex Sommer gehört zu Atelier Nord, Kim Berger zu Bergwerk Studio
      expect((await api.contacts.people(ORG.atelier)).map((c) => c.id)).toEqual([sid(3, 1)]);
      const kimBefore = await api.contacts.get(sid(3, 2));
      const two = await api.contacts.setPeople(ORG.atelier, [sid(3, 2), sid(3, 1)]);
      expect(two.map((c) => c.id)).toEqual([sid(3, 2), sid(3, 1)]);
      const kim = await api.contacts.get(sid(3, 2));
      expect(kim.organizationId).toBe(ORG.atelier);
      expect(kim.version).toBe(kimBefore.version + 1);
      expect((await api.contacts.people(ORG.bergwerk)).map((c) => c.id)).not.toContain(sid(3, 2));
      // reine Sortierung ändert die Personenversion nicht
      const alexV = (await api.contacts.get(sid(3, 1))).version;
      expect((await api.contacts.setPeople(ORG.atelier, [sid(3, 1), sid(3, 2)])).map((c) => c.id)).toEqual([sid(3, 1), sid(3, 2)]);
      expect((await api.contacts.get(sid(3, 1))).version).toBe(alexV);
      // lösen: Kontakt bleibt, nur die Zuordnung entfällt
      expect((await api.contacts.setPeople(ORG.atelier, [sid(3, 1)])).map((c) => c.id)).toEqual([sid(3, 1)]);
      const freed = await api.contacts.get(sid(3, 2));
      expect(freed.organizationId).toBeNull();
      expect(freed.deletedAt).toBeNull();
      // Organisation als Ansprechpartner, Doppelte, Person als „Organisation“ → abgewiesen
      expect(await code(api.contacts.setPeople(ORG.atelier, [ORG.bergwerk]))).toBe('validation');
      expect(await code(api.contacts.setPeople(ORG.atelier, [sid(3, 1), sid(3, 1)]))).toBe('validation');
      expect(await code(api.contacts.setPeople(sid(3, 1), []))).toBe('validation');
    });
  });

  describe('Nachschlagetabellen: aktiv, Reihenfolge, verwendet in (Altversion)', () => {
    it('deaktivieren, Reihenfolge setzen, Verwendung zählen; verwendete Werte nicht löschbar', async () => {
      const c = (await api.contacts.list({ page: 1, pageSize: 100 })).items.find((x) => x.categoryIds.length)!;
      const used = c.categoryIds[0]!;
      const usage = await api.lookups.usage();
      expect(usage[used]).toBeGreaterThan(0);
      const off = await api.lookups.update(used, { active: false });
      expect(off.active).toBe(false);
      expect((await api.lookups.list('contact.category')).some((l) => l.id === used)).toBe(false);
      expect((await api.contacts.get(c.id)).categoryIds).toContain(used);
      const moved = await api.lookups.update(used, { sortOrder: 5, active: true });
      expect(moved).toMatchObject({ sortOrder: 5, active: true });
      expect(await code(api.lookups.remove(used))).toBe('conflict');
      const fresh = await api.lookups.create('contact.category', 'Nie verwendet');
      expect((await api.lookups.usage())[fresh.id]).toBeUndefined();
      expect(await code(api.lookups.update(fresh.id, { sortOrder: -1 }))).toBe('validation');
      await api.lookups.remove(fresh.id);
    });
    it('Kontaktstufen tragen eine Beschreibung, andere Typen nicht', async () => {
      const level = (await api.lookups.list('contact.level'))[0]!;
      const upd = await api.lookups.update(level.id, { description: '  Wichtigste Kunden  ' });
      expect(upd.description).toBe('Wichtigste Kunden');
      expect((await api.lookups.all()).find((l) => l.id === level.id)?.description).toBe('Wichtigste Kunden');
      const cat = (await api.lookups.list('contact.category'))[0]!;
      expect(await code(api.lookups.update(cat.id, { description: 'nicht erlaubt' }))).toBe('validation');
      expect(await code(api.lookups.update(level.id, { description: 'x'.repeat(4001) }))).toBe('validation');
    });
  });

  describe('Interne Notizen (Regel 106)', () => {
    const note = (text: string) => ({ id: crypto.randomUUID(), subjectId: null, date: '2026-12-22', time: '16:04', text });
    const all = [
      ['contacts', 'contact'], ['articles', 'article'], ['receipts', 'receipt'], ['projects', 'project'], ['tasks', 'task'], ['tickets', 'ticket'], ['appointments', 'appointment'],
      ['inventory', 'inventory'], ['devices', 'device'], ['handovers', 'handover'], ['agreements', 'agreement'], ['budgetItems', 'budget'], ['servers', 'server'], ['instances', 'instance'],
    ] as const;
    it('Kachel in allen Datensätzen: speichern mit Verfasser, suchen, fehlend = unverändert, leeren', async () => {
      const me = (await api.auth.session())!.user.id;
      const kb = await api.knowledge.save({ data: { title: 'Notiztest', body: '<p>Text</p>', categoryId: null, keywords: '', public: false, fileIds: [], notes: [note('nadel im heu')] } });
      expect(kb.notes![0]).toMatchObject({ text: 'nadel im heu', authorUserId: me });
      for (const [key] of all) {
        const svc = api[key] as unknown as ResourceService<RecordMeta & { notes?: Note[] }, Record<string, unknown>>;
        const first = (await svc.list({ page: 1, pageSize: 1 })).items[0];
        if (!first) continue;
        const cur = await svc.get(first.id);
        const saved = await svc.save({ id: cur.id, expectedVersion: cur.version, data: { ...cur, notes: [note('nadel im heu'), ...(cur.notes ?? [])] } });
        expect(saved.notes![0], key).toMatchObject({ text: 'nadel im heu', date: '2026-12-22', time: '16:04', authorUserId: me });
        expect(saved.notes![0]!.createdAt, key).toBeTruthy();
        expect((await svc.list({ page: 1, pageSize: 50, search: 'nadel im heu' })).items.map((x) => x.id), key).toContain(cur.id);
        // ältere Aufrufer ohne „notes“ löschen nichts
        const { notes: _n, ...without } = saved;
        const again = await svc.save({ id: cur.id, expectedVersion: saved.version, data: without });
        expect(again.notes!.map((n) => n.text), key).toContain('nadel im heu');
        const empty = await svc.save({ id: cur.id, expectedVersion: again.version, data: { ...again, notes: [] } });
        expect(empty.notes, key).toEqual([]);
      }
    });
    it('Kopien: Aufgaben ohne Notizen, Kontakte mit', async () => {
      const t = await api.tasks.get((await api.tasks.list({ page: 1, pageSize: 1 })).items[0]!.id);
      await api.tasks.save({ id: t.id, expectedVersion: t.version, data: { ...t, notes: [note('bleibt beim Original')] } });
      expect((await api.tasks.duplicate(t.id)).notes).toEqual([]);
      const c = await api.contacts.get(sid(3, 1));
      const s = await api.contacts.save({ id: c.id, expectedVersion: c.version, data: { ...c, notes: [note('kommt mit')] } });
      const d = await api.contacts.duplicate(c.id);
      expect(d.notes[0]).toMatchObject({ text: 'kommt mit', authorUserId: s.notes[0]!.authorUserId });
      expect(d.notes[0]!.id).not.toBe(s.notes[0]!.id);
    });
  });

  describe('Verlauf am Ticket', () => {
    it('Antworten an den Kunden: anlegen, bearbeiten, löschen; Rechte und Protokoll', async () => {
      const t = (await api.tickets.list({ page: 1, pageSize: 1 })).items[0]!;
      const c1 = await api.comments.add('ticket', t.id, 'Wir prüfen das.');
      const c2 = await api.comments.add('ticket', t.id, 'Zweite Antwort');
      expect(c1).toMatchObject({ entity: 'ticket', entityId: t.id, text: 'Wir prüfen das.', visibility: 'public', editedAt: null });
      expect(c1.authorName).toBeTruthy();
      expect((await api.comments.list('ticket', t.id)).map((c) => c.text)).toEqual(['Wir prüfen das.', 'Zweite Antwort']);
      const e = await api.comments.edit(c1.id, 'Wir prüfen das (korrigiert)');
      expect(e.text).toBe('Wir prüfen das (korrigiert)');
      expect(e.editedAt).toBeTruthy();
      await api.comments.remove(c2.id);
      expect((await api.comments.list('ticket', t.id)).map((c) => c.id)).toEqual([c1.id]);
      expect(await code(api.comments.add('ticket', t.id, '   '))).toBe('validation');
      expect(await code(api.comments.add('ticket', '00000000-0000-4000-8000-00000000ffff', 'x'))).toBe('not_found');
      const log = (await api.audit('ticket', t.id)).map((a) => a.summary).join(' | ');
      expect(log).toContain('Kommentar gelöscht');
      await h().setRole('readonly');
      expect((await api.comments.list('ticket', t.id)).length).toBe(1);
      expect(await code(api.comments.add('ticket', t.id, 'Lesen genügt nicht'))).toBe('forbidden');
    });
  });

  describe('Original 1.17.39: Projektfelder Priorität, Schätzung, Beteiligte, Pocket-ID-Gruppen', () => {
    const base = { description: '', status: 'planned', progress: 0, startDate: null, dueDate: null, contactId: null, groupId: null, responsibleUserId: null, fileIds: [] };
    it('speichert und liest die Felder; ohne Angabe Normal / 0 / leer; Leerzeilen entfallen', async () => {
      const me = (await api.auth.session())!.user.id;
      const p = await api.projects.save({ data: { ...base, name: 'Original-Felder', priority: 'urgent', estimateMinutes: 480, participantIds: [me], responsibleGroups: [' cmx-projekte ', '', 'cmx-leitung'] } as never });
      expect(p).toMatchObject({ priority: 'urgent', estimateMinutes: 480, participantIds: [me], responsibleGroups: ['cmx-projekte', 'cmx-leitung'] });
      const again = await api.projects.get(p.id);
      expect(again).toMatchObject({ priority: 'urgent', estimateMinutes: 480, participantIds: [me], responsibleGroups: ['cmx-projekte', 'cmx-leitung'] });
      const old = await api.projects.save({ data: { ...base, name: 'Ohne Originalfelder' } as never });
      expect(old).toMatchObject({ priority: 'normal', estimateMinutes: 0, participantIds: [], responsibleGroups: [] });
      const hits = await api.projects.list({ page: 1, pageSize: 50, filters: { priority: 'Dringend' } });
      expect(hits.items.map((x) => x.name)).toContain('Original-Felder');
    });
    it('geschätzte Arbeitszeit ausserhalb 0–10 000 000 Minuten wird feldgenau abgewiesen', async () => {
      const err = await api.projects.save({ data: { ...base, name: 'Zu lang', estimateMinutes: -5 } as never }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).fieldErrors?.map((f) => f.field)).toContain('estimateMinutes');
    });
  });

  describe('Original 1.17.39: übrige Felder (Migration 0066)', () => {
    it('Aufgabe: Schätzung, Beteiligte, Pocket-ID-Gruppen; ohne Angabe 0 / leer', async () => {
      const me = (await api.auth.session())!.user.id;
      const base = { title: 'Original-Aufgabe', description: '', status: 'open', priority: 'normal', projectId: null, startDate: null, dueDate: null, progress: 0, responsibleUserId: null, timeSpentMinutes: 0, parentTaskId: null, isMilestone: false, dependsOnIds: [] };
      const t = await api.tasks.save({ data: { ...base, estimateMinutes: 90, participantIds: [me], responsibleGroups: ['cmx-team', ' '] } as never });
      expect(await api.tasks.get(t.id)).toMatchObject({ estimateMinutes: 90, participantIds: [me], responsibleGroups: ['cmx-team'] });
      expect(await api.tasks.save({ data: base as never })).toMatchObject({ estimateMinutes: 0, participantIds: [], responsibleGroups: [] });
      const err = await api.tasks.save({ data: { ...base, estimateMinutes: -1 } as never }).catch((e: unknown) => e);
      expect((err as ApiError).fieldErrors?.map((f) => f.field)).toContain('estimateMinutes');
    });
    it('Ticket mit Fälligkeit (Filter), ohne Angabe leer', async () => {
      const base = { subject: 'Original-Ticket', description: '', status: 'open', priority: 'normal', contactId: null, projectId: null, fileIds: [], responsibleUserId: null, timeSpentMinutes: 0 };
      const t = await api.tickets.save({ data: { ...base, dueDate: '2027-01-15' } as never });
      expect((await api.tickets.get(t.id)).dueDate).toBe('2027-01-15');
      expect((await api.tickets.save({ data: base as never })).dueDate).toBeNull();
      const hits = await api.tickets.list({ page: 1, pageSize: 50, filters: { dueDate: '2027-01-15' } });
      expect(hits.items.map((x) => x.subject)).toEqual(['Original-Ticket']);
    });
    it('Server mit Provider und Tags (Filter), Instanz mit URL und Tags; ungültige URL abgewiesen', async () => {
      const server = await api.servers.save({ data: { name: 'Original-Server', status: 'active', hostname: '', ipAddress: '', os: '', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: [], responsibleUserId: null, sshPort: 22, sshUser: '', provider: 'Infomaniak', tags: ['kunde', ' ', 'zürich '] } as never });
      expect(await api.servers.get(server.id)).toMatchObject({ provider: 'Infomaniak', tags: ['kunde', 'zürich'] });
      expect((await api.servers.list({ page: 1, pageSize: 50, filters: { tags: 'zürich' } })).items.map((x) => x.name)).toEqual(['Original-Server']);
      const inst = { name: 'Original-Instanz', status: 'active', serverId: server.id, domain: 'o.example.invalid', application: 'Astro', appVersion: '5.16', contactId: null, notes: [], responsibleUserId: null, installPath: '' };
      const i = await api.instances.save({ data: { ...inst, url: 'https://o.example.invalid', tags: ['shop'] } as never });
      expect(await api.instances.get(i.id)).toMatchObject({ url: 'https://o.example.invalid', tags: ['shop'] });
      expect(await api.instances.save({ data: inst as never })).toMatchObject({ url: '', tags: [] });
      const err = await api.instances.save({ data: { ...inst, url: 'javascript:alert(1)' } as never }).catch((e: unknown) => e);
      expect((err as ApiError).fieldErrors?.map((f) => f.field)).toContain('url');
    });
    it('Transaktion mit Valutadatum und Verwendungszweck (Suche)', async () => {
      const base = { bankAccountId: null, bookingDate: '2026-12-01', amount: 50, currency: 'CHF', counterparty: 'Original Zahler', reference: '', receiptId: null, allocations: [], externalRef: '', camtImportId: null, reversalOfId: null };
      const t = await api.transactions.save({ data: { ...base, valueDate: '2026-12-02', purpose: 'Rechnung Dezember Wartung' } as never });
      expect(await api.transactions.get(t.id)).toMatchObject({ valueDate: '2026-12-02', purpose: 'Rechnung Dezember Wartung' });
      expect((await api.transactions.list({ page: 1, pageSize: 50, search: 'Dezember Wartung' })).items.map((x) => x.id)).toContain(t.id);
      expect(await api.transactions.save({ data: base as never })).toMatchObject({ valueDate: null, purpose: '' });
    });
  });

  describe('Konfigurierbare Status je Bereich (Altversion CMX Projects)', () => {
    const stripT = <T extends { id: string }>(t: T) => {
      const { id: _i, version: _v, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, ...data } = t as unknown as Record<string, unknown>;
      return data;
    };
    it('Startwerte mit Grundbedeutung; eigener Status steuert die Grundbedeutung des Tickets', async () => {
      const base = await api.lookups.list('project.ticketStatus');
      expect(base.map((l) => [l.label, l.category])).toEqual([['Offen', 'open'], ['In Bearbeitung', 'in_progress'], ['Wartet', 'waiting'], ['Abgeschlossen', 'closed']]);
      expect((await api.lookups.list('project.taskStatus')).map((l) => l.category)).toEqual(['open', 'in_progress', 'done']);
      expect(await code(api.lookups.create('project.ticketStatus', 'Ohne Bedeutung'))).toBe('validation');
      expect(await code(api.lookups.create('project.ticketStatus', 'Falsch', { category: 'done' }))).toBe('validation');
      expect(await code(api.lookups.create('contact.category', 'Mit Bedeutung', { category: 'open' }))).toBe('validation');
      const kunde = await api.lookups.create('project.ticketStatus', 'Wartet auf Kunde', { category: 'waiting' });
      expect(kunde.category).toBe('waiting');

      const t = (await api.tickets.list({ page: 1, pageSize: 10 })).items.find((x) => x.status === 'open')!;
      expect(t.statusId).toBe(base[0]!.id);
      const t2 = await api.tickets.save({ id: t.id, expectedVersion: t.version, data: { ...stripT(t), statusId: kunde.id } as never });
      expect(t2).toMatchObject({ status: 'waiting', statusId: kunde.id });
      expect((await api.tickets.list({ page: 1, pageSize: 10, filters: { status: 'Wartet auf Kunde' } })).items.map((x) => x.id)).toEqual([t.id]);
      expect((await api.tickets.list({ page: 1, pageSize: 10, filters: { statusId: kunde.id } })).total).toBe(1);
      // Ohne statusId (ältere Clients) bleibt der eigene Status, solange die Bedeutung gleich ist
      const t3 = await api.tickets.save({ id: t.id, expectedVersion: t2.version, data: { ...stripT(t2), statusId: null } as never });
      expect(t3.statusId).toBe(kunde.id);
      // Nur die Grundbedeutung geändert (z. B. Kanban nach Bedeutung) → erster Status dieser Bedeutung
      const t4 = await api.tickets.save({ id: t.id, expectedVersion: t3.version, data: { ...stripT(t3), status: 'closed' } as never });
      expect(t4).toMatchObject({ status: 'closed', statusId: base[3]!.id });
      // Status einer anderen Tabelle ist ungültig
      const taskStatus = (await api.lookups.list('project.taskStatus'))[0]!;
      expect(await code(api.tickets.save({ id: t.id, expectedVersion: t4.version, data: { ...stripT(t4), statusId: taskStatus.id } as never }))).toBe('validation');
      // Grundbedeutung: verwendet → gesperrt, unbenutzt → änderbar
      await api.tickets.save({ id: t.id, expectedVersion: t4.version, data: { ...stripT(t4), statusId: kunde.id } as never });
      expect(await code(api.lookups.update(kunde.id, { category: 'open' }))).toBe('conflict');
      const leer = await api.lookups.create('project.ticketStatus', 'Neu eingegangen', { category: 'open' });
      expect((await api.lookups.update(leer.id, { category: 'in_progress' })).category).toBe('in_progress');
    });
    it('Aufgaben und Projekte: Startstatus und eigener Status', async () => {
      const review = await api.lookups.create('project.taskStatus', 'Review', { category: 'in_progress' });
      const task = (await api.tasks.list({ page: 1, pageSize: 10 })).items[0]!;
      const saved = await api.tasks.save({ id: task.id, expectedVersion: task.version, data: { ...stripT(task), statusId: review.id } as never });
      expect(saved).toMatchObject({ status: 'in_progress', statusId: review.id });
      const created = await api.projects.save({ data: { name: 'Status-Test', description: '', status: 'on_hold', progress: 0, startDate: null, dueDate: null, contactId: null, groupId: null, responsibleUserId: null, fileIds: [] } as never });
      const pausiert = (await api.lookups.list('project.status')).find((l) => l.category === 'on_hold')!;
      expect(created.statusId).toBe(pausiert.id);
    });
  });

  describe('Tresor mit Ende-zu-Ende-Verschlüsselung (Altversion 6.3)', () => {
    it('Server sieht nur Chiffretext; Passphrase ändern behält Inhalte; Zurücksetzen löscht nur E2E-Einträge', async () => {
      expect(await api.vault.e2e.get()).toBeNull();
      const { setup, key } = await createE2EVault('sehr geheime Passphrase', 100_000);
      const title = await encryptE2EText(key, 'Bankzugang', 'title');
      const text = await encryptE2EText(key, 'PIN 1234', 'text');
      expect(await code(api.vault.saveNote({ data: { title, text, e2e: true } }))).toBe('validation'); // noch nicht eingerichtet
      const s1 = await api.vault.e2e.save(setup);
      expect(s1).toMatchObject({ ...setup, version: 1 });
      expect(await code(api.vault.e2e.save(setup))).toBe('conflict');
      expect(await code(api.vault.saveNote({ data: { title: 'Klartext', text: 'auch Klartext', e2e: true } }))).toBe('validation');
      const note = await api.vault.saveNote({ data: { title, text, e2e: true } });
      expect(note.e2e).toBe(true);
      const loaded = await api.vault.getNote(note.id);
      expect(loaded.title).toBe(title);
      expect(await decryptE2EText(key, loaded.text, 'text')).toBe('PIN 1234');
      expect(await code(api.vault.saveNote({ id: note.id, expectedVersion: loaded.version, data: { title: 'jetzt offen', text: 'x' } }))).toBe('validation');
      // Datei: Name und Inhalt verschlüsselt
      const fileTitle = await encryptE2EText(key, 'konto.pdf', 'title');
      const enc = await encryptE2EBytes(key, new TextEncoder().encode('%PDF geheim'));
      expect(await code(api.vault.upload(new File([new TextEncoder().encode('klar')], 'x.bin'), undefined, undefined, { e2eTitle: fileTitle }))).toBe('validation');
      const f = await api.vault.upload(new File([enc as BlobPart], 'verschluesselt.bin', { type: 'application/octet-stream' }), undefined, undefined, { e2eTitle: fileTitle });
      expect(f).toMatchObject({ e2e: true, title: fileTitle, mimeType: 'application/octet-stream' });
      const blob = new Uint8Array(await (await api.vault.download(f.id)).arrayBuffer());
      expect(new TextDecoder().decode(await decryptE2EBytes(key, blob))).toBe('%PDF geheim');
      // Passphrase ändern: gleicher Datenschlüssel
      const s2 = await api.vault.e2e.save(await rewrapE2EVault(await unlockE2EVault('sehr geheime Passphrase', s1), 'andere lange Passphrase', 100_000), s1.version);
      expect(s2.version).toBe(2);
      const k2 = await unlockE2EVault('andere lange Passphrase', (await api.vault.e2e.get())!);
      expect(await decryptE2EText(k2, loaded.title, 'title')).toBe('Bankzugang');
      await expect(unlockE2EVault('sehr geheime Passphrase', s2)).rejects.toBeInstanceOf(E2EPassphraseError);
      // Passphrase vergessen: nur E2E-Einträge weg, normale bleiben
      const normal = await api.vault.saveNote({ data: { title: 'Normal', text: 'bleibt' } });
      expect(await api.vault.e2e.reset()).toEqual({ removed: 2 });
      expect((await api.vault.list()).map((x) => x.id)).toEqual([normal.id]);
      expect(await api.vault.e2e.get()).toBeNull();
    });
  });

  describe('PDF-Signatur mit eigenem Zertifikat (Altversion 3.4)', () => {
    it('Zertifikat erzeugen (Administration), Beleg-PDF signieren, Ein/Aus, erneuern', async () => {
      const doc = new PdfDocument({ title: 'Rechnung' });
      doc.addPage().text(50, 50, 'Rechnung RE-1');
      const pdf = doc.toBytes();
      expect(await api.signing.status()).toEqual({ certificate: null, enabled: false });
      expect(await code(api.signing.sign(pdf, { reason: 'Rechnung RE-1', fileName: 're-1.pdf' }))).toBe('validation');
      await h().setRole('member');
      expect(await code(api.signing.renew())).toBe('forbidden');
      await h().setRole('admin');
      const st = await api.signing.renew();
      expect(st.enabled).toBe(true);
      expect(st.certificate!.subject).toContain('CN=');
      expect(st.certificate!.pem).toMatch(/^-----BEGIN CERTIFICATE-----/);
      expect(new Date(st.certificate!.notAfter).getTime() - Date.now()).toBeGreaterThan(4 * 365 * 86400_000);
      await h().setRole('member');
      const signed = await api.signing.sign(pdf, { reason: 'Rechnung RE-1', fileName: 're-1.pdf' });
      const parts = pdfSignatureParts(signed)!;
      expect(parts.byteRange[2]! + parts.byteRange[3]!).toBe(signed.length);
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', parts.signed as BufferSource));
      expect(Buffer.from(parts.cms).includes(Buffer.from(digest))).toBe(true);
      expect(new TextDecoder('latin1').decode(signed)).toContain('/SubFilter /adbe.pkcs7.detached');
      expect(await code(api.signing.sign(new TextEncoder().encode('kein pdf'), { reason: 'x', fileName: 'x.pdf' }))).toBe('validation');
      expect(await code(api.signing.sign(signed, { reason: 'x', fileName: 'x.pdf' }))).toBe('validation');
      await h().setRole('admin');
      expect((await api.signing.setEnabled(false)).enabled).toBe(false);
      expect(await code(api.signing.sign(pdf, { reason: 'x', fileName: 'x.pdf' }))).toBe('validation');
      const renewed = await api.signing.renew();
      expect(renewed.enabled).toBe(false);
      expect(renewed.certificate!.fingerprint).not.toBe(st.certificate!.fingerprint);
    });
  });

  describe('Freigaben je Eintrag und organisatorische Gruppen (Altversion CMX Projects)', () => {
    const strip = <T extends { id: string }>(t: T) => {
      const { id: _i, version: _v, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, myAccess: _m, ...data } = t as unknown as Record<string, unknown>;
      return data as unknown as Omit<T, 'id' | 'version' | 'createdAt' | 'updatedAt' | 'createdBy' | 'updatedBy' | 'deletedAt' | 'archived' | 'myAccess'>;
    };
    const projectData = (name: string) => ({ name, description: '', status: 'planned', progress: 0, startDate: null, dueDate: null, contactId: null, groupId: null, responsibleUserId: null, fileIds: [] }) as never;
    it('Freigabe an Gruppe: unsichtbar ohne Mitgliedschaft, Stufen lesen/kommentieren/bearbeiten/verwalten, Aufgaben erben', async () => {
      const me = (await api.auth.session())!.user.id;
      const g = (await api.lookups.list('project.group'))[0]!;
      const p = await api.projects.save({ data: projectData('Vertrauliches Projekt') });
      expect(p.myAccess).toBe('manage');
      const task = await api.tasks.save({ data: { title: 'Vertrauliche Aufgabe', description: '', status: 'open', priority: 'normal', projectId: p.id, startDate: null, dueDate: null, progress: 0, responsibleUserId: null, timeSpentMinutes: 0, parentTaskId: null, isMilestone: false, dependsOnIds: [] } as never });
      expect(await code(api.grants.set('project', p.id, [{ subjectType: 'group', subjectId: g.id, level: 'read' }, { subjectType: 'group', subjectId: g.id, level: 'edit' }]))).toBe('validation');
      expect(await code(api.grants.set('project', p.id, [{ subjectType: 'group', subjectId: (await api.lookups.list('contact.category'))[0]!.id, level: 'read' }]))).toBe('validation');
      expect(await api.grants.set('project', p.id, [{ subjectType: 'group', subjectId: g.id, level: 'read' }])).toEqual([{ subjectType: 'group', subjectId: g.id, level: 'read' }]);

      await h().setRole('member');
      expect(await code(api.projects.get(p.id))).toBe('not_found');
      expect((await api.projects.list({ page: 1, pageSize: 200 })).items.some((x) => x.id === p.id)).toBe(false);
      expect(await code(api.tasks.get(task.id))).toBe('not_found');
      expect(await code(api.grants.list('project', p.id))).toBe('not_found');
      expect((await api.search('Vertrauliche')).length).toBe(0);
      expect(await code(api.groups.setMembers(g.id, [me]))).toBe('forbidden');

      await h().setRole('admin');
      expect(await api.groups.setMembers(g.id, [me])).toEqual([me]);
      await h().setRole('member');
      const seen = await api.projects.get(p.id);
      expect(seen.myAccess).toBe('read');
      expect((await api.tasks.get(task.id)).myAccess).toBe('read');
      expect(await code(api.projects.save({ id: p.id, expectedVersion: seen.version, data: { ...strip(seen), name: 'Geändert' } }))).toBe('forbidden');
      const own = (text: string) => ({ id: crypto.randomUUID(), subjectId: null, date: '2026-12-22', time: '', text });
      expect(await code(api.notes.save('project', p.id, [own('Hallo')]))).toBe('forbidden');
      expect(await code(api.grants.set('project', p.id, []))).toBe('forbidden');

      await h().setRole('admin');
      await api.grants.set('project', p.id, [{ subjectType: 'group', subjectId: g.id, level: 'comment' }]);
      await api.grants.set('task', task.id, [{ subjectType: 'user', subjectId: me, level: 'edit' }]);
      await h().setRole('member');
      // Freigabe „Kommentieren“: eigene interne Notizen ja, übrige Felder nein (fremde Notizen: tests/server/internal-notes.test.ts)
      const before = await api.projects.get(p.id);
      const n1 = await api.notes.save('project', p.id, [own('Darf kommentieren')], { expectedVersion: before.version });
      expect(n1.notes!.map((n) => [n.text, n.authorUserId])).toEqual([['Darf kommentieren', me]]);
      expect(n1.name).toBe(before.name);
      expect(await code(api.notes.save('project', p.id, [], { expectedVersion: before.version }))).toBe('conflict');
      expect(await code(api.projects.save({ id: p.id, expectedVersion: seen.version, data: { ...strip(seen), name: 'Geändert' } }))).toBe('forbidden');
      // höchste Stufe aus Aufgabe und Projekt zählt
      const t2 = await api.tasks.get(task.id);
      expect(t2.myAccess).toBe('edit');
      expect((await api.tasks.save({ id: t2.id, expectedVersion: t2.version, data: { ...strip(t2), title: 'Darf bearbeiten' } })).title).toBe('Darf bearbeiten');

      // Verantwortliche verwalten immer; Freigaben entfernen öffnet den Eintrag wieder
      await h().setRole('admin');
      const p2 = await api.projects.get(p.id);
      await api.projects.save({ id: p.id, expectedVersion: p2.version, data: { ...strip(p2), responsibleUserId: me } });
      await h().setRole('member');
      expect((await api.projects.get(p.id)).myAccess).toBe('manage');
      await api.grants.set('project', p.id, []);
      await api.grants.set('task', task.id, []);
      const audit = (await api.audit('project', p.id)).map((x) => x.summary).join(' | ');
      expect(audit).toContain('Freigaben entfernt');
    });
  });

  describe('Zahlungen: mehrere Zuordnungen und offener Rest (Altversion)', () => {
    const uid = () => crypto.randomUUID();
    const txData = (amount: number, extra: Partial<PaymentTransactionInput> = {}): PaymentTransactionInput => ({ bankAccountId: null, bookingDate: '2026-11-25', amount, currency: 'CHF', counterparty: 'Bergwerk Studio', reference: 'Sammelzahlung', receiptId: null, allocations: [], externalRef: '', camtImportId: null, reversalOfId: null, ...extra });
    const strip = (t: PaymentTransaction): PaymentTransactionInput => {
      const { id: _i, version: _v, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, ...data } = t;
      return data;
    };
    it('Kopie: Betreff aus der Nummer des Originals wird zur neuen Nummer, ein eigener Betreff bleibt', async () => {
      const src = await api.receipts.get(sid(5, 2));
      const { id: _i, version: _v, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, ...data } = src;
      const auto = await api.receipts.save({ data: { ...data, number: '', subject: '', fileIds: [], notes: [] } });
      expect(auto.subject).toBe(auto.number);
      const copy = await api.receipts.duplicate(auto.id);
      expect(copy.number).not.toBe(auto.number);
      expect(copy.subject).toBe(copy.number);
      expect((await api.receipts.duplicate(src.id)).subject).toBe(src.subject);
      expect((await api.receipts.get(auto.id)).subject).toBe(auto.number);
    });
    it('verteilt eine Zahlung auf zwei Belege; Rest bleibt offen, Belegstatus folgt (auch Papierkorb)', async () => {
      const a = await api.receipts.get(sid(5, 2));
      const b = await api.receipts.duplicate(a.id);
      const gross = receiptTotals(a).gross;
      const t = await api.transactions.save({ data: txData(2000, { allocations: [{ id: uid(), receiptId: a.id, amount: gross }, { id: uid(), receiptId: b.id, amount: 500 }] }) });
      expect(t.receiptId).toBe(a.id);
      expect(t.allocations.map((x) => x.amount)).toEqual([gross, 500]);
      expect(allocationSummary(t).remaining).toBe(Math.round((2000 - gross - 500) * 100) / 100);
      expect(transactionState(t)).toBe('partial');
      const ra = await api.receipts.get(a.id);
      expect(ra).toMatchObject({ paymentStatus: 'paid', paidOn: '2026-11-25' });
      expect(receiptTotals(ra).open).toBe(0);
      const rb = await api.receipts.get(b.id);
      expect(rb.paymentStatus).toBe('partial');
      expect(receiptTotals(rb).open).toBe(Math.round((gross - 500) * 100) / 100);
      expect(rb.assignedPayments).toEqual([{ transactionId: t.id, date: '2026-11-25', amount: 500, counterparty: 'Bergwerk Studio' }]);
      expect((await api.transactions.list({ page: 1, pageSize: 50, filters: { state: 'Teilzuordnung' } })).items.map((x) => x.id)).toEqual([t.id]);
      expect((await api.transactions.list({ page: 1, pageSize: 50, filters: { state: 'Zugeordnet' } })).items.map((x) => x.id)).not.toContain(t.id);
      // Zuordnung zu B entfernen → B wieder offen
      const t2 = await api.transactions.save({ id: t.id, expectedVersion: t.version, data: { ...strip(t), allocations: t.allocations.filter((x) => x.receiptId === a.id) } });
      expect((await api.receipts.get(b.id)).paymentStatus).toBe('open');
      // Zahlung in den Papierkorb → A wieder offen; wiederherstellen → bezahlt
      await api.transactions.remove(t2.id);
      expect(await api.receipts.get(a.id)).toMatchObject({ paymentStatus: 'open', paidOn: null, assignedPayments: [] });
      await api.transactions.restore(t2.id);
      expect((await api.receipts.get(a.id)).paymentStatus).toBe('paid');
      // Kopie einer Zahlung übernimmt keine Zuordnung
      expect((await api.transactions.duplicate(t2.id)).allocations).toEqual([]);
      expect((await api.audit('receipt', a.id)).map((x) => x.summary).join(' | ')).toContain('Zahlungszuordnung');
    });
    it('prüft Summe, Vorzeichen, Doppelzuordnung und Währung; ältere Clients mit receiptId', async () => {
      const a = await api.receipts.get(sid(5, 2));
      const issues = async (data: PaymentTransactionInput) => {
        try {
          await api.transactions.save({ data });
          return [];
        } catch (e) {
          return ((e as ApiError).fieldErrors ?? []).map((f) => f.field);
        }
      };
      expect(await issues(txData(100, { allocations: [{ id: uid(), receiptId: a.id, amount: 150 }] }))).toContain('allocations');
      expect(await issues(txData(-100, { allocations: [{ id: uid(), receiptId: a.id, amount: 50 }] }))).toContain('allocations.0');
      expect(await issues(txData(100, { allocations: [{ id: uid(), receiptId: a.id, amount: 20 }, { id: uid(), receiptId: a.id, amount: 30 }] }))).toContain('allocations.1');
      expect(await issues(txData(100, { currency: 'EUR', allocations: [{ id: uid(), receiptId: a.id, amount: 20 }] }))).toContain('allocations.0');
      const legacy = await api.transactions.save({ data: txData(80, { receiptId: a.id }) });
      expect(legacy.allocations).toEqual([expect.objectContaining({ receiptId: a.id, amount: 80 })]);
      expect(transactionState(legacy)).toBe('assigned');
      expect((await api.receipts.get(a.id)).paymentStatus).toBe('partial');
    });
  });

  describe('O7: CAMT-Import mit automatischer Zuordnung', () => {
    const IBAN = 'CH9300762011623852957';
    const file = (xml: string, name = 'auszug.xml') => new File([xml], name, { type: 'application/xml' });
    it('ordnet Gutschrift mit Rechnungsnummer und exaktem Betrag zu, Rest bleibt manuell', async () => {
      const inv = await api.receipts.get(sid(5, 2));
      expect(inv.number).toBe('ENT-02');
      const xml = camt053(IBAN, [
        { amount: 765.35, credit: true, date: '2026-11-20', ref: 'Rechnung ENT-02 Hosting', party: 'Bergwerk Studio', acctSvcrRef: 'B-1' },
        { amount: 100, credit: true, date: '2026-11-21', ref: 'ENT-02 Teilzahlung', party: 'Bergwerk Studio', acctSvcrRef: 'B-2' },
        { amount: 49.9, credit: false, date: '2026-11-22', ref: 'Lastschrift', party: 'Testlieferant', acctSvcrRef: 'B-3' },
      ]);
      const r = await api.transactions.importCamt(file(xml));
      expect(r).toMatchObject({ transactionCount: 3, matchedCount: 1, duplicateCount: 0, simulated: false });
      const paid = await api.receipts.get(sid(5, 2));
      expect(paid).toMatchObject({ paymentStatus: 'paid', paidOn: '2026-11-20' });
      const tx = (await api.transactions.list({ page: 1, pageSize: 50 })).items;
      expect(tx.find((t) => t.externalRef === 'B-1')).toMatchObject({ receiptId: sid(5, 2), amount: 765.35, counterparty: 'Bergwerk Studio', bankAccountId: sid(8, 1) });
      expect(tx.find((t) => t.externalRef === 'B-2')?.receiptId).toBeNull();
      expect(tx.find((t) => t.externalRef === 'B-3')).toMatchObject({ amount: -49.9, counterparty: 'Testlieferant', receiptId: null });
      expect((await api.transactions.imports())[0]).toMatchObject({ fileName: 'auszug.xml', matchedCount: 1 });
    });
    it('Importvorschau (Altversion): prüft ohne zu buchen, zeigt Zuordnung, Duplikate und bereits importierte Datei', async () => {
      const xml = camt053(IBAN, [
        { amount: 765.35, credit: true, date: '2026-11-20', ref: 'Rechnung ENT-02 Hosting', party: 'Bergwerk Studio', acctSvcrRef: 'P-1' },
        { amount: 12, credit: true, date: '2026-11-21', ref: 'Unklar', party: 'Jemand', acctSvcrRef: 'P-2' },
      ]);
      const before = (await api.transactions.list({ page: 1, pageSize: 50 })).total;
      const pv = await api.transactions.previewCamt(file(xml, 'vorschau.xml'));
      expect(pv).toMatchObject({ fileName: 'vorschau.xml', alreadyImported: false, newCount: 2, matchedCount: 1, duplicateCount: 0 });
      expect(pv.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(pv.entries[0]).toMatchObject({ status: 'new', match: { number: 'ENT-02' }, account: IBAN });
      expect(pv.entries[1]).toMatchObject({ status: 'new', match: null });
      expect((await api.transactions.list({ page: 1, pageSize: 50 })).total).toBe(before);
      expect((await api.receipts.get(sid(5, 2))).paymentStatus).not.toBe('paid');
      await api.transactions.importCamt(file(xml, 'vorschau.xml'));
      const again = await api.transactions.previewCamt(file(xml, 'vorschau.xml'));
      expect(again).toMatchObject({ alreadyImported: true, newCount: 0, duplicateCount: 2, matchedCount: 0 });
    });
    it('gleiche Datei zweimal → abgewiesen; gleiche Bankreferenz in neuer Datei → übersprungen', async () => {
      const e = { amount: 10, credit: true, date: '2026-11-20', ref: 'x', party: 'A', acctSvcrRef: 'D-1' };
      await api.transactions.importCamt(file(camt053(IBAN, [e])));
      expect(await code(api.transactions.importCamt(file(camt053(IBAN, [e]))))).toBe('duplicate');
      const r = await api.transactions.importCamt(file(camt053(IBAN, [e, { ...e, acctSvcrRef: 'D-2' }]), 'zweite.xml'));
      expect(r).toMatchObject({ transactionCount: 1, duplicateCount: 1 });
    });
    it('ungültige oder gefährliche Dateien werden abgewiesen', async () => {
      expect(await code(api.transactions.importCamt(file('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><Document/>')))).toBe('validation');
      expect(await code(api.transactions.importCamt(file('kein xml')))).toBe('validation');
      expect(await code(api.transactions.importCamt(file(camt053(IBAN, []), 'auszug.pdf')))).toBe('validation');
    });
    it('ohne Importrecht kein Import', async () => {
      await h().setRole('readonly');
      expect(await code(api.transactions.importCamt(file(camt053(IBAN, []))))).toBe('forbidden');
    });
  });

  describe('Regel 146: E-Mail-Absender', () => {
    const acc = { label: '', fromAddress: 'post@example.ch', fromName: 'Muster', smtpHost: 'smtp.example.ch', smtpPort: 587, smtpTls: 'starttls' as const, smtpUser: 'post', password: 'geheim' as string | undefined, expectedVersion: 0 };
    it('erstes Konto = Standard, Pflichtfelder, Passwort bei neuem Server, Newsletter nur über Amazon SES, gewähltes Konto bleibt', async () => {
      expect(await code(api.senders.save(null, { ...acc, fromAddress: 'post' }))).toBe('validation');
      expect(await code(api.senders.save(null, { ...acc, password: undefined }))).toBe('validation');
      const a = await api.senders.save(null, acc);
      expect(a).toMatchObject({ label: 'post@example.ch', passwordConfigured: true, version: 1 });
      expect(await code(api.senders.save(null, acc))).toBe('conflict');
      expect(await code(api.senders.save(a.id, { ...acc, smtpHost: 'smtp.example.com', password: undefined, expectedVersion: 1 }))).toBe('validation');
      const o = await api.senders.overview();
      expect(JSON.stringify(o)).not.toContain('geheim');
      expect(o).toMatchObject({ choice: { standard: a.id }, from: { reports: 'post@example.ch', alarms: 'post@example.ch' } });
      expect(await code(api.senders.choose({ ...o.choice, newsletter: a.id, expectedVersion: o.version }))).toBe('validation');
      expect(await code(api.senders.remove(a.id))).toBe('conflict');
      const b = await api.senders.choose({ ...o.choice, standard: null, expectedVersion: o.version });
      expect(b.from.reports).toBeNull();
      expect(await code(api.senders.choose({ ...o.choice, expectedVersion: o.version }))).toBe('conflict');
      await api.senders.remove(a.id);
      expect((await api.senders.overview()).accounts).toEqual([]);
    });
    it('nur für die Administration', async () => {
      await h().setRole('member');
      expect(await code(api.senders.overview())).toBe('forbidden');
      expect(await code(api.senders.save(null, acc))).toBe('forbidden');
    });
  });

  describe('Regel 133: Belegeingang, Lieferantenrechnungen im Bankabgleich, Unterlagen pro Jahr', () => {
    const inbox = { label: 'Belege', enabled: false, imapHost: 'imap.example.ch', imapPort: 993, imapTls: 'imaps' as const, imapFolder: 'INBOX', username: 'belege@example.ch', responsibleUserId: null as string | null, password: 'geheim', expectedVersion: 0 };
    it('Postfach: Pflichtfelder, Passwort bei neuem Server, keine Dublette, nie im Klartext', async () => {
      expect(await code(api.receiptInboxes.save(null, inbox))).toBe('validation'); // ohne zuständige Person
      inbox.responsibleUserId = (await api.receipts.get(sid(5, 2))).responsibleUserId;
      expect(await code(api.receiptInboxes.save(null, { ...inbox, imapHost: '' }))).toBe('validation');
      expect(await code(api.receiptInboxes.save(null, { ...inbox, password: undefined }))).toBe('validation');
      const b = await api.receiptInboxes.save(null, inbox);
      expect(b).toMatchObject({ label: 'Belege', passwordConfigured: true, version: 1 });
      expect(JSON.stringify(await api.receiptInboxes.list())).not.toContain('geheim');
      expect(await code(api.receiptInboxes.save(null, inbox))).toBe('conflict');
      // das gespeicherte Passwort geht nie an einen anderen Server
      expect(await code(api.receiptInboxes.save(b.id, { ...inbox, imapHost: 'imap.example.com', password: undefined, expectedVersion: 1 }))).toBe('validation');
      expect((await api.receiptInboxes.save(b.id, { ...inbox, label: 'Rechnungen', password: undefined, expectedVersion: 1 })).label).toBe('Rechnungen');
      await api.receiptInboxes.remove(b.id);
      expect(await api.receiptInboxes.list()).toEqual([]);
    });
    it('Postfächer verwaltet nur die Administration', async () => {
      await h().setRole('member');
      expect(await code(api.receiptInboxes.list())).toBe('forbidden');
      expect(await code(api.receiptInboxes.save(null, inbox))).toBe('forbidden');
    });
    it('Belastung nur mit gleichem Betrag wird nicht von selbst zugeordnet; das Jahr der Ablage ist wählbar', async () => {
      const { id, version, ...data } = await api.receipts.get(sid(5, 2));
      const bill = await api.receipts.save({ id, expectedVersion: version, data: { ...data, area: 'purchase', origin: 'received', status: 'accepted', paymentStatus: 'open', qrStandard: 'none', filingYear: 2025 } });
      expect(bill).toMatchObject({ area: 'purchase', filingYear: 2025 });
      expect(await code(api.receipts.save({ id, expectedVersion: bill.version, data: { ...bill, filingYear: 12 } }))).toBe('validation');
      const xml = camt053('CH9300762011623852957', [{ amount: 765.35, credit: false, date: '2026-12-20', ref: 'Zahlung', party: 'Bergwerk Studio', acctSvcrRef: 'L-1' }]);
      expect(await api.transactions.importCamt(new File([xml], 'belastung.xml', { type: 'application/xml' }))).toMatchObject({ transactionCount: 1, matchedCount: 0 });
      expect((await api.receipts.get(id)).paymentStatus).toBe('open');
    });
    it('Download pro Jahr heisst «Buchhaltung JJJJ.zip» und braucht eine Anmeldung', async () => {
      const z = await api.bookkeeping.yearZip(2026);
      expect(z.fileName).toBe('Buchhaltung 2026.zip');
      expect(new TextDecoder().decode((await z.blob.arrayBuffer()).slice(0, 2))).toBe('PK');
      await h().signOut();
      expect(await code(api.bookkeeping.yearZip(2026))).not.toBe('ok');
    });
    it('Regel 135: Übergabe erst mit gewähltem Programm, Einstellungen mit Version und nur für die Administration', async () => {
      const s = await api.bookkeeping.settings();
      expect(s).toMatchObject({ program: null, version: 0, bexio: { company: null, secretConfigured: false } });
      expect(await api.bookkeeping.status(2026)).toMatchObject({ program: null, ready: false });
      expect(await code(api.bookkeeping.exportFile(2026, 'new'))).toBe('validation');
      const { bexio: _b, version: _v, ...rest } = s;
      const input = { ...rest, program: 'abacus' as const, revenue: '3400', expense: '4400', bexioClientId: '', expectedVersion: 0 };
      expect(await code(api.bookkeeping.saveSettings({ ...input, revenue: 'Ertrag' }))).toBe('validation');
      expect(await api.bookkeeping.saveSettings(input)).toMatchObject({ program: 'abacus', revenue: '3400', version: 1 });
      expect(await code(api.bookkeeping.saveSettings(input))).toBe('conflict');
      expect(await api.bookkeeping.status(2026)).toMatchObject({ program: 'abacus', ready: true });
      await h().setRole('readonly');
      expect(await code(api.bookkeeping.settings())).toBe('forbidden');
      expect(await code(api.bookkeeping.exportFile(2026, 'new'))).toBe('forbidden');
    });
  });

  describe('Regel 155: Zahlungsdatei pain.001', () => {
    const IBAN = 'CH5604835012345678009';
    const supplier = { name: 'Muster Lieferant AG', street: 'Beispielweg', houseNumber: '5', postalCode: '8000', town: 'Zürich', country: 'CH', iban: IBAN, reference: '', message: 'Rechnung ENT-02' };
    const day = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    const bill = async () => {
      const { id, version, ...data } = await api.receipts.get(sid(5, 2));
      return api.receipts.save({ id, expectedVersion: version, data: { ...data, area: 'purchase', origin: 'received', status: 'accepted', paymentStatus: 'open', qrStandard: 'none' } });
    };
    const input = (o: object = {}, details: object = {}) => ({ bankAccountId: sid(8, 1), executionDate: day, items: [{ receiptId: sid(5, 2), amount: 765.35, details: { ...supplier, ...details }, confirmed: false, ...o }] });
    const xmlOf = async (id: string) => new TextDecoder().decode(await (await api.paymentOrders.file(id)).blob.arrayBuffer());

    it('erstellt die Datei, sperrt die Rechnung und lässt sie offen, bis die Bank die Belastung meldet', async () => {
      expect(await api.paymentOrders.candidates()).toEqual([]);
      await bill();
      expect(await api.paymentOrders.candidates()).toMatchObject([{ receiptId: sid(5, 2), number: 'ENT-02', amount: 765.35, currency: 'CHF', inFile: null, similar: [], knownIbans: [] }]);
      const o = await api.paymentOrders.create(input({}, { iban: 'CH56 0483 5012 3456 7800 9' }));
      expect(o).toMatchObject({ bankAccountId: sid(8, 1), executionDate: day, items: [{ number: 'ENT-02', amount: 765.35, releasedAt: null, paid: false, details: { iban: IBAN } }] });
      const f = await api.paymentOrders.file(o.id);
      expect(f.fileName).toBe(o.fileName);
      expect(f.fileName).toMatch(new RegExp(`^Zahlung ${day} [0-9A-F]{6}\\.xml$`));
      const xml = await xmlOf(o.id);
      for (const x of ['<InstdAmt Ccy="CHF">765.35</InstdAmt>', `<IBAN>${IBAN}</IBAN>`, `<Dt>${day}</Dt>`, '<NbOfTxs>1</NbOfTxs>', '<Nm>Muster Lieferant AG</Nm>', '<TwnNm>Zürich</TwnNm>']) expect(xml).toContain(x);
      // nochmals laden gibt genau dieselbe Datei (gleiche MsgId): die Bank erkennt sie als doppelt
      expect(await xmlOf(o.id)).toBe(xml);
      expect((await api.receipts.get(sid(5, 2))).paymentStatus).toBe('open');
      expect(await api.paymentOrders.candidates()).toMatchObject([{ inFile: { orderId: o.id, fileName: o.fileName } }]);
      expect(await code(api.paymentOrders.create(input({ confirmed: true })))).toBe('duplicate');
      expect((await api.audit('receipt', sid(5, 2))).map((a) => a.summary)).toContain(`ENT-02 in Zahlungsdatei ${o.fileName}`);

      // die Mitteilung aus der Datei steht auf dem Kontoauszug: automatisch zugeordnet
      const camt = camt053('CH9300762011623852957', [{ amount: 765.35, credit: false, date: day, ref: 'Rechnung ENT-02', party: supplier.name, iban: IBAN, acctSvcrRef: 'P-1' }]);
      expect(await api.transactions.importCamt(new File([camt], 'belastung.xml', { type: 'application/xml' }))).toMatchObject({ matchedCount: 1 });
      expect((await api.paymentOrders.list())[0]!.items[0]).toMatchObject({ paid: true });
      expect(await api.paymentOrders.candidates()).toEqual([]);
      expect(await code(api.paymentOrders.release(o.id, [sid(5, 2)]))).toBe('conflict');
    });
    it('zurücknehmen macht die Rechnung frei und die alte Datei unbrauchbar', async () => {
      await bill();
      const o = await api.paymentOrders.create(input());
      expect(await code(api.paymentOrders.release(o.id, []))).toBe('validation');
      expect(await code(api.paymentOrders.release(sid(99, 1), [sid(5, 2)]))).toBe('not_found');
      expect((await api.paymentOrders.release(o.id, [sid(5, 2)])).items[0]!.releasedAt).toBeTruthy();
      expect(await code(api.paymentOrders.file(o.id))).toBe('conflict');
      const second = await api.paymentOrders.create(input());
      expect(second.fileName).not.toBe(o.fileName);
      // die alte Datei hat keinen Einfluss auf die neue
      await api.paymentOrders.release(o.id, [sid(5, 2)]);
      expect((await api.paymentOrders.candidates())[0]!.inFile).toMatchObject({ orderId: second.id });
      expect(await xmlOf(second.id)).toContain('765.35');
      expect(await api.paymentOrders.list()).toHaveLength(2);
    });
    it('erstellt nichts bei falschem Betrag, fehlenden Angaben, falschem Konto oder Datum', async () => {
      expect(await code(api.paymentOrders.create(input()))).toBe('conflict');
      const b = await bill();
      expect(await code(api.paymentOrders.create(input({ amount: 700 })))).toBe('conflict');
      for (const bad of [{ iban: '' }, { iban: 'CH5604835012345678008' }, { iban: 'CH4431999123000889012' }, { name: '' }, { town: '' }]) expect(await code(api.paymentOrders.create(input({}, bad))), JSON.stringify(bad)).toBe('validation');
      for (const bad of [{ bankAccountId: sid(8, 2) }, { bankAccountId: sid(8, 99) }, { executionDate: '2020-01-01' }, { executionDate: 'morgen' }, { items: [] }, { items: [...input().items, ...input().items] }]) expect(await code(api.paymentOrders.create({ ...input(), ...bad })), JSON.stringify(bad).slice(0, 60)).toBe('validation');
      // Entwurf: noch nicht bestätigt, also nicht zahlbar
      await api.receipts.save({ id: b.id, expectedVersion: b.version, data: { ...b, status: 'draft' } });
      expect(await api.paymentOrders.candidates()).toEqual([]);
      expect(await api.paymentOrders.list()).toEqual([]);
    });
    it('neue IBAN desselben Lieferanten muss bestätigt werden', async () => {
      const b = await bill();
      await api.paymentOrders.create(input());
      const { id: _id, version: _v, ...copy } = b;
      const next = await api.receipts.save({ data: { ...copy, number: 'ENT-90' } });
      const c = (await api.paymentOrders.candidates()).find((x) => x.receiptId === next.id)!;
      expect(c).toMatchObject({ knownIbans: [IBAN], details: { name: 'Muster Lieferant AG', iban: IBAN, reference: '' } });
      const order = (iban: string, confirmed: boolean) => api.paymentOrders.create(input({ receiptId: next.id, amount: c.amount, confirmed }, { iban }));
      expect(await code(order('CH9300762011623852957', true))).toBe('validation'); // eigenes Konto
      expect(await code(order('CH3908704016075473007', false))).toBe('validation');
      const o = await order('CH3908704016075473007', true);
      expect((await api.audit('receipt', next.id)).map((a) => a.summary)).toContain(`${next.number} in Zahlungsdatei ${o.fileName} (Warnung bestätigt)`);
    });
    it('nur mit den Rechten auf Zahlungen', async () => {
      await bill();
      const o = await api.paymentOrders.create(input());
      await h().setRole('readonly');
      expect(await code(api.paymentOrders.create(input()))).toBe('forbidden');
      expect(await code(api.paymentOrders.release(o.id, [sid(5, 2)]))).toBe('forbidden');
      expect(await code(api.paymentOrders.file(o.id))).toBe('forbidden');
    });
  });

  describe('Regel 115: Bankbuchungen im Budget', () => {
    const rent = sid(62, 1);
    const debit = (date: string, ref: string, o = {}) => ({ amount: 2400, credit: false, date, ref: 'Miete', party: 'Immo Muster AG', iban: 'CH5604835012345678009', acctSvcrRef: ref, ...o });
    const load = (name: string, ...e: ReturnType<typeof debit>[]) => api.transactions.importCamt(new File([camt053('CH9300762011623852957', e)], name, { type: 'application/xml' }));
    const by = async (ref: string) => {
      const id = (await api.transactions.list({ page: 1, pageSize: 100 })).items.find((t) => t.externalRef === ref)!.id;
      return (await api.budgetBookings.list()).find((t) => t.id === id)!;
    };

    it('erste Zuordnung von Hand, danach automatisch; entfernen bleibt entfernt', async () => {
      await load('okt.xml', debit('2026-10-01', 'M-10'), debit('2026-11-02', 'M-11'));
      // ohne Vorbild nur ein Vorschlag aus Betrag und Fälligkeit
      expect(await by('M-10')).toMatchObject({ booking: null, counterpartyIban: 'CH5604835012345678009', suggestion: { kind: 'item', budgetItemId: rent, sure: false } });
      const first = await by('M-10');
      expect(await api.budgetBookings.save(first.id, { state: 'assigned', shares: [{ budgetItemId: rent, amount: -2400 }] })).toMatchObject({ booking: { origin: 'manual' }, also: 1 });
      expect((await by('M-11')).booking).toMatchObject({ state: 'assigned', origin: 'auto', sourceTransactionId: first.id, shares: [{ budgetItemId: rent, amount: -2400 }] });

      // beim nächsten Import erkannt; die Antwort sagt nichts über das Budget
      expect(JSON.stringify(await load('dez.xml', debit('2026-12-01', 'M-12', { amount: 2450 }), debit('2026-12-02', 'M-13', { amount: 9000 })))).not.toMatch(/budget/i);
      const dec = await by('M-12');
      expect(dec.booking).toMatchObject({ origin: 'auto', shares: [{ budgetItemId: rent, amount: -2450 }] });
      expect(await by('M-13')).toMatchObject({ booking: null, suggestion: { budgetItemId: rent, sure: false } });
      expect((await api.audit('budget', rent)).map((a) => a.summary)).toContain('Bankbuchung vom 01.12.2026 automatisch zugeordnet');

      await api.budgetBookings.save(dec.id, { state: 'dismissed', shares: [] });
      await load('spaeter.xml', debit('2026-12-20', 'M-14', { amount: 5, party: 'Andere' }));
      expect(await by('M-12')).toMatchObject({ booking: { state: 'dismissed', shares: [] }, suggestion: null });
    });

    it('Umbuchung auf das eigene Konto, Aufteilung, ungültige Eingaben, gelöschter Posten', async () => {
      await load('um.xml', debit('2026-12-03', 'U-1', { iban: 'CH4431999123000889012', party: 'Eigener Betrieb GmbH' }), debit('2026-12-04', 'U-2', { party: 'Sammel AG', iban: undefined }));
      expect((await by('U-1')).booking).toMatchObject({ state: 'transfer', origin: 'auto', shares: [] });
      const t = await by('U-2');
      const other = sid(62, 3);
      const save = (shares: { budgetItemId: string; amount: number }[], id = t.id) => code(api.budgetBookings.save(id, { state: 'assigned', shares }));
      expect(await save([{ budgetItemId: rent, amount: -2000 }, { budgetItemId: other, amount: -400 }])).toBe('ok');
      for (const bad of [[], [{ budgetItemId: rent, amount: 2400 }], [{ budgetItemId: rent, amount: -2401 }], [{ budgetItemId: sid(62, 99), amount: -1 }]]) expect(await save(bad)).toBe('validation');
      expect(await save([{ budgetItemId: rent, amount: -1 }], sid(99, 99))).toBe('not_found');
      expect((await by('U-2')).booking!.shares).toHaveLength(2);
      const item = await api.budgetItems.get(rent);
      await api.budgetItems.remove(rent, item.version);
      expect(await save([{ budgetItemId: rent, amount: -2400 }])).toBe('validation');
    });

    it('ohne Recht „budget“ weder lesen noch schreiben; Zahlung und Verlauf verraten nichts', async () => {
      await load('okt.xml', debit('2026-10-01', 'M-10'));
      const t = await by('M-10');
      await api.budgetBookings.save(t.id, { state: 'assigned', shares: [{ budgetItemId: rent, amount: -2400 }] });
      for (const role of ['member', 'readonly'] as const) {
        await h().setRole(role);
        expect(await code(api.budgetBookings.list()), role).toBe('forbidden');
        expect(await code(api.budgetBookings.save(t.id, { state: 'dismissed', shares: [] })), role).toBe('forbidden');
        const seen = JSON.stringify([await api.transactions.get(t.id), await api.audit('transaction', t.id).catch(() => null)]);
        expect(seen, role).not.toMatch(/budget|Miete Büro/i);
      }
    });
  });

  describe('Regel 137: Belegpositionen', () => {
    const blank = { title: '', articleId: null, variantId: null, serverId: null, instanceId: null, quantity: 1, unitPrice: 10, discountPercent: null, vatPercent: 8.1, note: '' };
    it('Instanz speichern und kopieren; Artikel, Server und Instanz nur ausgewählt', async () => {
      const { id, version, ...data } = await api.receipts.get(sid(5, 1));
      const instanceId = (await api.instances.list({ page: 1, pageSize: 5 })).items[0]!.id;
      const add = (p: Record<string, unknown>) => ({ ...data, positions: [...data.positions, { ...blank, id: sid(99, 7), ...p }] }) as never;
      for (const kind of ['article', 'server', 'instance']) expect(await code(api.receipts.save({ id, expectedVersion: version, data: add({ kind, title: 'Susi' }) })), kind).toBe('validation');
      const saved = await api.receipts.save({ id, expectedVersion: version, data: add({ kind: 'instance', instanceId }) });
      expect(saved.positions.at(-1)).toMatchObject({ kind: 'instance', instanceId, title: '', vatPercent: 8.1 });
      const copy = await api.receipts.duplicate(id);
      expect(copy.positions.at(-1)).toMatchObject({ kind: 'instance', instanceId });
    });
    it('Texte und Abschnitte sind Nachschlagewerte mit Notiz; der Beleg behält seine Kopie', async () => {
      const v = await api.lookups.create('receipt.text', 'Zahlbar innert 10 Tagen');
      expect(await api.lookups.update(v.id, { description: 'Ohne Abzug' })).toMatchObject({ description: 'Ohne Abzug' });
      const { id, version, ...data } = await api.receipts.get(sid(5, 1));
      await api.receipts.save({ id, expectedVersion: version, data: { ...data, positions: [{ ...blank, id: sid(99, 8), kind: 'text', title: v.label, note: 'Ohne Abzug', quantity: null, unitPrice: null, vatPercent: null }] } as never });
      await api.lookups.update(v.id, { label: 'Zahlbar innert 30 Tagen', description: 'Neu' });
      expect((await api.receipts.get(id)).positions[0]).toMatchObject({ title: 'Zahlbar innert 10 Tagen', note: 'Ohne Abzug' });
      await api.lookups.create('receipt.section', 'Einmalige Kosten');
      await api.lookups.remove(v.id);
    });
  });

  describe('O10/O14: Tresor und Zugangsdaten', () => {
    it('Zugangsdaten: Passwort nie im Datensatz, nur per reveal; bleibt bei Änderung erhalten', async () => {
      const data = { title: 'Wartungszugang', serverId: sid(7, 1), instanceId: null, username: 'wartung', address: 'ssh://node-1.example.invalid', port: 22, notes: '', sharedWithUserIds: [], password: 'Pw-Test-1' };
      const c = await api.credentials.save({ data });
      expect(c).toMatchObject({ title: 'Wartungszugang', username: 'wartung', hasPassword: true, canEdit: true });
      expect(c).not.toHaveProperty('password');
      expect((await api.credentials.reveal(c.id, 'show')).password).toBe('Pw-Test-1');
      const c2 = await api.credentials.save({ id: c.id, expectedVersion: c.version, data: { ...data, title: 'Neu', password: null } });
      expect((await api.credentials.reveal(c2.id, 'copy')).password).toBe('Pw-Test-1');
      expect(await code(api.credentials.save({ data: { ...data, title: '' } }))).toBe('validation');
      expect(await code(api.credentials.save({ data: { ...data, instanceId: sid(9, 1) } }))).toBe('validation');
    });
    it('Tresor: Notiz und Datei speichern, lesen, löschen', async () => {
      const n = await api.vault.saveNote({ data: { title: 'PIN Tresor', text: '0000-test' } });
      expect((await api.vault.getNote(n.id)).text).toBe('0000-test');
      expect(await code(api.vault.saveNote({ id: n.id, expectedVersion: n.version + 5, data: { title: 'x', text: 'y' } }))).toBe('conflict');
      const f = await api.vault.upload(new File(['tresor-inhalt'], 'notiz.txt', { type: 'text/plain' }));
      expect(await (await api.vault.download(f.id)).text()).toBe('tresor-inhalt');
      expect((await api.vault.list()).map((x) => x.title)).toEqual(['notiz.txt', 'PIN Tresor']);
      await api.vault.remove(f.id);
      expect((await api.vault.list()).map((x) => x.kind)).toEqual(['note']);
      expect(await code(api.vault.upload(new File(['x'], 'tool.exe')))).toBe('validation');
    });
    it('Nur-Lesen: keine Zugangsdaten, kein Schreiben im Tresor', async () => {
      await h().setRole('readonly');
      expect(await code(api.credentials.list({ page: 1, pageSize: 5 }))).toBe('forbidden');
      expect(await code(api.vault.saveNote({ data: { title: 'x', text: 'y' } }))).toBe('forbidden');
    });
  });

  describe('Welle 4: Zeiterfassung (G26) und Termine (G25)', () => {
    const te = (target: Record<string, string>, minutes: number, extra: Record<string, unknown> = {}) => ({ userId: null, date: '2026-11-24', minutes, description: 'Vertrag', billable: true, rate: 100, taskId: null, ticketId: null, projectId: null, ...target, ...extra });

    it('Summen an der Aufgabe, Projektfilter über Aufgaben, Übernahme in Rechnung, danach verrechnet', async () => {
      const task = sid(13, 1);
      const before = (await api.tasks.get(task)).timeSpentMinutes;
      const x = await api.timeEntries.save({ data: te({ taskId: task }, 60) });
      expect(x.targetTitle).toBe('Inhalte migrieren');
      expect(x.effectiveProjectId).toBe(sid(6, 4));
      expect(x.contactId).toBe(ORG.atelier);
      expect((await api.tasks.get(task)).timeSpentMinutes).toBe(before + 60);
      const inProject = await api.timeEntries.list({ page: 1, pageSize: 100, filters: { effectiveProjectId: sid(6, 4) } });
      expect(inProject.items.some((y) => y.id === x.id)).toBe(true);
      expect(await code(api.timeEntries.save({ data: te({ taskId: task, projectId: sid(6, 4) }, 60) }))).toBe('validation');
      const r = await api.timeEntries.bill([x.id], null);
      expect([r.type, r.status, r.contactId, r.projectId]).toEqual(['invoice', 'draft', ORG.atelier, sid(6, 4)]);
      expect(r.positions.at(-1)).toMatchObject({ title: 'Vertrag', quantity: 1, unitPrice: 100 });
      expect((await api.timeEntries.get(x.id)).receiptId).toBe(r.id);
      expect(await code(api.timeEntries.bill([x.id], null))).toBe('validation');
      const billed = await api.timeEntries.get(x.id);
      expect(await code(api.timeEntries.save({ id: x.id, expectedVersion: billed.version, data: te({ taskId: task }, 30) }))).toBe('validation');
    });

    /* ---- Leistungen abrechnen (22.12.2026) */
    const item = (target: Record<string, string>, extra: Record<string, unknown> = {}) => ({ date: '2026-11-25', articleId: null, variantId: null, title: 'Netzteil', quantity: 2, unitId: null, unitPrice: 45.5, note: '', taskId: null, ticketId: null, projectId: null, ...target, ...extra }) as never;
    const edit = async (id: string, patch: Record<string, unknown>) => {
      const r = await api.receipts.get(id);
      return api.receipts.save({ id, expectedVersion: r.version, data: { ...r, ...patch } });
    };
    const project = (extra: Record<string, unknown> = {}) => api.projects.save({ data: { name: 'Festes Projekt', description: '', status: 'planned', progress: 0, startDate: null, dueDate: null, contactId: ORG.atelier, groupId: null, responsibleUserId: null, fileIds: [], ...extra } as never });

    it('Artikel an der Aufgabe: Prüfung, Bezug, Bearbeiten nur solange offen', async () => {
      const x = await api.workItems.save({ data: item({ taskId: sid(13, 1) }) });
      expect([x.targetTitle, x.effectiveProjectId, x.contactId, x.receiptId]).toEqual(['Inhalte migrieren', sid(6, 4), ORG.atelier, null]);
      expect(await code(api.workItems.save({ data: item({ taskId: sid(13, 1), projectId: sid(6, 4) }) }))).toBe('validation');
      expect(await code(api.workItems.save({ data: item({ taskId: sid(13, 1) }, { quantity: 0 }) }))).toBe('validation');
      await api.services.invoice({ taskId: sid(13, 1) }, [{ key: `item:${x.id}` }]);
      const billed = await api.workItems.get(x.id);
      expect(billed.receiptId).toBeTruthy();
      expect(await code(api.workItems.save({ id: x.id, expectedVersion: billed.version, data: item({ taskId: sid(13, 1) }, { quantity: 3 }) }))).toBe('validation');
    });

    it('Projekt abrechnen: eigene Zeit und die der Aufgaben, ohne Satz gesperrt, Rechnung mit Empfänger', async () => {
      const x = await api.workItems.save({ data: item({ taskId: sid(13, 1) }) });
      const o = await api.services.open({ projectId: sid(6, 4) });
      expect(o.contactId).toBe(ORG.atelier);
      const time = o.services.filter((s) => s.kind === 'time');
      expect(o.services.map((s) => s.target.kind)).toEqual([...o.services.map((s) => s.target.kind)].sort((a, b) => ['project', 'task', 'ticket'].indexOf(a) - ['project', 'task', 'ticket'].indexOf(b)));
      const noRate = time.find((s) => s.amount === null)!;
      expect(noRate.target.kind).toBe('project');
      expect(await code(api.services.invoice({ projectId: sid(6, 4) }, [{ key: noRate.key }]))).toBe('validation');
      expect(await code(api.services.invoice({ projectId: sid(6, 4) }, []))).toBe('validation');
      const picks = o.services.filter((s) => s.amount !== null).map((s) => ({ key: s.key }));
      const r = await api.services.invoice({ projectId: sid(6, 4) }, picks);
      expect([r.type, r.status, r.contactId, r.projectId, r.positions.length]).toEqual(['invoice', 'draft', ORG.atelier, sid(6, 4), picks.length]);
      expect(r.postalAddress).not.toBe('');
      expect(r.positions.find((p) => p.workItemId === x.id)).toMatchObject({ title: 'Netzteil', quantity: 2, unitPrice: 45.5 });
      const after = await api.services.open({ projectId: sid(6, 4) });
      expect(after.services.map((s) => s.key)).toEqual([noRate.key]);
      expect(await code(api.services.invoice({ projectId: sid(6, 4) }, picks))).toBe('validation');
    });

    it('wieder offen, wenn Position, Beleg oder Rechnung wegfällt; Wiederherstellen prüft auf doppelte Verrechnung', async () => {
      const x = await api.timeEntries.save({ data: te({ taskId: sid(13, 1) }, 60) });
      const y = await api.workItems.save({ data: item({ taskId: sid(13, 1) }) });
      const keys = [{ key: `time:${x.id}` }, { key: `item:${y.id}` }];
      const claims = async () => [(await api.timeEntries.get(x.id)).receiptId, (await api.workItems.get(y.id)).receiptId];
      const r = await api.services.invoice({ taskId: sid(13, 1) }, keys);
      expect(await claims()).toEqual([r.id, r.id]);
      await edit(r.id, { positions: r.positions.filter((p) => !p.timeEntryId) });
      expect(await claims()).toEqual([null, r.id]);
      await edit(r.id, { positions: r.positions });
      expect(await claims()).toEqual([r.id, r.id]);
      await edit(r.id, { status: 'cancelled' });
      expect(await claims()).toEqual([null, null]);
      await edit(r.id, { status: 'draft' });
      expect(await claims()).toEqual([r.id, r.id]);
      await api.receipts.remove(r.id);
      expect(await claims()).toEqual([null, null]);
      await api.receipts.restore(r.id);
      expect(await claims()).toEqual([r.id, r.id]);
      await api.receipts.remove(r.id);
      const r2 = await api.services.invoice({ taskId: sid(13, 1) }, keys);
      expect(await code(api.receipts.restore(r.id))).toBe('validation');
      expect((await api.receipts.list({ page: 1, pageSize: 200 })).items.some((z) => z.id === r.id)).toBe(false);
      expect(await claims()).toEqual([r2.id, r2.id]);
    });

    it('zweiter Entwurf, doppelte Position, Offerte und Kopie verrechnen nicht nochmals', async () => {
      const x = await api.timeEntries.save({ data: te({ taskId: sid(13, 1) }, 60) });
      const o = await api.services.open({ contactId: ORG.atelier });
      const position = { ...o.services.find((s) => s.key === `time:${x.id}`)!.position, id: '00000000-00bb-4000-8000-000000000001' };
      const base = await api.receipts.get((await api.receipts.list({ page: 1, pageSize: 1, filters: { type: 'invoice' } })).items[0]!.id);
      const { id: _i, version: _v, ...rest } = base;
      const draft = (extra: Record<string, unknown>) => api.receipts.save({ data: { ...rest, area: 'sales', type: 'invoice', status: 'draft', number: '', contactId: ORG.atelier, billingAddressId: null, projectId: null, partialPayments: [], fileIds: [], notes: [], positions: [position], ...extra } as never });
      const offer = await draft({ type: 'quote' });
      expect(offer.positions[0]!.timeEntryId).toBe(x.id);
      expect((await api.timeEntries.get(x.id)).receiptId).toBeNull();
      expect(await code(draft({ positions: [position, { ...position, id: '00000000-00bb-4000-8000-000000000002' }] }))).toBe('validation');
      expect(await code(draft({ contactId: ORG.bergwerk }))).toBe('validation');
      const r = await draft({});
      expect((await api.timeEntries.get(x.id)).receiptId).toBe(r.id);
      const e = await draft({}).catch((err: ApiError) => err);
      expect((e as ApiError).fieldErrors).toEqual([{ field: 'positions.0.service', message: `Arbeitszeit ist bereits verrechnet (${r.number}).` }]);
      // bereits auf diesem Beleg: beim Bearbeiten weiterhin wählbar, für andere nicht
      expect((await api.services.open({ contactId: ORG.atelier, receiptId: r.id })).services.some((s) => s.id === x.id)).toBe(true);
      expect((await api.services.open({ contactId: ORG.atelier })).services.some((s) => s.id === x.id)).toBe(false);
      const copy = await api.receipts.duplicate(r.id);
      expect(copy.positions[0]!.timeEntryId ?? null).toBeNull();
      expect((await api.timeEntries.get(x.id)).receiptId).toBe(r.id);
      await api.receipts.remove(r.id);
      expect((await api.timeEntries.get(x.id)).receiptId).toBeNull();
    });

    it('Festpreis: Teilrechnungen bis zum vereinbarten Betrag, Zeit nur zur Kontrolle', async () => {
      const p = await project({ billingMode: 'fixed', fixedPrice: 1000 });
      const t = await api.timeEntries.save({ data: te({ projectId: p.id }, 120) });
      expect(t.covered).toBe(true);
      const o = await api.services.open({ projectId: p.id });
      expect([o.services.map((s) => [s.key, s.amount]), o.coveredMinutes]).toEqual([[[`fixed:${p.id}`, 1000]], 120]);
      expect(await code(api.timeEntries.bill([t.id], null))).toBe('validation');
      const pick = (amount: number | null) => api.services.invoice({ projectId: p.id }, [{ key: `fixed:${p.id}`, amount }]);
      expect(await code(pick(1000.01))).toBe('validation');
      expect(await code(pick(0))).toBe('validation');
      const r1 = await pick(400);
      expect(r1.positions[0]).toMatchObject({ title: 'Festes Projekt', quantity: 1, unitPrice: 400, fixedProjectId: p.id });
      expect((await api.projects.get(p.id)).fixedBilled).toBe(400);
      expect((await api.services.open({ projectId: p.id })).services[0]!.amount).toBe(600);
      expect(await code(edit(r1.id, { positions: [{ ...r1.positions[0]!, unitPrice: 1100 }] }))).toBe('validation');
      const r2 = await pick(null);
      expect(r2.positions[0]!.unitPrice).toBe(600);
      expect((await api.services.open({ projectId: p.id })).services).toEqual([]);
      expect(await code(edit(r1.id, { positions: [{ ...r1.positions[0]!, unitPrice: 401 }] }))).toBe('validation');
      await edit(r1.id, { subject: 'Akonto' });
      await api.receipts.remove(r1.id);
      expect((await api.projects.get(p.id)).fixedBilled).toBe(600);
      const r3 = await pick(null);
      expect(r3.positions[0]!.unitPrice).toBe(400);
      expect(await code(api.receipts.restore(r1.id))).toBe('validation');
    });

    it('ohne Kontakt keine Rechnung; ohne Kontakt erfasste Leistungen nur auf Wunsch beim Kunden', async () => {
      const p = await project({ contactId: null });
      const x = await api.workItems.save({ data: item({ projectId: p.id }) });
      expect((await api.services.open({ projectId: p.id })).contactId).toBeNull();
      expect(await code(api.services.invoice({ projectId: p.id }, [{ key: `item:${x.id}` }]))).toBe('validation');
      expect((await api.workItems.get(x.id)).receiptId).toBeNull();
      expect((await api.services.open({ contactId: ORG.atelier })).services.some((s) => s.id === x.id)).toBe(false);
      expect((await api.services.open({ contactId: ORG.atelier, withoutContact: true })).services.some((s) => s.id === x.id)).toBe(true);
    });

    it('ohne Recht auf Belege kein Abrechnen', async () => {
      await h().setRole('readonly');
      expect(await code(api.services.open({ taskId: sid(13, 1) }))).toBe('forbidden');
      expect(await code(api.services.invoice({ taskId: sid(13, 1) }, [{ key: 'time:x' }]))).toBe('forbidden');
    });

    it('Timer: Start, laufender Eintrag, Stopp', async () => {
      const a = await api.timeEntries.start({ projectId: sid(6, 3) }, 'Workshop');
      expect(a.runningSince).toBeTruthy();
      expect((await api.timeEntries.running())?.id).toBe(a.id);
      const b = await api.timeEntries.stop(a.id);
      expect(b.runningSince).toBeNull();
      expect(b.minutes).toBeGreaterThanOrEqual(1);
      expect(await api.timeEntries.running()).toBeNull();
      expect(await code(api.timeEntries.stop(a.id))).toBe('validation');
    });

    it('Zeiteinträge erben die Freigabe des Bezugs (unsichtbar ohne Zugriff)', async () => {
      const g = (await api.lookups.list('project.group'))[0]!;
      const p = await api.projects.save({ data: { name: 'Geheimes Projekt', description: '', status: 'planned', progress: 0, startDate: null, dueDate: null, contactId: null, groupId: null, responsibleUserId: null, fileIds: [] } as never });
      const x = await api.timeEntries.save({ data: te({ projectId: p.id }, 15) });
      await api.grants.set('project', p.id, [{ subjectType: 'group', subjectId: g.id, level: 'read' }]);
      await h().setRole('member');
      expect(await code(api.timeEntries.get(x.id))).toBe('not_found');
      expect((await api.timeEntries.list({ page: 1, pageSize: 200 })).items.some((y) => y.id === x.id)).toBe(false);
    });

    it('Termine: Teilnehmende, Prüfung, ganztägig ohne Uhrzeit', async () => {
      const base = { title: 'Abnahme', description: '', location: '', allDay: false, startDate: '2026-12-03', startTime: '10:00', endDate: '2026-12-03', endTime: '11:30', userIds: [] as string[], contactIds: [sid(3, 2)], contactId: ORG.bergwerk, projectId: sid(6, 3), meetingId: null, reminderMinutes: 15 };
      const a = await api.appointments.save({ data: base });
      expect([a.startTime, a.endTime, a.contactIds]).toEqual(['10:00', '11:30', [sid(3, 2)]]);
      expect(await code(api.appointments.save({ data: { ...base, endDate: '2026-12-02' } }))).toBe('validation');
      expect(await code(api.appointments.save({ data: { ...base, title: '' } }))).toBe('validation');
      const all = await api.appointments.save({ id: a.id, expectedVersion: a.version, data: { ...base, allDay: true } });
      expect([all.startTime, all.endTime]).toEqual(['', '']);
      const byProject = await api.appointments.list({ page: 1, pageSize: 50, filters: { projectId: sid(6, 3) } });
      expect(byProject.items.map((x) => x.title)).toEqual(expect.arrayContaining(['Abnahme', 'Kick-off Kundenportal']));
    });
  });
  describe('Regel 147: Artikel mit Varianten und Stücklisten', () => {
    const uid = () => crypto.randomUUID();
    const variant = (over: Partial<ArticleVariant> = {}): ArticleVariant => newArticleVariant(uid(), over);
    const newArticle = async (title: string, variants: ArticleVariant[], over: Partial<Article> = {}) => {
      const { id: _i, version: _v, ...base } = await api.articles.get(sid(4, 2));
      return api.articles.save({ data: { ...base, title, number: '', kind: 'product', billing: 'once', billingUnit: null, structure: 'variants', variants, ...over } });
    };
    const part = (a: Article, quantity: number, k = 0): ArticlePart => ({ id: uid(), articleId: a.id, variantId: a.variants[k]!.id, quantity });
    const setup = async () => {
      const notebook = await newArticle('Notebook', [variant({ purchasePrice: 980, salesPrice: 1190 })]);
      const work = await newArticle('Arbeitszeit', [variant({ effort: 65, salesPrice: 140 })], { kind: 'service', billing: 'effort' });
      const set = await newArticle('Arbeitsplatz', [variant({ salesPrice: 1, parts: [part(notebook, 1), part(work, 2)] })], { structure: 'parts' });
      return { notebook, work, set };
    };
    const change = async (id: string, patch: (a: Article) => object) => {
      const { id: aid, version, ...data } = await api.articles.get(id);
      return api.articles.save({ id: aid, expectedVersion: version, data: { ...data, ...patch({ id: aid, version, ...data } as Article) } as never });
    };
    const setV = (over: Partial<ArticleVariant>, k = 0) => (a: Article) => ({ variants: a.variants.map((v, i) => (i === k ? { ...v, ...over } : v)) });
    const price = async (a: Article, k = 0) => (await api.articles.get(a.id)).variants[k]!.salesPrice;
    const numbers = (a: Article) => [a.number, ...a.variants.map((v) => v.number)];
    const position = (a: Article, over: Partial<ReceiptPosition> = {}, k = 0): ReceiptPosition => ({ id: uid(), kind: 'article', title: a.title, articleId: a.id, variantId: a.variants[k]!.id, serverId: null, instanceId: null, quantity: 1, unitPrice: a.variants[k]!.salesPrice, discountPercent: null, vatPercent: 8.1, note: '', ...over });
    const newReceipt = async (positions: ReceiptPosition[], over: Partial<Receipt> = {}) => {
      const { id: _i, version: _v, ...base } = await api.receipts.get(sid(5, 1));
      return api.receipts.save({ data: { ...base, number: '', type: 'quote', status: 'draft', partialPayments: [], positions, ...over } as never });
    };
    const failure = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as ApiError);

    it('einfacher Artikel ohne Varianten und Nummer: eine Standardvariante mit derselben fortlaufenden Nummer', async () => {
      const { id: _i, version: _v, variants: _vs, structure: _s, ...base } = await api.articles.get(sid(4, 2));
      const a = await api.articles.save({ data: { ...base, title: 'Netzwerkkabel', number: '' } as never });
      expect(a).toMatchObject({ number: '10001', structure: 'variants', numberLocked: false, variants: [{ number: '10001', isDefault: true, status: 'available', parts: [], partsPrice: 'calculated' }] });
      expect(numbers(await newArticle('Patchkabel', [variant()]))).toEqual(['10002', '10002']);
    });

    it('drei Varianten -01 bis -03; nach dem Löschen geht es mit -04 weiter, auch nach dem Löschen des Artikels', async () => {
      const a = await newArticle('T-Shirt', ['S', 'M', 'L'].map((name, i) => variant({ name, isDefault: !i })));
      expect(numbers(a)).toEqual(['10001', '10001-01', '10001-02', '10001-03']);
      await change(a.id, (x) => ({ variants: x.variants.slice(0, 2) }));
      const b = await change(a.id, (x) => ({ variants: [...x.variants, variant({ name: 'XL', isDefault: false })] }));
      expect(numbers(b)).toEqual(['10001', '10001-01', '10001-02', '10001-04']);
      expect(b.numberLocked).toBe(false);
      // eine frühere Nummer geht an niemand anderen
      expect((await failure(newArticle('Pulli', [variant({ number: '10001-03' })], { number: '10001-03' })))?.fieldErrors[0]?.message).toContain('gehört bereits zum Artikel «T-Shirt»');
      await api.articles.remove(a.id);
      expect(numbers(await newArticle('Pulli', [variant()]))[0]).toBe('10002');
      // zurück auf eine Variante: ihre Nummer bleibt
      await api.articles.restore(a.id);
      expect(numbers(await change(a.id, (x) => ({ variants: [x.variants[1]!] })))).toEqual(['10001', '10001-02']);
    });

    it('Nummern sind eindeutig ohne Gross- und Kleinschreibung; Bezeichnung ist ab zwei Varianten Pflicht', async () => {
      const a = await newArticle('Router', [variant({ number: 'RT-1' })], { number: 'RT-1' });
      const refused = await failure(newArticle('Switch', [variant({ number: 'rt-1' })], { number: 'rt-1' }));
      expect(refused).toMatchObject({ code: 'validation', fieldErrors: [{ field: 'variants.0.number' }] });
      expect(refused!.fieldErrors[0]!.message).toContain('«Router»');
      const two = await failure(change(a.id, (x) => ({ variants: [...x.variants, variant({ isDefault: false })] })));
      expect(two?.fieldErrors.map((f) => f.field)).toEqual(['variants.0.name', 'variants.1.name']);
      expect(await code(change(a.id, () => ({ variants: [] })))).toBe('validation');
      const copy = await api.articles.duplicate(a.id);
      expect(numbers(copy)).toEqual(['10001', '10001']);
    });

    it('zweite Variante nachträglich: der alte Beleg zeigt weiter die damalige Nummer, danach ist die Nummer gesperrt', async () => {
      const a = await newArticle('Kabel', [variant({ salesPrice: 9 })]);
      const r = await newReceipt([position(a)]);
      expect(r.positions[0]!.articleNumber).toBe('10001');
      expect((await api.articles.get(a.id)).numberLocked).toBe(true);
      const locked = await failure(change(a.id, (x) => ({ number: 'NEU', variants: [{ ...x.variants[0]!, number: 'NEU' }] })));
      expect(locked?.fieldErrors[0]?.message).toContain('Gesperrt');
      const b = await change(a.id, (x) => ({ variants: [{ ...x.variants[0]!, name: '1 m' }, variant({ name: '2 m', isDefault: false, salesPrice: 12 })] }));
      expect(numbers(b)).toEqual(['10001', '10001-01', '10001-02']);
      const again = await api.receipts.get(r.id);
      expect(again.positions[0]!.articleNumber).toBe('10001');
      const saved = await api.receipts.save({ id: r.id, expectedVersion: again.version, data: { ...again, subject: 'neu' } as never });
      expect(saved.positions[0]!.articleNumber).toBe('10001');
      expect((await newReceipt([position(b, {}, 1)])).positions[0]!.articleNumber).toBe('10001-02');
      // die Schnittstelle nennt nur die andere Variante: Nummer kommt mit
      const other = await api.receipts.save({ id: r.id, expectedVersion: saved.version, data: { ...saved, positions: [{ ...saved.positions[0]!, variantId: b.variants[1]!.id }] } as never });
      expect(other.positions[0]!.articleNumber).toBe('10001-02');
    });

    it('Preise folgen den Komponenten über alle Stufen; ein fester Preis dazwischen bleibt', async () => {
      const { notebook, work, set } = await setup();
      expect(set).toMatchObject({ structure: 'parts', variants: [{ purchasePrice: 980, effort: 130, costPrice: 1110, salesPrice: 1470, partsPrice: 'calculated', parts: [{ articleId: notebook.id, quantity: 1 }, { quantity: 2 }] }] });
      const pack = await newArticle('Willkommenspaket', [variant({ name: 'Klein', parts: [part(set, 1), part(notebook, 1)] }), variant({ name: 'Gross', isDefault: false, parts: [part(set, 3)] })]);
      expect(pack.variants.map((v) => v.salesPrice)).toEqual([1470 + 1190, 3 * 1470]);
      await change(notebook.id, setV({ purchasePrice: 1000, salesPrice: 1200 }));
      expect([await price(set), await price(pack), await price(pack, 1)]).toEqual([1480, 2680, 4440]);
      await change(set.id, setV({ partsPrice: 'fixed', salesPrice: 1450 }));
      expect([await price(pack), await price(pack, 1)]).toEqual([2650, 4350]);
      await change(notebook.id, setV({ purchasePrice: 900, salesPrice: 1100 }));
      expect([await price(set), await price(pack), await price(pack, 1)]).toEqual([1450, 2550, 4350]);
      expect((await api.articles.get(pack.id)).variants[1]).toMatchObject({ purchasePrice: 3 * 900, effort: 3 * 130 });
      // fehlt die Stückliste in der Eingabe, bleibt sie; Artikel «Mit Stückliste» brauchen eine
      expect((await change(set.id, setV({ parts: undefined, partsPrice: undefined }))).variants[0]!.parts).toHaveLength(2);
      expect((await failure(change(set.id, setV({ parts: [] }))))?.fieldErrors[0]).toMatchObject({ field: 'variants.0.parts' });
      expect((await change(pack.id, setV({ parts: [] }))).variants.map((v) => v.parts!.length)).toEqual([0, 1]);
      expect(await code(change(work.id, setV({ parts: [{ ...part(notebook, 1), variantId: uid() }] })))).toBe('validation');
    });

    it('Kreise werden über alle Stufen abgelehnt; eine verwendete Komponente lässt sich nicht löschen', async () => {
      const { notebook, set } = await setup();
      const top = await newArticle('Paket', [variant({ parts: [part(set, 1)] })]);
      expect(await code(change(notebook.id, setV({ parts: [part(notebook, 1)] })))).toBe('validation');
      expect(await code(change(notebook.id, setV({ parts: [part(set, 1)] })))).toBe('validation');
      expect((await failure(change(notebook.id, setV({ parts: [part(top, 1)] }))))?.fieldErrors[0]?.message).toContain('(über «Arbeitsplatz»)');
      expect(await code(change(set.id, setV({ parts: [part(notebook, 0)] })))).toBe('validation');
      expect(await code(change(set.id, setV({ parts: [{ ...part(notebook, 1), articleId: null }] })))).toBe('validation');
      // die Ablehnung nennt Teil und Fundstelle, damit die Oberfläche dorthin führen kann
      const refused = await failure(api.articles.remove(notebook.id));
      expect(refused?.code).toBe('conflict');
      expect(partInUse(refused)).toEqual({ part: { id: notebook.id, title: notebook.title }, owners: [{ id: set.id, title: set.title }] });
      expect((await api.articles.get(notebook.id)).deletedAt).toBeNull();
      await api.articles.remove(top.id);
      await api.articles.remove(set.id);
      await api.articles.remove(notebook.id);
      expect(await code(api.articles.restore(set.id))).toBe('conflict');
      await api.articles.restore(notebook.id);
      expect((await api.articles.restore(set.id)).id).toBe(set.id);
    });

    it('eine verwendete Variante lässt sich nicht löschen; die Meldung nennt die Fundstelle', async () => {
      const shirt = await newArticle('T-Shirt', ['S', 'M', 'L'].map((name, i) => variant({ name, isDefault: !i, salesPrice: 20 })));
      const pack = await newArticle('Paket', [variant({ parts: [part(shirt, 1, 1)] })]);
      const r = await newReceipt([position(shirt, {}, 2)]);
      const without = (k: number) => failure(change(shirt.id, (a) => ({ variants: a.variants.filter((_, i) => i !== k) })));
      const inPart = await without(1);
      expect(partInUse(inPart)).toEqual({ part: { id: shirt.variants[1]!.id, title: 'T-Shirt · M' }, owners: [{ id: pack.id, title: 'Paket' }] });
      expect(inPart!.message).toContain('Ausgelaufen');
      const onReceipt = await without(2);
      expect(onReceipt).toMatchObject({ code: 'conflict', fieldErrors: [{ field: `variant.${shirt.variants[2]!.id}` }] });
      expect(onReceipt!.message).toContain(`Beleg ${r.number}`);
      expect((await change(shirt.id, (a) => ({ variants: a.variants.slice(1).map((v, i) => ({ ...v, isDefault: !i })) }))).variants).toHaveLength(2);
    });

    it('Umwandeln in beide Richtungen: IDs, Nummer, Preis, Komponenten und Belege bleiben', async () => {
      const { set, notebook } = await setup();
      const r = await newReceipt([position(set)]);
      const plain = ({ structure: _s, version: _v, updatedAt: _u, numberLocked: _n, ...a }: Article) => a;
      const as = await change(set.id, () => ({ structure: 'variants' }));
      expect(as.structure).toBe('variants');
      const back = await change(set.id, () => ({ structure: 'parts' }));
      expect(back.structure).toBe('parts');
      expect(plain(as)).toEqual(plain(set));
      expect(plain(back)).toEqual(plain(set));
      expect((await api.receipts.get(r.id)).positions).toEqual(r.positions);
      expect(await code(change(notebook.id, () => ({ structure: 'parts' })))).toBe('validation');
      expect(await code(change(set.id, (a) => ({ variants: [...a.variants, variant({ isDefault: false, name: 'B' })] })))).toBe('validation');
    });

    it('ältere Schnittstellen: Stückliste am Artikel gehört zur Variante, bei mehreren zu jeder', async () => {
      const { notebook } = await setup();
      const old = { parts: [{ id: uid(), articleId: notebook.id, variantId: null, quantity: 2 }], partsPrice: 'calculated', structure: undefined };
      const bare = (over: Partial<ArticleVariant>) => ({ ...variant(over), parts: undefined, partsPrice: undefined });
      const one = await newArticle('Alt', [bare({}) as never], old as never);
      expect(one).toMatchObject({ structure: 'parts', variants: [{ salesPrice: 2380, parts: [{ variantId: notebook.variants[0]!.id, quantity: 2 }] }] });
      const two = await newArticle('Alt 2', [bare({ name: 'A' }), bare({ name: 'B', isDefault: false })] as never, old as never);
      expect(two).toMatchObject({ structure: 'variants', variants: [{ salesPrice: 2380, parts: [{ quantity: 2 }] }, { salesPrice: 2380, parts: [{ quantity: 2 }] }] });
      // Duplizieren: eigene Stückliste
      const copy = await api.articles.duplicate(one.id);
      expect(copy.variants[0]!.parts![0]!.id).not.toBe(one.variants[0]!.parts![0]!.id);
      await change(copy.id, (a) => ({ variants: [{ ...a.variants[0]!, parts: [{ ...a.variants[0]!.parts![0]!, quantity: 9 }] }] }));
      expect((await api.articles.get(one.id)).variants[0]!.parts![0]!.quantity).toBe(2);
    });

    it('Liste: Spalte «Aufbau» und Nummern aller Varianten sind filterbar', async () => {
      const { set } = await setup();
      const shirt = await newArticle('T-Shirt', [variant({ name: 'S' }), variant({ name: 'M', isDefault: false })]);
      const ids = async (filters: Record<string, string>) => (await api.articles.list({ page: 1, pageSize: 100, filters })).items.map((a) => a.id);
      expect(await ids({ structure: 'parts' })).toEqual([set.id]);
      expect(await ids({ structure: 'variants' })).toContain(shirt.id);
      expect(await ids({ structure: 'single' })).not.toContain(shirt.id);
      expect(await ids({ number: shirt.variants[1]!.number })).toEqual([shirt.id]);
    });

    it('Beleg erhält eine Kopie samt Unterteilen; spätere Änderungen am Artikel wirken nicht, Duplikate nehmen sie mit', async () => {
      const { notebook, work, set } = await setup();
      const pack = await newArticle('Paket', [variant({ parts: [part(set, 2), part(work, 1)] })]);
      const r = await newReceipt([position(pack, { quantity: 3 })]);
      const parts = r.positions[0]!.parts!;
      expect(r.positions[0]).toMatchObject({ showParts: false, partsCalculated: true, unitPrice: 2 * 1470 + 140 });
      expect(parts).toMatchObject([
        { articleId: set.id, title: 'Arbeitsplatz', parentId: null, quantity: 2, cost: 1110, salesPrice: 1470 },
        { articleId: notebook.id, title: 'Notebook', parentId: parts[0]!.id, quantity: 1, baseQuantity: 1, group: 'material', cost: 980, salesPrice: 1190 },
        { articleId: work.id, parentId: parts[0]!.id, quantity: 2, group: 'work' },
        { articleId: work.id, parentId: null, quantity: 1, cost: 65, salesPrice: 140 },
      ]);
      const edited = parts.map((p, i) => (i === 3 ? { ...p, quantity: 1.5 } : p));
      const saved = await api.receipts.save({ id: r.id, expectedVersion: r.version, data: { ...r, positions: [{ ...r.positions[0]!, showParts: true, unitPrice: 3150, parts: edited }] } as never });
      await change(notebook.id, (a) => ({ title: 'Notebook neu', ...setV({ purchasePrice: 1, salesPrice: 2 })(a) }));
      await change(set.id, setV({ parts: [part(work, 9)] }));
      const again = await api.receipts.get(r.id);
      expect(again.positions).toEqual(saved.positions);
      expect(again.positions[0]!.parts).toMatchObject([{}, { title: 'Notebook', salesPrice: 1190 }, {}, { quantity: 1.5, baseQuantity: 1 }]);
      const copy = (await api.receipts.duplicate(r.id)).positions[0]!;
      expect(copy).toMatchObject({ showParts: true, unitPrice: 3150, articleNumber: pack.number, parts: [{ title: 'Arbeitsplatz' }, { title: 'Notebook' }, {}, { quantity: 1.5 }] });
      expect(copy.parts![0]!.id).not.toBe(parts[0]!.id);
      expect(copy.parts!.map((p) => p.parentId)).toEqual([null, copy.parts![0]!.id, copy.parts![0]!.id, null]);
      const wrong = (p: ReceiptPart[]) => code(api.receipts.save({ id: r.id, expectedVersion: again.version, data: { ...again, positions: [{ ...again.positions[0]!, parts: p }] } as never }));
      expect(await wrong([{ ...parts[0]!, quantity: -1 }])).toBe('validation');
      expect(await wrong([{ ...parts[0]!, parentId: uid() }])).toBe('validation');
      // Einkauf und bewusst leere Listen bleiben ohne Teile
      expect((await newReceipt([position(set)], { area: 'purchase' })).positions[0]!.parts).toEqual([]);
      expect((await newReceipt([position(set, { parts: [] })])).positions[0]!.parts).toEqual([]);
    });
  });

  describe('Welle 5: Papierkorb (G33) und Ticketverlauf (G28)', () => {
    it('Papierkorb nennt die 90-Tage-Frist; „leeren“ nur für Admins', async () => {
      await api.contacts.remove(sid(3, 2));
      const t = (await api.trash.list()).find((x) => x.id === sid(3, 2))!;
      expect(Date.parse(t.purgeAt) - Date.parse(t.deletedAt)).toBe(90 * 86_400_000);
      await h().setRole('member');
      expect(await code(api.trash.empty())).toBe('forbidden');
    });

    it('Statuswechsel im Verlauf nennen die handelnde Person', async () => {
      const me = (await api.auth.session())!.user.id;
      const t = await api.tickets.get(sid(14, 1));
      await api.tickets.save({ id: t.id, expectedVersion: t.version, data: { ...t, status: 'waiting', statusId: null } as never });
      expect((await api.tickets.timing(t.id)).history.at(-1)).toMatchObject({ status: 'waiting', userId: me });
    });
  });
}
