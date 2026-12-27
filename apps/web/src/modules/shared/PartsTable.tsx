import type { ReactNode } from 'react';

/** Betragsspalten: rechtsbündig, gleiche Ziffernbreite */
export const AMOUNT = 'text-right tabular-nums';

/** Tabelle der Stückliste im Artikel und im Beleg; auf schmalen Bildschirmen seitlich verschiebbar */
export const PartsTable = ({ testId, children }: { testId: string; children: ReactNode }) => (
  <div className="max-md:overflow-x-auto" data-testid={testId}>
    <div className="max-md:min-w-[620px]">{children}</div>
  </div>
);

const RIGHT = /^(EK|VK|Total)/;
export const PartsHead = ({ cols, labels }: { cols: string; labels: string[] }) => (
  <div className="grid gap-3 text-sm font-medium mb-1.5" style={{ gridTemplateColumns: cols }}>
    {labels.map((l, i) => (
      <span key={i} className={RIGHT.test(l) ? 'text-right' : ''}>
        {l}
      </span>
    ))}
  </div>
);
