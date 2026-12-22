import { contactListName, positionTotal, type Article, type Contact, type Receipt } from '@cmx/contracts';
import { OverviewStrip, StripColumn } from '../shared/ModuleOverview';
import { formatMoney, Package, TrendingUp, Users, type LucideIcon } from '@cmx/core';
import { useEffect, useState, type ReactNode } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { listAll } from '../projects/boards';

export interface ArticleSales {
  top: { articleId: string; quantity: number; revenue: number; currency: string }[];
  customers: { contactId: string; revenue: number; currency: string }[];
}

/**
 * Altversion „Die sechs meistverkauften Artikel“ / „Kunden mit dem höchsten Artikelumsatz“:
 * gesamter Zeitraum, eigene Rechnungen und Quittungen (Verkauf) abzüglich Gutschriften, ohne stornierte Belege.
 * Je Währung getrennt; angezeigt wird die häufigste Währung.
 */
export function articleSales(receipts: Receipt[]): ArticleSales {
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
      .slice(0, 6),
    customers: [...cust.entries()]
      .map(([k, v]) => ({ contactId: k.split('|')[0]!, revenue: round(v.revenue), currency: v.currency }))
      .filter((x) => x.revenue > 0)
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 6),
  };
}

export const ARTICLE_DASHBOARD_TILES = [{ key: 'top-articles', label: 'Meistverkaufte Artikel' }, { key: 'top-customers', label: 'Kunden mit dem höchsten Artikelumsatz' }];
export function ArticleDashboard({ reloadKey, show = () => true, hide }: { reloadKey: unknown; show?: (key: string) => boolean; hide?: (key: string) => void }) {
  const { api } = useApp();
  const [data, setData] = useState<{ sales: ArticleSales; articles: Article[]; contacts: Contact[] } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    setData(null);
    setError('');
    Promise.all([listAll(api.receipts, {}), listAll(api.articles, {}), listAll(api.contacts, {})]).then(
      ([receipts, articles, contacts]) => alive && setData({ sales: articleSales(receipts), articles, contacts }),
      (e) => alive && setError(errorMessage(e)),
    );
    return () => {
      alive = false;
    };
  }, [api, reloadKey]);
  const title = (id: string) => data?.articles.find((a) => a.id === id)?.title ?? 'Gelöschter Artikel';
  const cname = (id: string) => {
    const c = data?.contacts.find((x) => x.id === id);
    return c ? contactListName(c) : 'Gelöschter Kontakt';
  };
  const state = (loading: string, empty: string, n: number) =>
    error ? <Empty>Derzeit nicht verfügbar: {error}</Empty> : !data ? <Empty>{loading}</Empty> : !n ? <Empty>{empty}</Empty> : null;
  return (
    <OverviewStrip label="Artikel-Dashboard" testId="article-dashboard">
      {show('top-articles') ? (
      <Tile tileKey="top-articles" onHide={hide ? () => hide('top-articles') : undefined} title="Meistverkaufte Artikel" icon={TrendingUp} hint="Gesamter Zeitraum" testId="dash-top-articles">
        {state('Verkäufe werden geladen …', 'Noch keine abgeschlossenen Artikelverkäufe vorhanden.', data?.sales.top.length ?? 0) ?? (
          <ol className="divide-y divide-[var(--separator)]">
            {data!.sales.top.slice(0, 6).map((t, i) => (
              <li key={`${t.articleId}|${t.currency}`} className="py-1.5 flex items-center gap-2 text-sm">
                <span className="w-5 text-[var(--muted)] tabular-nums">{i + 1}.</span>
                <Package size={14} className="text-[var(--muted)] shrink-0" aria-hidden />
                <button type="button" className="font-medium truncate text-left hover:underline" onClick={() => navigate(href(`articles/${t.articleId}`, 'business'))}>
                  {title(t.articleId)}
                </button>
                <span className="ml-auto text-[var(--muted)] tabular-nums shrink-0">{t.quantity.toLocaleString('de-CH')} ×</span>
                <span className="tabular-nums shrink-0 w-28 text-right">{formatMoney(t.revenue, t.currency)}</span>
              </li>
            ))}
          </ol>
        )}
      </Tile>
      ) : null}
      {show('top-customers') ? (
      <Tile tileKey="top-customers" onHide={hide ? () => hide('top-customers') : undefined} title="Kunden mit dem höchsten Artikelumsatz" icon={Users} hint="Abzüglich Gutschriften" testId="dash-top-customers">
        {state('Kundenumsätze werden geladen …', 'Noch keine Artikelumsätze mit zugeordneten Kunden vorhanden.', data?.sales.customers.length ?? 0) ?? (
          <ol className="divide-y divide-[var(--separator)]">
            {data!.sales.customers.slice(0, 6).map((c, i) => (
              <li key={`${c.contactId}|${c.currency}`} className="py-1.5 flex items-center gap-2 text-sm">
                <span className="w-5 text-[var(--muted)] tabular-nums">{i + 1}.</span>
                <button type="button" className="font-medium truncate text-left hover:underline" onClick={() => navigate(href(`contacts/${c.contactId}`, 'start'))}>
                  {cname(c.contactId)}
                </button>
                <span className="ml-auto tabular-nums shrink-0">{formatMoney(c.revenue, c.currency)}</span>
              </li>
            ))}
          </ol>
        )}
      </Tile>
      ) : null}
    </OverviewStrip>
  );
}

function Tile({ title, icon, hint, testId, onHide, tileKey, children }: { title: string; icon?: LucideIcon; hint?: string; testId: string; onHide?: () => void; tileKey?: string; children: ReactNode }) {
  return (
    <StripColumn title={title} icon={icon} hint={hint} testId={testId} onHide={onHide} tileKey={tileKey}>
      {children}
    </StripColumn>
  );
}
const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-[var(--muted)] py-2">{children}</p>;
