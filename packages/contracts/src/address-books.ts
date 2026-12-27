/**
 * 1.12 Adressbücher (Global/Team/Privat) und Abgleich mit Stalwart (CardDAV, vCard 4).
 * Reine Regeln ohne Abhängigkeiten – gemeinsam für Server, Mock und Oberfläche.
 */
import type { FieldError, Id, IsoDateTime, PendingLookup } from './common';
import type { Address, ChannelType, CommunicationChannel, ContactInput, ContactPerson, LookupValue } from './domain';
import { normalizeLookupLabel } from './domain';
import { parseVCards, vcardToContact, type ImportedVCardContact } from './vcard';

export type AddressBookKind = 'global' | 'team' | 'private';
export const ADDRESS_BOOK_KINDS: AddressBookKind[] = ['global', 'team', 'private'];
export const ADDRESS_BOOK_KIND_TEXT: Record<AddressBookKind, string> = { global: 'Global', team: 'Team', private: 'Privat' };
export const ADDRESS_BOOK_KIND_HINT: Record<AddressBookKind, string> = {
  global: 'Für alle mit Kontaktrecht sichtbar.',
  team: 'Nur für die Mitglieder der gewählten Gruppe (und die Administration).',
  private: 'Nur für dich sichtbar – auch die Administration sieht diese Kontakte nicht.',
};
/** Bestehende und neue Kontakte ohne Auswahl landen im Firmenadressbuch (Migration 0041). */
export const DEFAULT_ADDRESS_BOOK_ID = '00000000-0000-4000-8000-0000000ab001';
export const ADDRESS_BOOK_NAME_MAX = 80;

export type SyncRunState = 'never' | 'running' | 'ok' | 'error';
export const SYNC_RUN_TEXT: Record<SyncRunState, string> = { never: 'Noch nicht abgeglichen', running: 'Abgleich läuft', ok: 'Abgeglichen', error: 'Fehler' };

export interface AddressBookSync {
  enabled: boolean;
  /** CardDAV-Adresse des Stalwart-Adressbuchs (Sammlung), z. B. https://mail.example.ch/dav/card/name/default/ */
  url: string;
  username: string;
  hasPassword: boolean;
  state: SyncRunState;
  lastRunAt: IsoDateTime | null;
  lastSuccessAt: IsoDateTime | null;
  error: string | null;
  /** Kontakte mit offenem Konflikt (Entscheid nötig) */
  conflicts: number;
  /** Kontakte, die beim letzten Lauf nicht übertragen werden konnten (z. B. ungültige Daten) */
  failed: number;
  last: SyncRunResult | null;
}

export interface AddressBook {
  id: Id;
  name: string;
  kind: AddressBookKind;
  /** Team: organisatorische Gruppe (Nachschlagetabelle „Projektgruppen“) */
  groupId: Id | null;
  /** Privat: Eigentümer */
  ownerUserId: Id | null;
  isDefault: boolean;
  contactCount: number;
  /** Buch umbenennen/löschen und Abgleich einrichten (Administration für Global/Team, Eigentümer für Privat) */
  canManage: boolean;
  sync: AddressBookSync | null;
  version: number;
}

export interface AddressBookInput {
  name: string;
  kind: AddressBookKind;
  groupId: Id | null;
}

export interface AddressBookSyncInput {
  enabled: boolean;
  url: string;
  username: string;
  /** undefined = unverändert, '' = entfernen */
  password?: string;
}

export interface SyncRunResult {
  at: IsoDateTime;
  pulled: number;
  pushed: number;
  deleted: number;
  conflicts: number;
  failed: number;
  message: string;
}

export type ContactSyncState = 'synced' | 'pending' | 'conflict' | 'failed';
export const CONTACT_SYNC_TEXT: Record<ContactSyncState, string> = { synced: 'Abgeglichen', pending: 'Wird übertragen', conflict: 'Konflikt', failed: 'Nicht übertragen' };
export type SyncConflictKind = 'changed' | 'remote_deleted' | 'local_deleted';

/** Lesbare Kurzfassung einer Karte (Konfliktvergleich im Kontakt). */
export interface SyncCardSummary {
  name: string;
  organization: string;
  emails: string[];
  phones: string[];
  addresses: string[];
}

export interface ContactSyncInfo {
  bookName: string;
  state: ContactSyncState;
  conflict: { kind: SyncConflictKind; local: SyncCardSummary | null; remote: SyncCardSummary | null; detectedAt: IsoDateTime } | null;
  error: string | null;
  syncedAt: IsoDateTime | null;
}
export type SyncResolution = 'local' | 'remote';
export const SYNC_RESOLUTION_TEXT: Record<SyncConflictKind, Record<SyncResolution, string>> = {
  changed: { local: 'CMX-Stand behalten', remote: 'Stalwart-Stand übernehmen' },
  remote_deleted: { local: 'In Stalwart wiederherstellen', remote: 'Löschung übernehmen' },
  local_deleted: { local: 'Auch in Stalwart löschen', remote: 'Stalwart-Stand wiederherstellen' },
};
export const SYNC_CONFLICT_TEXT: Record<SyncConflictKind, string> = {
  changed: 'Dieser Kontakt wurde in CMX und in Stalwart unterschiedlich geändert.',
  remote_deleted: 'Dieser Kontakt wurde in Stalwart gelöscht, in CMX aber inzwischen geändert.',
  local_deleted: 'Dieser Kontakt wurde in CMX gelöscht, in Stalwart aber inzwischen geändert.',
};

/* ------------------------------------------------------------------------------------------ Prüfungen */

export function addressBookIssues(b: AddressBookInput): FieldError[] {
  const errs: FieldError[] = [];
  const name = (b.name ?? '').trim();
  if (!name) errs.push({ field: 'name', message: 'Name ist erforderlich.' });
  else if (name.length > ADDRESS_BOOK_NAME_MAX) errs.push({ field: 'name', message: `Höchstens ${ADDRESS_BOOK_NAME_MAX} Zeichen.` });
  if (!ADDRESS_BOOK_KINDS.includes(b.kind)) errs.push({ field: 'kind', message: 'Art Global, Team oder Privat wählen.' });
  if (b.kind === 'team' && !b.groupId) errs.push({ field: 'groupId', message: 'Für ein Team-Adressbuch eine Gruppe wählen.' });
  return errs;
}

/** CardDAV-Adresse: nur https (http nur in isolierten Tests), ohne Zugangsdaten in der Adresse, Sammlung endet mit / */
export function davUrlIssues(url: string, allowHttp = false, label = 'CardDAV-Adresse'): FieldError[] {
  const v = (url ?? '').trim();
  if (!v) return [{ field: 'url', message: `${label} ist erforderlich.` }];
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return [{ field: 'url', message: 'Keine gültige Adresse.' }];
  }
  if (u.protocol !== 'https:' && !(allowHttp && u.protocol === 'http:')) return [{ field: 'url', message: 'Nur verschlüsselte Verbindungen (https://) sind erlaubt.' }];
  if (u.username || u.password) return [{ field: 'url', message: 'Zugangsdaten nicht in die Adresse schreiben, sondern in Benutzername und Passwort.' }];
  if (u.search || u.hash) return [{ field: 'url', message: 'Adresse ohne ? und # angeben.' }];
  if (v.length > 500) return [{ field: 'url', message: 'Adresse ist zu lang.' }];
  return [];
}

export function syncInputIssues(s: AddressBookSyncInput, hasPassword: boolean, allowHttp = false, label?: string): FieldError[] {
  const errs: FieldError[] = [];
  if (!s.enabled && !s.url.trim()) return errs;
  errs.push(...davUrlIssues(s.url, allowHttp, label));
  if (!s.username.trim()) errs.push({ field: 'username', message: 'Benutzername ist erforderlich.' });
  else if (s.username.length > 200) errs.push({ field: 'username', message: 'Benutzername ist zu lang.' });
  const pw = s.password === undefined ? hasPassword : s.password !== '';
  if (s.enabled && !pw) errs.push({ field: 'password', message: 'Passwort (App-Passwort) ist erforderlich.' });
  if ((s.password ?? '').length > 500) errs.push({ field: 'password', message: 'Passwort ist zu lang.' });
  return errs;
}

/** Sammlungsadresse normalisieren (endet mit /). */
export const davCollectionUrl = (url: string) => {
  const v = url.trim();
  return v.endsWith('/') ? v : `${v}/`;
};

/* ------------------------------------------------------------------------------------------ Fingerabdruck */

const lc = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('de-CH');
const phone = (s: string) => s.replace(/[\s()./-]/g, '').toLowerCase();
const chanValue = (type: ChannelType, v: string) => (type === 'phone' || type === 'mobile' || type === 'fax' ? phone(v) : lc(v));

/**
 * Inhaltlicher Vergleich zweier Karten über die gemeinsam abgeglichenen Standardfelder (unabhängig von Reihenfolge,
 * Zeilenfaltung, Gross-/Kleinschreibung der Parameter, REV, PRODID und fremden Zusatzeigenschaften).
 */
export function syncCanonical(c: ImportedVCardContact): string {
  return JSON.stringify([
    c.kind,
    lc(c.displayName),
    lc(c.firstName),
    lc(c.lastName),
    lc(c.companyName),
    lc(c.salutation),
    lc(c.jobTitle),
    lc(c.department),
    lc(c.role),
    c.birthday ?? '',
    c.channels.map((x) => [x.type, chanValue(x.type, x.value), lc(x.label ?? '')].join('|')).sort(),
    c.addresses.map((a) => [a.kind, a.street, a.houseNumber, a.addition, a.poBox, a.postalCode, a.city, a.region, a.countryCode].map(lc).join('|')).sort(),
    c.categories.map(lc).sort(),
  ]);
}

/** Genau eine Karte lesen; sonst null (ungültig). */
export function parseSingleCard(vcard: string): ImportedVCardContact | null {
  const cards = parseVCards(vcard);
  return cards.length === 1 ? vcardToContact(cards[0]!) : null;
}

export function cardSummary(c: ImportedVCardContact): SyncCardSummary {
  return {
    name: (c.kind === 'person' ? [c.firstName, c.lastName].filter(Boolean).join(' ') : c.companyName) || c.displayName,
    organization: c.kind === 'person' ? c.department : '',
    emails: c.channels.filter((x) => x.type === 'email').map((x) => x.value),
    phones: c.channels.filter((x) => x.type === 'phone' || x.type === 'mobile').map((x) => x.value),
    addresses: c.addresses.map((a) => [[a.street, a.houseNumber].filter(Boolean).join(' '), [a.postalCode, a.city].filter(Boolean).join(' '), a.countryCode].filter(Boolean).join(', ')),
  };
}

/* ------------------------------------------------------------------------------------------ Fremde Eigenschaften */

/** Diese Eigenschaften schreibt CMX; alle anderen (PHOTO, KEY, NOTE, NICKNAME, X-…) bleiben in Stalwart erhalten. */
const MANAGED = new Set(['BEGIN', 'END', 'VERSION', 'UID', 'KIND', 'FN', 'N', 'ORG', 'TITLE', 'ROLE', 'BDAY', 'ANNIVERSARY', 'EMAIL', 'TEL', 'URL', 'IMPP', 'X-SOCIALPROFILE', 'ADR', 'CATEGORIES', 'REV', 'PRODID', 'X-ABSHOWAS']);

/** Eigenschaftsname einer (entfalteten) Zeile ohne Gruppenpräfix. */
const propName = (line: string) => {
  const m = line.match(/^([A-Za-z0-9-]+\.)?([A-Za-z0-9-]+)[;:]/);
  return m ? m[2]!.toUpperCase() : '';
};

/**
 * Eigene Karte schreiben, ohne fremde Inhalte zu verlieren: nicht von CMX verwaltete Zeilen der bestehenden
 * entfernten Karte werden unverändert (gefaltet) übernommen. Gruppierte Zeilen (item1.…) bleiben samt Gruppe erhalten,
 * wenn ihre Eigenschaft nicht verwaltet ist; zugehörige X-ABLABEL nur, wenn ihre Gruppe noch existiert.
 */
export function mergeForeignProperties(own: string, remote: string | null): string {
  if (!remote) return own;
  const unfolded = remote.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n').filter((l) => l.trim());
  const keep = unfolded.filter((l) => {
    const n = propName(l);
    return n && !MANAGED.has(n) && n !== 'X-ABLABEL';
  });
  const groups = new Set(keep.map((l) => l.match(/^([A-Za-z0-9-]+)\./)?.[1]?.toLowerCase()).filter(Boolean));
  for (const l of unfolded) if (propName(l) === 'X-ABLABEL' && groups.has(l.match(/^([A-Za-z0-9-]+)\./)?.[1]?.toLowerCase())) keep.push(l);
  if (!keep.length) return own;
  const fold = (line: string) => {
    const out: string[] = [];
    let rest = line;
    while (new TextEncoder().encode(rest).length > 75) {
      let cut = Math.min(rest.length, out.length ? 74 : 75);
      while (new TextEncoder().encode(rest.slice(0, cut)).length > (out.length ? 74 : 75)) cut--;
      out.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    out.push(rest);
    return out.map((l, i) => (i ? ` ${l}` : l)).join('\r\n');
  };
  return own.replace(/END:VCARD\r\n$/, `${keep.map(fold).join('\r\n')}\r\nEND:VCARD\r\n`);
}

/* ------------------------------------------------------------------------------------------ Übernahme */

/** Leerer Kontakt (Editor „neu“, Import, neue Karte aus Stalwart). R14: Verantwortlich = anlegender Benutzer. */
export function emptyContactInput(userId: Id | null, kind: ContactInput['kind'] = 'person', addressBookId: Id = DEFAULT_ADDRESS_BOOK_ID): ContactInput {
  return {
    kind,
    displayName: '',
    firstName: '',
    lastName: '',
    companyName: '',
    legalFormId: null,
    website: '',
    foundedOn: null,
    customerSince: null,
    customerNumber: '',
    hrId: '',
    status: 'active',
    isMe: false,
    isOwnCompany: false,
    vatNumber: '',
    logoFileId: null,
    photoFileId: null,
    organizationId: null,
    channels: [],
    persons: [],
    addresses: [],
    relations: [],
    categoryIds: [],
    levelId: null,
    projectIds: [],
    activities: [],
    notes: [],
    fileIds: [],
    customFields: [],
    responsibleUserId: userId,
    addressBookId,
  };
}

/** Ursprüngliche UID einer Karte (unverändert zurückschreiben). */
export function cardUid(vcard: string): string {
  const m = vcard.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').match(/^UID(?:;[^:\n]*)?:(.*)$/im);
  return (m?.[1] ?? '').trim();
}

export interface ApplyContext {
  lookups: Pick<LookupValue, 'id' | 'type' | 'normalized'>[];
  defaultCountry: string;
  newId: () => string;
}

/**
 * Stalwart-Stand auf einen bestehenden Kontakt anwenden: nur gemeinsame Standardfelder werden ersetzt.
 * Unveränderte Kanäle und Adressen behalten ihre ID (Verweise, Kartenpunkt, Rechnungsadresse, Kurzinfo),
 * CMX-eigene Felder (Kundennummer, Tätigkeiten, Notizen, Zusatzfelder, Kanäle „Sonstige“ …) bleiben erhalten.
 */
export function applyRemoteCard(existing: ContactInput, imp: ImportedVCardContact, ctx: ApplyContext): { data: ContactInput; pending: PendingLookup[] } {
  const pending: PendingLookup[] = [];
  const resolve = (type: 'contact.salutation' | 'contact.category', label: string): string | null => {
    const l = label.trim();
    if (!l) return null;
    const n = normalizeLookupLabel(l);
    const hit = ctx.lookups.find((x) => x.type === type && x.normalized === n);
    if (hit) return hit.id;
    const p = pending.find((x) => x.type === type && normalizeLookupLabel(x.label) === n);
    if (p) return p.tempId;
    const tempId = `tmp:${ctx.newId()}`;
    pending.push({ tempId, type, label: l });
    return tempId;
  };
  const data: ContactInput = structuredClone(existing);
  const isOrg = data.kind === 'organization';
  data.displayName = imp.displayName;
  if (isOrg) data.companyName = imp.companyName || imp.displayName;
  else {
    data.firstName = imp.firstName;
    data.lastName = imp.lastName;
  }

  // Kanäle: Übereinstimmung per Typ und Wert behält den bestehenden Kanal; neue kommen zur Standardperson
  const remote = imp.channels.map((c) => ({ ...c, used: false }));
  const take = (type: ChannelType, value: string) => {
    const hit = remote.find((r) => !r.used && r.type === type && chanValue(type, r.value) === chanValue(type, value));
    if (hit) hit.used = true;
    return !!hit;
  };
  if (data.website && !take('website', data.website)) data.website = '';
  // G11: Organisationen behalten ihre allgemeinen Kontaktdaten; neue Kanäle einer Organisation kommen dorthin
  const orgChannels: CommunicationChannel[] = isOrg ? (data.channels ?? []).filter((ch) => ch.type === 'other' || take(ch.type, ch.value)) : [];
  const persons: ContactPerson[] = data.persons.map((p) => ({ ...p, channels: p.channels.filter((ch) => ch.type === 'other' || take(ch.type, ch.value)) }));
  let main = persons.find((p) => p.isDefault) ?? persons[0];
  const personData = !!(imp.firstName || imp.lastName || imp.salutation || imp.jobTitle || imp.department || imp.role || imp.birthday);
  if (!main && (!isOrg || personData)) {
    main = { id: ctx.newId(), isDefault: true, salutationId: null, firstName: '', lastName: '', jobTitle: '', department: '', role: '', greeting: '', birthday: null, label: '', channels: [] };
    persons.push(main);
  }
  for (const r of remote.filter((x) => !x.used)) {
    const target = isOrg ? orgChannels : main!.channels;
    const hasDefault = isOrg ? orgChannels.some((c) => c.type === r.type && c.isDefault) : persons.some((p) => p.channels.some((c) => c.type === r.type && c.isDefault));
    target.push({ id: ctx.newId(), type: r.type, value: r.value.trim(), label: r.label ?? '', isDefault: !hasDefault } satisfies CommunicationChannel);
  }
  if (main) {
    main.firstName = imp.firstName;
    main.lastName = imp.lastName;
    main.salutationId = imp.salutation ? resolve('contact.salutation', imp.salutation) : null;
    main.jobTitle = imp.jobTitle;
    main.department = imp.department;
    main.role = imp.role;
    main.birthday = imp.birthday;
  }
  data.channels = orgChannels;
  data.persons = persons;

  // Adressen: gleiche Adresse behält Art, Kurzinfo und Kartenpunkt
  const key = (a: Pick<Address, 'street' | 'houseNumber' | 'addition' | 'poBox' | 'postalCode' | 'city' | 'countryCode'>, fallback: string) =>
    [a.street, a.houseNumber, a.addition, a.poBox, a.postalCode, a.city, a.countryCode || fallback].map(lc).join('|');
  const left = [...data.addresses];
  const addresses: Address[] = imp.addresses.map((r) => {
    const i = left.findIndex((a) => key(a, ctx.defaultCountry) === key(r, ctx.defaultCountry));
    if (i >= 0) return { ...left.splice(i, 1)[0]!, region: r.region };
    return { id: ctx.newId(), kind: r.kind, isDelivery: false, street: r.street, houseNumber: r.houseNumber, addition: r.addition, poBox: r.poBox, postalCode: r.postalCode, city: r.city, countryCode: r.countryCode || ctx.defaultCountry, region: r.region, label: '', latitude: null, longitude: null };
  });
  // Die Reihenfolge zählt (Regel 141): bekannte Adressen bleiben, wie sie in CMX stehen, neue kommen dahinter
  const rank = new Map(data.addresses.map((a, i) => [a.id, i]));
  data.addresses = addresses.sort((a, b) => (rank.get(a.id) ?? rank.size) - (rank.get(b.id) ?? rank.size));

  data.categoryIds = [...new Set(imp.categories.map((c) => resolve('contact.category', c)).filter((x): x is string => !!x))];
  return { data, pending };
}
