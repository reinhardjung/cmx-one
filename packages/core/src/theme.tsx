import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type ThemeMode = 'light' | 'dark' | 'system';

interface ThemeCtx {
  mode: ThemeMode;
  resolved: 'light' | 'dark';
  setMode: (m: ThemeMode) => void;
  toggle: () => void;
}

const Ctx = createContext<ThemeCtx | null>(null);

const systemDark = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches;

/** Setzt `.dark`/`.light` und `data-theme` auf <html>; HeroUI und CMX-Tokens reagieren darauf. */
export function ThemeProvider({ initial = 'system', onChange, children }: { initial?: ThemeMode; onChange?: (m: ThemeMode) => void; children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(initial);
  const [sys, setSys] = useState<boolean>(!!systemDark());
  useEffect(() => setModeState(initial), [initial]);
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return;
    const h = () => setSys(mq.matches);
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, []);
  const resolved: 'light' | 'dark' = mode === 'system' ? (sys ? 'dark' : 'light') : mode;
  useEffect(() => {
    const el = document.documentElement;
    el.classList.toggle('dark', resolved === 'dark');
    el.classList.toggle('light', resolved === 'light');
    el.dataset.theme = resolved;
  }, [resolved]);
  const value = useMemo<ThemeCtx>(
    () => ({
      mode,
      resolved,
      setMode: (m) => {
        setModeState(m);
        onChange?.(m);
      },
      toggle: () => {
        const next = resolved === 'dark' ? 'light' : 'dark';
        setModeState(next);
        onChange?.(next);
      },
    }),
    [mode, resolved, onChange],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme(): ThemeCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useTheme ausserhalb von ThemeProvider');
  return c;
}
