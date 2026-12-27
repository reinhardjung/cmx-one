/** Kundenseite und QR-Aufkleber am Artikel (27.12.2026, Reiny, Regel 148) */
import { articleLabelNumber, contactListName, type Article, type ArticlePageCode } from '@cmx/contracts';
import { Checkbox, Globe, SectionCard } from '@cmx/core';
import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { useContactOptions } from '../shared/fields';
import { StickerDialog, type Sticker } from '../shared/QrStickers';

/** Adressen der Kundenseiten zu gespeicherten Artikeln; null = wird geladen */
export function useArticlePages(articles: Article[]): { codes: ArticlePageCode[] | null; error: string } {
  const { api } = useApp();
  const [state, setState] = useState<{ codes: ArticlePageCode[] | null; error: string }>({ codes: null, error: '' });
  const key = articles.map((a) => `${a.id}:${a.version}`).join();
  useEffect(() => {
    let alive = true;
    if (articles.length)
      api.articlePages.codes(articles.map((a) => a.id)).then(
        (codes) => alive && setState({ codes, error: '' }),
        (e) => alive && setState({ codes: [], error: errorMessage(e) }),
      );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, key]);
  return state;
}

/** Vorschau der Kundenseite für Angemeldete (sonst führt die Adresse zum Artikel in CMX) */
export const customerView = (url: string) => `${url}?ansicht=kunde`;

export function ArticlePageCard({ enabled, onChange, url, saved, disabled }: { enabled: boolean; onChange: (v: boolean) => void; url: string | null; saved: boolean; disabled?: boolean }) {
  return (
    <SectionCard title="Kundenseite" icon={Globe}>
      <div className="space-y-2" data-testid="article-page-card">
        <Checkbox label="Für Kunden eingeschaltet" checked={enabled} onChange={onChange} isDisabled={disabled} data-testid="article-page-enabled" />
        {url ? (
          <a className="text-sm text-[var(--accent)] underline block [overflow-wrap:anywhere]" href={customerView(url)} target="_blank" rel="noopener" data-testid="article-page-link">
            {url.replace(/^https?:\/\//, '')}
          </a>
        ) : (
          <p className="text-sm text-[var(--muted)]">{saved ? 'Die Adresse entsteht aus der Artikel-Nummer. Bitte eine Nummer eintragen und speichern.' : 'Die Adresse erscheint nach dem Speichern.'}</p>
        )}
      </div>
    </SectionCard>
  );
}

/** Druckfenster für einen oder mehrere gespeicherte Artikel */
export function ArticleStickerDialog({ articles, onClose }: { articles: Article[] | null; onClose: () => void }) {
  return articles?.length ? <Stickers articles={articles} onClose={onClose} /> : null;
}
function Stickers({ articles, onClose }: { articles: Article[]; onClose: () => void }) {
  const own = useContactOptions((c) => c.isOwnCompany)[0]?.contact;
  const owner = own ? contactListName(own) : '';
  const { codes, error } = useArticlePages(articles);
  const stickers = useMemo<Sticker[] | null>(
    () =>
      codes &&
      articles.flatMap((a) => {
        const url = codes.find((c) => c.id === a.id)?.url;
        return url ? [{ key: a.id, url, name: a.title, number: articleLabelNumber(a), lines: owner ? [owner] : [] }] : [];
      }),
    [articles, codes, owner],
  );
  const missing = codes && !error ? articles.length - (stickers?.length ?? 0) : 0;
  const off = articles.filter((a) => !a.pageEnabled && stickers?.some((s) => s.key === a.id)).length;
  const one = articles.length === 1;
  const notes = [
    error,
    missing ? (one ? 'Dieser Artikel hat noch keine Artikel-Nummer. Ohne Nummer gibt es keinen Aufkleber.' : `${missing} Artikel ohne Artikel-Nummer ${missing === 1 ? 'wird' : 'werden'} nicht gedruckt.`) : '',
    off ? (one ? 'Die Kundenseite ist noch ausgeschaltet. Kunden sehen beim Scannen erst etwas, wenn sie am Artikel eingeschaltet ist.' : `Bei ${off} Artikeln ist die Kundenseite noch ausgeschaltet. Kunden sehen beim Scannen erst etwas, wenn sie am Artikel eingeschaltet ist.`) : '',
  ].filter(Boolean);
  return (
    <StickerDialog
      open
      onClose={onClose}
      stickers={stickers}
      title="QR-Aufkleber drucken"
      remember="cmx-sticker-article"
      testId="article-stickers"
      labelTestId="article-sticker"
      note={
        notes.length ? (
          <div role="status" className="text-sm text-[var(--warning)] space-y-1" data-testid="article-stickers-note">
            {notes.map((n) => (
              <p key={n}>{n}</p>
            ))}
          </div>
        ) : null
      }
    />
  );
}
