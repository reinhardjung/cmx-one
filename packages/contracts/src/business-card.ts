/**
 * Digitale Visitenkarte je Benutzer (22.12.2026, Reiny, Regel 116). Öffentlich unter karte.<Domain>/<Adresse>, ohne
 * Anmeldung und ohne JavaScript: Der Server liefert eine fertige HTML-Seite, dieselbe Funktion zeichnet die Vorschau
 * im Editor. Angaben kommen aus dem „Das bin ich“-Kontakt, dem Benutzerkonto und der eigenen Firma; wer eine Angabe
 * überschreibt, behält den eigenen Text. Der QR-Code enthält nur den Link und bleibt bei jeder Änderung der Daten gültig.
 */
import type { FieldError, Id } from './common';
import { countryName } from './countries';
import { foldLine } from './vcard';

export const CARD_TEXT_FIELDS = ['firstName', 'lastName', 'jobTitle', 'company', 'phone', 'mobile', 'email', 'website', 'street', 'postalCode', 'city', 'countryCode'] as const;
export type CardTextField = (typeof CARD_TEXT_FIELDS)[number];
export type CardValues = Record<CardTextField, string>;
/** Was sich ausblenden lässt; der Name steht immer auf der Karte */
export const CARD_PARTS = ['photo', 'logo', 'jobTitle', 'company', 'phone', 'mobile', 'email', 'website', 'address'] as const;
export type CardPart = (typeof CARD_PARTS)[number];

export const CARD_LINK_KINDS = { linkedin: 'LinkedIn', xing: 'XING', instagram: 'Instagram', facebook: 'Facebook', x: 'X', youtube: 'YouTube', tiktok: 'TikTok', github: 'GitHub', mastodon: 'Mastodon', whatsapp: 'WhatsApp', threema: 'Threema', other: 'Link' } as const;
export type CardLinkKind = keyof typeof CARD_LINK_KINDS;
export interface CardLink {
  kind: CardLinkKind;
  url: string;
}
/** Bild in der Mitte des QR-Codes */
export type CardCenter = 'photo' | 'logo' | 'none';

export interface BusinessCardInput {
  enabled: boolean;
  slug: string;
  values: CardValues;
  hidden: CardPart[];
  links: CardLink[];
  /** Farbe der Firma, #rrggbb */
  color: string;
  center: CardCenter;
  /** quadratisches JPEG als Base64 (im Browser zugeschnitten, ohne Metadaten) */
  photo: string | null;
}
export interface BusinessCard extends BusinessCardInput {
  /** false: noch nie gespeichert (Vorschlag aus den vorhandenen Angaben) */
  saved: boolean;
  /** Angaben aus Kontakt, Benutzerkonto und Firma */
  defaults: CardValues;
  /** Adresse der Karten ohne den eigenen Teil, z. B. https://karte.example.ch/ */
  baseUrl: string;
  contactPhotoFileId: Id | null;
  logoFileId: Id | null;
  version: number;
}
/** Öffentliche Karte eines anderen Benutzers (nur Administration) */
export interface TeamCard {
  userId: Id;
  name: string;
  url: string;
}

export const CARD_COLOR = '#1f5fbf';
export const CARD_PHOTO_PX = 480;
export const CARD_PHOTO_MAX_BYTES = 300 * 1024;
export const CARD_MAX_LINKS = 12;
const MAX: Partial<Record<CardTextField, number>> = { postalCode: 20, countryCode: 2, phone: 40, mobile: 40 };
const LABEL: Record<CardTextField, string> = { firstName: 'Vorname', lastName: 'Nachname', jobTitle: 'Funktion', company: 'Firma', phone: 'Telefon', mobile: 'Mobile', email: 'E-Mail', website: 'Website', street: 'Strasse und Nummer', postalCode: 'PLZ', city: 'Ort', countryCode: 'Land' };

export const emptyCardValues = (): CardValues => Object.fromEntries(CARD_TEXT_FIELDS.map((f) => [f, ''])) as CardValues;

/** Zufällige Adresse: 12 Zeichen aus 31 (rund 59 Bit), ohne verwechselbare Zeichen */
export function randomCardSlug(): string {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  while (out.length < 12) for (const b of globalThis.crypto.getRandomValues(new Uint8Array(24))) if (b < 248 && out.length < 12) out += abc[b % 31];
  return out;
}
export const CARD_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;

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
/** Link eines Netzwerks; bei WhatsApp genügt die Nummer, bei Threema die ID */
export function cardLinkUrl(l: CardLink): string | null {
  const s = l.url.trim();
  if (l.kind === 'whatsapp' && /^\+?[\d\s()/.-]{7,25}$/.test(s)) return `https://wa.me/${s.replace(/\(0\)/g, '').replace(/\D/g, '').replace(/^00/, '')}`;
  if (l.kind === 'threema' && /^[A-Z0-9*]{8}$/i.test(s)) return `https://threema.id/${s.toUpperCase()}`;
  return cardUrl(s);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Prüfung für Server, Mock und Oberfläche; Angaben, die ausgeblendet sind, müssen trotzdem gültig sein */
export function businessCardIssues(b: unknown): FieldError[] {
  if (!isObj(b) || !isObj(b.values)) return [{ field: 'values', message: 'Ungültige Angaben.' }];
  const e: FieldError[] = [];
  const add = (field: string, message: string) => void e.push({ field, message });
  const v = b.values;
  for (const f of CARD_TEXT_FIELDS) {
    const x = v[f];
    if (typeof x !== 'string' || /[\u0000-\u001f\u007f]/.test(x)) add(f, `${LABEL[f]} ist ungültig.`);
    else if (x.trim().length > (MAX[f] ?? 200)) add(f, `${LABEL[f]} ist zu lang.`);
  }
  if (e.length) return e;
  const s = v as CardValues;
  if (!s.firstName.trim() && !s.lastName.trim()) add('lastName', 'Name fehlt.');
  if (s.email.trim() && !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(s.email.trim())) add('email', 'Das ist keine gültige E-Mail-Adresse.');
  for (const f of ['phone', 'mobile'] as const) if (s[f].trim() && !/^\+?[\d\s()/.'-]{3,40}$/.test(s[f].trim())) add(f, 'Das ist keine gültige Nummer.');
  if (s.website.trim() && !cardUrl(s.website)) add('website', 'Das ist keine gültige Adresse.');
  if (s.countryCode.trim() && !/^[A-Z]{2}$/.test(s.countryCode.trim())) add('countryCode', 'Land ist ungültig.');
  if (typeof b.enabled !== 'boolean') add('enabled', 'Ungültiger Wert.');
  if (typeof b.slug !== 'string' || !CARD_SLUG_RE.test(b.slug)) add('slug', '3 bis 40 Zeichen: Kleinbuchstaben, Ziffern und Bindestrich.');
  if (typeof b.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(b.color)) add('color', 'Farbe als #rrggbb angeben.');
  if (!['photo', 'logo', 'none'].includes(b.center as string)) add('center', 'Ungültige Auswahl.');
  if (!Array.isArray(b.hidden) || b.hidden.some((h) => !(CARD_PARTS as readonly unknown[]).includes(h))) add('hidden', 'Ungültige Auswahl.');
  if (!Array.isArray(b.links) || b.links.length > CARD_MAX_LINKS) add('links', `Höchstens ${CARD_MAX_LINKS} Links.`);
  else
    b.links.forEach((l: unknown, i) => {
      if (!isObj(l) || typeof l.url !== 'string' || typeof l.kind !== 'string' || !Object.hasOwn(CARD_LINK_KINDS, l.kind) || l.url.length > 500 || !cardLinkUrl(l as unknown as CardLink)) add(`links.${i}.url`, 'Das ist keine gültige Adresse.');
    });
  if (b.photo !== null && (typeof b.photo !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(b.photo) || b.photo.length > (CARD_PHOTO_MAX_BYTES * 4) / 3 + 4)) add('photo', 'Das Bild ist ungültig oder zu gross.');
  return e;
}

/* ------------------------------------------------------------------------------------------ Öffentliche Ansicht */
/** Nur, was sichtbar ist: Ausgeblendetes ist leer */
export interface CardView {
  values: CardValues;
  links: { label: string; url: string }[];
  color: string;
  photo: boolean;
  logo: boolean;
}
export function cardView(c: Pick<BusinessCardInput, 'values' | 'hidden' | 'links' | 'color'>, has: { photo: boolean; logo: boolean }): CardView {
  const off = new Set(c.hidden);
  const values = emptyCardValues();
  for (const f of CARD_TEXT_FIELDS) {
    const part: CardPart | null = f === 'firstName' || f === 'lastName' ? null : f === 'street' || f === 'postalCode' || f === 'city' || f === 'countryCode' ? 'address' : f;
    values[f] = part && off.has(part) ? '' : c.values[f].trim();
  }
  return {
    values,
    links: c.links.flatMap((l) => {
      const url = cardLinkUrl(l);
      return url ? [{ label: l.kind === 'other' ? new URL(url).hostname.replace(/^www\./, '') : CARD_LINK_KINDS[l.kind], url }] : [];
    }),
    color: c.color,
    photo: has.photo && !off.has('photo'),
    logo: has.logo && !off.has('logo'),
  };
}
export const cardName = (v: CardValues) => [v.firstName, v.lastName].filter(Boolean).join(' ');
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
const cityLine = (v: CardValues) => [v.postalCode, v.city].filter(Boolean).join(' ');
const countryLine = (v: CardValues) => (v.countryCode && v.countryCode !== 'CH' && (v.street || cityLine(v)) ? countryName(v.countryCode) : '');

/* ------------------------------------------------------------------------------------------ vCard */
const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
/**
 * „Kontakt speichern“: vCard 3.0, weil iPhone und Android diese Fassung samt eingebettetem Foto (ENCODING=b) übernehmen;
 * bei 4.0 fehlt auf Android oft das Bild. Netzwerke als beschriftete URL (item1.X-ABLabel).
 */
export function cardVCard(view: CardView, o: { uid: string; photo?: string | null; rev?: string }): string {
  const v = view.values;
  const lines = ['BEGIN:VCARD', 'VERSION:3.0', `UID:${esc(o.uid)}`, `N:${esc(v.lastName)};${esc(v.firstName)};;;`, `FN:${esc(cardName(v))}`];
  if (v.company) lines.push(`ORG:${esc(v.company)}`);
  if (v.jobTitle) lines.push(`TITLE:${esc(v.jobTitle)}`);
  if (v.mobile) lines.push(`TEL;TYPE=CELL,VOICE:${telNumber(v.mobile)}`);
  if (v.phone) lines.push(`TEL;TYPE=WORK,VOICE:${telNumber(v.phone)}`);
  if (v.email) lines.push(`EMAIL;TYPE=INTERNET,WORK:${esc(v.email)}`);
  const site = v.website && cardUrl(v.website);
  if (site) lines.push(`URL;TYPE=WORK:${site}`);
  if (v.street || cityLine(v)) lines.push(`ADR;TYPE=WORK:;;${esc(v.street)};${esc(v.city)};;${esc(v.postalCode)};${v.countryCode ? esc(countryName(v.countryCode)) : ''}`);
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
  const v = view.values;
  const site = v.website ? cardUrl(v.website) : null;
  const row = (icon: keyof typeof ICON, label: string, text: string, href: string) => `<li><a href="${html(href)}"${/^https?:/.test(href) ? ' rel="noopener noreferrer"' : ''}><span class="ic">${svg(icon)}</span><span><small>${label}</small><span>${text}</span></span></a></li>`;
  const place = [v.street, cityLine(v), countryLine(v)].filter(Boolean);
  const rows = [
    v.mobile && row('mobile', 'Mobile', html(v.mobile), `tel:${telNumber(v.mobile)}`),
    v.phone && row('phone', 'Telefon', html(v.phone), `tel:${telNumber(v.phone)}`),
    v.email && row('mail', 'E-Mail', html(v.email), `mailto:${encodeURIComponent(v.email).replace(/%40/g, '@')}`),
    site && row('web', 'Website', html(site.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')), site),
    place.length && row('pin', 'Adresse', place.map(html).join('<br>'), `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.join(', '))}`),
  ].filter(Boolean);
  const name = cardName(v);
  return page(
    [name, v.company].filter(Boolean).join(' · '),
    `<div class="band">${view.logo ? `<div class="logo"><img src="${html(src.logo)}" alt="${html(v.company || 'Logo')}"></div>` : ''}</div><div class="body">${view.photo ? `<img class="photo" src="${html(src.photo)}" alt="Foto von ${html(name)}">` : '<div class="nophoto"></div>'}<h1>${html(name)}</h1>${v.jobTitle ? `<p class="job">${html(v.jobTitle)}</p>` : ''}${v.company ? `<p class="firm">${html(v.company)}</p>` : ''}<a class="save" href="${html(src.vcf)}">${svg('save')}Kontakt speichern</a>${rows.length ? `<ul class="rows">${rows.join('')}</ul>` : ''}${view.links.length ? `<ul class="nets">${view.links.map((l) => `<li><a href="${html(l.url)}" rel="noopener noreferrer">${html(l.label)}${svg('link')}</a></li>`).join('')}</ul>` : ''}</div>`,
    { theme: src.theme, brand: view.color },
  );
}
export const cardGoneHtml = () => page('Visitenkarte', '<div class="gone"><h1>Diese Visitenkarte gibt es nicht</h1><p class="job">Der Link ist nicht mehr gültig oder die Karte ist ausgeschaltet.</p></div>');

/* ------------------------------------------------------------------------------------------ Vorgaben */
type Channel = { type: string; value: string; isDefault: boolean; label?: string };
/** Eigener Kontakt („Das bin ich“) und eigene Firma, soweit für die Karte gebraucht (Aufbau wie Contact) */
export interface CardSource {
  firstName: string;
  lastName: string;
  channels: Channel[];
  persons: { isDefault: boolean; firstName: string; lastName: string; jobTitle: string; channels: Channel[] }[];
}
export interface CardCompanySource {
  companyName: string;
  displayName: string;
  website: string;
  channels: Channel[];
  addresses: { kind: string; isDefault: boolean; street: string; houseNumber: string; poBox: string; postalCode: string; city: string; countryCode: string }[];
}
/** Vorgaben der Karte. Kanäle mit Art „Privat“ und private Adressen werden nie übernommen. */
export function cardDefaults(u: { displayName: string; email: string }, self: CardSource | null, own: CardCompanySource | null): CardValues {
  const pick = (cs: Channel[], type: string) => {
    const xs = cs.filter((c) => c.type === type && c.value.trim() && (c.label ?? '').trim().toLowerCase() !== 'privat');
    return (xs.find((c) => c.isDefault) ?? xs[0])?.value.trim() ?? '';
  };
  const p = self?.persons.find((x) => x.isDefault) ?? self?.persons[0];
  const mine = [...(p?.channels ?? []), ...(self?.channels ?? [])];
  const words = u.displayName.trim().split(/\s+/);
  let firstName = self?.firstName.trim() || p?.firstName.trim() || '';
  let lastName = self?.lastName.trim() || p?.lastName.trim() || '';
  if (!firstName && !lastName) {
    lastName = words.length > 1 ? words.pop()! : '';
    firstName = words.join(' ');
  }
  const a = own?.addresses.filter((x) => x.kind !== 'private' && (x.street.trim() || x.poBox.trim() || x.city.trim())) ?? [];
  const adr = a.find((x) => x.kind === 'business') ?? a.find((x) => x.isDefault) ?? a[0];
  return {
    firstName,
    lastName,
    jobTitle: p?.jobTitle.trim() ?? '',
    company: own?.companyName.trim() || own?.displayName.trim() || '',
    phone: pick(mine, 'phone') || pick(own?.channels ?? [], 'phone'),
    mobile: pick(mine, 'mobile'),
    email: pick(mine, 'email') || u.email.trim(),
    website: own?.website.trim() || pick(own?.channels ?? [], 'website'),
    street: adr ? [adr.street, adr.houseNumber].map((x) => x.trim()).filter(Boolean).join(' ') || adr.poBox.trim() : '',
    postalCode: adr?.postalCode.trim() ?? '',
    city: adr?.city.trim() ?? '',
    countryCode: adr?.countryCode.trim() ?? '',
  };
}
/**
 * Was gespeichert wird: null = folgt der Vorgabe (ändert die Firma die Adresse, stimmt die Karte von selbst). Ein leeres
 * Feld bleibt leer, auch wenn später eine Vorgabe dazukommt: Nichts wird ohne Zutun der Person öffentlich.
 */
export const storedCardValue = (value: string, preset: string): string | null => (value.trim() && value.trim() === preset ? null : value.trim());
export const newBusinessCard = (defaults: CardValues): BusinessCardInput => ({ enabled: false, slug: randomCardSlug(), values: { ...defaults }, hidden: [], links: [], color: CARD_COLOR, center: 'photo', photo: null });
