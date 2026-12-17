import { ConfirmDialog } from '@cmx/core';
import { useEffect, useSyncExternalStore } from 'react';
import { leaveGuard, navigate } from '../app/router';

/**
 * Rückfrage beim Verlassen eines Editors mit ungespeicherten Änderungen (einmal im Shell eingebunden).
 * Greift bei navigate(), bei Klicks auf App-Links (#/…) und bei Zurück/Vor im Browser.
 */
export function LeaveConfirmHost() {
  const pending = useSyncExternalStore(leaveGuard.subscribe, leaveGuard.pending, leaveGuard.pending);

  useEffect(() => {
    // Klicks auf Links innerhalb der App abfangen, bevor der Browser den Hash ändert
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as HTMLElement | null)?.closest?.('a[href^="#/"]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || !leaveGuard.active()) return;
      const to = a.getAttribute('href')!;
      if (to === window.location.hash) return;
      e.preventDefault();
      e.stopPropagation();
      leaveGuard.ask(() => navigate(to));
    };
    // Zurück/Vor im Browser: Hash ist schon geändert → zurücksetzen und nachfragen
    let current = window.location.hash;
    const onHash = () => {
      const next = window.location.hash;
      if (next !== current && leaveGuard.active()) {
        const back = current;
        window.history.replaceState(null, '', back);
        leaveGuard.ask(() => navigate(next));
        return;
      }
      current = next;
    };
    document.addEventListener('click', onClick, true);
    window.addEventListener('hashchange', onHash, true);
    return () => {
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('hashchange', onHash, true);
    };
  }, []);

  return (
    <ConfirmDialog
      open={!!pending}
      title="Ungespeicherte Änderungen"
      message="Du hast Änderungen gemacht, die noch nicht gespeichert sind. Seite trotzdem verlassen und die Änderungen verwerfen?"
      confirmLabel="Verwerfen und verlassen"
      danger
      onClose={leaveGuard.cancel}
      onConfirm={leaveGuard.confirm}
      below={
        leaveGuard.canSave() ? (
          <button type="button" className="text-sm text-[var(--accent)] hover:underline cursor-pointer" onClick={() => void leaveGuard.saveAndLeave()} data-testid="leave-save">
            Speichern und verlassen
          </button>
        ) : undefined
      }
    />
  );
}
