/**
 * Regel 182: Vor heiklen Aktionen verlangt der Server den Passkey nochmals (Code confirmation_required). Der HTTP-Adapter
 * ruft dann requestConfirmation auf und schickt danach dieselbe Anfrage erneut; die Seite bleibt samt Eingaben stehen.
 * Der Nachweis entsteht nur auf dem Server – hier wird bloss das Fenster geöffnet und nachgefragt, ob er vorliegt.
 */
const PAGE = '/auth/step-up';
/** Unter diesem Namen schliesst sich das Fenster nach der Bestätigung selbst (apps/server/src/auth/confirm-page.ts) */
const WINDOW_NAME = 'cmx-passkey';
const INTERVAL_MS = 800;
const pause = () => new Promise<void>((r) => setTimeout(r, INTERVAL_MS));

export interface StepUpRequest {
  /** Fenster öffnen (im Klick, sonst blockiert es der Browser); false = blockiert */
  open: () => boolean;
  cancel: () => void;
}
let current: StepUpRequest | null = null;
const listeners = new Set<() => void>();
const show = (r: StepUpRequest | null) => {
  current = r;
  listeners.forEach((l) => l());
};
export const stepUpStore = {
  get: () => current,
  subscribe: (l: () => void) => {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
};

let prepared: Window | null = null;
/**
 * Aktionen, die beim Klick schon einen Tab öffnen (Terminal, WordPress): Die Bestätigung läuft in diesem Tab statt in einem
 * zweiten Fenster. Rückgabe: Tab wieder freigeben.
 */
export function confirmInWindow(w: Window | null): () => void {
  prepared = w;
  return () => {
    if (prepared === w) prepared = null;
  };
}

type Check = () => Promise<boolean>;

async function inWindow(w: Window, check: Check): Promise<boolean> {
  w.location.href = PAGE;
  for (;;) {
    await pause();
    const closed = w.closed;
    if (await check().catch(() => false)) return true;
    if (closed) return false;
  }
}

async function inDialog(check: Check): Promise<boolean> {
  let popup: Window | null = null;
  let done = false;
  const answer = new Promise<boolean>((resolve) => {
    show({
      open: () => {
        popup = window.open(PAGE, WINDOW_NAME, 'popup,width=480,height=720');
        popup?.focus?.();
        return !!popup;
      },
      cancel: () => resolve(false),
    });
    // Läuft, solange der Dialog offen ist: so zählt auch eine Bestätigung aus einem anderen Tab
    void (async () => {
      while (!done) {
        await pause();
        if (!done && (await check().catch(() => false))) return resolve(true);
      }
    })();
  });
  const ok = await answer;
  done = true;
  (popup as Window | null)?.close();
  show(null);
  return ok;
}

let pending: Promise<boolean> | null = null;
/** true = bestätigt, false = abgebrochen. Gleichzeitige Anfragen teilen sich eine Bestätigung. */
export function requestConfirmation(check: Check): Promise<boolean> {
  pending ??= (prepared && !prepared.closed ? inWindow(prepared, check) : inDialog(check)).finally(() => {
    pending = null;
  });
  return pending;
}
