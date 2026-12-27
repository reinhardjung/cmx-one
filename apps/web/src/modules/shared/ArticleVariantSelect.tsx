import type { Article } from '@cmx/contracts';
import { SearchSelect } from '@cmx/core';
import { useMemo } from 'react';

/**
 * Artikelauswahl „Artikelnummer“ in Belegpositionen und bei erfassten Leistungen: alle Varianten der übergebenen
 * Artikel, auch ohne Nummer. Eintrag „Nummer · Titel · Variante“; im Feld steht danach die Nummer, ohne Nummer der Titel.
 * `inTable`: in einer Tabelle mit eigenem Spaltenkopf, ohne Beschriftung; im Feld steht der Titel.
 */
export function ArticleVariantSelect({ articles, value, onChange, error, disabled, className, testId, action, inTable, 'aria-label': ariaLabel }: { articles: Article[]; value: string | null; onChange: (articleId: string | null, variantId: string | null) => void; error?: string; disabled?: boolean; className?: string; testId?: string; action?: { label: string; onAction: (query: string) => void }; inTable?: boolean; 'aria-label'?: string }) {
  const options = useMemo(
    () =>
      articles
        .flatMap((a) =>
          a.variants.map((v) => {
            const number = v.number.trim();
            const name = [a.title, v.name].filter(Boolean).join(' · ');
            return { value: v.id, label: number ? `${number} · ${name}` : name, name, short: number || name, articleId: a.id };
          }),
        )
        .sort((x, y) => x.name.localeCompare(y.name, 'de', { numeric: true })),
    [articles],
  );
  const selected = options.find((o) => o.value === value);
  return (
    <SearchSelect
      label={inTable ? undefined : 'Artikelnummer'}
      aria-label={ariaLabel}
      className={className}
      value={value}
      onChange={(id) => onChange(options.find((o) => o.value === id)?.articleId ?? null, id)}
      options={options}
      displayLabel={(l) => (inTable ? selected?.name : selected?.short) ?? l}
      error={error}
      isDisabled={disabled}
      action={action}
      strict
      data-testid={testId}
    />
  );
}
