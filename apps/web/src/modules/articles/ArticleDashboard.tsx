import { regionNumber, contactListName, type Article, type Contact } from '@cmx/contracts';
import { OverviewStrip, StripColumn } from '../shared/ModuleOverview';
import { formatMoney, Package, TrendingUp, Users, type LucideIcon } from '@cmx/core';
import { useEffect, useState, type ReactNode } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { openTile, tileHere } from '../../app/tile-filters';
import { listAll } from '../projects/boards';
import { articleSales, type ArticleSales } from './article-sales';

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
      <Tile tileKey="top-articles" onHide={hide ? () => hide('top-articles') : undefined} title="Meistverkaufte Artikel" icon={TrendingUp} hint="Gesamter Zeitraum" onOpen={tileHere('sold')} testId="dash-top-articles">
        {state('Verkäufe werden geladen …', 'Noch keine abgeschlossenen Artikelverkäufe vorhanden.', data?.sales.top.length ?? 0) ?? (
          <ol className="divide-y divide-[var(--separator)]">
            {data!.sales.top.slice(0, 6).map((t, i) => (
              <li key={`${t.articleId}|${t.currency}`} className="py-1.5 flex items-center gap-2 text-sm">
                <span className="w-5 text-[var(--muted)] tabular-nums">{i + 1}.</span>
                <Package size={14} className="text-[var(--muted)] shrink-0" aria-hidden />
                <button type="button" data-entry="" className="font-medium truncate text-left hover:underline" onClick={() => navigate(href(`articles/${t.articleId}`, 'business'))}>
                  {title(t.articleId)}
                </button>
                <span className="ml-auto text-[var(--muted)] tabular-nums shrink-0">{regionNumber(t.quantity)} ×</span>
                <span className="tabular-nums shrink-0 w-28 text-right">{formatMoney(t.revenue, t.currency)}</span>
              </li>
            ))}
          </ol>
        )}
      </Tile>
      ) : null}
      {show('top-customers') ? (
      <Tile tileKey="top-customers" onHide={hide ? () => hide('top-customers') : undefined} title="Kunden mit dem höchsten Artikelumsatz" icon={Users} hint="Abzüglich Gutschriften" onOpen={openTile('contacts', 'article-buyers')} testId="dash-top-customers">
        {state('Kundenumsätze werden geladen …', 'Noch keine Artikelumsätze mit zugeordneten Kunden vorhanden.', data?.sales.customers.length ?? 0) ?? (
          <ol className="divide-y divide-[var(--separator)]">
            {data!.sales.customers.slice(0, 6).map((c, i) => (
              <li key={`${c.contactId}|${c.currency}`} className="py-1.5 flex items-center gap-2 text-sm">
                <span className="w-5 text-[var(--muted)] tabular-nums">{i + 1}.</span>
                <button type="button" data-entry="" className="font-medium truncate text-left hover:underline" onClick={() => navigate(href(`contacts/${c.contactId}`, 'start'))}>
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

function Tile({ title, icon, hint, testId, onOpen, onHide, tileKey, children }: { title: string; icon?: LucideIcon; hint?: string; testId: string; onOpen?: () => void; onHide?: () => void; tileKey?: string; children: ReactNode }) {
  return (
    <StripColumn title={title} icon={icon} hint={hint} testId={testId} onOpen={onOpen} onHide={onHide} tileKey={tileKey}>
      {children}
    </StripColumn>
  );
}
const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-[var(--muted)] py-2">{children}</p>;
