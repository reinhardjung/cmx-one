import type { ClipboardEvent } from 'react';
import { flushSync } from 'react-dom';

/**
 * Eingefügte Namen aufteilen (Reiny 27.12.2026, Regel 143): „Christoph Mayer“ in „Vorname“ oder „Nachname“ eingesetzt
 * füllt beide Felder. Gilt nur für Kopieren und Einsetzen, nicht beim Tippen.
 */
type NamePart = 'first' | 'last';

/** Zusätze, die zum Nachnamen gehören („von Allmen“, „van der Berg“, „Di Maria“) */
const PARTICLES = new Set('von vom zu zum zur van de den der des del della dello delle degli di da do dos das du la le lo ten ter'.split(' '));

const clean = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Vor- und Nachname eines ganzen Namens; null, wenn es nichts aufzuteilen gibt oder der Text kein Name ist. */
export function splitName(text: string): { first: string; last: string } | null {
  const name = clean(text);
  if (/[\d@]/.test(name)) return null; // Adresse, E-Mail, Telefon
  const comma = name.indexOf(',');
  if (comma >= 0) {
    const last = name.slice(0, comma).trim();
    const first = name.slice(comma + 1).trim();
    return first && last ? { first, last } : null;
  }
  const words = name.split(' ');
  if (words.length < 2) return null;
  const particle = words.findIndex((w, i) => i < words.length - 1 && PARTICLES.has(w.toLowerCase()));
  const at = particle >= 0 ? particle : words.length - 1;
  return at > 0 ? { first: words.slice(0, at).join(' '), last: words.slice(at).join(' ') } : null;
}

/** Das andere Namensfeld: im engsten gemeinsamen Bereich, damit bei mehreren Ansprechpartnern nur der eigene zählt. */
function partner(el: HTMLElement, part: NamePart): HTMLInputElement | null {
  for (let box = el.parentElement; box; box = box.parentElement) {
    const found = box.querySelector<HTMLInputElement>(`input[data-name-part="${part}"]`);
    if (found) return found;
  }
  return null;
}

/** Inhalt ersetzen wie von Hand eingegeben, damit Rückgängig (Cmd+Z) funktioniert. */
function replaceValue(el: HTMLInputElement, value: string) {
  if (el.value === value) return;
  // Sofort rendern: Die nächste Änderung muss den neuen Stand des Formulars sehen
  flushSync(() => {
    el.focus({ preventScroll: true });
    el.select();
    if (document.execCommand?.('insertText', false, value)) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** Eigenschaften für ein Eingabefeld „Vorname“ (first) oder „Nachname“ (last): `<TextField {...namePaste('first')} />` */
export function namePaste(part: NamePart) {
  return {
    'data-name-part': part,
    onPaste: (e: ClipboardEvent<HTMLInputElement>) => {
      const el = e.currentTarget;
      // Nur wenn das Feld leer oder ganz markiert ist; mitten im Text normal einfügen
      if (el.readOnly || el.disabled || el.selectionStart !== 0 || el.selectionEnd !== el.value.length) return;
      const text = e.clipboardData.getData('text/plain');
      const name = splitName(text);
      if (!name) {
        const single = clean(text);
        if (!single || single === text) return;
        e.preventDefault();
        replaceValue(el, single);
        return;
      }
      const otherPart = part === 'first' ? 'last' : 'first';
      const other = partner(el, otherPart);
      const present = other ? clean(other.value) : '';
      if (!other || other.readOnly || other.disabled || (present && present !== name[otherPart])) return;
      e.preventDefault();
      replaceValue(other, name[otherPart]);
      replaceValue(el, name[part]);
      el.focus({ preventScroll: true });
    },
  };
}
