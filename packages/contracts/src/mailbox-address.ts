/**
 * Postfach je CMX-Benutzer (Entscheid 15.12.2026): Adresse aus dem Anzeigenamen nach dem bei der Installation
 * gewählten Schema (CMX_MAIL_ADDRESS_SCHEME). Umlaute werden ausgeschrieben (ä → ae), Akzente entfernt, nur
 * a–z, 0–9 und Bindestrich bleiben. Ohne brauchbaren Namen dient der Teil vor dem @ der E-Mail-Adresse.
 */
export type MailAddressScheme = 'vorname' | 'vorname.nachname' | 'nachname';

export const MAIL_ADDRESS_SCHEMES: readonly MailAddressScheme[] = ['vorname', 'vorname.nachname', 'nachname'];

/** Ein Namensteil als Adressbestandteil: „Müller-Lüdenscheidt“ → „mueller-luedenscheidt“, „José“ → „jose“ */
export function mailNamePart(s: string): string {
  return s
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9-]+/g, '')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
}

/** Teil vor dem @ nach Schema; leer, wenn weder Name noch E-Mail etwas Brauchbares hergeben */
export function mailboxLocalPart(displayName: string, email: string, scheme: MailAddressScheme): string {
  const words = displayName
    .split(/\s+/)
    .map(mailNamePart)
    .filter(Boolean);
  const first = words[0] ?? '';
  const last = words.length > 1 ? words[words.length - 1]! : '';
  let lp = '';
  if (scheme === 'vorname.nachname') lp = first && last ? `${first}.${last}` : first;
  else if (scheme === 'nachname') lp = last || first;
  else lp = first;
  if (!lp) lp = email.split('@')[0]!.toLowerCase().replace(/[^a-z0-9._-]+/g, '').replace(/^[._-]+|[._-]+$/g, '');
  return lp.slice(0, 64);
}
