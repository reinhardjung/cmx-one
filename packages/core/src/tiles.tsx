/**
 * Kacheln aller Dashboards und Übersichten (Regel 112): Symbol und Themenfarbe, dazu der Zustand als Schild mit Symbol
 * und Wort. Die Farben kommen aus styles.css (Klasse cmx-dash-tile, Tokens --t-*) und passen sich Hell und Dunkel an.
 */
import { formatNumber } from './format';
import type { ReactNode } from 'react';
import { Sparkline } from './charts';
import type { Tone } from './feedback';
import {
  Activity, AlertTriangle, Archive, ArrowDown, ArrowUp, Bell, Building2, CalendarDays, Cctv, Check, ClipboardList, Clock, CreditCard, Database, Download, Files, FileText, FolderKanban, Globe, HardDrive, KeyRound,
  Laptop, Layers, LayoutGrid, Link, ListChecks, type LucideIcon, Mail, MemoryStick, MessagesSquare, Monitor, Newspaper, NotebookPen, Package, Phone, Plug, Receipt, Scale, ScrollText, Server, ShieldCheck, ShoppingCart, Sparkles, StickyNote,
  Ticket, Timer, TrendingUp, Upload, Users, Video, Wallet, X, Code, HandCoins, Wifi, Tags, Terminal, Target,
} from './icons';
import { cx } from './util';

export type TileColor = 'blue' | 'violet' | 'teal' | 'orange' | 'pink' | 'green' | 'indigo';
export type TileState = 'ok' | 'warn' | 'crit' | 'neutral';
export interface TileLook {
  icon: LucideIcon;
  color: TileColor;
}

/** Symbol und Farbe nach Thema: gleiches Thema sieht in allen Modulen gleich aus. Die erste Zeile, die passt, gilt. */
const LOOKS: [RegExp, LucideIcon, TileColor][] = [
  [/kamera|video-|frigate/i, Cctv, 'indigo'],
  // eingebundene Dienste im Monitor
  [/uptime/i, Activity, 'teal'],
  [/beszel/i, Server, 'blue'],
  [/wazuh|crowdsec/i, ShieldCheck, 'violet'],
  [/patchmon/i, Download, 'orange'],
  [/kopia/i, Archive, 'green'],
  [/fleetdm/i, Laptop, 'indigo'],
  [/stalwart/i, Mail, 'blue'],
  [/mirotalk/i, Video, 'indigo'],
  [/termix/i, Terminal, 'teal'],
  [/listmonk/i, Newspaper, 'pink'],
  [/^neu$/i, Bell, 'orange'],
  [/sla|frist|überfällig/i, Clock, 'pink'],
  [/warnung|aufmerksam|handlungsbedarf|hinweis|alarm|vorf(a|ä)ll|fehlgeschlagen|kritisch|gemeldet/i, AlertTriangle, 'pink'],
  [/abgeschlossen|erledigt|abgelöst|bestätigt/i, Check, 'green'],
  [/freigaben/i, ListChecks, 'orange'],
  [/übernommen/i, Check, 'green'],
  [/warteschlange/i, Layers, 'teal'],
  [/budget/i, Target, 'violet'],
  [/umsatz|einnahmen|verrechenbar/i, TrendingUp, 'green'],
  [/gewinn/i, Scale, 'blue'],
  [/ausgaben/i, Download, 'orange'],
  [/gegenstände.*verliehen|verliehen|ausleihe/i, HandCoins, 'orange'],
  [/offene posten|rechnung/i, Wallet, 'violet'],
  [/zahlung|bank|camt/i, CreditCard, 'green'],
  [/offerte/i, FileText, 'teal'],
  [/beleg|mahnung/i, Receipt, 'violet'],
  [/vertr(a|ä)g|abos?\b/i, ScrollText, 'pink'],
  [/sicherungsdienst/i, Activity, 'green'],
  [/sicherung|snapshot|backup/i, ShieldCheck, 'teal'],
  [/arbeitsspeicher|\bram\b/i, MemoryStick, 'violet'],
  [/speicher|festplatte|dateibestand/i, HardDrive, 'orange'],
  [/update|version|installiert|neueste|build/i, Download, 'orange'],
  [/erweiterung|plugin/i, Plug, 'pink'],
  [/tickets?\b|support/i, Ticket, 'blue'],
  [/meilenstein|projekt/i, FolderKanban, 'orange'],
  [/aufgabe|fällig/i, ListChecks, 'indigo'],
  [/arbeitszeit|zeiterfassung|stunden|erfasst/i, Timer, 'teal'],
  [/geburtstag|jahrestag/i, Bell, 'pink'],
  [/termin|kalender|nächste 7 tage|heute/i, CalendarDays, 'teal'],
  [/meeting|gespräch/i, Video, 'indigo'],
  [/newsletter|kampagne|empfänger|abonnent/i, Newspaper, 'pink'],
  [/e-?mail|postf(a|ä)ch|nachricht/i, Mail, 'blue'],
  [/sms|chat/i, MessagesSquare, 'teal'],
  [/anruf|telefon/i, Phone, 'green'],
  [/website|domain/i, Globe, 'blue'],
  [/instanz/i, Layers, 'indigo'],
  [/server|dienst/i, Server, 'green'],
  [/lieblink|link/i, Link, 'teal'],
  [/zuletzt|letzte/i, Clock, 'indigo'],
  [/organisation|firma/i, Building2, 'violet'],
  [/kund|kontakt|person|benutzer/i, Users, 'blue'],
  [/kategorie|gruppe|marke/i, Tags, 'violet'],
  [/bestellung|shop|warenkorb/i, ShoppingCart, 'orange'],
  [/artikel|lager|preis/i, Package, 'teal'],
  [/datei|dokument|ablage|anhang/i, Files, 'blue'],
  [/zugangsdaten|ssh|schlüssel|tresor|passw/i, KeyRound, 'indigo'],
  [/snippet|befehl/i, Code, 'violet'],
  [/notiz|wissen/i, NotebookPen, 'orange'],
  [/gerät|notebook/i, Laptop, 'indigo'],
  [/bildschirm|display|fernwartung/i, Monitor, 'violet'],
  [/inventar|gegenst/i, ClipboardList, 'teal'],
  [/\bki\b|assistent|modell/i, Sparkles, 'violet'],
  [/verbindung|netz|erreichbar|^online/i, Wifi, 'blue'],
  [/aktiv|läuft|status/i, Activity, 'green'],
  [/archiv/i, Archive, 'indigo'],
  [/import|upload|exportiert/i, Upload, 'blue'],
  [/entwurf/i, StickyNote, 'orange'],
  [/bestand|gesamt|total|einträge/i, Database, 'blue'],
];
const COLORS: TileColor[] = ['blue', 'violet', 'teal', 'orange', 'pink', 'green', 'indigo'];
export function tileLook(label: string): TileLook {
  const hit = LOOKS.find(([re]) => re.test(label));
  if (hit) return { icon: hit[1], color: hit[2] };
  // unbekanntes Thema: feste Farbe aus der Bezeichnung, damit sie nie wechselt
  let h = 0;
  for (const c of label) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return { icon: LayoutGrid, color: COLORS[h % COLORS.length]! };
}

const STATE_ICON: Record<TileState, LucideIcon | null> = { ok: Check, warn: AlertTriangle, crit: X, neutral: null };
/** Zustand: immer Symbol und Wort, nie nur Farbe */
export function TileBadge({ state, icon, children, testId }: { state: TileState; icon?: LucideIcon; children: ReactNode; testId?: string }) {
  const Icon = icon ?? STATE_ICON[state];
  return (
    <span className="cmx-tile-badge" data-state={state} data-testid={testId}>
      {Icon ? <Icon size={13} strokeWidth={3} aria-hidden /> : null}
      {children}
    </span>
  );
}
/** Vergleich mit einem früheren Zeitraum; `goodUp`: mehr ist besser (Umsatz) oder schlechter (Ausgaben) */
export function TrendBadge({ delta, unit = '', goodUp = true }: { delta: number; unit?: string; goodUp?: boolean }) {
  const n = Math.round(delta);
  if (!n) return <TileBadge state="neutral">unverändert</TileBadge>;
  return (
    <TileBadge state={n > 0 === goodUp ? 'ok' : 'crit'} icon={n > 0 ? ArrowUp : ArrowDown}>
      <span className="sr-only">{n > 0 ? 'plus ' : 'minus '}</span>
      {formatNumber(Math.abs(n))}
      {unit}
    </TileBadge>
  );
}

const TONE_STATE: Partial<Record<Tone, TileState>> = { success: 'ok', warning: 'warn', danger: 'crit' };
const STATE_WORD: Record<TileState, string> = { ok: 'In Ordnung', warn: 'Achtung', crit: 'Kritisch', neutral: '' };

function HideButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <button type="button" onClick={onPress} aria-label={`Kachel ${label} ausblenden`} title="Kachel ausblenden" className={tileCloseClass}>
      <X size={14} aria-hidden />
    </button>
  );
}
/** × oben rechts auf jeder Kachel; Farbe aus dem Text der Kachel */
export const tileCloseClass = 'cmx-tile-close absolute top-2 right-2 z-[2] size-7 rounded-full grid place-items-center disabled:opacity-45';

/** Kennzahlkachel: Titel, grosse Zahl mit Symbol, Zustand oder Vergleich, auf Wunsch ein kleiner Verlauf. */
export function StatTile({
  value,
  label,
  sub,
  hint,
  icon,
  color,
  badge,
  tone,
  spark,
  onRemove,
  onPress,
  testId,
}: {
  value: ReactNode;
  label: string;
  /** Zeile unter dem Titel (Zeitraum, Einheit) */
  sub?: ReactNode;
  hint?: ReactNode;
  /** ohne Angabe nach Thema der Bezeichnung (tileLook) */
  icon?: LucideIcon;
  color?: TileColor;
  badge?: ReactNode;
  /** Zustand: ergibt ein Schild mit Symbol und Wort; `badge` ersetzt es */
  tone?: Tone;
  spark?: number[];
  onRemove?: () => void;
  onPress?: () => void;
  testId?: string;
}) {
  const look = tileLook(label);
  const Icon = icon ?? look.icon;
  const state = tone ? TONE_STATE[tone] : undefined;
  const mark = badge ?? (state ? <TileBadge state={state}>{STATE_WORD[state]}</TileBadge> : null);
  const long = typeof value === 'string' && value.length > 9;
  const cls = 'cmx-dash-tile w-full h-full min-h-[112px] px-[18px] py-4 flex flex-col text-left';
  const body = (
    <>
      <strong className="text-sm font-semibold pr-7 leading-snug">{label}</strong>
      {sub ? <small className="text-xs text-[var(--t-dim)] pr-7 mt-0.5">{sub}</small> : null}
      <span className="flex items-center justify-between gap-2 mt-3 min-w-0">
        <b className={cx('font-bold tracking-[-0.03em] leading-[1.1] tabular-nums min-w-0 break-words', long ? 'text-[22px]' : 'text-[30px]')}>{value}</b>
        <span className="cmx-tile-icon" aria-hidden>
          <Icon size={20} />
        </span>
      </span>
      {mark || hint ? (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-2.5 text-xs text-[var(--t-sec)] min-w-0">
          {mark}
          {hint ? <small className="text-xs min-w-0 break-words">{hint}</small> : null}
        </span>
      ) : null}
      {spark && spark.length > 1 ? <Sparkline values={spark} className="mt-auto pt-3 hidden sm:block" /> : null}
    </>
  );
  return (
    <div className="relative min-w-0 h-full" data-testid={testId} data-tone={tone && tone !== 'neutral' ? tone : undefined}>
      {onPress ? (
        <button type="button" onClick={onPress} className={cls} data-tile={color ?? look.color} aria-label={`${label} öffnen`}>
          {body}
        </button>
      ) : (
        <div className={cls} data-tile={color ?? look.color}>
          {body}
        </div>
      )}
      {onRemove ? <HideButton label={label} onPress={onRemove} /> : null}
    </div>
  );
}

/** Kleine Zählkachel: Symbol links, Zahl und Name daneben */
export function CountTile({ value, label, icon, color, onPress, testId }: { value: ReactNode; label: string; icon?: LucideIcon; color?: TileColor; onPress?: () => void; testId?: string }) {
  const look = tileLook(label);
  const Icon = icon ?? look.icon;
  return (
    <button type="button" onClick={onPress} data-tile={color ?? look.color} data-testid={testId} className="cmx-dash-tile w-full h-full px-3.5 py-3 flex items-center gap-3 text-left">
      <span className="cmx-tile-icon" aria-hidden>
        <Icon size={20} />
      </span>
      <span className="min-w-0 pr-5">
        {value != null ? <b className="block text-xl font-bold leading-[1.15] tracking-[-0.02em] tabular-nums">{value}</b> : null}
        <span className={cx('block truncate', value != null ? 'text-xs text-[var(--t-sec)]' : 'text-sm font-semibold')}>{label}</span>
      </span>
    </button>
  );
}

/** Kachel mit Titelzeile (Symbol, Titel, Angabe) und Inhalt: Diagramme, Listen, Tabellen */
export function TileCard({ title, hint, icon, color, extra, onOpen, onRemove, className, testId, children }: { title: string; hint?: ReactNode; icon?: LucideIcon; color?: TileColor; /** rechts in der Titelzeile */ extra?: ReactNode; /** Klick auf Symbol, Titel oder Angabe öffnet die passende Liste (Regel 132) */ onOpen?: () => void; onRemove?: () => void; className?: string; testId?: string; children: ReactNode }) {
  const look = tileLook(title);
  const Icon = icon ?? look.icon;
  return (
    <section className={cx('cmx-dash-tile relative min-w-0 h-full px-[18px] py-4 flex flex-col', className)} data-tile={color ?? look.color} aria-label={title} data-testid={testId}>
      <header className={cx('flex items-center gap-3 mb-3 pr-7 min-w-0', onOpen && 'group relative')}>
        <span className="cmx-tile-icon" aria-hidden>
          <Icon size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold tracking-[-0.01em] leading-snug">
            {onOpen ? (
              // ein Knopf im Titel, dessen Fläche die ganze Titelzeile deckt (Symbol, Titel, Angabe)
              <button type="button" onClick={onOpen} className="text-left group-hover:underline after:absolute after:inset-0 after:rounded-lg" data-testid={testId ? `${testId}-open` : 'tile-open'}>
                {title}
              </button>
            ) : (
              title
            )}
          </h2>
          {hint ? <p className="mt-0.5 text-xs text-[var(--t-dim)] leading-snug">{hint}</p> : null}
        </div>
        {extra && onOpen ? <span className="relative z-[1] shrink-0">{extra}</span> : extra}
      </header>
      <div className="flex-1 min-w-0 flex flex-col [&>*]:min-w-0">{children}</div>
      {onRemove ? <HideButton label={title} onPress={onRemove} /> : null}
    </section>
  );
}

/** Reihe von Kennzahlkacheln über einer Liste – gleiche Kacheln und gleiches Raster wie die Dashboards. */
export function StatRow({ items, className, testId }: { items: { label: string; value: ReactNode; hint?: ReactNode; onPress?: () => void; testId?: string }[]; className?: string; testId?: string }) {
  return (
    <section className={cx('grid gap-4 grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))] min-w-0', className)} aria-label="Kennzahlen" data-testid={testId}>
      {items.map((m) => (
        <StatTile key={m.label} label={m.label} value={m.value} hint={m.hint} onPress={m.onPress} testId={m.testId} />
      ))}
    </section>
  );
}
