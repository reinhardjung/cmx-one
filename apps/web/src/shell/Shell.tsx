import { LeaveConfirmHost } from './LeaveConfirmHost';
import { isoWeek, LOOKUP_TYPES, type LookupType } from '@cmx/contracts';
import { Popover } from '@heroui/react';
import { Button, Checkbox, formatBytes, HoverHint, IconButton, LogOut, Menu, Moon, notify, Settings, Sun, Table2, Trash2, LifeBuoy, HardDrive, useTheme, X, cx } from '@cmx/core';
import { useEffect, useState, type ReactNode } from 'react';
import { ADAPTER_KIND } from '../adapters';
import { useApp, useCan } from '../app/context';
import { installedModule, installedModules, moduleOfRoute, PAGE_TEXT, WEBMAIL_TAB, type ModuleDef } from '../app/nav';
import { href, leaveGuard, navigate, useRoute } from '../app/router';
import { DashboardConfigDialog } from '../app/dashboard-config';
import { FooterServices } from './FooterServices';
import { GlobalSearch } from './GlobalSearch';
import { HeaderWeather, useWeatherShown } from './HeaderWeather';
import { LookupTablesDialog } from './LookupTablesDialog';
import { lastLookupType } from '../modules/shared/fields';
import { MockControlsDialog } from './MockControlsDialog';
import { Notifications } from './Notifications';
import { SignalWatcher } from './Signals';
import { SettingsDialog, type SettingsTab } from './SettingsDialog';
import { CmxLogo } from './Logo';

declare const __CMX_VERSION__: string;

const MO = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];

function useNow(intervalMs = 15000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

/**
 * Anzeige der Uhr oben links (persönlich, in diesem Browser gespeichert). Drei feste Bereiche: Uhrzeit (Sekunden klein
 * hochgestellt), Wetter, Datumszeile. Die Datumszeile setzt sich aus Bausteinen zusammen; was nicht in die Breite passt,
 * wird abgeschnitten (…) und steht vollständig im Tooltip.
 */
type WdFmt = 'off' | 'short' | 'long';
type MonFmt = 'off' | 'num' | 'short' | 'long';
type YearFmt = 'off' | '2' | '4';
type Sep = '.' | '-';
interface ClockPrefs {
  timeWeekday: WdFmt;
  seconds: boolean;
  dateWeekday: WdFmt;
  day: boolean;
  month: MonFmt;
  year: YearFmt;
  sep: Sep;
  week: boolean;
}
// Modulspalte schmal (Entscheid 02.12.2026): oben nur die Uhrzeit, Wochentag steht in der Datumszeile
const CLOCK_DEFAULT: ClockPrefs = { timeWeekday: 'off', seconds: false, dateWeekday: 'short', day: true, month: 'short', year: '2', sep: '.', week: true };
const CLOCK_KEY = 'cmx.clock';
const MONTH_LONG = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const WD_LONG = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];

/** frühere Einstellungen (dateFormat, Wochentag als Ja/Nein) übernehmen */
function migrateClock(raw: Record<string, unknown>): Partial<ClockPrefs> {
  const out: Record<string, unknown> = { ...raw };
  const wd = (v: unknown, long: boolean): WdFmt => (v === true ? (long ? 'long' : 'short') : v === false ? 'off' : (v as WdFmt));
  const old = raw.dateFormat;
  if (typeof old === 'string') {
    Object.assign(out, old === 'numeric' ? { month: 'num', year: '4', sep: '.' } : old === 'long' ? { month: 'long', year: '4' } : old === 'iso' ? { month: 'num', year: '4', sep: '-' } : {});
    delete out.dateFormat;
  }
  if (typeof raw.timeWeekday === 'boolean') out.timeWeekday = wd(raw.timeWeekday, false);
  if (typeof raw.dateWeekday === 'boolean') out.dateWeekday = wd(raw.dateWeekday, old === 'long');
  return out as Partial<ClockPrefs>;
}

function useClockPrefs(): [ClockPrefs, (p: Partial<ClockPrefs>) => void] {
  const [prefs, setPrefs] = useState<ClockPrefs>(() => {
    try {
      return { ...CLOCK_DEFAULT, ...migrateClock(JSON.parse(localStorage.getItem(CLOCK_KEY) ?? '{}') as Record<string, unknown>) };
    } catch {
      return CLOCK_DEFAULT;
    }
  });
  const update = (p: Partial<ClockPrefs>) =>
    setPrefs((cur) => {
      const next = { ...cur, ...p };
      try {
        localStorage.setItem(CLOCK_KEY, JSON.stringify(next));
      } catch {
        /* nur Komfort */
      }
      return next;
    });
  return [prefs, update];
}

const pad = (n: number) => String(n).padStart(2, '0');
const weekdayText = (now: Date, f: WdFmt) => (f === 'long' ? WD_LONG[now.getDay()]! : f === 'short' ? WD_LONG[now.getDay()]!.slice(0, 2) : '');
/** Datumszeile aus den Bausteinen, z. B. „Mi 09.Dez.26“, „Mittwoch 09-12-2026“, „9. Dezember 2026“ */
function clockDate(now: Date, c: Pick<ClockPrefs, 'dateWeekday' | 'day' | 'month' | 'year' | 'sep'>): string {
  const y = c.year === '4' ? String(now.getFullYear()) : c.year === '2' ? String(now.getFullYear()).slice(2) : '';
  let d: string;
  if (c.month === 'long') {
    // ausgeschriebener Monat liest sich mit Leerzeichen: „9. Dezember 2026“
    d = [c.day ? `${now.getDate()}.` : '', MONTH_LONG[now.getMonth()], y].filter(Boolean).join(' ');
  } else {
    const m = c.month === 'num' ? pad(now.getMonth() + 1) : c.month === 'short' ? MO[now.getMonth()]! : '';
    d = [c.day ? pad(now.getDate()) : '', m, y].filter(Boolean).join(c.sep);
  }
  return [weekdayText(now, c.dateWeekday), d].filter(Boolean).join(' ');
}

function Choice<V extends string>({ label, value, onChange, options, testId }: { label: string; value: V; onChange: (v: V) => void; options: { value: V; label: string }[]; testId: string }) {
  return (
    <div className="flex items-center gap-2" role="radiogroup" aria-label={label} data-testid={testId}>
      <span className="w-[86px] shrink-0 text-xs text-[var(--muted)]">{label}</span>
      <div className="flex flex-wrap gap-1">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            onClick={() => onChange(o.value)}
            className={cx('rounded-md border px-2 py-0.5 text-xs tabular-nums', o.value === value ? 'border-[var(--accent)] bg-[var(--cmx-nav-active)] text-[var(--cmx-nav-active-foreground)]' : 'border-[var(--border)] hover:border-[var(--accent)]')}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function ClockOptions({ label, testId, trigger, children }: { label: string; testId: string; trigger: ReactNode; children: ReactNode }) {
  return (
    <Popover>
      <Popover.Trigger aria-label={label} className="cursor-pointer rounded-md hover:text-[var(--accent)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]" data-testid={testId}>
        {trigger}
      </Popover.Trigger>
      <Popover.Content placement="bottom start">
        <Popover.Dialog aria-label={label} className="p-3 min-w-56 space-y-2" data-testid={`${testId}-options`}>
          {children}
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}

function ClockBlock() {
  const [c, set] = useClockPrefs();
  const now = useNow(c.seconds ? 1000 : 15000);
  const [weatherShown, setWeatherShown] = useWeatherShown();
  const wd = () => [
    { value: 'off' as const, label: 'aus' },
    { value: 'short' as const, label: weekdayText(now, 'short') },
    { value: 'long' as const, label: weekdayText(now, 'long') },
  ];
  const dateLine = `${clockDate(now, c)}${c.week ? `  KW ${isoWeek(now)}` : ''}`;
  return (
    <div className="flex flex-col items-end justify-center leading-tight px-3 min-w-0 max-w-full overflow-hidden whitespace-nowrap" aria-label="Datum und Uhrzeit">
      <div className="flex items-center gap-2 max-w-full min-w-0">
        <ClockOptions
          label="Anzeige der Uhrzeit wählen"
          testId="clock-time"
          trigger={
            <span className="text-lg font-semibold tabular-nums" aria-label={`${weekdayText(now, c.timeWeekday)} ${pad(now.getHours())}:${pad(now.getMinutes())}${c.seconds ? `:${pad(now.getSeconds())}` : ''}`.trim()}>
              {c.timeWeekday !== 'off' ? `${weekdayText(now, c.timeWeekday)} ` : ''}
              {pad(now.getHours())}:{pad(now.getMinutes())}
              {/* Sekunden klein und hochgestellt: die Uhrzeit wird kaum breiter */}
              {c.seconds ? <sup className="ml-px text-[11px] font-medium text-[var(--muted)] align-super relative top-[2px]" data-testid="clock-seconds">{pad(now.getSeconds())}</sup> : null}
            </span>
          }
        >
          <p className="text-xs font-semibold text-[var(--muted)]">Uhrzeit anzeigen mit</p>
          <Choice label="Wochentag" value={c.timeWeekday} onChange={(v) => set({ timeWeekday: v })} options={wd()} testId="clock-time-weekday" />
          <Checkbox label="Sekunden" checked={c.seconds} onChange={(v) => set({ seconds: v })} data-testid="clock-time-seconds" />
          <Checkbox label="Wetter" checked={weatherShown} onChange={setWeatherShown} data-testid="clock-weather" />
          <Button size="sm" variant="ghost" onPress={() => set({ timeWeekday: CLOCK_DEFAULT.timeWeekday, seconds: CLOCK_DEFAULT.seconds })}>
            Standard
          </Button>
        </ClockOptions>
        <HeaderWeather />
      </div>
      <div className="text-xs text-[var(--muted)] mt-1 max-w-full min-w-0">
        <ClockOptions
          label="Anzeige des Datums wählen"
          testId="clock-date"
          trigger={
            // passt die Zeile nicht in die Breite, wird sie abgeschnitten (…); vollständig im Tooltip
            <span className="block max-w-full overflow-hidden text-ellipsis whitespace-pre" title={dateLine}>
              {dateLine}
            </span>
          }
        >
          <p className="text-xs font-semibold text-[var(--muted)]">Datum anzeigen</p>
          <Choice label="Wochentag" value={c.dateWeekday} onChange={(v) => set({ dateWeekday: v })} options={wd()} testId="clock-date-weekday" />
          <Choice label="Tag" value={c.day ? 'on' : 'off'} onChange={(v) => set({ day: v === 'on' })} options={[{ value: 'off', label: 'aus' }, { value: 'on', label: pad(now.getDate()) }]} testId="clock-date-day" />
          <Choice
            label="Monat"
            value={c.month}
            onChange={(v) => set({ month: v })}
            options={[
              { value: 'off', label: 'aus' },
              { value: 'num', label: pad(now.getMonth() + 1) },
              { value: 'short', label: MO[now.getMonth()]! },
              { value: 'long', label: MONTH_LONG[now.getMonth()]! },
            ]}
            testId="clock-date-month"
          />
          <Choice
            label="Jahr"
            value={c.year}
            onChange={(v) => set({ year: v })}
            options={[
              { value: 'off', label: 'aus' },
              { value: '2', label: String(now.getFullYear()).slice(2) },
              { value: '4', label: String(now.getFullYear()) },
            ]}
            testId="clock-date-year"
          />
          <Choice label="Trennzeichen" value={c.sep} onChange={(v) => set({ sep: v })} options={[{ value: '.', label: '.' }, { value: '-', label: '-' }]} testId="clock-date-sep" />
          <Checkbox label="Kalenderwoche" checked={c.week} onChange={(v) => set({ week: v })} data-testid="clock-date-week" />
          <p className="text-xs text-[var(--muted)] pt-1 border-t border-[var(--border)]">Vorschau: <span className="text-[var(--foreground)]">{dateLine}</span></p>
          <Button size="sm" variant="ghost" onPress={() => set({ dateWeekday: CLOCK_DEFAULT.dateWeekday, day: CLOCK_DEFAULT.day, month: CLOCK_DEFAULT.month, year: CLOCK_DEFAULT.year, sep: CLOCK_DEFAULT.sep, week: CLOCK_DEFAULT.week })}>
            Standard
          </Button>
        </ClockOptions>
      </div>
    </div>
  );
}

/** onSelect (Mobile-Schublade, Regel 121): Tippen auf einen Bereich zeigt nur dessen Module, ohne die Seite zu wechseln */
function Rail({ current, onPick, onSelect }: { current: ModuleDef; onPick?: () => void; onSelect?: (m: ModuleDef) => void }) {
  const { prefs, session, settings } = useApp();
  const visible = installedModules(settings.packages).filter((m) => !prefs.hiddenModules.includes(m.key) && (!m.adminOnly || session.user.role === 'admin'));
  return (
    <nav aria-label="Module" className="flex flex-col items-stretch gap-1 py-3 px-2 overflow-y-auto cmx-scrollbar-thin h-full">
      {[1, 2, 3].map((g) => {
        const mods = visible.filter((m) => m.group === g);
        if (!mods.length) return null;
        return (
          <div key={g} className={cx('flex flex-col gap-1', g === 2 && 'border-t border-[var(--border)] pt-3 mt-2', g === 3 && 'mt-auto pt-3')}>
            {mods.map((m) => {
              const active = m.key === current.key;
              const first = m.items[0]!;
              const className = cx(
                'flex flex-col items-center gap-1 rounded-xl py-2 text-[10.5px] font-medium transition-colors',
                active ? 'bg-[var(--cmx-nav-active)] text-[var(--cmx-nav-active-foreground)]' : 'text-[var(--muted)] hover:bg-[var(--default)] hover:text-[var(--foreground)]',
              );
              const content = (
                <>
                  <m.icon size={19} aria-hidden />
                  {m.label}
                </>
              );
              return onSelect ? (
                <button key={m.key} type="button" onClick={() => onSelect(m)} aria-pressed={active} data-testid={`rail-${m.key}`} className={className}>
                  {content}
                </button>
              ) : (
                <a key={m.key} href={href(first.path, m.key)} onClick={onPick} aria-current={active ? 'page' : undefined} data-testid={`rail-${m.key}`} className={className}>
                  {content}
                </a>
              );
            })}
          </div>
        );
      })}
    </nav>
  );
}

function ModuleNav({ mod, activePath, onPick }: { mod: ModuleDef; activePath: string; onPick: () => void }) {
  const { settings, session, api, prefs, users } = useApp();
  const can = useCan();
  const pct = settings.storageQuotaBytes ? (settings.storageUsedBytes / settings.storageQuotaBytes) * 100 : 0;
  const roleText = { admin: 'Admin', member: 'Mitarbeitende', readonly: 'Nur lesen' }[session.user.role];
  const who = `${session.user.displayName} · ${roleText}`;
  // Eigener Kontakt samt Visitenkarte (Regel 116); ohne „Das bin ich“ ein neuer, vorausgefüllter
  const mine = can('contacts.write') || !!users.find((u) => u.id === session.user.id)?.contactId;
  const openOwnContact = async () => {
    const id = (await api.users.list().catch(() => users)).find((u) => u.id === session.user.id)?.contactId;
    if (!id && !can('contacts.write')) return;
    onPick();
    navigate(id ? href(`contacts/${id}`, 'start') : href('contacts/new', 'start', { me: '1' }));
  };
  const items = installedModule(mod, settings.packages).items.filter((i) => !prefs.hiddenModules.includes(`nav:${i.key}`) && (!i.adminOnly || session.user.role === 'admin'));
  // Unterseite mit eigenem Navigationspunkt (z. B. monitoring/beszel) markiert genau diesen, sonst zählt die erste Pfadebene
  const current = items.some((i) => i.path === activePath) ? activePath : activePath.split('/')[0];
  return (
    <div className="flex flex-col h-full">
      <nav aria-label={`${mod.heading} Navigation`} className="flex-1 overflow-y-auto px-3 py-4 cmx-scrollbar-thin">
        <div className="px-3 mb-3 text-[10px] font-semibold tracking-[0.2em] uppercase text-[var(--muted)]">{mod.heading}</div>
        <ul className="space-y-1">
          {items.map((i, at) => {
            const active = current === i.path;
            // Trennlinie vor der zweiten Gruppe, gleich wie in der Bereichsliste (Rail)
            const divider = at > 0 && i.group !== items[at - 1]!.group ? 'border-t border-[var(--border)] pt-3 mt-3' : undefined;
            const ext = i.external ? i.external() : undefined;
            // externes Ziel ohne Adresse (Vorschau ohne Domain): normale Seite des Eintrags
            if (ext)
              return (
                <li key={i.key} className={divider}>
                  <a
                    href={ext}
                    target={WEBMAIL_TAB}
                    rel="noopener"
                    onClick={onPick}
                    data-testid={`nav-${i.key}`}
                    className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors text-[var(--foreground)]/80 hover:bg-[var(--default)]"
                  >
                    <i.icon size={17} className="text-[var(--muted)]" aria-hidden />
                    {i.label}
                  </a>
                </li>
              );
            return (
              <li key={i.key} className={divider}>
                <a
                  href={href(i.path, mod.key)}
                  onClick={onPick}
                  aria-current={active ? 'page' : undefined}
                  data-testid={`nav-${i.key}`}
                  className={cx(
                    'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors',
                    active ? 'bg-[var(--cmx-nav-active)] text-[var(--cmx-nav-active-foreground)] font-medium' : 'text-[var(--foreground)]/80 hover:bg-[var(--default)]',
                  )}
                >
                  <i.icon size={17} className={active ? '' : 'text-[var(--muted)]'} aria-hidden />
                  {i.label}
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="px-2 pb-3">
        <div className="px-1 py-3" data-testid="storage-usage">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold whitespace-nowrap">
            <span className="flex items-center gap-1.5 text-[var(--muted)] min-w-0" title="Speicherverbrauch">
              <HardDrive size={14} className="shrink-0" aria-hidden /> Speicher
            </span>
            <span className="text-[var(--success)]">{pct.toFixed(1)} %</span>
          </div>
          <div
            className="mt-2 h-1.5 rounded-full bg-[var(--default)] overflow-hidden"
            role="meter"
            aria-valuenow={Math.round(pct * 10) / 10}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Speicherverbrauch"
          >
            <div className="h-full bg-[var(--accent)] rounded-full" style={{ width: `${Math.max(pct, 0.8)}%` }} />
          </div>
          <div className="mt-1.5 text-[10px] text-[var(--muted)]">
            {formatBytes(settings.storageUsedBytes)} von {formatBytes(settings.storageQuotaBytes)} verwendet
          </div>
        </div>
        <div className="border-t border-[var(--border)] pt-3 flex items-center justify-between gap-2 px-1" data-testid="user-card">
          {/* Name und Rolle nur als Tooltip am Avatar (Entscheid 04.12.2026); Klick öffnet den eigenen Kontakt (Regel 116) */}
          <HoverHint label={mine ? `Eigenen Kontakt öffnen: ${who}` : who} onPress={mine ? () => void openOwnContact() : undefined}>
            {/* Standard-Avatar der Installation (public/avatar.png, aus assets/branding/pocket-id/avatar.png) */}
            <img
              src={`${import.meta.env.BASE_URL}avatar.png`}
              width={32}
              height={32}
              alt=""
              aria-hidden
              draggable={false}
              className="size-8 shrink-0 rounded-full object-cover bg-[var(--cmx-icon-tile)] select-none"
              data-testid="user-avatar"
            />
          </HoverHint>
          <IconButton icon={LogOut} label="Abmelden" size="sm" onPress={() => void api.auth.logout().then(() => window.location.reload())} data-testid="logout" />
        </div>
      </div>
    </div>
  );
}

/**
 * Tastaturnavigation (14.12.2026): ohne Fokus in einem Feld, ohne offenen Dialog und ohne ungespeicherte Änderungen.
 * Bereiche (linke Leiste): Buchstabe springt zum ersten Bereich mit diesem Anfangsbuchstaben, nochmals → nächster;
 * Pfeil hoch/runter wechselt (am Ende wieder von vorn). Pfeil rechts → Module des Bereichs (gleiche Bedienung),
 * Pfeil links → zurück zu den Bereichen. Enter öffnet den markierten Eintrag.
 */
function useKeyboardNav() {
  useEffect(() => {
    const visible = (el: Element) => (el as HTMLElement).offsetParent !== null;
    const railLinks = () => [...document.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Module"] a[data-testid^="rail-"]')].filter(visible);
    const itemLinks = () => [...document.querySelectorAll<HTMLAnchorElement>('nav[aria-label$=" Navigation"] a[data-testid^="nav-"]')].filter(visible);
    const go = (el: HTMLAnchorElement | undefined) => {
      if (!el) return;
      const id = el.dataset.testid;
      el.click();
      // nach dem Seitenwechsel denselben Eintrag wieder markieren
      setTimeout(() => (document.querySelector<HTMLElement>(`[data-testid="${id}"]`) ?? el).focus({ preventScroll: true }), 30);
    };
    const h = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = document.activeElement as HTMLElement | null;
      const inRail = !!t?.closest('nav[aria-label="Module"]');
      const inItems = !!t?.closest('nav[aria-label$=" Navigation"]');
      const idle = !t || t === document.body || inRail || inItems;
      // Buchstaben auch dann, wenn z. B. eine Kachel fokussiert ist – nur nicht beim Tippen oder in Listen/Menüs
      const editing = !!t?.closest('input,textarea,select,[contenteditable="true"],[role="combobox"],[role="listbox"],[role="menu"],[role="grid"],[role="tablist"],[role="radiogroup"],[role="slider"]');
      const letter = e.key.length === 1 && /\p{L}/u.test(e.key);
      if (editing || (!idle && !letter) || document.querySelector('[role="dialog"]') || leaveGuard.active()) return;
      const level = inItems ? itemLinks() : railLinks();
      if (!level.length) return;
      const cur = Math.max(0, level.findIndex((a) => a === t || (!inRail && !inItems && a.getAttribute('aria-current') === 'page')));
      const at = level.indexOf(t as HTMLAnchorElement) >= 0 ? level.indexOf(t as HTMLAnchorElement) : level.findIndex((a) => a.getAttribute('aria-current') === 'page');
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const from = at >= 0 ? at : cur;
        go(level[(from + (e.key === 'ArrowDown' ? 1 : -1) + level.length) % level.length]);
      } else if (e.key === 'ArrowRight' && !inItems) {
        e.preventDefault();
        const items = itemLinks();
        (items.find((a) => a.getAttribute('aria-current') === 'page') ?? items[0])?.focus();
      } else if (e.key === 'ArrowLeft' && inItems) {
        e.preventDefault();
        const rail = railLinks();
        (rail.find((a) => a.getAttribute('aria-current') === 'page') ?? rail[0])?.focus();
      } else if (e.key.length === 1 && /\p{L}/u.test(e.key)) {
        const k = e.key.toLocaleLowerCase('de-CH');
        const hits = level.filter((a) => (a.textContent ?? '').trim().toLocaleLowerCase('de-CH').startsWith(k));
        if (!hits.length) return;
        e.preventDefault();
        const from = at >= 0 ? at : -1;
        // nächster Treffer nach dem aktuellen Eintrag, sonst der erste
        go(hits.find((a) => level.indexOf(a) > from) ?? hits[0]);
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
}

/** Vergleicht zwei Versionen „1.2.3“ (true, wenn b neuer als a ist) */
function newer(a: string, b: string): boolean {
  const pa = a.replace(/^v/, '').split('.').map(Number);
  const pb = b.replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pb[i] ?? 0) !== (pa[i] ?? 0)) return (pb[i] ?? 0) > (pa[i] ?? 0);
  return false;
}

/** Neueste veröffentlichte Version (GitHub-Tags), einmal je Sitzung abgefragt; ohne Netz einfach keine Angabe. Nur für Admins (22.12.2026) */
function useLatestVersion(enabled: boolean): string | null {
  const [latest, setLatest] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem('cmx-latest-version');
    } catch {
      return null;
    }
  });
  useEffect(() => {
    if (!enabled || latest) return;
    let alive = true;
    fetch('https://api.github.com/repos/reinhardjung/cmx-one/tags?per_page=100')
      .then((r) => (r.ok ? r.json() : []))
      .then((tags: { name: string }[]) => {
        const v = tags.map((t) => t.name.replace(/^v/, '')).filter((n) => /^\d+\.\d+\.\d+$/.test(n)).sort((a, b) => (newer(a, b) ? -1 : newer(b, a) ? 1 : 0)).pop();
        if (!alive || !v) return;
        setLatest(v);
        try {
          sessionStorage.setItem('cmx-latest-version', v);
        } catch {
          /* ohne Speicher: nächstes Mal erneut fragen */
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [enabled, latest]);
  return enabled ? latest : null;
}

/**
 * Versionsangabe im Footer (Regel 118): sichtbar ist immer nur die installierte Version. Administration: Hover nennt die
 * neueste Version, Klick öffnet System → Updates. Alle anderen: Klick führt zum Quellcode (AGPL § 13, neuer Tab).
 */
function VersionInfo({ admin }: { admin: boolean }) {
  const latest = useLatestVersion(admin);
  const current = String(__CMX_VERSION__);
  const label = !admin
    ? `CMX One ${current} – Quellcode (AGPL)`
    : !latest
      ? `CMX One ${current}`
      : newer(current, latest)
        ? `Neue Version ${latest} verfügbar (installiert: ${current})`
        : `Aktuell – neueste Version ist ${latest}`;
  return (
    <span className="ml-2 text-xs whitespace-nowrap text-[var(--muted)]" data-testid="app-version">
      <HoverHint label={label}>
        {admin ? (
          <a href={href('system-updates', 'system')} className="hover:underline" data-testid="app-updates">
            Version {current}
          </a>
        ) : (
          /* AGPL § 13: Nutzerinnen und Nutzer erreichen den Quellcode direkt aus der Anwendung */
          <a href="https://github.com/reinhardjung/cmx-one" target="_blank" rel="noopener noreferrer" className="hover:underline" data-testid="app-source">
            Version {current}
          </a>
        )}
      </HoverHint>
    </span>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  useKeyboardNav();
  const { session } = useApp();
  const route = useRoute();
  const { resolved, toggle } = useTheme();
  const page = route.segments[0] ?? 'dashboard';
  const fullPath = route.segments.slice(0, 2).join('/') || 'dashboard';
  const mod = moduleOfRoute(fullPath, route.params.get('module'));
  const [drawer, setDrawer] = useState(false);
  // in der Mobile-Schublade gewählter Bereich; beim Öffnen immer der aktuelle
  const [drawerMod, setDrawerMod] = useState<ModuleDef>(mod);
  const [dialog, setDialog] = useState<null | 'settings' | 'lookups' | 'dashboard' | 'mock'>(null);
  const [settingsTab, setSettingsTab] = useState<SettingsTab | undefined>();
  useEffect(() => {
    const open = (e: Event) => {
      setSettingsTab((e as CustomEvent<SettingsTab | undefined>).detail);
      setDialog('settings');
    };
    window.addEventListener('cmx:open-settings', open);
    return () => window.removeEventListener('cmx:open-settings', open);
  }, []);
  // Rückkehr von der Anmeldung bei bexio (Regel 135)
  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get('bexio');
    if (!result) return;
    window.history.replaceState(null, '', window.location.pathname + window.location.hash);
    if (result === 'ok') notify.success('Mit bexio verbunden');
    else notify.error(result === 'cancelled' ? 'Verbindung mit bexio abgebrochen' : 'Verbindung mit bexio nicht möglich', result === 'cancelled' ? undefined : 'Bitte Client-ID, Client-Secret und Rücksprungadresse prüfen.');
    setSettingsTab('accounting');
    setDialog('settings');
  }, []);
  // Nachschlagetabellen öffnen beim zuletzt benutzten Nachschlagefeld
  const [lookupType, setLookupType] = useState<LookupType | undefined>();
  // Klick auf ein Feld-Label (z. B. „Einheit“) öffnet die Nachschlagetabellen direkt beim passenden Reiter
  useEffect(() => {
    const open = (e: Event) => {
      setLookupType((e as CustomEvent<LookupType | undefined>).detail);
      setDialog('lookups');
    };
    window.addEventListener('cmx:open-lookups', open);
    return () => window.removeEventListener('cmx:open-lookups', open);
  }, []);
  // „Text hinzufügen“ / „Abschnitt hinzufügen“ aus dem Beleg: neuer Tab mit offener Tabelle und eingetipptem Namen
  const [lookupName, setLookupName] = useState('');
  const lookupParam = route.params.get('lookup');
  useEffect(() => {
    if (!lookupParam || !(lookupParam in LOOKUP_TYPES)) return;
    setLookupType(lookupParam as LookupType);
    setLookupName(route.params.get('name') ?? '');
    setDialog('lookups');
    navigate(href(fullPath, mod.key), { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookupParam]);
  const pageTitle = (fullPath !== page ? mod.items.find((i) => i.path === fullPath)?.label : undefined) ?? PAGE_TEXT[page]?.title ?? mod.items.find((i) => i.path === page)?.label ?? page;
  const closeDrawer = () => setDrawer(false);

  // Tab-Titel überall „one.<Domain> - Bereich:Modul“, z. B. „one.blumio.ch - Business:Belege“ (Regel 65, 17.12.2026)
  useEffect(() => {
    document.title = `${window.location.hostname} - ${mod.label}:${pageTitle}`;
  }, [mod.label, pageTitle]);

  return (
    // Entscheid 07.12.2026: Kopf- und Fusszeile bleiben immer am Rand sichtbar – nur der Inhalt rollt.
    // relative + overflow-hidden: absolut positionierte Elemente im Inhalt (z. B. sr-only-Eingaben) verlängern nie die Seite.
    <div className="relative h-dvh overflow-hidden grid grid-rows-[64px_1fr] lg:grid-rows-[70px_1fr] lg:grid-cols-[72px_164px_1fr] bg-[var(--background)]">
      <LeaveConfirmHost />
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:p-2 focus:bg-[var(--surface)] rounded">
        Zum Inhalt springen
      </a>
      {/* Logo + Uhr (nur Desktop/Tablet) */}
      <div className="hidden lg:flex items-center justify-center bg-[var(--cmx-chrome)] border-b border-r border-[var(--border)]">
        <a href={href('dashboard', 'start')} aria-label="CMX One Startseite">
          <CmxLogo size={44} />
        </a>
      </div>
      <div className="hidden lg:flex items-center justify-end bg-[var(--cmx-chrome)] border-b border-r border-[var(--border)]">
        <ClockBlock />
      </div>

      {/* Header */}
      <header className="col-span-full lg:col-span-1 flex items-center gap-2 md:gap-3 px-3 md:px-6 bg-[var(--cmx-chrome)] border-b border-[var(--border)] min-w-0">
        <div className="lg:hidden">
          <IconButton icon={Menu} label="Navigation öffnen" onPress={() => (setDrawerMod(mod), setDrawer(true))} data-testid="open-drawer" />
        </div>
        <nav aria-label="Brotkrumen" className="hidden md:flex items-center gap-2 text-sm shrink-0">
          <a href={href('dashboard', mod.key)} className="text-[var(--muted)] hover:text-[var(--foreground)]">
            {mod.key === 'start' ? 'CMX One' : mod.label}
          </a>
          <span className="text-[var(--muted)]" aria-hidden>
            ›
          </span>
          <span className="font-medium" aria-current="page" data-testid="breadcrumb-current">
            {pageTitle}
          </span>
        </nav>
        <div className="flex-1 min-w-0 flex justify-center">
          <GlobalSearch />
        </div>
        <div className="flex items-center gap-0.5 md:gap-1 shrink-0">
          {ADAPTER_KIND === 'mock' ? (
            <button
              type="button"
              onClick={() => setDialog('mock')}
              className="hidden md:inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs mx-1 hover:border-[var(--accent)]"
              data-testid="env-badge"
              title="Frontend Edition mit simulierten Daten und Schnittstellen – Mock-Steuerung öffnen"
            >
              <span className="size-1.5 rounded-full bg-[var(--accent)]" aria-hidden />
              Simulierte Daten
            </button>
          ) : null}
          <Notifications />
          <SignalWatcher />
          <IconButton icon={resolved === 'dark' ? Sun : Moon} label={resolved === 'dark' ? 'Helles Design' : 'Dunkles Design'} onPress={toggle} data-testid="theme-toggle" />
          <span className="hidden sm:inline-flex">
            <IconButton icon={Table2} label="Nachschlagetabellen" onPress={() => (setLookupType(lastLookupType()), setDialog('lookups'))} data-testid="open-lookups" />
          </span>
          <IconButton icon={Settings} label="Einstellungen" onPress={() => (setSettingsTab(undefined), setDialog('settings'))} data-testid="open-settings" />
          <span className="hidden sm:inline-flex">
            <IconButton icon={LifeBuoy} label="Hilfe und Support: neues Ticket" onPress={() => navigate(href('tickets/new', 'tickets'))} data-testid="open-support-ticket" />
          </span>
        </div>
      </header>

      {/* Rail + Modulnavigation Desktop */}
      <aside className="hidden lg:block bg-[var(--cmx-chrome)] border-r border-[var(--border)] min-h-0">
        <Rail current={mod} onPick={closeDrawer} />
      </aside>
      <aside className="hidden lg:block bg-[var(--cmx-chrome)] border-r border-[var(--border)] min-h-0">
        <ModuleNav mod={mod} activePath={fullPath} onPick={closeDrawer} />
      </aside>

      {/* Mobile-Schublade */}
      {drawer ? (
        <div className="lg:hidden fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-black/40" onClick={closeDrawer} aria-hidden />
          <div className="absolute inset-y-0 left-0 w-[min(318px,90vw)] bg-[var(--cmx-chrome)] shadow-xl grid grid-cols-[72px_1fr] grid-rows-[56px_1fr]">
            <div className="col-span-2 flex items-center justify-between px-3 border-b border-[var(--border)]">
              <CmxLogo size={34} />
              <IconButton icon={X} label="Navigation schliessen" onPress={closeDrawer} />
            </div>
            <div className="border-r border-[var(--border)] min-h-0">
              <Rail current={drawerMod} onSelect={setDrawerMod} />
            </div>
            <div className="min-h-0">
              <ModuleNav key={drawerMod.key} mod={drawerMod} activePath={drawerMod.key === mod.key ? fullPath : ''} onPick={closeDrawer} />
            </div>
          </div>
        </div>
      ) : null}

      {/* Inhalt + Footer */}
      <div className="min-h-0 min-w-0 flex flex-col col-span-full lg:col-span-1">
        <main id="main" tabIndex={-1} className="relative flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 md:px-6 py-5 md:py-6 outline-none" data-testid="main">
          {children}
        </main>
        <footer className="h-11 shrink-0 flex items-center justify-between gap-2 px-3 md:px-6 border-t border-[var(--border)] bg-[var(--cmx-chrome)]">
          <IconButton icon={Trash2} label="Papierkorb" onPress={() => navigate(href('trash', mod.key))} size="sm" data-testid="open-trash" />
          <div className="flex items-center gap-1 min-w-0">
            {/* Dienste-Symbole: Administration alle; alle anderen nur die Tools ihrer Tool-Gruppen (Regel 97), sonst keine */}
            <FooterServices />
            <VersionInfo admin={session.user.role === 'admin'} />
          </div>
        </footer>
      </div>

      <SettingsDialog open={dialog === 'settings'} onClose={() => setDialog(null)} initialTab={settingsTab} />
      <LookupTablesDialog open={dialog === 'lookups'} onClose={() => (setDialog(null), setLookupName(''))} initialType={lookupType} initialValue={lookupName} />
      <DashboardConfigDialog open={dialog === 'dashboard'} onClose={() => setDialog(null)} central testId="dashboard-config" />
      {ADAPTER_KIND === 'mock' ? <MockControlsDialog open={dialog === 'mock'} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}
