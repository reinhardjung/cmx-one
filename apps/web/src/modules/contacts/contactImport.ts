import {
  normalizeLookupLabel,
  vcardToContact,
  parseVCards,
  type Address,
  type ChannelType,
  type CommunicationChannel,
  type ContactInput,
  type ContactPerson,
  type ImportedVCardContact,
  type LookupType,
  type LookupValue,
  type PendingLookup,
} from '@cmx/contracts';
import { newId } from '@cmx/core';
import { emptyContact } from './contactModel';

/**
 * Kontaktimport wie CMX One (Altversion „ContactImport“): CSV mit Feldzuordnung und Trennzeichen, vCard mit Bildern.
 * Reine Umwandlung in ContactInput + vorgemerkte Nachschlagewerte; gespeichert wird über die normale API.
 */
export type CsvTarget =
  | 'skip'
  | 'displayName'
  | 'firstName'
  | 'lastName'
  | 'companyName'
  | 'salutation'
  | 'jobTitle'
  | 'department'
  | 'email'
  | 'emailPrivate'
  | 'phone'
  | 'mobile'
  | 'fax'
  | 'website'
  | 'street'
  | 'houseNumber'
  | 'postalCode'
  | 'city'
  | 'region'
  | 'country'
  | 'categories'
  | 'customerNumber'
  | 'vatNumber'
  | 'birthday'
  | 'info';

export const CSV_TARGETS: { value: CsvTarget; label: string; aliases: string[] }[] = [
  { value: 'skip', label: 'Nicht importieren', aliases: [] },
  { value: 'displayName', label: 'Anzeigename', aliases: ['anzeigename', 'name', 'display name', 'full name', 'vollständiger name', 'fn'] },
  { value: 'firstName', label: 'Vorname', aliases: ['vorname', 'first name', 'given name', 'firstname'] },
  { value: 'lastName', label: 'Nachname', aliases: ['nachname', 'last name', 'family name', 'surname', 'lastname', 'name (nachname)'] },
  { value: 'companyName', label: 'Firma / Organisation', aliases: ['firma', 'organisation', 'organization', 'company', 'unternehmen', 'organization 1 - name'] },
  { value: 'salutation', label: 'Anrede', aliases: ['anrede', 'salutation', 'title', 'prefix', 'name prefix'] },
  { value: 'jobTitle', label: 'Berufsbezeichnung', aliases: ['berufsbezeichnung', 'position', 'job title', 'organization 1 - title', 'funktion'] },
  { value: 'department', label: 'Abteilung', aliases: ['abteilung', 'department', 'organization 1 - department'] },
  { value: 'email', label: 'E-Mail (geschäftlich)', aliases: ['e-mail', 'email', 'e-mail-adresse', 'e-mail 1 - value', 'email address', 'e-mail geschäftlich', 'business email'] },
  { value: 'emailPrivate', label: 'E-Mail (privat)', aliases: ['e-mail privat', 'private email', 'home email', 'e-mail 2 - value'] },
  { value: 'phone', label: 'Telefon', aliases: ['telefon', 'phone', 'tel', 'telefon geschäftlich', 'business phone', 'phone 1 - value'] },
  { value: 'mobile', label: 'Mobil', aliases: ['mobil', 'mobile', 'handy', 'natel', 'mobile phone', 'phone 2 - value'] },
  { value: 'fax', label: 'Fax', aliases: ['fax', 'telefax', 'business fax'] },
  { value: 'website', label: 'Webseite', aliases: ['webseite', 'website', 'web', 'url', 'homepage', 'website 1 - value'] },
  { value: 'street', label: 'Strasse', aliases: ['strasse', 'straße', 'street', 'adresse', 'address 1 - street'] },
  { value: 'houseNumber', label: 'Hausnummer', aliases: ['hausnummer', 'nr', 'nr.', 'house number'] },
  { value: 'postalCode', label: 'PLZ', aliases: ['plz', 'postleitzahl', 'zip', 'postal code', 'address 1 - postal code'] },
  { value: 'city', label: 'Ort', aliases: ['ort', 'stadt', 'city', 'address 1 - city'] },
  { value: 'region', label: 'Region / Kanton', aliases: ['region', 'kanton', 'bundesland', 'state', 'address 1 - region'] },
  { value: 'country', label: 'Land', aliases: ['land', 'country', 'staat', 'address 1 - country'] },
  { value: 'categories', label: 'Kategorien', aliases: ['kategorien', 'kategorie', 'categories', 'category', 'gruppen', 'labels'] },
  { value: 'customerNumber', label: 'KundenNr.', aliases: ['kundennr', 'kundennr.', 'kundennummer', 'customer number'] },
  { value: 'vatNumber', label: 'MWST-Nr.', aliases: ['mwst-nr', 'mwst-nr.', 'uid', 'vat', 'vat number', 'ust-id'] },
  { value: 'birthday', label: 'Geburtsdatum', aliases: ['geburtsdatum', 'geburtstag', 'birthday', 'birth date'] },
  { value: 'info', label: 'Kurzinfo', aliases: ['kurzinfo'] },
];

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
/** Spaltenköpfe automatisch zuordnen (Altversion: Vorschlag, anpassbar). Jedes Ziel höchstens einmal. */
export function autoMap(headers: string[]): CsvTarget[] {
  const used = new Set<CsvTarget>();
  return headers.map((h) => {
    const n = norm(h);
    const hit = CSV_TARGETS.find((t) => t.value !== 'skip' && !used.has(t.value) && (t.aliases.includes(n) || norm(t.label) === n));
    if (!hit) return 'skip';
    used.add(hit.value);
    return hit.value;
  });
}

/** Datum TT.MM.JJJJ, JJJJ-MM-TT oder TT/MM/JJJJ → ISO; sonst null. */
export function parseDate(v: string): string | null {
  const s = v.trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2]!.padStart(2, '0')}-${m[3]!.padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
  if (m) return `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  return null;
}

const COUNTRY: Record<string, string> = {
  schweiz: 'CH', switzerland: 'CH', suisse: 'CH', svizzera: 'CH', ch: 'CH', deutschland: 'DE', germany: 'DE', de: 'DE', österreich: 'AT', austria: 'AT', at: 'AT',
  liechtenstein: 'LI', li: 'LI', frankreich: 'FR', france: 'FR', fr: 'FR', italien: 'IT', italy: 'IT', italia: 'IT', it: 'IT', estland: 'EE', estonia: 'EE', ee: 'EE',
};
export const countryCode = (v: string, fallback: string) => {
  const s = v.trim();
  if (!s) return fallback;
  return /^[A-Za-z]{2}$/.test(s) ? s.toUpperCase() : COUNTRY[s.toLowerCase()] ?? fallback;
};

/** Nachschlagewert per Bezeichnung finden oder vormerken (atomar mit dem Kontakt angelegt). */
export function lookupResolver(lookups: LookupValue[]) {
  const pending: PendingLookup[] = [];
  const resolve = (type: LookupType, label: string): string | null => {
    const l = label.trim();
    if (!l) return null;
    const n = normalizeLookupLabel(l);
    const hit = lookups.find((x) => x.type === type && x.normalized === n);
    if (hit) return hit.id;
    const p = pending.find((x) => x.type === type && normalizeLookupLabel(x.label) === n);
    if (p) return p.tempId;
    const tempId = `tmp:${newId()}`;
    pending.push({ tempId, type, label: l });
    return tempId;
  };
  return { resolve, pending };
}

export interface ImportDraft {
  input: ContactInput;
  pending: PendingLookup[];
  photo: { mime: string; base64: string } | null;
  /** Für Vorschau und Dublettenhinweis */
  name: string;
  email: string;
}

const person = (patch: Partial<ContactPerson>): ContactPerson => ({
  id: newId(),
  isDefault: true,
  salutationId: null,
  firstName: '',
  lastName: '',
  jobTitle: '',
  department: '',
  role: '',
  greeting: '',
  birthday: null,
  label: '',
  channels: [],
  ...patch,
});
const address = (patch: Partial<Address>, country: string): Address => ({
  id: newId(),
  kind: 'business',
  isDelivery: false,
  street: '',
  houseNumber: '',
  addition: '',
  poBox: '',
  postalCode: '',
  city: '',
  countryCode: country,
  region: '',
  label: '',
  latitude: null,
  longitude: null,
  ...patch,
});
const channel = (type: ChannelType, value: string, label: string, isDefault: boolean): CommunicationChannel => ({ id: newId(), type, value: value.trim(), label, isDefault });

/** Eine CSV-Zeile mit Zuordnung in einen Kontakt umwandeln; null, wenn kein Name ableitbar ist. */
export function csvRowToDraft(row: string[], map: CsvTarget[], ctx: { userId: string; lookups: LookupValue[]; defaultCountry: string }): ImportDraft | null {
  const v: Partial<Record<CsvTarget, string>> = {};
  map.forEach((t, i) => {
    if (t !== 'skip' && row[i] !== undefined && row[i]!.trim()) v[t] = row[i]!.trim();
  });
  const first = v.firstName ?? '';
  const last = v.lastName ?? '';
  const company = v.companyName ?? '';
  const isOrg = !first && !last && !!company;
  const name = v.displayName ?? (isOrg ? company : [first, last].filter(Boolean).join(' ')) ?? '';
  if (!name.trim()) return null;
  const { resolve, pending } = lookupResolver(ctx.lookups);
  const input = emptyContact(ctx.userId, isOrg ? 'organization' : 'person');
  input.displayName = name;
  input.firstName = isOrg ? '' : first;
  input.lastName = isOrg ? '' : last;
  input.companyName = isOrg ? company : '';
  input.customerNumber = v.customerNumber ?? '';
  input.vatNumber = isOrg ? v.vatNumber ?? '' : '';
  const channels: CommunicationChannel[] = [];
  if (v.email) channels.push(channel('email', v.email, 'Geschäftlich', true));
  if (v.emailPrivate) channels.push(channel('email', v.emailPrivate, 'Privat', !v.email));
  if (v.phone) channels.push(channel('phone', v.phone, 'Geschäftlich', true));
  if (v.mobile) channels.push(channel('mobile', v.mobile, 'Geschäftlich', true));
  if (v.fax) channels.push(channel('fax', v.fax, 'Geschäftlich', true));
  if (v.website) channels.push(channel('website', v.website, 'Geschäftlich', true));
  const salutationId = v.salutation ? resolve('contact.salutation', v.salutation) : null;
  // G11: bei Organisationen sind E-Mail/Telefon/Website allgemeine Kontaktdaten der Organisation
  if (isOrg) input.channels = channels;
  if ((!isOrg && channels.length) || first || last || v.jobTitle || v.department || salutationId || v.birthday || v.info) {
    input.persons = [
      person({
        firstName: first,
        lastName: last,
        salutationId,
        jobTitle: v.jobTitle ?? '',
        department: v.department ?? '',
        birthday: v.birthday ? parseDate(v.birthday) : null,
        label: v.info ?? '',
        channels: isOrg ? [] : channels,
      }),
    ];
  }
  if (v.street || v.city || v.postalCode) {
    let street = v.street ?? '';
    let houseNumber = v.houseNumber ?? '';
    if (!houseNumber) {
      const m = street.match(/^(.*?)\s+(\d+\s?[a-zA-Z]?)$/);
      if (m) [street, houseNumber] = [m[1]!, m[2]!];
    }
    input.addresses = [address({ street, houseNumber, postalCode: v.postalCode ?? '', city: v.city ?? '', region: v.region ?? '' }, countryCode(v.country ?? '', ctx.defaultCountry))];
  }
  if (v.categories) input.categoryIds = v.categories.split(/[,;|]/).map((c) => resolve('contact.category', c)).filter((x): x is string => !!x);
  return { input, pending, photo: null, name, email: v.email ?? v.emailPrivate ?? '' };
}

/** vCard-Datei → Entwürfe (Bilder werden beim Import hochgeladen). */
export function vcardToDrafts(text: string, ctx: { userId: string; lookups: LookupValue[]; defaultCountry: string }): ImportDraft[] {
  return parseVCards(text)
    .map(vcardToContact)
    .filter((c) => c.displayName.trim())
    .map((c) => importedToDraft(c, ctx));
}

function importedToDraft(c: ImportedVCardContact, ctx: { userId: string; lookups: LookupValue[]; defaultCountry: string }): ImportDraft {
  const { resolve, pending } = lookupResolver(ctx.lookups);
  const input = emptyContact(ctx.userId, c.kind);
  input.displayName = c.displayName;
  input.firstName = c.kind === 'person' ? c.firstName : '';
  input.lastName = c.kind === 'person' ? c.lastName : '';
  input.companyName = c.kind === 'organization' ? c.companyName : '';
  const seen = new Set<ChannelType>();
  const channels = c.channels.map((ch) => {
    const isDefault = !seen.has(ch.type);
    seen.add(ch.type);
    return channel(ch.type, ch.value, ch.label ?? '', isDefault);
  });
  const isOrg = c.kind === 'organization';
  if (isOrg) input.channels = channels; // G11
  const personData = !!(c.firstName || c.lastName || c.salutation || c.jobTitle || c.department || c.role || c.birthday || c.info);
  input.persons =
    !isOrg || personData
      ? [
          person({
            firstName: c.firstName,
            lastName: c.lastName,
            salutationId: c.salutation ? resolve('contact.salutation', c.salutation) : null,
            jobTitle: c.jobTitle,
            department: c.department,
            role: c.role,
            birthday: c.birthday,
            label: c.info,
            channels: isOrg ? [] : channels,
          }),
        ]
      : [];
  input.addresses = c.addresses.map((a) => address({ ...a, countryCode: a.countryCode || ctx.defaultCountry }, ctx.defaultCountry));
  input.categoryIds = c.categories.map((x) => resolve('contact.category', x)).filter((x): x is string => !!x);
  return { input, pending, photo: c.photo, name: c.displayName, email: c.channels.find((x) => x.type === 'email')?.value ?? '' };
}
