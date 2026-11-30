import {
  can as canFn,
  type CmxApi,
  type LookupType,
  type LookupValue,
  type Permission,
  type Session,
  type SystemSettings,
  type UserPreferences,
  type UserSummary,
} from '@cmx/contracts';
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';

export interface AppCtx {
  api: CmxApi;
  session: Session;
  settings: SystemSettings;
  prefs: UserPreferences;
  users: UserSummary[];
  lookups: LookupValue[];
  updatePrefs: (p: Partial<UserPreferences>) => Promise<void>;
  updateSettings: (p: Partial<SystemSettings>) => Promise<void>;
  refreshLookups: () => Promise<void>;
  reloadSession: () => Promise<void>;
}

const Ctx = createContext<AppCtx | null>(null);

export function AppProvider({ value, children }: { value: AppCtx; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useApp ausserhalb AppProvider');
  return c;
}

export function useCan() {
  const { session } = useApp();
  return useCallback((p: Permission) => canFn(session.user, p), [session.user]);
}

export function useLookups(type: LookupType) {
  const { lookups } = useApp();
  return useMemo(
    () =>
      lookups
        .filter((l) => l.type === type && l.active)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'de-CH'))
        .map((l) => ({ id: l.id, label: l.label })),
    [lookups, type],
  );
}

export function useLookupLabel() {
  const { lookups } = useApp();
  return useCallback((id: string | null | undefined) => (id ? lookups.find((l) => l.id === id)?.label ?? '' : ''), [lookups]);
}

export function useUserName() {
  const { users } = useApp();
  return useCallback((id: string | null | undefined) => (id ? users.find((u) => u.id === id)?.displayName ?? '–' : '–'), [users]);
}
