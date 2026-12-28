/**
 * 3.6 Payrexx „Jetzt online bezahlen“ wie Altversion (`Receipts/Delivery/Payrexx.php`): Link auf das virtuelle
 * Zahlungsterminal (VPOS) der eigenen Payrexx-Instanz mit dem offenen Betrag, dazu ein QR-Code im Beleg-PDF.
 * Das Erzeugen eines PDFs löst nie eine Zahlung aus; es gibt keinen API-Aufruf und keine Zugangsdaten.
 */

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Instanzname normalisieren: „meinefirma“ oder „https://meinefirma.payrexx.com“ → „meinefirma“; leer bleibt leer.
 * Ungültige Eingaben → null (Validierungsfehler).
 */
export function payrexxInstance(value: string): string | null {
  const v = value.trim().toLowerCase();
  if (!v) return '';
  const m = /^https:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.payrexx\.com\/?$/.exec(v);
  if (m) return m[1]!;
  return LABEL.test(v) ? v : null;
}
export const PAYREXX_INSTANCE_ERROR = 'Payrexx benötigt den Instanznamen oder https://Instanz.payrexx.com.';
/** Terminal-ID: freier Text wie Altversion (max. 255 Zeichen), aber ohne Steuerzeichen */
export const isValidPayrexxTerminalId = (v: string) => v.length <= 255 && !/[\x00-\x1f\x7f]/.test(v);

/** ID eines Look-&-Feel-Profils (Payrexx → Einstellungen → Look & Feel), z. B. 144be481; leer = Standard */
export const PAYREXX_LOOK_RE = /^[A-Za-z0-9_-]{0,64}$/;
export const PAYREXX_LOOK_ERROR = 'ID des Profils aus Payrexx, z. B. 144be481.';

/** Offener Betrag auf Rappen/Cent gerundet (Altversion: kaufmännisch auf zwei Stellen) als „123.45“; ≤ 0 → null. */
export function payrexxAmount(open: number): string | null {
  if (!Number.isFinite(open)) return null;
  const cents = Math.round(Math.round(open * 10000) / 100);
  return cents > 0 ? `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}` : null;
}

/** RFC 3986 wie PHP http_build_query(…, PHP_QUERY_RFC3986) */
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export interface PayrexxLinkInput {
  instance: string;
  terminalId: string;
  open: number;
  currency: string;
  /** Verwendungszweck: Belegnummer, sonst Titel */
  purpose: string;
  contact: { company: string; forename: string; surname: string; email: string };
}

/** VPOS-Link (https://<instanz>.payrexx.com/de/vpos?tid=…&amount=…) oder null, wenn nichts offen bzw. keine Instanz. */
export function payrexxVposUrl(p: PayrexxLinkInput): string | null {
  const instance = payrexxInstance(p.instance);
  const amount = payrexxAmount(p.open);
  if (!instance || !amount) return null;
  const q: [string, string][] = [
    ['tid', p.terminalId.trim()],
    ['amount', amount],
    ['currency', p.currency],
    ['purpose', p.purpose.trim()],
    ['contact_company', p.contact.company],
    ['contact_forename', p.contact.forename],
    ['contact_surname', p.contact.surname],
    ['contact_email', p.contact.email],
  ];
  return `https://${instance}.payrexx.com/de/vpos?${q.map(([k, v]) => `${k}=${enc(v)}`).join('&')}`;
}
