import * as fx from '@cmx/fixtures';
import { describe, expect, it } from 'vitest';
import { articleSales } from '../../apps/web/src/modules/articles/ArticleDashboard';

const base = fx.receipts.find((r) => r.type === 'invoice' && r.area !== 'purchase')!;
const pos = (articleId: string, quantity: number, unitPrice: number) => ({ id: articleId + quantity, kind: 'article' as const, title: '', articleId, variantId: null, serverId: null, quantity, unitPrice, discountPercent: null, vatPercent: 8.1, note: '' });
const rec = (over: Partial<typeof base>) => ({ ...base, ...over });

describe('Artikel-Dashboard (Altversion)', () => {
  it('Rechnungen und Quittungen zählen, Gutschriften ziehen ab, Einkauf/Storno/Offerten nicht', () => {
    const s = articleSales([
      rec({ id: '1', contactId: 'k1', type: 'invoice', positions: [pos('a', 3, 100), pos('b', 1, 50)] }),
      rec({ id: '2', contactId: 'k2', type: 'receipt', positions: [pos('b', 4, 50)] }),
      rec({ id: '3', contactId: 'k1', type: 'credit_note', positions: [pos('a', 1, 100)] }),
      rec({ id: '4', contactId: 'k3', type: 'quote', positions: [pos('a', 99, 100)] }),
      rec({ id: '5', contactId: 'k3', type: 'invoice', area: 'purchase', positions: [pos('a', 99, 100)] }),
      rec({ id: '6', contactId: 'k3', type: 'invoice', status: 'cancelled', positions: [pos('a', 99, 100)] }),
    ]);
    expect(s.top.map((t) => [t.articleId, t.quantity, t.revenue])).toEqual([
      ['b', 5, 250],
      ['a', 2, 200],
    ]);
    expect(s.customers.map((c) => [c.contactId, c.revenue])).toEqual([
      ['k1', 250],
      ['k2', 200],
    ]);
  });
});
