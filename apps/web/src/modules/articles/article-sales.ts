import { positionTotal, type Receipt } from '@cmx/contracts';

export interface ArticleSales {
  top: { articleId: string; quantity: number; revenue: number; currency: string }[];
  customers: { contactId: string; revenue: number; currency: string }[];
}

/**
 * Altversion „Die sechs meistverkauften Artikel“ / „Kunden mit dem höchsten Artikelumsatz“:
 * gesamter Zeitraum, eigene Rechnungen und Quittungen (Verkauf) abzüglich Gutschriften, ohne stornierte Belege.
 * Je Währung getrennt; angezeigt wird die häufigste Währung.
 */
export function articleSales(receipts: Receipt[], limit = 6): ArticleSales {
  const art = new Map<string, { quantity: number; revenue: number; currency: string }>();
  const cust = new Map<string, { revenue: number; currency: string }>();
  for (const r of receipts) {
    if (r.area === 'purchase' || r.status === 'cancelled') continue;
    const sign = r.type === 'credit_note' ? -1 : r.type === 'invoice' || r.type === 'receipt' ? 1 : 0;
    if (!sign) continue;
    for (const p of r.positions) {
      if (p.kind !== 'article' || !p.articleId) continue;
      const k = `${p.articleId}|${r.currency}`;
      const a = art.get(k) ?? { quantity: 0, revenue: 0, currency: r.currency };
      a.quantity += sign * (p.quantity ?? 0);
      a.revenue += sign * positionTotal(p);
      art.set(k, a);
      if (r.contactId) {
        const ck = `${r.contactId}|${r.currency}`;
        const c = cust.get(ck) ?? { revenue: 0, currency: r.currency };
        c.revenue += sign * positionTotal(p);
        cust.set(ck, c);
      }
    }
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    top: [...art.entries()]
      .map(([k, v]) => ({ articleId: k.split('|')[0]!, quantity: round(v.quantity), revenue: round(v.revenue), currency: v.currency }))
      .filter((x) => x.quantity > 0)
      .sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue)
      .slice(0, limit),
    customers: [...cust.entries()]
      .map(([k, v]) => ({ contactId: k.split('|')[0]!, revenue: round(v.revenue), currency: v.currency }))
      .filter((x) => x.revenue > 0)
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, limit),
  };
}
