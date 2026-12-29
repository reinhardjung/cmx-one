/**
 * Klick oder Tab in ein Zahlenfeld markiert den ganzen Wert, ein zweiter Klick setzt den Cursor (Regel 172, 29.12.2026).
 * Gilt zentral für alle Zahlen-, Betrags-, Prozent- und Stückfelder. Artikelnummer, Telefon, Datum und Codes sind keine
 * Zahlenfelder (Text bzw. inputmode="numeric") und bleiben wie gewohnt.
 */
const FIELDS = 'input[type="number"], input[inputmode="decimal"]';

let installed = false;

export function installNumberSelect(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const field = (e: Event) => (e.target instanceof HTMLInputElement && e.target.matches(FIELDS) && !e.target.disabled ? e.target : null);
  /** Feld, das der laufende Klick gerade erst betreten hat */
  let entering: HTMLInputElement | null = null;
  window.addEventListener('pointerdown', (e) => {
    const el = field(e);
    entering = el && document.activeElement !== el ? el : null;
  }, true);
  window.addEventListener('focusin', (e) => field(e)?.select(), true);
  // Safari hebt die Markierung sonst beim Loslassen der Maustaste wieder auf
  window.addEventListener('mouseup', (e) => {
    if (entering && field(e) === entering) e.preventDefault();
  }, true);
  window.addEventListener('click', (e) => {
    const el = entering;
    entering = null;
    if (el && field(e) === el) el.select();
  }, true);
}
