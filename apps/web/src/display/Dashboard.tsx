/**
 * Datenbildschirm (Regel 129): zuerst die Lage in einem Satz, dann gross, was Aufmerksamkeit braucht, dann die neuesten
 * Einträge und zuletzt ruhig alle übrigen Werte. Gilt für alle fertigen Bildschirme mit Kacheln und Tabelle.
 */
import type { DisplayFeed, DisplayFeedTable, DisplayFeedTile, DisplayHealth } from '@cmx/contracts';
import { AlertTriangle, CircleAlert, CircleCheck, CircleHelp, CircleOff, type LucideIcon } from '@cmx/core';
import type { CSSProperties } from 'react';
import { feedText, feedWhen, rowMeta } from './feed-format';

const ICON: Record<DisplayHealth, LucideIcon> = { ok: CircleCheck, warning: AlertTriangle, critical: CircleAlert, unknown: CircleHelp, off: CircleOff };
const STATE: Record<DisplayHealth, string> = { ok: 'Alles in Ordnung', warning: 'Bitte prüfen', critical: 'Handeln nötig', unknown: 'Keine aktuellen Daten', off: 'Nicht verfügbar' };
const needsAction = (t: DisplayFeedTile) => t.health === 'critical' || t.health === 'warning';

function Lead({ health, text }: { health: DisplayHealth; text: string }) {
  const I = ICON[health];
  return (
    <section className={`lead ${health}`} data-testid="display-lead">
      <I className="lead-icon" aria-hidden />
      <div>
        <h2>{STATE[health]}</h2>
        {text ? <p>{text}</p> : null}
      </div>
    </section>
  );
}

function Alert({ t }: { t: DisplayFeedTile }) {
  const I = ICON[t.health];
  return (
    <div className={`al ${t.health}`}>
      <h3>
        <I aria-hidden />
        <span>{t.label}</span>
      </h3>
      <div className="fig">{feedText(t.figure) || '—'}</div>
      {t.caption ? <div className="cap">{t.caption}</div> : null}
    </div>
  );
}

/** Werte ohne Handlungsbedarf: ohne Tabelle als Karten, neben oder unter einer Tabelle als ruhige Liste */
function Calm({ tiles, cards, columns }: { tiles: DisplayFeedTile[]; cards: boolean; columns: number }) {
  return (
    <section className={cards ? 'calm cards' : 'calm'} style={cards ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` } : undefined}>
      {tiles.map((t, i) => (
        <div className="c" key={i}>
          <h3>
            {t.health === 'ok' ? <CircleCheck aria-hidden /> : null}
            <span>{t.label}</span>
          </h3>
          <div className="fig">{feedText(t.figure) || '—'}</div>
          {cards && t.caption ? <div className="cap">{t.caption}</div> : null}
        </div>
      ))}
    </section>
  );
}

/** Zeilen, die nicht ganz Platz haben, rutschen in eine unsichtbare zweite Spalte: nie eine halbe Zeile am Rand */
function Rows({ t, portrait }: { t: DisplayFeedTable; portrait: boolean }) {
  const main = t.main ?? 0;
  const rest = t.columns.map((_, i) => i).filter((i) => i !== main);
  const now = new Date();
  // Nebenspalten so breit wie ihr Inhalt, der Rest gehört der Hauptspalte
  const width = (c: number) => Math.min(18, Math.max(6, t.columns[c]!.length, ...t.rows.map((r) => feedWhen(r.cells[c] ?? '', now).length)) + 1);
  const grid: CSSProperties = { gridTemplateColumns: `auto minmax(0, 1fr) ${rest.map((c) => `calc(${width(c)} * 0.72 * var(--u))`).join(' ')}` };
  return (
    <section className="ls">
      <h3>{t.title}</h3>
      {!t.rows.length ? (
        <div className="empty-row">{t.empty || '—'}</div>
      ) : portrait ? (
        <ul className="rows">
          {t.rows.map((r, i) => (
            <li className="r" key={i}>
              <i className={`pt ${r.health}`} />
              <div>
                <b>{feedText(r.cells[main]) || '—'}</b>
                <span>{rowMeta(t, r, now)}</span>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="grid" role="table" aria-label={t.title}>
          <div className="r head" role="row" style={grid}>
            <i className="pt none" />
            {[main, ...rest].map((c) => (
              <span role="columnheader" key={c}>
                {t.columns[c]}
              </span>
            ))}
          </div>
          <div className="rows" role="rowgroup">
            {t.rows.map((r, i) => (
              <div className="r" role="row" key={i} style={grid}>
                <i className={`pt ${r.health}`} />
                {[main, ...rest].map((c) => (
                  <span role="cell" className={c === main ? 'main' : undefined} key={c}>
                    {feedWhen(feedText(r.cells[c]), now)}
                  </span>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

export function Dashboard({ feed, portrait }: { feed: DisplayFeed; portrait: boolean }) {
  const table = feed.table.title ? feed.table : null;
  const main = feed.tiles.find((t) => t.main);
  const values = feed.tiles.filter((t) => t !== main);
  const alerts = [...values.filter((t) => t.health === 'critical'), ...values.filter((t) => t.health === 'warning')];
  const calm = values.filter((t) => !needsAction(t));
  const text = main ? [main.figure === '—' ? '' : feedText(main.figure), main.caption].filter(Boolean).join(' ') : alerts.map((t) => t.label).join(', ');
  const alertColumns = portrait ? Math.min(2, alerts.length) : alerts.length <= 5 ? alerts.length : Math.ceil(alerts.length / 2);
  const cardColumns = portrait ? Math.min(2, calm.length) : calm.length <= 5 ? calm.length : 4;
  // ohne Tabelle teilen sich die Reihen die Höhe gleichmässig
  const share = (rows: number) => (table ? undefined : { flexGrow: rows });
  return (
    <main className={table ? 'dash' : 'dash no-table'}>
      <Lead health={feed.health} text={text} />
      {alerts.length ? (
        <section className="alerts" style={{ gridTemplateColumns: `repeat(${alertColumns}, minmax(0, 1fr))`, ...share(Math.ceil(alerts.length / alertColumns)) }}>
          {alerts.map((t, i) => (
            <Alert key={i} t={t} />
          ))}
        </section>
      ) : null}
      {table || calm.length ? (
        <div className={table && calm.length ? 'below two' : 'below'} style={share(Math.ceil(calm.length / Math.max(1, cardColumns)))}>
          {table ? <Rows t={table} portrait={portrait} /> : null}
          {calm.length ? <Calm tiles={calm} cards={!table} columns={cardColumns} /> : null}
        </div>
      ) : null}
    </main>
  );
}
