/**
 * Escape leert Felder mit Vorschlagsliste (input[list], z. B. MWST-Satz) – statt des Browser-Pfeils (15.12.2026).
 * Ist das Feld schon leer, läuft Escape wie gewohnt weiter (z. B. Dialog schliessen).
 * Der Wert wird über den nativen Setter plus input-Ereignis gesetzt, damit React/React Aria die Änderung sehen.
 */
let installed = false;

export function installEscClear(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
      const el = e.target;
      if (!(el instanceof HTMLInputElement) || !el.hasAttribute('list') || el.readOnly || el.disabled || el.value === '') return;
      e.preventDefault();
      e.stopPropagation();
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(el, '');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    },
    true,
  );
}
