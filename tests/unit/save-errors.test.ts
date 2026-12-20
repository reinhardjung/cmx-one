import { ApiError } from '@cmx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { revealFieldErrors, saveFailureText } from '../../apps/web/src/app/save-errors';

/** Regel 86 / Issue 11: „Speichern fehlgeschlagen“ nennt betroffene Felder bzw. sagt, dass es am Server liegt. */
describe('Speichern fehlgeschlagen', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  const field = (label: string, error: string, aria?: string) => `
    <div class="min-w-0">
      <label for="f-${label}" class="cmx-label"><span>${label}</span><span aria-hidden>*</span></label>
      <input id="f-${label}" ${aria ? `aria-label="${aria}"` : ''} aria-invalid="true" />
      <p role="alert">${error}</p>
    </div>`;

  it('nennt die Felder mit Fehler, springt zum ersten und setzt dort den Fokus', () => {
    document.body.innerHTML = `${field('Titel', 'Titel ist erforderlich.')}${field('Einheit', 'Ungültiger Auswahlwert.')}`;
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const text = revealFieldErrors([
      { field: 'variants.0.unitId', message: 'Ungültiger Auswahlwert.' },
      { field: 'title', message: 'Titel ist erforderlich.' },
    ]);
    expect(text).toBe('Bitte prüfen: Einheit, Titel.');
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(document.activeElement?.id).toBe('f-Titel');
  });

  it('nimmt die genauere Bezeichnung (aria-label) und führt Fehler ohne sichtbares Feld mit ihrem Grund auf', () => {
    document.body.innerHTML = field('Menge', 'Zahl erwartet.', 'Position 2 Menge');
    const text = revealFieldErrors([
      { field: 'positions.1.quantity', message: 'Zahl erwartet.' },
      { field: 'variants', message: 'Nur eine Variante darf Standard sein.' },
    ]);
    expect(text).toBe('Bitte prüfen: Position 2 Menge, Nur eine Variante darf Standard sein.');
  });

  it('sagt bei Server- und Verbindungsfehlern, dass es nicht an den Eingaben liegt', () => {
    expect(saveFailureText(new ApiError('unavailable', 'Der Server ist nicht erreichbar.'))).toMatch(/^Serverproblem, nicht bei den Eingaben: Der Server ist nicht erreichbar\. Die Eingaben bleiben erhalten/);
    expect(saveFailureText(new ApiError('internal', 'Fehler 500'))).toMatch(/^Fehler auf dem Server, nicht bei den Eingaben: Fehler 500/);
    expect(saveFailureText(new ApiError('conflict', 'Der Datensatz wurde inzwischen geändert.'))).toBe('Der Datensatz wurde inzwischen geändert.');
  });
});
