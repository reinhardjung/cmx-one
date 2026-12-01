import { isoWeek, type LookupType } from '@cmx/contracts';
import {
  formatBytes,
  IconButton,
  LogOut,
  Menu,
  Moon,
  Settings,
  SlidersHorizontal,
  Sun,
  Table2,
  Trash2,
  LifeBuoy,
  HardDrive,
  useTheme,
  X,
  cx,
} from '@cmx/core';
import { useEffect, useState, type ReactNode } from 'react';
import { ADAPTER_KIND } from '../adapters';
import { useApp } from '../app/context';
import { MODULES, moduleByKey, PAGE_TEXT, type ModuleDef } from '../app/nav';
import { href, navigate, useRoute } from '../app/router';
import { DashboardConfigDialog } from './DashboardConfigDialog';
import { FooterServices } from './FooterServices';
import { GlobalSearch } from './GlobalSearch';
import { HeaderWeather } from './HeaderWeather';
import { LookupTablesDialog } from './LookupTablesDialog';
import { lastLookupType } from '../modules/shared/fields';
import { MockControlsDialog } from './MockControlsDialog';
import { Notifications } from './Notifications';
import { SettingsDialog, type SettingsTab } from './SettingsDialog';
import { CmxLogo } from './Logo';

declare const __CMX_VERSION__: string;

const WD = ['So.', 'Mo.', 'Di.', 'Mi.', 'Do.', 'Fr.', 'Sa.'];
const MO = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];

function useNow(intervalMs = 15000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

function ClockBlock() {
  const now = useNow();
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    <div className="flex flex-col items-end justify-center leading-tight pr-3" aria-label="Datum und Uhrzeit">
      <div className="flex items-center gap-2">
        <span className="text-lg font-semibold tabular-nums">
          {WD[now.getDay()]} {pad(now.getHours())}:{pad(now.getMinutes())}
        </span>
        <HeaderWeather />
      </div>
      <div className="text-xs text-[var(--muted)] mt-1">
        {WD[now.getDay()]} {pad(now.getDate())}.{MO[now.getMonth()]}.{String(now.getFullYear()).slice(2)}
        <span className="ml-2">KW {isoWeek(now)}</span>
      </div>
    </div>
  );
}

function Rail({ current, onPick }: { current: ModuleDef; onPick: () => void }) {
  const { prefs } = useApp();
  const visible = MODULES.filter((m) => !prefs.hiddenModules.includes(m.key));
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
              return (
                <a
                  key={m.key}
                  href={href(first.path, m.key)}
                  onClick={onPick}
                  aria-current={active ? 'page' : undefined}
                  data-testid={`rail-${m.key}`}
                  className={cx(
                    'flex flex-col items-center gap-1 rounded-xl py-2 text-[10.5px] font-medium transition-colors',
                    active ? 'bg-[var(--cmx-nav-active)] text-[var(--cmx-nav-active-foreground)]' : 'text-[var(--muted)] hover:bg-[var(--default)] hover:text-[var(--foreground)]',
                  )}
                >
                  <m.icon size={19} aria-hidden />
                  {m.label}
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
  const { settings, session, api, prefs } = useApp();
  const pct = settings.storageQuotaBytes ? (settings.storageUsedBytes / settings.storageQuotaBytes) * 100 : 0;
  const roleText = { admin: 'Admin', member: 'Mitarbeitende', readonly: 'Nur lesen' }[session.user.role];
  const items = mod.items.filter((i) => !prefs.hiddenModules.includes(`nav:${i.key}`));
  return (
    <div className="flex flex-col h-full">
      <nav aria-label={`${mod.heading} Navigation`} className="flex-1 overflow-y-auto px-3 py-4 cmx-scrollbar-thin">
        <div className="px-3 mb-3 text-[10px] font-semibold tracking-[0.2em] uppercase text-[var(--muted)]">{mod.heading}</div>
        <ul className="space-y-1">
          {items.map((i) => {
            const active = activePath === i.path;
            return (
              <li key={i.key}>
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
      <div className="px-3 pb-3">
        <div className="px-2 py-3" data-testid="storage-usage">
          <div className="flex items-center justify-between text-xs font-semibold">
            <span className="flex items-center gap-2 text-[var(--muted)]">
              <HardDrive size={14} aria-hidden /> Speicherverbrauch
            </span>
            <span className="text-[var(--success)]">{pct.toFixed(1)} %</span>
          </div>
          <div className="mt-2 h-1.5 rounded-full bg-[var(--default)] overflow-hidden" role="meter" aria-valuenow={Math.round(pct * 10) / 10} aria-valuemin={0} aria-valuemax={100} aria-label="Speicherverbrauch">
            <div className="h-full bg-[var(--accent)] rounded-full" style={{ width: `${Math.max(pct, 0.8)}%` }} />
          </div>
          <div className="mt-1.5 text-[10px] text-[var(--muted)]">
            {formatBytes(settings.storageUsedBytes)} von {formatBytes(settings.storageQuotaBytes)} verwendet
          </div>
        </div>
        <div className="border-t border-[var(--border)] pt-3 flex items-center gap-3 px-2" data-testid="user-card">
          <div className="size-9 rounded-full bg-[var(--cmx-icon-tile)] text-[var(--accent)] grid place-items-center text-sm font-semibold" aria-hidden>
            {session.user.displayName.slice(0, 1)}
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold truncate">{session.user.displayName}</div>
            <div className="text-xs text-[var(--muted)]">{roleText}</div>
          </div>
          <IconButton icon={LogOut} label="Abmelden" onPress={() => void api.auth.logout().then(() => window.location.reload())} data-testid="logout" />
        </div>
      </div>
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const route = useRoute();
  const { resolved, toggle } = useTheme();
  const mod = moduleByKey(route.params.get('module'));
  const page = route.segments[0] ?? 'dashboard';
  const [drawer, setDrawer] = useState(false);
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
  // Nachschlagetabellen öffnen beim zuletzt benutzten Nachschlagefeld
  const [lookupType, setLookupType] = useState<LookupType | undefined>();
  const pageTitle = PAGE_TEXT[page]?.title ?? mod.items.find((i) => i.path === page)?.label ?? page;
  const closeDrawer = () => setDrawer(false);

  useEffect(() => {
    document.title = `${pageTitle} · CMX One`;
  }, [pageTitle]);

  return (
    <div className="h-dvh grid grid-rows-[64px_1fr] lg:grid-rows-[70px_1fr] lg:grid-cols-[72px_246px_1fr] bg-[var(--background)]">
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
          <IconButton icon={Menu} label="Navigation öffnen" onPress={() => setDrawer(true)} data-testid="open-drawer" />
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
          <IconButton icon={SlidersHorizontal} label="Dashboard und Module konfigurieren" onPress={() => setDialog('dashboard')} data-testid="open-dashboard-config" />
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
        <ModuleNav mod={mod} activePath={page} onPick={closeDrawer} />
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
              <Rail current={mod} onPick={closeDrawer} />
            </div>
            <div className="min-h-0">
              <ModuleNav mod={mod} activePath={page} onPick={closeDrawer} />
            </div>
          </div>
        </div>
      ) : null}

      {/* Inhalt + Footer */}
      <div className="min-h-0 min-w-0 flex flex-col col-span-full lg:col-span-1">
        <main id="main" tabIndex={-1} className="flex-1 min-h-0 overflow-y-auto px-4 md:px-6 py-5 md:py-6 outline-none" data-testid="main">
          {children}
        </main>
        <footer className="h-11 shrink-0 flex items-center justify-between gap-2 px-3 md:px-6 border-t border-[var(--border)] bg-[var(--cmx-chrome)]">
          <IconButton icon={Trash2} label="Papierkorb" onPress={() => navigate(href('trash', mod.key))} size="sm" data-testid="open-trash" />
          <div className="flex items-center gap-1 min-w-0">
            <FooterServices />
            <span className="ml-2 text-xs text-[var(--muted)] whitespace-nowrap" data-testid="app-version">
              Version {__CMX_VERSION__}
            </span>
          </div>
        </footer>
      </div>

      <SettingsDialog open={dialog === 'settings'} onClose={() => setDialog(null)} initialTab={settingsTab} />
      <LookupTablesDialog open={dialog === 'lookups'} onClose={() => setDialog(null)} initialType={lookupType} />
      <DashboardConfigDialog open={dialog === 'dashboard'} onClose={() => setDialog(null)} />
      {ADAPTER_KIND === 'mock' ? <MockControlsDialog open={dialog === 'mock'} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}
