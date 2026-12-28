/**
 * Kachel „Besucher“ (Regel 153, Reiny 28.12.2026): Schalter „Besucher zählen“, am Anfang aus. Danach baut CMX One das
 * Zählen selbst in die Live-Website ein (Astro und WordPress, ohne Plugin) und zeigt die letzten 30 Tage: Besucher,
 * Seitenaufrufe, beliebteste Seiten und Herkunft. Alle Details stehen in Umami (Fusszeile). Dazu ein Absatz für die
 * Datenschutzerklärung zum Kopieren. Nur bei Websites, die CMX One hostet – sonst keine Kachel.
 */
import { WEBSITE_STATS_DAYS, WEBSITE_STATS_PRIVACY } from '@cmx/contracts';
import { BarChart3, Copy, IconButton, SectionCard, SwitchField, formatNumber, notify } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage, useLoad } from '../../app/hooks';

function TopList({ title, rows, empty, testId }: { title: string; rows: { name: string; visitors: number }[]; empty: string; testId: string }) {
  return (
    <div data-testid={testId}>
      <p className="mb-1 font-medium">{title}</p>
      {rows.length ? (
        <ul className="space-y-1">
          {rows.map((r) => (
            <li key={r.name} className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate" title={r.name}>
                {r.name}
              </span>
              <span className="shrink-0 tabular-nums text-[var(--muted)]">{formatNumber(r.visitors)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-[var(--muted)]">{empty}</p>
      )}
    </div>
  );
}

export function WebsiteStatsCard({ instanceId, admin }: { instanceId: string; admin: boolean }) {
  const { api } = useApp();
  const data = useLoad(() => api.websites.stats(instanceId), [api, instanceId]);
  const [busy, setBusy] = useState(false);
  // auf dem Server angelegt, live geschaltet oder entfernt: Karte „Auf dem Server“ meldet es
  const { reload } = data;
  useEffect(() => {
    const changed = () => reload();
    window.addEventListener('cmx:site-changed', changed);
    return () => window.removeEventListener('cmx:site-changed', changed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const s = data.value;
  if (!s?.available) return null;
  const toggle = async (enabled: boolean) => {
    setBusy(true);
    try {
      data.setValue(await api.websites.saveStats(instanceId, enabled));
      notify.success(enabled ? 'Besucher werden gezählt' : 'Zählen ausgeschaltet');
    } catch (e) {
      notify.error(enabled ? 'Nicht eingeschaltet' : 'Nicht ausgeschaltet', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(WEBSITE_STATS_PRIVACY);
      notify.success('Absatz kopiert');
    } catch {
      notify.error('Nicht kopiert', 'Die Zwischenablage ist nicht verfügbar.');
    }
  };
  const n = s.numbers;
  return (
    <SectionCard title="Besucher" icon={BarChart3}>
      <div className="space-y-4 text-sm" data-testid="website-stats">
        <SwitchField label="Besucher zählen" checked={s.enabled} onChange={(v) => void toggle(v)} isDisabled={!admin || busy} />
        {s.enabled && !s.live ? <p className="text-xs text-[var(--muted)]">Gezählt wird, sobald die Website live ist.</p> : null}
        {s.enabled && s.error ? <p className="text-xs text-[var(--danger)]">{s.error}</p> : null}
        {s.enabled && n ? (
          <>
            <div>
              <p className="mb-2 text-xs text-[var(--muted)]">Letzte {WEBSITE_STATS_DAYS} Tage</p>
              <dl className="grid grid-cols-2 gap-3">
                <div>
                  <dt className="text-xs text-[var(--muted)]">Besucher</dt>
                  <dd className="text-2xl font-semibold tabular-nums" data-testid="website-stats-visitors">
                    {formatNumber(n.visitors)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--muted)]">Seitenaufrufe</dt>
                  <dd className="text-2xl font-semibold tabular-nums" data-testid="website-stats-pageviews">
                    {formatNumber(n.pageviews)}
                  </dd>
                </div>
              </dl>
            </div>
            <TopList title="Beliebteste Seiten" rows={n.pages} empty="Noch keine Aufrufe." testId="website-stats-pages" />
            <TopList title="Herkunft" rows={n.sources} empty="Noch niemand kam über eine andere Website." testId="website-stats-sources" />
          </>
        ) : null}
        {s.enabled ? (
          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <p className="font-medium">Für die Datenschutzerklärung</p>
              <IconButton icon={Copy} size="sm" label="Absatz kopieren" onPress={() => void copy()} data-testid="website-stats-privacy-copy" />
            </div>
            <p className="text-xs text-[var(--muted)]" data-testid="website-stats-privacy">
              {WEBSITE_STATS_PRIVACY}
            </p>
          </div>
        ) : null}
      </div>
    </SectionCard>
  );
}
