import { navigate, parseHash, useRoute } from '../../app/router';

/** Aktuelle Adresse als Rücksprungziel für eine Editor-Seite; aus einem Editor heraus gilt dessen eigenes Ziel weiter. */
export function originParam(): { from: string } {
  const r = parseHash(window.location.hash);
  return { from: r.params.get('from') ?? r.hash.replace(/^#\/?/, '') };
}

/**
 * Zurück aus einer Editor-Seite, die auch aus anderen Seiten geöffnet wird (z. B. Arbeitszeit aus einer Aufgabe):
 * zum Ausgangspunkt (`from`), sonst zur Liste. `extra` beim Wechsel auf einen anderen Datensatz mitgeben.
 */
export function useBackTo(fallback: string) {
  const from = useRoute().params.get('from');
  const target = from ? `#/${from}` : fallback;
  return { target, back: () => navigate(target), extra: (from ? { from } : {}) as Record<string, string> };
}

/** Editor-Seiten aus den Einstellungen: zurück zum Ausgangspunkt und dort die Einstellungen beim selben Reiter öffnen. */
export function useBackToSettings(tab: string) {
  const { target, extra } = useBackTo('#/dashboard?module=start');
  const back = () => {
    // Erst nach dem Seitenwechsel öffnen – fragt der Editor nach und man bleibt, öffnet sich nichts.
    window.addEventListener(
      'hashchange',
      () => {
        if (window.location.hash === target) window.dispatchEvent(new CustomEvent('cmx:open-settings', { detail: tab }));
      },
      { once: true },
    );
    navigate(target);
  };
  return { back, extra };
}
