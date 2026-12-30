import { articleVariantTitle, hasParts, type Article } from '@cmx/contracts';
import { ListOrdered, SearchSelect } from '@cmx/core';
import { useMemo } from 'react';
import { RecordLabel } from './RecordLabel';

/**
 * Artikelauswahl „Artikelnummer“ in Belegpositionen und bei erfassten Leistungen: alle Varianten der übergebenen
 * Artikel, auch ohne Nummer. Eintrag „Nummer · Titel · Variante“; im Feld steht danach dasselbe (29.12.2026, Reiny).
 * Die Hauptnummer findet alle Varianten; Varianten mit eigener Stückliste tragen ein Symbol.
 * `shownNumber`: Belegposition, dort steht die Bezeichnung im eigenen Feld daneben, darum nur die Nummer.
 * `inTable`: in einer Tabelle mit eigenem Spaltenkopf, ohne Beschriftung; im Feld steht der Titel.
 */
export function ArticleVariantSelect({ label = 'Artikelnummer', articles, value, onChange, error, disabled, className, testId, action, inTable, hideDiscontinued, shownNumber, 'aria-label': ariaLabel }: { label?: string; articles: Article[]; value: string | null; onChange: (articleId: string | null, variantId: string | null) => void; error?: string; disabled?: boolean; className?: string; testId?: string; action?: { label: string; onAction: (query: string) => void }; inTable?: boolean; /** «Ausgelaufene» nur, wenn bereits gewählt */ hideDiscontinued?: boolean; /** im Beleg festgehaltene Nummer, falls der Artikel heute eine andere trägt */ shownNumber?: string | null; 'aria-label'?: string }) {
  const options = useMemo(
    () =>
      articles
        .flatMap((a) =>
          a.variants.filter((v) => !hideDiscontinued || v.status !== 'discontinued' || v.id === value).map((v) => {
            const number = v.number.trim();
            const name = articleVariantTitle(a, v);
            return { value: v.id, label: number ? `${number} · ${name}` : name, name, short: number || name, articleId: a.id, keywords: a.number, icon: hasParts(v) ? { icon: ListOrdered, label: 'Mit Stückliste' } : undefined };
          }),
        )
        .sort((x, y) => x.name.localeCompare(y.name, 'de', { numeric: true })),
    [articles, hideDiscontinued, value],
  );
  const selected = options.find((o) => o.value === value);
  return (
    <SearchSelect
      label={
        inTable ? undefined : (
          <RecordLabel kind="article" id={selected?.articleId} open={selected ? { variant: selected.value } : undefined}>
            {label}
          </RecordLabel>
        )
      }
      aria-label={ariaLabel ?? (inTable ? undefined : label)}
      className={className}
      value={value}
      onChange={(id) => onChange(options.find((o) => o.value === id)?.articleId ?? null, id)}
      options={options}
      displayLabel={(l) => (inTable ? selected?.name : shownNumber === undefined ? undefined : shownNumber || selected?.short) ?? l}
      error={error}
      isDisabled={disabled}
      action={action}
      strict
      data-testid={testId}
    />
  );
}
