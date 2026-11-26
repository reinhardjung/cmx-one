import { Info, PageHeader, SimulatedBadge } from '@cmx/core';
import { PAGE_TEXT } from '../../app/nav';

/**
 * Bereiche ohne bestätigte Fachspezifikation (PLACEHOLDER-Referenzen: Display, NVR Live/Kameras/Aufnahmen, Zugangsdaten).
 * Bewusst KEINE erfundene Oberfläche – siehe docs/phase-0/00-analyse.md, offene Punkte.
 */
export function NotSpecified({ pageKey, reason }: { pageKey: string; reason?: string }) {
  const t = PAGE_TEXT[pageKey] ?? { title: pageKey, subtitle: '' };
  return (
    <div data-testid={`page-${pageKey}`}>
      <PageHeader title={t.title} subtitle={t.subtitle} />
      <div className="cmx-card p-8 text-center" data-testid="not-specified">
        <Info size={24} className="mx-auto mb-3 text-[var(--accent)]" aria-hidden />
        <p className="font-semibold">Fachansicht noch nicht spezifiziert</p>
        <p className="mt-2 text-sm text-[var(--muted)] max-w-xl mx-auto">
          {reason ?? 'Für diesen Bereich liegen keine bestätigten Anforderungen oder belastbaren Referenzbilder vor. Gestaltung und Funktionen werden erst nach fachlicher Klärung umgesetzt.'}
        </p>
        <div className="mt-4 flex justify-center">
          <SimulatedBadge>Platzhalter – kein Funktionsumfang</SimulatedBadge>
        </div>
      </div>
    </div>
  );
}
