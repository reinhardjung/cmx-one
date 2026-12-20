import { isApiError, type FieldError } from '@cmx/contracts';
import { notify } from '@cmx/core';
import { errorMessage } from './hooks';

/**
 * Regel 86 (Issue 11): „Speichern fehlgeschlagen“ nennt, was nicht stimmt.
 * – Eingabefehler: die Felder zeigen den Grund rot darunter (Feld-`error`), die Ansicht springt zum ersten
 *   betroffenen Feld, die Meldung nennt die betroffenen Felder. Fehler ohne sichtbares Feld stehen mit ihrem Grund in der Meldung.
 * – Kein Eingabefehler (Server nicht erreichbar, Serverfehler): die Meldung sagt das ausdrücklich.
 * Der Entwurf bleibt in jedem Fall unverändert.
 */
export function notifySaveError(e: unknown, title = 'Speichern fehlgeschlagen'): void {
  if (isApiError(e) && e.code === 'validation' && e.fieldErrors.length) {
    const errors = e.fieldErrors;
    // erst nach dem Neuzeichnen stehen die Gründe an den Feldern
    afterPaint(() => notify.error(title, revealFieldErrors(errors)));
    return;
  }
  notify.error(title, saveFailureText(e));
}

/** Text für Fehler ohne Feldangabe; Server- und Verbindungsfehler werden als solche benannt. */
export function saveFailureText(e: unknown): string {
  const msg = errorMessage(e);
  if (!isApiError(e)) return `Fehler beim Speichern, nicht bei den Eingaben: ${msg} Die Eingaben bleiben erhalten.`;
  if (e.code === 'unavailable') return `Serverproblem, nicht bei den Eingaben: ${msg} Die Eingaben bleiben erhalten – bitte später erneut speichern.`;
  if (e.code === 'internal') return `Fehler auf dem Server, nicht bei den Eingaben: ${msg} Die Eingaben bleiben erhalten.`;
  return msg;
}

const afterPaint = (fn: () => void) => {
  if (typeof requestAnimationFrame !== 'function') return void setTimeout(fn, 0);
  requestAnimationFrame(() => requestAnimationFrame(fn));
};

const clean = (s: string) => s.replace(/\s+/g, ' ').replace(/\*/g, '').trim();
const noDot = (s: string) => s.trim().replace(/[.。]+$/, '');

/** Beschriftung des Feldes, unter dem die Fehlermeldung steht: eigene Angabe, aria-label des Feldes oder Label im selben Feldblock. */
function fieldLabel(alert: HTMLElement): string {
  if (alert.dataset.fieldLabel) return alert.dataset.fieldLabel;
  const aria = fieldControl(alert)?.getAttribute('aria-label');
  if (aria) return clean(aria);
  const l = alert.parentElement?.querySelector<HTMLElement>('label, .cmx-label');
  return l && !l.contains(alert) ? clean(l.textContent ?? '') : '';
}

/** Feld zum Fehler: erstes bedienbares Element im selben Feldblock. */
function fieldControl(alert: HTMLElement): HTMLElement | null {
  if (alert.dataset.fieldLabel) return null;
  const box = alert.parentElement;
  return box?.querySelector<HTMLElement>('input:not([type=hidden]):not([tabindex="-1"]), textarea, select, button:not([tabindex="-1"]), [contenteditable=true]') ?? null;
}

/**
 * Sucht die angezeigten Feldfehler (role=alert mit dem Text der Meldung), springt zum ersten und
 * liefert den Meldungstext „Bitte prüfen: Feld A, Feld B …“.
 */
export function revealFieldErrors(errors: FieldError[], root: ParentNode = document): string {
  const alerts = [...root.querySelectorAll<HTMLElement>('[role="alert"]')];
  const used = new Set<HTMLElement>();
  const shown: HTMLElement[] = [];
  const items: string[] = [];
  for (const fe of errors) {
    const a = alerts.find((x) => !used.has(x) && clean(x.textContent ?? '') === clean(fe.message));
    if (a) {
      used.add(a);
      shown.push(a);
      const l = fieldLabel(a);
      items.push(l || noDot(fe.message));
    } else items.push(noDot(fe.message));
  }
  const first = shown.sort((x, y) => (x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))[0];
  if (first) {
    const target = fieldControl(first) ?? first;
    target.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    target.focus?.({ preventScroll: true });
  }
  const uniq = [...new Set(items.filter(Boolean))];
  return uniq.length ? `Bitte prüfen: ${uniq.join(', ')}.` : 'Bitte Eingaben prüfen.';
}
