/**
 * Digitale Visitenkarte je Benutzer (22.12.2026, Reiny, Regel 116). Öffentlich unter karte.<Domain>/<Adresse>, ohne
 * Anmeldung und ohne JavaScript: Der Server liefert eine fertige HTML-Seite, dieselbe Funktion zeichnet die Vorschau in
 * der Kachel „Visitenkarte“ am eigenen Kontakt („Das bin ich“). Gepflegt wird nur der Kontakt; die Karte merkt sich
 * bloss, was davon sichtbar ist. Seit 27.12.2026 ist die Hauptadresse one.<Domain>/user/<Anzeigename>; die Karte lässt
 * sich im Fenster am Kontakt ansehen und per E-Mail senden. Der QR-Code enthält nur den Link und bleibt bei jeder Änderung der Daten gültig.
 */
import type { FieldError, Id } from './common';
import { countryName } from './countries';
import type { Address } from './domain';
import { pickMainAddress } from './rules';
import { foldLine } from './vcard';

export type CardRowKind = 'mobile' | 'phone' | 'email' | 'website';
/** Eine Angabe, die sich auf der Karte zeigen lässt; key: feste Namen oder die ID des Kanals im Kontakt */
export interface CardItem {
  key: string;
  kind: 'photo' | 'logo' | 'jobTitle' | 'company' | 'address' | 'link' | CardRowKind;
  label: string;
  text: string;
  /** Website, soziale Netze, Messenger */
  url?: string;
  address?: CardAddress;
  /** Vorschlag für neue Karten; Privates ist aus */
  preset: boolean;
}
export interface CardAddress {
  street: string;
  postalCode: string;
  city: string;
  countryCode: string;
}
export interface CardData {
  firstName: string;
  lastName: string;
  items: CardItem[];
}
/** Bild in der Mitte des QR-Codes */
export type CardCenter = 'photo' | 'logo' | 'none';

export interface BusinessCardInput {
  enabled: boolean;
  slug: string;
  /** Schlüssel der sichtbaren Angaben. Neues im Kontakt ist nicht dabei und wird nie von selbst öffentlich. */
  shown: string[];
  /** Farbe der Firma, #rrggbb */
  color: string;
  center: CardCenter;
  /** Kontaktbild als quadratisches JPEG in Base64 (im Browser zugeschnitten, ohne Metadaten) */
  photo: string | null;
}
export interface BusinessCard extends Omit<BusinessCardInput, 'photo'> {
  /** false: noch nie gespeichert (Vorschlag) */
  saved: boolean;
  data: CardData;
  /** Adresse der Karten ohne den eigenen Teil, z. B. https://karte.example.ch/ */
  baseUrl: string;
  /** Hauptadresse mit dem Anzeigenamen: https://one.example.ch/user/lina-muster */
  url: string;
  photoFileId: Id | null;
  logoFileId: Id | null;
  /** false: Kontaktbild seit dem letzten Speichern der Karte geändert */
  photoCurrent: boolean;
  version: number;
}

export const CARD_COLOR = '#1f5fbf';
export const CARD_PHOTO_PX = 480;
export const CARD_PHOTO_MAX_BYTES = 300 * 1024;

/** Zufällige Adresse: 12 Zeichen aus 31 (rund 59 Bit), ohne verwechselbare Zeichen */
export function randomCardSlug(): string {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  while (out.length < 12) for (const b of globalThis.crypto.getRandomValues(new Uint8Array(24))) if (b < 248 && out.length < 12) out += abc[b % 31];
  return out;
}
export const CARD_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
export const CARD_SLUG_HINT = '3 bis 40 Zeichen: Kleinbuchstaben, Ziffern und Bindestrich.';

/* Anzeigename in der Adresse /user/<Name> (27.12.2026) */
export const CARD_NAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;
const LETTERS: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i' };
/** „Jürg Müller“ → juerg-mueller; leer, wenn nichts Lesbares bleibt (z. B. nur Emoji) */
export function cardNameSlug(displayName: string): string {
  return displayName
    .normalize('NFC')
    .toLowerCase()
    .replace(/[äöüßæœøłđðþı]/g, (c) => LETTERS[c]!)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f'’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 50)
    .replace(/^-+|-+$/g, '');
}
/** Anzeigename des Kontakts, sonst Vor- und Nachname; mehrere Gleiche unterscheidet eine Zahl am Ende (Server) */
export const cardNameBase = (c: { displayName: string; firstName: string; lastName: string }) => cardNameSlug(c.displayName) || cardNameSlug(`${c.firstName} ${c.lastName}`) || 'karte';

/** http(s)-Adresse aus der Eingabe („linkedin.com/in/…“ genügt) oder null */
export function cardUrl(raw: string): string | null {
  const s = raw.trim();
  if (!s || /\s/.test(s)) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[^/]+:\d+(\/|$)/.test(s) ? s : `https://${s}`);
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.includes('.') && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
}
/** Messenger: bei WhatsApp genügt die Nummer, bei Threema die ID, bei Telegram der Name; sonst nur eine Adresse */
export function cardMessengerUrl(service: string, value: string): string | null {
  const s = value.trim();
  const k = service.trim().toLowerCase();
  if (k === 'whatsapp' && /^\+?[\d\s()/.-]{7,25}$/.test(s)) return `https://wa.me/${s.replace(/\(0\)/g, '').replace(/\D/g, '').replace(/^00/, '')}`;
  if (k === 'threema' && /^[A-Z0-9*]{8}$/i.test(s)) return `https://threema.id/${s.toUpperCase()}`;
  if (k === 'telegram' && /^@?\w{4,32}$/.test(s)) return `https://t.me/${s.replace('@', '')}`;
  return cardUrl(s);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Prüfung für Server, Mock und Oberfläche */
export function businessCardIssues(b: unknown): FieldError[] {
  if (!isObj(b)) return [{ field: 'card', message: 'Ungültige Angaben.' }];
  const e: FieldError[] = [];
  const add = (field: string, message: string) => void e.push({ field, message });
  if (typeof b.enabled !== 'boolean') add('enabled', 'Ungültiger Wert.');
  if (typeof b.slug !== 'string' || !CARD_SLUG_RE.test(b.slug)) add('slug', CARD_SLUG_HINT);
  if (!Array.isArray(b.shown) || b.shown.length > 200 || b.shown.some((k) => typeof k !== 'string' || !/^[A-Za-z0-9-]{1,40}$/.test(k))) add('shown', 'Ungültige Auswahl.');
  if (typeof b.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(b.color)) add('color', 'Farbe als #rrggbb angeben.');
  if (!['photo', 'logo', 'none'].includes(b.center as string)) add('center', 'Ungültige Auswahl.');
  if (b.photo !== null && (typeof b.photo !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(b.photo) || b.photo.length > (CARD_PHOTO_MAX_BYTES * 4) / 3 + 4)) add('photo', 'Das Bild ist ungültig oder zu gross.');
  return e;
}

/** Karte per E-Mail (nur aus dem Fenster in CMX): genau ein Empfänger */
export function cardMailIssues(to: string): FieldError[] {
  return to.length <= 254 && EMAIL.test(to) && !/[,;:()[\]\\\u0000-\u001f]/.test(to) ? [] : [{ field: 'to', message: 'Bitte eine gültige E-Mail-Adresse eingeben oder einen Kontakt wählen.' }];
}

/* ------------------------------------------------------------------------------------------ Angaben aus dem Kontakt */
interface Channel {
  id: string;
  type: string;
  value: string;
  label?: string;
}
type SourceAddress = CardAddress & { kind: Address['kind']; houseNumber: string; poBox: string; label: string };
/** Eigener Kontakt und Firma, soweit für die Karte gebraucht (Aufbau wie Contact) */
export interface CardSource {
  displayName: string;
  firstName: string;
  lastName: string;
  companyName: string;
  website: string;
  channels?: Channel[];
  persons: { isDefault: boolean; firstName: string; lastName: string; jobTitle: string; role: string; channels: Channel[] }[];
  addresses: SourceAddress[];
}
const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 300);
const ROW_LABEL: Record<CardRowKind, string> = { mobile: 'Mobil', phone: 'Telefon', email: 'E-Mail', website: 'Website' };
const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

/** Alles, was die Karte zeigen kann. Private Adressen kommen nie vor, private Kanäle nur auf ausdrückliche Wahl. */
export function cardData(account: { email: string }, self: CardSource, firm: CardSource | null, has: { photo: boolean; logo: boolean }): CardData {
  const p = self.persons.find((x) => x.isDefault) ?? self.persons[0];
  const items: CardItem[] = [];
  const firmName = clean(firm?.companyName || firm?.displayName || '');
  if (has.photo) items.push({ key: 'photo', kind: 'photo', label: 'Foto', text: '', preset: true });
  if (has.logo) items.push({ key: 'logo', kind: 'logo', label: 'Logo', text: firmName, preset: true });
  const job = clean(p?.jobTitle ?? '');
  const role = clean(p?.role ?? '');
  if (job || role) items.push({ key: 'jobTitle', kind: 'jobTitle', label: job ? 'Berufsbezeichnung' : 'Funktion', text: job || role, preset: true });
  if (firmName) items.push({ key: 'company', kind: 'company', label: 'Firma', text: firmName, preset: true });

  const row = (key: string, kind: CardRowKind, value: string, label: string, preset: boolean) => {
    const text = clean(value);
    const url = kind === 'website' ? cardUrl(text) : undefined;
    if (!text || url === null || (kind === 'email' && !EMAIL.test(text)) || ((kind === 'phone' || kind === 'mobile') && telNumber(text).length < 3)) return;
    items.push({ key, kind, label: ROW_LABEL[kind] + (label && label !== 'Geschäftlich' ? ` (${label})` : ''), text: url ? url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') : text, ...(url ? { url } : {}), preset });
  };
  const channels = [...(p?.channels ?? []), ...(self.channels ?? [])];
  const priv = (c: Channel) => (c.label ?? '').trim().toLowerCase() === 'privat';
  for (const kind of ['mobile', 'phone', 'email', 'website'] as const) {
    const own = channels.filter((c) => c.type === kind);
    for (const c of own) row(c.id, kind, c.value, clean(c.label ?? ''), !priv(c));
    if (own.some((c) => c.value.trim())) continue;
    // nichts im Kontakt: Nummer und Website der Firma, E-Mail des Benutzerkontos
    if (kind === 'phone') row('company-phone', kind, firm?.channels?.find((c) => c.type === 'phone' && !priv(c))?.value ?? '', 'Firma', true);
    if (kind === 'website') row('company-website', kind, firm?.website || firm?.channels?.find((c) => c.type === 'website')?.value || '', '', true);
    if (kind === 'email') row('account-email', kind, account.email, '', true);
  }
  const address = [self, firm].flatMap((s) => {
    const a = (s?.addresses ?? []).filter((x) => x.kind !== 'private' && !/^privat\b/i.test(x.label.trim()) && (x.street.trim() || x.poBox.trim() || x.city.trim()));
    return pickMainAddress(a) ?? [];
  })[0];
  if (address) {
    const a: CardAddress = { street: [address.street, address.houseNumber].map(clean).filter(Boolean).join(' ') || clean(address.poBox), postalCode: clean(address.postalCode), city: clean(address.city), countryCode: address.countryCode };
    items.push({ key: 'address', kind: 'address', label: 'Adresse', text: [a.street, cityLine(a)].filter(Boolean).join(', '), address: a, preset: true });
  }
  for (const c of channels) {
    const url = c.type === 'social' ? cardUrl(c.value) : c.type === 'messenger' ? cardMessengerUrl(c.label ?? '', c.value) : null;
    if (url) items.push({ key: c.id, kind: 'link', label: clean(c.label ?? '') || new URL(url).hostname.replace(/^www\./, ''), text: clean(c.value).replace(/^https?:\/\/(www\.)?/, ''), url, preset: c.type === 'social' });
  }
  const names = [self, p].map((x) => [clean(x?.firstName ?? ''), clean(x?.lastName ?? '')]).find((n) => n[0] || n[1]) ?? [clean(self.displayName), ''];
  return { firstName: names[0]!, lastName: names[1]!, items };
}
/** Vorschlag für die erste Karte: ausgeschaltet, alles Geschäftliche gewählt */
export const newBusinessCard = (data: CardData, slug = randomCardSlug()): Omit<BusinessCardInput, 'photo'> => ({ enabled: false, slug, shown: data.items.filter((i) => i.preset).map((i) => i.key), color: CARD_COLOR, center: 'photo' });

/* ------------------------------------------------------------------------------------------ Öffentliche Ansicht */
/** Nur, was sichtbar ist */
export interface CardView {
  firstName: string;
  lastName: string;
  jobTitle: string;
  company: string;
  rows: { kind: CardRowKind; label: string; text: string; url?: string }[];
  address: CardAddress | null;
  links: { label: string; url: string }[];
  color: string;
  photo: boolean;
  logo: boolean;
}
export function cardView(data: CardData, c: { shown: string[]; color: string }): CardView {
  const on = new Set(c.shown);
  const items = data.items.filter((i) => on.has(i.key));
  const text = (kind: CardItem['kind']) => items.find((i) => i.kind === kind)?.text ?? '';
  return {
    firstName: data.firstName,
    lastName: data.lastName,
    jobTitle: text('jobTitle'),
    company: text('company'),
    rows: items.flatMap((i) => (i.kind === 'mobile' || i.kind === 'phone' || i.kind === 'email' || i.kind === 'website' ? [{ kind: i.kind, label: i.label, text: i.text, ...(i.url ? { url: i.url } : {}) }] : [])),
    address: items.find((i) => i.kind === 'address')?.address ?? null,
    links: items.flatMap((i) => (i.kind === 'link' && i.url ? [{ label: i.label, url: i.url }] : [])),
    color: c.color,
    photo: items.some((i) => i.kind === 'photo'),
    logo: items.some((i) => i.kind === 'logo'),
  };
}
export const cardName = (v: { firstName: string; lastName: string }) => [v.firstName, v.lastName].filter(Boolean).join(' ');
/** Für tel:-Links und vCard: „+41 (0)44 …“ → +4144… */
export const telNumber = (s: string) => s.replace(/\(0\)/g, '').replace(/(?!^\+)\D/g, '');
/** Schwarz oder Weiss, je nachdem was auf der Farbe besser lesbar ist (WCAG-Leuchtdichte) */
export function inkOn(hex: string): '#ffffff' | '#111111' {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.32 ? '#111111' : '#ffffff';
}
function cityLine(a: CardAddress): string {
  return [a.postalCode, a.city].filter(Boolean).join(' ');
}
const countryLine = (a: CardAddress) => (a.countryCode && a.countryCode !== 'CH' ? countryName(a.countryCode) : '');

/* ------------------------------------------------------------------------------------------ vCard */
const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
/**
 * „Kontakt speichern“: vCard 3.0, weil iPhone und Android diese Fassung samt eingebettetem Foto (ENCODING=b) übernehmen;
 * bei 4.0 fehlt auf Android oft das Bild. Netzwerke als beschriftete URL (item1.X-ABLabel).
 */
export function cardVCard(view: CardView, o: { uid: string; photo?: string | null; rev?: string }): string {
  const v = view;
  const lines = ['BEGIN:VCARD', 'VERSION:3.0', `UID:${esc(o.uid)}`, `N:${esc(v.lastName)};${esc(v.firstName)};;;`, `FN:${esc(cardName(v))}`];
  if (v.company) lines.push(`ORG:${esc(v.company)}`);
  if (v.jobTitle) lines.push(`TITLE:${esc(v.jobTitle)}`);
  for (const r of v.rows) {
    const where = /\(Privat\)$/i.test(r.label) ? 'HOME' : 'WORK';
    if (r.kind === 'mobile') lines.push(`TEL;TYPE=CELL,VOICE:${telNumber(r.text)}`);
    else if (r.kind === 'phone') lines.push(`TEL;TYPE=${where},VOICE:${telNumber(r.text)}`);
    else if (r.kind === 'email') lines.push(`EMAIL;TYPE=INTERNET,${where}:${esc(r.text)}`);
    else lines.push(`URL;TYPE=${where}:${r.url}`);
  }
  if (v.address) lines.push(`ADR;TYPE=WORK:;;${esc(v.address.street)};${esc(v.address.city)};;${esc(v.address.postalCode)};${v.address.countryCode ? esc(countryName(v.address.countryCode)) : ''}`);
  view.links.forEach((l, i) => lines.push(`item${i + 1}.URL:${l.url}`, `item${i + 1}.X-ABLabel:${esc(l.label)}`));
  if (view.photo && o.photo) lines.push(`PHOTO;ENCODING=b;TYPE=JPEG:${o.photo}`);
  if (o.rev) lines.push(`REV:${o.rev}`);
  lines.push('END:VCARD');
  return lines.map(foldLine).join('\r\n') + '\r\n';
}

/* ------------------------------------------------------------------------------------------ HTML-Seite */
const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const ICON = {
  phone: 'M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92Z',
  mobile: 'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM11 18h2',
  mail: 'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM22 7l-10 6L2 7',
  web: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20ZM2 12h20M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20Z',
  pin: 'M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0ZM12 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  save: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM19 8v6M22 11h-6',
  link: 'M7 17 17 7M8 7h9v9',
} as const;
const svg = (k: keyof typeof ICON) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[k]}"/></svg>`;

const DARK = '--bg:#0e1116;--card:#191e26;--text:#f1f4f8;--sub:#a3adba;--line:#2b323d;--tile:#252c37';
const CSS = `:root{color-scheme:light;--bg:#eef1f5;--card:#fff;--text:#15191f;--sub:#5b6573;--line:#e4e8ee;--tile:#f0f3f7}
@media(prefers-color-scheme:dark){:root:not([data-theme]){color-scheme:dark;${DARK}}}
:root[data-theme=dark]{color-scheme:dark;${DARK}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:var(--bg);color:var(--text);font:16px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-text-size-adjust:100%}
main{max-width:440px;margin:0 auto;padding:16px 16px 32px}
.card{background:var(--card);border-radius:24px;overflow:hidden;box-shadow:0 8px 30px rgba(15,23,42,.1)}
.band{height:124px;background:var(--brand);display:flex;justify-content:flex-end;padding:16px}
.logo{background:#fff;border-radius:12px;padding:8px 12px;height:48px;max-width:180px;display:flex;align-items:center}
.logo img{max-height:32px;max-width:156px;display:block;object-fit:contain}
.body{padding:0 20px 22px}
.photo{width:128px;height:128px;border-radius:50%;border:5px solid var(--card);background:var(--tile);margin-top:-72px;display:block;object-fit:cover}
.nophoto{padding-top:22px}
h1{font-size:27px;line-height:1.2;margin:12px 0 2px;letter-spacing:-.01em;overflow-wrap:anywhere}
.job{color:var(--sub);margin:0}.firm{margin:0;font-weight:600}
.save{display:flex;align-items:center;justify-content:center;gap:10px;margin:20px 0 8px;min-height:54px;border-radius:15px;background:var(--brand);color:var(--ink);font-weight:650;font-size:17px;text-decoration:none;border:1px solid var(--line)}
svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;flex:none}
ul{list-style:none;margin:0;padding:0}
.rows a{display:flex;align-items:center;gap:14px;padding:11px 0;color:inherit;text-decoration:none}
.rows li+li{border-top:1px solid var(--line)}
.ic{width:40px;height:40px;border-radius:12px;background:var(--tile);display:grid;place-items:center;flex:none}
.rows small{display:block;color:var(--sub);font-size:13px}.rows span span{overflow-wrap:anywhere}
.nets{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.nets a{display:inline-flex;align-items:center;gap:6px;min-height:44px;padding:0 14px;border-radius:12px;background:var(--tile);color:inherit;text-decoration:none;font-size:15px;font-weight:550}
.nets svg{width:15px;height:15px;color:var(--sub)}
a:focus-visible{outline:3px solid var(--text);outline-offset:2px}
.gone{padding:48px 24px;text-align:center}.gone h1{font-size:22px}`;

const page = (title: string, body: string, o: { theme?: 'light' | 'dark'; brand?: string } = {}) =>
  `<!doctype html><html lang="de-CH"${o.theme ? ` data-theme="${o.theme}"` : ''}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow,noarchive"><meta name="format-detection" content="telephone=no"><title>${html(title)}</title><style>${CSS}${o.brand ? `:root{--brand:${o.brand};--ink:${inkOn(o.brand)}}` : ''}</style></head><body><main><div class="card">${body}</div></main></body></html>`;

/** Fertige Seite. src: Adressen von Foto, Logo und vCard (öffentlich relativ, in der Vorschau data:-URLs) */
export function cardPageHtml(view: CardView, src: { photo: string; logo: string; vcf: string; theme?: 'light' | 'dark' }): string {
  const v = view;
  const row = (icon: keyof typeof ICON, label: string, text: string, href: string) => `<li><a href="${html(href)}"${/^https?:/.test(href) ? ' rel="noopener noreferrer"' : ''}><span class="ic">${svg(icon)}</span><span><small>${html(label)}</small><span>${text}</span></span></a></li>`;
  const place = v.address ? [v.address.street, cityLine(v.address), countryLine(v.address)].filter(Boolean) : [];
  const rows = v.rows.map((r) =>
    r.kind === 'email' ? row('mail', r.label, html(r.text), `mailto:${encodeURIComponent(r.text).replace(/%40/g, '@')}`) : r.kind === 'website' ? row('web', r.label, html(r.text), r.url!) : row(r.kind, r.label, html(r.text), `tel:${telNumber(r.text)}`),
  );
  if (place.length) rows.push(row('pin', 'Adresse', place.map(html).join('<br>'), `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.join(', '))}`));
  const name = cardName(v);
  return page(
    [name, v.company].filter(Boolean).join(' · '),
    `<div class="band">${view.logo ? `<div class="logo"><img src="${html(src.logo)}" alt="${html(v.company || 'Logo')}"></div>` : ''}</div><div class="body">${view.photo ? `<img class="photo" src="${html(src.photo)}" alt="Foto von ${html(name)}">` : '<div class="nophoto"></div>'}<h1>${html(name)}</h1>${v.jobTitle ? `<p class="job">${html(v.jobTitle)}</p>` : ''}${v.company ? `<p class="firm">${html(v.company)}</p>` : ''}<a class="save" href="${html(src.vcf)}">${svg('save')}Kontakt speichern</a>${rows.length ? `<ul class="rows">${rows.join('')}</ul>` : ''}${view.links.length ? `<ul class="nets">${view.links.map((l) => `<li><a href="${html(l.url)}" rel="noopener noreferrer">${html(l.label)}${svg('link')}</a></li>`).join('')}</ul>` : ''}</div>`,
    { theme: src.theme, brand: view.color },
  );
}
export const cardGoneHtml = () => page('Visitenkarte', '<div class="gone"><h1>Diese Visitenkarte gibt es nicht</h1><p class="job">Der Link ist nicht mehr gültig oder die Karte ist ausgeschaltet.</p></div>');

/* ------------------------------------------------------------------------------------------ E-Mail */
/** Fester Text (kein Freitext, damit niemand darüber Beliebiges verschickt); own: die Person sendet ihre eigene Karte */
export function cardMail(view: CardView, o: { url: string; own: boolean; sender: string }): { subject: string; text: string; html: string } {
  const v = view;
  const name = cardName(v);
  const intro = o.own ? 'hier ist meine digitale Visitenkarte.' : `hier ist die digitale Visitenkarte von ${name}.`;
  const hint = 'Der Kontakt liegt auch als Datei bei: antippen und speichern.';
  const place = v.address ? [v.address.street, cityLine(v.address), countryLine(v.address)].filter(Boolean).join(', ') : '';
  const rows = [...v.rows.map((r) => [r.label, r.text]), ...(place ? [['Adresse', place]] : [])] as [string, string][];
  const cell = 'font-family:Arial,Helvetica,sans-serif';
  return {
    subject: `Visitenkarte ${name}`,
    text: ['Guten Tag', '', intro.charAt(0).toUpperCase() + intro.slice(1), '', [name, v.jobTitle, v.company].filter(Boolean).join('\n'), ...rows.map(([l, t]) => `${l}: ${t}`), '', `Visitenkarte öffnen: ${o.url}`, hint, '', 'Freundliche Grüsse', o.sender].join('\n'),
    html: `<!DOCTYPE html><html lang="de-CH"><head><meta charset="utf-8"></head><body style="margin:0;padding:24px 12px;background:#eef1f5;${cell};font-size:15px;line-height:1.5;color:#15191f"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center"><table role="presentation" width="460" cellpadding="0" cellspacing="0" style="max-width:460px;width:100%;text-align:left"><tr><td style="padding:0 4px 18px;${cell}">Guten Tag<br><br>${html(intro.charAt(0).toUpperCase() + intro.slice(1))}</td></tr><tr><td style="background:${v.color};height:14px;border-radius:16px 16px 0 0;font-size:0;line-height:0">&nbsp;</td></tr><tr><td style="background:#ffffff;border-radius:0 0 16px 16px;padding:24px;${cell}"><div style="font-size:24px;font-weight:bold;line-height:1.25">${html(name)}</div>${v.jobTitle ? `<div style="color:#5b6573">${html(v.jobTitle)}</div>` : ''}${v.company ? `<div style="font-weight:bold">${html(v.company)}</div>` : ''}${rows.length ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:16px">${rows.map(([l, t]) => `<tr><td style="padding:4px 16px 4px 0;color:#5b6573;font-size:13px;vertical-align:top;${cell}">${html(l)}</td><td style="padding:4px 0;font-size:15px;${cell}">${html(t)}</td></tr>`).join('')}</table>` : ''}<div style="margin-top:22px"><a href="${html(o.url)}" style="display:inline-block;background:${v.color};color:${inkOn(v.color)};text-decoration:none;font-weight:bold;padding:13px 22px;border-radius:12px">Visitenkarte öffnen</a></div><div style="margin-top:14px;color:#5b6573;font-size:13px">${hint}</div></td></tr><tr><td style="padding:18px 4px 0;${cell}">Freundliche Grüsse<br>${html(o.sender)}</td></tr></table></td></tr></table></body></html>`,
  };
}
