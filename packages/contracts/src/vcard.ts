/**
 * vCard 4.0 (RFC 6350) für Kontakte – Export je Kontakt und Import (Altversion: „Kontakt als vCard exportieren“,
 * „CSV oder vCard“ mit eingebetteten Bildern). Reine Funktionen, ohne Abhängigkeiten.
 */
import { pickMainAddress } from './rules';
import type { Address, AddressKind, ChannelType, CommunicationChannel, Contact } from './domain';

export interface VCardOptions {
  /** Bezeichnung eines Nachschlagewerts (Anrede, Gesellschaftsform …) */
  lookupLabel: (id: string | null | undefined) => string;
  /** Name der Organisation einer Person (ORG) */
  organizationName?: string;
  /** Eingebettetes Kontaktbild */
  photo?: { mime: string; base64: string } | null;
  /** Zeitstempel REV (ISO), Standard: updatedAt des Kontakts */
  rev?: string;
  /** UID der Karte (Abgleich: in Stalwart angelegte Kontakte behalten ihre UID), Standard urn:uuid:<id> */
  uid?: string;
  /**
   * Adressbuch-Abgleich (1.12): nur gemeinsame Standardinhalte – ohne CMX-Geschäftsfelder (Kundennummer, MWST),
   * ohne Foto, ohne REV und ohne Kanäle „Sonstige“ (NOTE bleibt dem Gegenüber überlassen).
   */
  sync?: boolean;
}

/** Text gemäss RFC 6350 3.4 maskieren. */
const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
/** Komponenten (N, ADR): nur ; und , trennen – Werte darin maskieren. */
const comp = (parts: string[]) => parts.map(esc).join(';');

/** Zeilen auf 75 Oktette falten (Fortsetzung mit Leerzeichen), UTF-8-sicher. */
export function foldLine(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = [];
  let cur = '';
  let len = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    const max = out.length ? 74 : 75;
    if (len + n > max) {
      out.push(cur);
      cur = '';
      len = 0;
    }
    cur += ch;
    len += n;
  }
  out.push(cur);
  return out.map((l, i) => (i ? ` ${l}` : l)).join('\r\n');
}

const PURPOSE_TYPE: Record<string, string> = { geschäftlich: 'work', privat: 'home' };
const typeParam = (label: string | undefined, extra: string[] = []) => {
  const t = PURPOSE_TYPE[(label ?? '').toLowerCase()];
  const all = [...(t ? [t] : []), ...extra];
  return all.length ? `;TYPE=${all.join(',')}` : '';
};
const ADR_TYPE: Partial<Record<AddressKind, string>> = { business: 'work', billing: 'work', delivery: 'work', private: 'home' };

/** Messenger → IMPP-URI (RFC 4770), soziale Netzwerke → X-SOCIALPROFILE. */
const IMPP_SCHEME: Record<string, string> = { whatsapp: 'whatsapp:', signal: 'sgnl:', telegram: 'tg:', matrix: 'matrix:', skype: 'skype:' };

function channelLine(ch: CommunicationChannel): string | null {
  const v = ch.value.trim();
  if (!v) return null;
  switch (ch.type) {
    case 'email':
      return `EMAIL${typeParam(ch.label)}${ch.isDefault ? ';PREF=1' : ''}:${esc(v)}`;
    case 'phone':
      return `TEL;VALUE=uri${typeParam(ch.label, ['voice'])}${ch.isDefault ? ';PREF=1' : ''}:tel:${v.replace(/\s+/g, '')}`;
    case 'mobile':
      return `TEL;VALUE=uri${typeParam(ch.label, ['cell'])}:tel:${v.replace(/\s+/g, '')}`;
    case 'fax':
      return `TEL;VALUE=uri${typeParam(ch.label, ['fax'])}:tel:${v.replace(/\s+/g, '')}`;
    case 'website':
      return `URL${typeParam(ch.label)}:${esc(v)}`;
    case 'messenger': {
      const scheme = IMPP_SCHEME[(ch.label ?? '').toLowerCase()];
      const uri = /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `${scheme ?? 'x-messenger:'}${v.replace(/\s+/g, '')}`;
      return `IMPP${ch.label ? `;X-SERVICE-TYPE=${esc(ch.label)}` : ''}:${uri}`;
    }
    case 'social':
      return `X-SOCIALPROFILE${ch.label ? `;TYPE=${esc(ch.label.toLowerCase())}` : ''}:${esc(v)}`;
    default:
      return `NOTE:${esc(v)}`;
  }
}

function adrLine(a: Address, main: boolean): string | null {
  const street = [a.street, a.houseNumber].filter((x) => x.trim()).join(' ');
  if (!street && !a.city && !a.postalCode && !a.poBox) return null;
  const t = ADR_TYPE[a.kind];
  const params = `${t ? `;TYPE=${t}` : ''}${main ? ';PREF=1' : ''}${a.label ? `;LABEL=${JSON.stringify(a.label)}` : ''}`;
  // ADR: Postfach; erweiterte Adresse; Strasse; Ort; Region; PLZ; Land
  return `ADR${params}:${comp([a.poBox, a.addition, street, a.city, a.region, a.postalCode, a.countryCode])}`;
}

/** Einen Kontakt als vCard 4.0 (CRLF, gefaltet). */
export function contactToVCard(c: Contact, o: VCardOptions): string {
  const p = c.persons.find((x) => x.isDefault) ?? c.persons[0];
  const isOrg = c.kind === 'organization';
  const fn = (isOrg ? c.companyName || c.displayName : c.displayName || [c.firstName, c.lastName].filter(Boolean).join(' ')) || 'Kontakt';
  const lines: string[] = ['BEGIN:VCARD', 'VERSION:4.0', `UID:${esc(o.uid ?? `urn:uuid:${c.id}`)}`, `KIND:${isOrg ? 'org' : 'individual'}`, `FN:${esc(fn)}`];
  const first = isOrg ? p?.firstName ?? '' : c.firstName || p?.firstName || '';
  const last = isOrg ? p?.lastName ?? '' : c.lastName || p?.lastName || '';
  const prefix = p?.salutationId ? o.lookupLabel(p.salutationId) : '';
  if (!isOrg || first || last) lines.push(`N:${comp([last, first, '', prefix, ''])}`);
  const org = isOrg ? [c.companyName || c.displayName, p?.department ?? ''].filter(Boolean) : [o.organizationName ?? '', p?.department ?? ''].filter(Boolean);
  if (org.length) lines.push(`ORG:${org.map(esc).join(';')}`);
  if (p?.jobTitle) lines.push(`TITLE:${esc(p.jobTitle)}`);
  if (p?.role) lines.push(`ROLE:${esc(p.role)}`);
  if (p?.birthday) lines.push(`BDAY:${p.birthday.replace(/-/g, '')}`);
  if (c.foundedOn) lines.push(`ANNIVERSARY:${c.foundedOn.replace(/-/g, '')}`);
  for (const ch of [...(c.channels ?? []), ...c.persons.flatMap((x) => x.channels)]) {
    if (o.sync && ch.type === 'other') continue;
    const l = channelLine(ch);
    if (l) lines.push(l);
  }
  if (c.website) lines.push(`URL:${esc(c.website)}`);
  const main = pickMainAddress(c.addresses);
  for (const a of c.addresses) {
    const l = adrLine(a, a === main);
    if (l) lines.push(l);
  }
  const cats = c.categoryIds.map((id) => o.lookupLabel(id)).filter(Boolean);
  if (cats.length) lines.push(`CATEGORIES:${cats.map(esc).join(',')}`);
  if (!o.sync) {
    if (p?.label) lines.push(`X-CMX-INFO:${esc(p.label)}`);
    if (c.customerNumber) lines.push(`X-CMX-CUSTOMER-NUMBER:${esc(c.customerNumber)}`);
    if (c.vatNumber) lines.push(`X-CMX-VAT-NUMBER:${esc(c.vatNumber)}`);
    if (o.photo) lines.push(`PHOTO:data:${o.photo.mime};base64,${o.photo.base64}`);
    lines.push(`REV:${(o.rev ?? c.updatedAt).replace(/\.\d{3}/, '').replace(/[-:]/g, '')}`);
  }
  lines.push('END:VCARD');
  return lines.map(foldLine).join('\r\n') + '\r\n';
}

/* ------------------------------------------------------------------------------------------ Import */

export interface VCardProperty {
  name: string;
  params: Record<string, string[]>;
  value: string;
}

/** Gefaltete Zeilen zusammenführen und Karten in Eigenschaften zerlegen (vCard 3.0 und 4.0). */
export function parseVCards(text: string): VCardProperty[][] {
  const unfolded = text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
  const cards: VCardProperty[][] = [];
  let cur: VCardProperty[] | null = null;
  for (const raw of unfolded.split('\n')) {
    const line = raw.trimEnd();
    if (!line) continue;
    const colon = indexOutsideQuotes(line, ':');
    if (colon < 0) continue;
    const head = line.slice(0, colon);
    const value = line.slice(colon + 1);
    const [nameRaw, ...paramParts] = splitOutsideQuotes(head, ';');
    const name = nameRaw!.replace(/^item\d+\./i, '').toUpperCase();
    if (name === 'BEGIN' && value.toUpperCase() === 'VCARD') {
      cur = [];
      continue;
    }
    if (name === 'END' && value.toUpperCase() === 'VCARD') {
      if (cur) cards.push(cur);
      cur = null;
      continue;
    }
    if (!cur) continue;
    const params: Record<string, string[]> = {};
    for (const pp of paramParts) {
      const eq = pp.indexOf('=');
      const k = (eq < 0 ? 'TYPE' : pp.slice(0, eq)).toUpperCase();
      const v = eq < 0 ? pp : pp.slice(eq + 1);
      (params[k] ??= []).push(...splitOutsideQuotes(v, ',').map((x) => x.replace(/^"|"$/g, '').toLowerCase()));
    }
    cur.push({ name, params, value });
  }
  return cards;
}

function indexOutsideQuotes(s: string, ch: string): number {
  let q = false;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '"') q = !q;
    else if (s[i] === ch && !q) return i;
  }
  return -1;
}
function splitOutsideQuotes(s: string, ch: string): string[] {
  const out: string[] = [];
  let q = false;
  let cur = '';
  for (const c of s) {
    if (c === '"') q = !q;
    if (c === ch && !q) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}
/** Maskierung aufheben; bei Komponenten an nicht maskierten ; trennen. */
export function unescapeVCard(v: string): string {
  return v.replace(/\\([\\,;nN])/g, (_m, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
}
export function splitComponents(v: string): string[] {
  const out: string[] = [];
  let cur = '';
  for (let i = 0; i < v.length; i++) {
    if (v[i] === '\\' && i + 1 < v.length) {
      cur += v[i]! + v[i + 1]!;
      i++;
    } else if (v[i] === ';') {
      out.push(unescapeVCard(cur));
      cur = '';
    } else cur += v[i];
  }
  out.push(unescapeVCard(cur));
  return out;
}

export interface ImportedVCardContact {
  kind: 'person' | 'organization';
  displayName: string;
  firstName: string;
  lastName: string;
  companyName: string;
  salutation: string;
  jobTitle: string;
  department: string;
  role: string;
  birthday: string | null;
  /** „Kurzinfo“ des Ansprechpartners, nur aus Dateien von CMX One */
  info: string;
  channels: Array<Pick<CommunicationChannel, 'type' | 'value' | 'label'>>;
  addresses: Array<Pick<Address, 'kind' | 'street' | 'houseNumber' | 'addition' | 'poBox' | 'postalCode' | 'city' | 'region' | 'countryCode'>>;
  categories: string[];
  website: string;
  photo: { mime: string; base64: string } | null;
  uid: string;
}

const LABEL_FROM_TYPE = (types: string[] = []) => (types.includes('work') ? 'Geschäftlich' : types.includes('home') ? 'Privat' : 'Sonstige');
const SERVICE_FROM_SCHEME: Record<string, string> = { 'whatsapp:': 'WhatsApp', 'sgnl:': 'Signal', 'signal:': 'Signal', 'tg:': 'Telegram', 'matrix:': 'Matrix', 'skype:': 'Skype' };

/** Eine geparste Karte in neutrale Kontaktdaten übersetzen. */
export function vcardToContact(props: VCardProperty[]): ImportedVCardContact {
  const get = (n: string) => props.find((p) => p.name === n);
  const all = (n: string) => props.filter((p) => p.name === n);
  const [last = '', first = '', , prefix = ''] = get('N') ? splitComponents(get('N')!.value) : [];
  const org = get('ORG') ? splitComponents(get('ORG')!.value) : [];
  const kindVal = (get('KIND')?.value ?? get('X-ABSHOWAS')?.value ?? '').toLowerCase();
  const isOrg = kindVal === 'org' || kindVal === 'company' || (!first && !last && !!org[0]);
  const fn = unescapeVCard(get('FN')?.value ?? '');
  const channels: ImportedVCardContact['channels'] = [];
  for (const p of all('EMAIL')) channels.push({ type: 'email', value: unescapeVCard(p.value), label: LABEL_FROM_TYPE(p.params.TYPE) });
  for (const p of all('TEL')) {
    const t = p.params.TYPE ?? [];
    const type: ChannelType = t.includes('cell') ? 'mobile' : t.includes('fax') ? 'fax' : 'phone';
    channels.push({ type, value: p.value.replace(/^tel:/i, ''), label: LABEL_FROM_TYPE(t) });
  }
  for (const p of all('URL')) channels.push({ type: 'website', value: unescapeVCard(p.value), label: LABEL_FROM_TYPE(p.params.TYPE) });
  for (const p of all('IMPP')) {
    const scheme = (p.value.match(/^[a-z][a-z0-9+.-]*:/i)?.[0] ?? '').toLowerCase();
    const service = p.params['X-SERVICE-TYPE']?.[0] ?? SERVICE_FROM_SCHEME[scheme] ?? '';
    channels.push({ type: 'messenger', value: SERVICE_FROM_SCHEME[scheme] ? p.value.slice(scheme.length) : p.value, label: service ? service.charAt(0).toUpperCase() + service.slice(1) : '' });
  }
  for (const p of all('X-SOCIALPROFILE')) {
    const t = p.params.TYPE?.[0] ?? '';
    const known: Record<string, string> = { linkedin: 'LinkedIn', x: 'X', twitter: 'X', facebook: 'Facebook', instagram: 'Instagram', mastodon: 'Mastodon' };
    channels.push({ type: 'social', value: unescapeVCard(p.value), label: known[t] ?? t });
  }
  const addresses: ImportedVCardContact['addresses'] = all('ADR').map((p) => {
    const [poBox = '', addition = '', streetLine = '', city = '', region = '', postalCode = '', country = ''] = splitComponents(p.value);
    const m = streetLine.match(/^(.*?)\s+(\d+\s?[a-zA-Z]?)$/);
    const t = p.params.TYPE ?? [];
    return {
      kind: t.includes('home') ? 'private' : 'business',
      street: m ? m[1]! : streetLine,
      houseNumber: m ? m[2]! : '',
      addition,
      poBox,
      postalCode,
      city,
      region,
      countryCode: /^[A-Za-z]{2}$/.test(country) ? country.toUpperCase() : COUNTRY_NAMES[country.toLowerCase()] ?? '',
    };
  });
  const bday = get('BDAY')?.value.replace(/^--/, '') ?? '';
  const b = bday.match(/^(\d{4})-?(\d{2})-?(\d{2})/);
  const photoProp = get('PHOTO');
  let photo: ImportedVCardContact['photo'] = null;
  if (photoProp) {
    const data = photoProp.value.match(/^data:(image\/[a-z+.-]+);base64,(.+)$/i);
    if (data) photo = { mime: data[1]!.toLowerCase(), base64: data[2]! };
    else if ((photoProp.params.ENCODING ?? []).some((e) => e === 'b' || e === 'base64')) {
      const t = (photoProp.params.TYPE?.[0] ?? 'jpeg').toLowerCase();
      photo = { mime: `image/${t === 'jpg' ? 'jpeg' : t}`, base64: photoProp.value };
    }
  }
  return {
    kind: isOrg ? 'organization' : 'person',
    displayName: fn || [first, last].filter(Boolean).join(' ') || org[0] || '',
    firstName: first,
    lastName: last,
    companyName: isOrg ? org[0] ?? fn : '',
    salutation: prefix,
    jobTitle: unescapeVCard(get('TITLE')?.value ?? ''),
    department: isOrg ? org[1] ?? '' : org[1] ?? '',
    role: unescapeVCard(get('ROLE')?.value ?? ''),
    birthday: b ? `${b[1]}-${b[2]}-${b[3]}` : null,
    info: unescapeVCard(get('X-CMX-INFO')?.value ?? ''),
    channels: channels.filter((c) => c.value.trim()),
    addresses,
    categories: get('CATEGORIES') ? get('CATEGORIES')!.value.split(/(?<!\\),/).map(unescapeVCard).map((x) => x.trim()).filter(Boolean) : [],
    website: '',
    photo,
    uid: (get('UID')?.value ?? '').replace(/^urn:uuid:/i, ''),
  };
}

const COUNTRY_NAMES: Record<string, string> = {
  schweiz: 'CH', switzerland: 'CH', suisse: 'CH', svizzera: 'CH', deutschland: 'DE', germany: 'DE', österreich: 'AT', austria: 'AT',
  liechtenstein: 'LI', frankreich: 'FR', france: 'FR', italien: 'IT', italy: 'IT', italia: 'IT', estland: 'EE', estonia: 'EE',
};
