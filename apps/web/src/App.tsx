import type { CmxApi, LookupValue, Session, SystemSettings, UserPreferences, UserSummary } from '@cmx/contracts';
import { Button, ErrorState, FormatProvider, LogIn, ThemeProvider, ToastHost, SimulatedBadge, InlineSpinner } from '@cmx/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { applyRegion } from './app/region';
import { loadApi, ADAPTER_KIND } from './adapters';
import { DashboardConfigProvider } from './app/dashboard-config';
import { homepageUrl } from './app/nav';
import { AppProvider, type AppCtx } from './app/context';
import { errorMessage } from './app/hooks';
import { Routes } from './Routes';
import { CmxLogo } from './shell/Logo';
import { StepUpHost } from './app/StepUpHost';
import { Shell } from './shell/Shell';

interface Boot {
  api: CmxApi;
  session: Session | null;
  settings?: SystemSettings;
  prefs?: UserPreferences;
  users?: UserSummary[];
  lookups?: LookupValue[];
}

export function App() {
  const [boot, setBoot] = useState<Boot | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const api = await loadApi();
        const session = await api.auth.session();
        if (!session) return alive && setBoot({ api, session: null });
        const [settings, prefs, users, lookups] = await Promise.all([api.settings.get(), api.preferences.get(), api.users.list(), api.lookups.all()]);
        if (alive) setBoot({ api, session, settings, prefs, users, lookups });
      } catch (e) {
        if (alive) setError(errorMessage(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, [tick]);

  // Der Reihe nach speichern: Kommt eine ältere Antwort nach einer neueren, überschriebe sie sonst die letzte Wahl
  const prefsChain = useRef<Promise<unknown>>(Promise.resolve());
  const updatePrefs = useCallback(
    async (p: Partial<UserPreferences>) => {
      if (!boot) return;
      const run = prefsChain.current.then(async () => {
        const prefs = await boot.api.preferences.update(p);
        setBoot((b) => (b ? { ...b, prefs } : b));
      });
      prefsChain.current = run.catch(() => undefined);
      await run;
    },
    [boot],
  );
  const updateSettings = useCallback(
    async (p: Partial<SystemSettings>) => {
      if (!boot) return;
      const settings = await boot.api.settings.update(p);
      setBoot((b) => (b ? { ...b, settings } : b));
    },
    [boot],
  );
  const refreshLookups = useCallback(async () => {
    if (!boot) return;
    const lookups = await boot.api.lookups.all();
    setBoot((b) => (b ? { ...b, lookups } : b));
  }, [boot]);

  const ctx = useMemo<AppCtx | null>(() => {
    if (!boot?.session || !boot.settings || !boot.prefs) return null;
    return {
      api: boot.api,
      session: boot.session,
      settings: boot.settings,
      prefs: boot.prefs,
      users: boot.users ?? [],
      lookups: boot.lookups ?? [],
      updatePrefs,
      updateSettings,
      refreshLookups,
      reloadSession: async () => setTick((t) => t + 1),
    };
  }, [boot, updatePrefs, updateSettings, refreshLookups]);

  // vor dem Zeichnen, damit schon die erste Ansicht das richtige Zahlenformat hat
  if (ctx) applyRegion(ctx.settings.defaultCountry, ctx.settings.timeZone);

  if (error)
    return (
      <div className="min-h-dvh grid place-items-center p-6">
        <div className="max-w-lg w-full">
          <ErrorState title="CMX One konnte nicht gestartet werden" message={error} onRetry={() => (setError(''), setTick((t) => t + 1))} />
        </div>
      </div>
    );
  if (!boot)
    return (
      <div className="min-h-dvh grid place-items-center">
        <InlineSpinner label="CMX One wird geladen …" />
      </div>
    );
  if (!boot.session || !ctx) return <SignIn api={boot.api} onDone={() => setTick((t) => t + 1)} />;

  return (
    <ThemeProvider initial={ctx.prefs.theme} onChange={(theme) => void updatePrefs({ theme })}>
      <FormatProvider datePattern={ctx.settings.dateFormat}>
        <AppProvider value={ctx}>
          <DashboardConfigProvider>
            <Shell>
              <Routes />
            </Shell>
          </DashboardConfigProvider>
          <StepUpHost />
          <ToastHost />
        </AppProvider>
      </FormatProvider>
    </ThemeProvider>
  );
}

/** Anmeldeseite. Produktiv: Weiterleitung zu Pocket ID (OIDC). Frontend Edition: simulierte Anmeldung, klar gekennzeichnet. */
/** Rückmeldungen des Servers nach der Anmeldung bei Pocket ID (?auth_error=…). */
const AUTH_ERRORS: Record<string, string> = {
  denied: 'Kein Zugang: Dein Konto ist in Pocket ID keiner CMX-Gruppe zugeordnet. Bitte wende dich an die Administration.',
  disabled: 'Dein Konto ist in CMX One deaktiviert. Bitte wende dich an die Administration.',
  cancelled: 'Die Anmeldung wurde abgebrochen.',
  invalid: 'Die Anmeldung konnte nicht bestätigt werden. Bitte erneut versuchen.',
  unavailable: 'Pocket ID ist derzeit nicht erreichbar. Bitte später erneut versuchen.',
};

function initialAuthError(): string {
  if (typeof window === 'undefined') return '';
  const code = new URLSearchParams(window.location.search).get('auth_error');
  if (!code) return '';
  window.history.replaceState(null, '', window.location.pathname + window.location.hash);
  return AUTH_ERRORS[code] ?? AUTH_ERRORS.invalid!;
}

function SignIn({ api, onDone }: { api: CmxApi; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(initialAuthError);
  const homepage = useMemo(() => homepageUrl(), []);
  return (
    <ThemeProvider>
      <div className="min-h-dvh grid place-items-center p-6 bg-[var(--background)]">
        <div className="cmx-card w-full max-w-sm p-8 text-center" data-testid="sign-in">
          <div className="flex justify-center mb-4">
            {homepage ? (
              <a href={homepage} aria-label="Zur Startseite" data-testid="sign-in-logo-link">
                <CmxLogo size={64} wide />
              </a>
            ) : (
              <CmxLogo size={64} wide />
            )}
          </div>
          <h1 className="text-2xl font-semibold">CMX One</h1>
          <p className="text-sm text-[var(--muted)] mt-1">Die Arbeitswelt aus der Cloud.</p>
          {ADAPTER_KIND === 'mock' ? (
            <div className="mt-4 flex justify-center">
              <SimulatedBadge>Simulierte Anmeldung – nur Entwicklung/Test</SimulatedBadge>
            </div>
          ) : null}
          <Button
            variant="primary"
            icon={LogIn}
            className="mt-6 w-full"
            isPending={busy}
            data-testid="sign-in-button"
            onPress={async () => {
              setBusy(true);
              setErr('');
              try {
                await api.auth.login();
                onDone();
              } catch (e) {
                setErr(errorMessage(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {ADAPTER_KIND === 'mock' ? 'Simuliert anmelden' : 'Mit Pocket ID anmelden'}
          </Button>
          {err ? (
            <p role="alert" className="mt-3 text-sm text-[var(--danger)]" data-testid="sign-in-error">
              {err}
            </p>
          ) : null}
        </div>
      </div>
    </ThemeProvider>
  );
}
