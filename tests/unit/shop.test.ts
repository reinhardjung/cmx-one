import { shippingGroups, shopCartIssues, shopRegisterIssues } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';
import { MockDb } from '../../apps/web/src/adapters/mock/db';
import { createMockApi } from '../../apps/web/src/adapters/mock/mock-api';

/** Online-Shop (Reiny 20.12.2026): Versand einmal je Versandart (höchste Kosten), Registrierung und Warenkorb prüfen. */
describe('Online-Shop – Regeln', () => {
  it('Versand: je Versandart einmal, die höchsten Kosten; digitale Artikel und Artikel ohne Versandart zählen nicht', () => {
    const g = shippingGroups([
      { shippingMethod: 'Post', shippingCost: 10, digital: false },
      { shippingMethod: 'Post', shippingCost: 10, digital: false },
      { shippingMethod: 'Post', shippingCost: 12.5, digital: false },
      { shippingMethod: 'DPD', shippingCost: 25, digital: false },
      { shippingMethod: 'DPD', shippingCost: 99, digital: true },
      { shippingMethod: null, shippingCost: 30, digital: false },
    ]);
    expect(g).toEqual([
      { method: 'Post', cost: 12.5 },
      { method: 'DPD', cost: 25 },
    ]);
    expect(shippingGroups([{ shippingMethod: 'Post', shippingCost: -5, digital: false }])).toEqual([{ method: 'Post', cost: 0 }]);
  });

  it('Registrierung: Pflichtfelder, gültige E-Mail, Land als ISO-Code', () => {
    const ok = { email: 'einkauf@example.invalid', company: 'Muster AG', firstName: 'Anna', lastName: 'Muster', phone: '', street: 'Weg 1', zip: '8000', city: 'Zürich', country: 'CH', vatNumber: '' };
    expect(shopRegisterIssues(ok)).toEqual([]);
    expect(shopRegisterIssues({ ...ok, email: 'kein-at' }).map((i) => i.field)).toContain('email');
    expect(shopRegisterIssues({ ...ok, company: ' ' }).map((i) => i.field)).toEqual(['company']);
    expect(shopRegisterIssues({ ...ok, country: 'Schweiz' }).map((i) => i.field)).toEqual(['country']);
    expect(shopRegisterIssues({ ...ok, city: 'Zü\u0000rich' }).map((i) => i.field)).toEqual(['city']);
    expect(shopRegisterIssues(null)).toHaveLength(1);
  });

  it('Warenkorb: nicht leer, gültige Varianten, ganze Mengen in Grenzen', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    expect(shopCartIssues([{ variantId: id, quantity: 2 }])).toBeNull();
    expect(shopCartIssues([])).toBe('Der Warenkorb ist leer.');
    expect(shopCartIssues([{ variantId: 'x', quantity: 1 }])).toBe('Ungültige Position.');
    expect(shopCartIssues([{ variantId: id, quantity: 0 }])).toMatch(/Menge/);
    expect(shopCartIssues([{ variantId: id, quantity: 1.5 }])).toMatch(/Menge/);
    expect(shopCartIssues(Array.from({ length: 51 }, () => ({ variantId: id, quantity: 1 })))).toMatch(/Höchstens/);
  });
});

describe('Online-Shop – Einstellungen (Mock wie Backend)', () => {
  it('Freischalten braucht einen Absender; Schlüssel wird nie zurückgegeben; Versionskonflikt', async () => {
    const api = createMockApi(new MockDb());
    const s = await api.shop.settings();
    expect(s).toMatchObject({ enabled: false, payrexxConfigured: false, paymentDays: 30 });
    await expect(api.shop.saveSettings({ enabled: true, senderUserId: null, paymentDays: 30, version: s.version })).rejects.toMatchObject({ code: 'validation' });
    const saved = await api.shop.saveSettings({ enabled: false, senderUserId: null, paymentDays: 10, payrexxSecret: 'geheim-1234567890', version: s.version });
    expect(saved).toMatchObject({ paymentDays: 10, payrexxConfigured: true });
    expect(JSON.stringify(saved)).not.toContain('geheim');
    await expect(api.shop.saveSettings({ enabled: false, senderUserId: null, paymentDays: 10, version: s.version })).rejects.toMatchObject({ code: 'conflict' });
    const cleared = await api.shop.saveSettings({ enabled: false, senderUserId: null, paymentDays: 10, payrexxSecret: '', version: saved.version });
    expect(cleared.payrexxConfigured).toBe(false);
  });
});
