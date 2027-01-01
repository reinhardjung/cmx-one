/**
 * Relationale Abbildung aller Ressourcen des Vertrags `CmxApi` inkl. Fachregeln (identisch zum Mock-Adapter).
 */
import { decorateShopDelivery, DELIVERY_LIST_SQL } from './shop/delivery';
import { webscanIssues, webscanTexts } from './webscan/input';
import { loadModuleCountries } from './engine/countries';
import {
  regionTimeZone,
  SEPA_IBAN_COUNTRIES,
  articleLinkIssues,
  BOOKING_MINUTES_MAX,
  normalizeBookingFields, normalizeBookingVariants, bookingFieldIssues,
  partOrderOk,
  cleanLight,
  addressPointIssues,
  allowedOrUnchanged,
  withVariantCost,
  countryName,
  currenciesFor,
  ApiError,
  contactListName,
  normalizeDeliveryFlag,
  normalizePortal,
  HEALTH_TEXT,
  HANDOVER_KIND_TEXT,
  INVENTORY_PART_STATUSES,
  INVENTORY_STICKY_STATUSES,
  PART_STATUS_TEXT,
  SET_STATE_TEXT,
  VARIANT_STATUS_TEXT,
  parsePublicSshKey,
  PRIORITY_TEXT,
  PROJECT_STATUS_TEXT,
  receiptNumberBase,
  uniqueReceiptNumber,
  RECEIPT_ORIGIN_TEXT,
  RECEIPT_STATUS_TEXT,
  RECEIPT_TYPE_TEXT,
  PAYMENT_STATUS_TEXT,
  ORIGINAL_RECEIPT_MIME,
  SNIPPET_SCOPE_TEXT,
  TASK_STATUS_TEXT,
  TICKET_STATUS_TEXT,
  type Article,
  type ArticleInput,
  type ArticleVariant,
  type BankAccount,
  type Credential,
  type CredentialInput,
  type BankAccountInput,
  type Contact,
  type ContactInput,
  type FieldError,
  type FileInput,
  type FileRecord,
  INSTANCE_HOSTED_TEXT,
  type Instance,
  type InstanceInput,
  type InventoryDevice,
  type InventoryDeviceInput,
  type InventoryHandover,
  type InventoryHandoverInput,
  type InventoryItem,
  type InventoryItemInput,
  type PaymentTransaction,
  type PaymentTransactionInput,
  type Project,
  type ProjectInput,
  type Receipt,
  type ReceiptInput,
  type Server,
  type ServerInput,
  type Snippet,
  type SnippetInput,
  type SshPublicKey,
  type SshPublicKeyInput,
  type Task,
  type TaskInput,
  type Ticket,
  type TicketInput,
  qrStandardOptions,
  isValidBic, positionIssues,
  allocationIssues,
  amountIssues,
  derivedPaymentStatus,
  freeInvoiceStatus,
  sanitizeRichText,
  RICH_TEXT_MAX,
  resolveStatus,
  type StatusLookupType,
  type GrantEntity,
  type GrantLevel,
  CONTACT_STATUS,
  DEFAULT_ADDRESS_BOOK_ID,
  cardSummary,
  parseSingleCard,
  type ContactSyncInfo,
  PLAYABLE_VIDEO,
  SSH_USER_RE,
  appointmentIssues,
  eventInWindow,
  eventSummary,
  parseEventIcs,
  zurichLocalOf,
  timeEntryIssues,
  type Appointment,
  type AppointmentInput,
  type TimeEntry,
  mailscanIssues, mailscanSameLogin, type Mailscan, type MailscanInput, WEBSCAN_STATE_TEXT, type Webscan, type WebscanInput, SITESCAN_STATE_TEXT, sitescanAddress, type Sitescan, type SitescanInput, type TimeEntryInput, customerNumberFor, receiptLinks, retypeReceiptNumber, repeatsReceiptNumber, RECEIPT_RENUMBER_STATUS, normalizeArticleBilling, agreementIssues, agreementState, agreementPeriodAmount, AGREEMENT_STATE_TEXT, budgetIssues, BUDGET_INTERVAL_TEXT, BUDGET_KIND_TEXT, type BudgetItem, type BudgetItemInput, NETSCAN_STATE_TEXT, type Netscan, type NetscanInput, AGREEMENT_INTERVAL_TEXT, type Agreement, type AgreementInput, type AgreementPosition, type ArticleBilling, agreementArticleIssues, knowledgeIssues, projectBillingIssues, withoutSource, workItemIssues, type KnowledgeEntry, type KnowledgeEntryInput, type ReceiptPosition, type WorkItem, type WorkItemInput } from '@cmx/contracts';
import { articleInputIssues, checkPartsOnTouch, completeArticleInput, completeReceiptPositions, decorateNumberLock, refreshPartOwners, registerNumbers } from './article-parts';
import { syncServiceClaims } from './service-claims';
import { decorateFiling, fileReceiptDocuments, keepSentFiles, reviewReceiptDocuments } from './receipt-filing';
import { createHash, randomUUID } from 'node:crypto';
import { audit } from './audit';
import { ownServerId } from './platform/install-owner';
import { BOX_PWD, decorateMailscans, MAILSCAN_STATE_LABEL, MAILSCAN_USER, MAILSCAN_VISIBLE, mailscanDuplicate, mailscanWeek } from './mail/mailscan';
import { assignTicketSla, decorateTicketSla } from './sla';
import { decField, encField } from './auth/keys';
import { lightTextSql, loadRecords } from './engine/repo';
import { UUID_RE } from './engine/values';
import type { Actor } from './engine/types';
import type { Queryable, Tx } from './db/pool';
import type { ChildDef, Col, EntityDef } from './engine/types';

/* ------------------------------------------------------------------ SQL-Hilfen */
const sqlLit = (s: string) => `'${s.replace(/'/g, "''")}'`;
/** Anzeigetext fester Werte + Rohwert (Filter nach „Offen“ und „open“ möglich). */
const labelExpr = (col: string, map: Record<string, string>) => `(CASE ${col} ${Object.entries(map).map(([k, v]) => `WHEN ${sqlLit(k)} THEN ${sqlLit(`${v} ${k}`)}`).join(' ')} END)`;
export const contactNameSql = (a: string) => `(CASE WHEN ${a}.kind = 'person' THEN coalesce(nullif(trim(${a}.first_name || ' ' || ${a}.last_name), ''), ${a}.display_name) ELSE coalesce(nullif(trim(${a}.company_name), ''), ${a}.display_name) END)`;
const contactNameOf = (col: string) => `(SELECT ${contactNameSql('c2')} FROM contact c2 WHERE c2.id = ${col})`;
const userNameOf = (col: string) => `(SELECT u.display_name FROM app_user u WHERE u.id = ${col})`;
const lookupLabelOf = (col: string) => `(SELECT l.label FROM lookup_value l WHERE l.id = ${col})`;
const lookupSetLabels = (table: string, fk: string) => `(SELECT string_agg(l.label, ' ' ORDER BY l.label) FROM ${table} x JOIN lookup_value l ON l.id = x.lookup_id WHERE x.${fk} = t.id)`;

/** Kontakt samt Organisation als mögliche Rechnungsempfänger */
export const contactIdsSql = (...exprs: string[]) =>
  `coalesce((SELECT array_agg(DISTINCT v::text) FROM contact c CROSS JOIN LATERAL (VALUES (c.id), (c.organization_id)) y(v) WHERE v IS NOT NULL AND c.id IN (${exprs.join(', ')})), '{}')`;

/** Auf gültigen Rechnungen verrechneter Teil des Festpreises von Projekt `p`, ohne den Beleg `except` */
export const fixedBilledSql = (except = 'NULL') =>
  `(SELECT coalesce(sum(round(coalesce(x.quantity, 0) * coalesce(x.unit_price, 0), 2)), 0) FROM receipt_position x JOIN receipt r ON r.id = x.receipt_id
     WHERE x.fixed_project_id = p.id AND r.area = 'sales' AND r.type IN ('invoice', 'receipt') AND r.status <> 'cancelled' AND r.deleted_at IS NULL AND r.id IS DISTINCT FROM ${except}::uuid)`;

/* ------------------------------------------------------------------ Spaltenkürzel */
const text = (f: string, c: string, extra: Partial<Col> = {}): Col => ({ f, c, t: 'text', ...extra });
/** Mehrzeiliger Text aus dem einfachen Editor (Regel 102) */
const light = (f: string, c: string): Col => text(f, c, { light: true });
const bool = (f: string, c: string): Col => ({ f, c, t: 'bool' });
const num = (f: string, c: string, nullable = true): Col => ({ f, c, t: 'num', nullable });
const int = (f: string, c: string, nullable = true): Col => ({ f, c, t: 'int', nullable });
const date = (f: string, c: string, nullable = true): Col => ({ f, c, t: 'date', nullable });
const ref = (f: string, c: string, extra: Partial<Col> = {}): Col => ({ f, c, t: 'uuid', nullable: true, ...extra });
const oneOf = (f: string, c: string, values: readonly string[]): Col => ({ f, c, t: 'text', oneOf: values });
const ID: Col = { f: 'id', c: 'id', t: 'uuid' };

/**
 * Kachel „Interne Notizen“ (Regel 106): überall dieselbe Liste; Betreff aus derselben Nachschlagetabelle. Fehlt die
 * Liste beim Speichern (ältere Aufrufer, Schnittstellen), bleiben die Notizen unverändert.
 */
export const noteChild = (ownerType: NoteOwnerType, max?: number): ChildDef => ({
  f: 'notes',
  table: 'note',
  fk: 'owner_id',
  fixed: { owner_type: ownerType },
  position: 'position',
  stampCreatedBy: 'created_by',
  keepIfMissing: true,
  cols: [
    ID,
    ref('subjectId', 'subject_id', { lookup: 'contact.noteSubject' }),
    date('date', 'noted_on', false),
    { f: 'time', c: 'noted_at', t: 'time' },
    { ...light('text', 'text'), max },
    ref('authorUserId', 'created_by', { readOnly: true }),
    // timestamptz wird als ISO-Text geliefert; nur lesend
    { f: 'createdAt', c: 'created_at', t: 'date', nullable: true, readOnly: true },
  ],
});
type NoteOwnerType = 'bankAccount' | 'transaction' | 'timeEntry' | 'snippet' | 'mailscan' | 'contact' | 'article' | 'receipt' | 'server' | 'instance' | 'project' | 'task' | 'ticket' | 'knowledge' | 'appointment' | 'inventory' | 'device' | 'handover' | 'agreement' | 'budget' | 'meeting' | 'display' | 'display_tile' | 'display_template' | 'netscan' | 'sitescan' | 'webscan';
/** Kopien von Aufgaben, Tickets und Projekten beginnen ohne die Notizen des Originals (wie bisher ohne Kommentare) */
const withoutNotes = (d: Record<string, unknown>) => {
  d.notes = [];
};

const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const required = (cond: boolean, field: string, message: string): FieldError[] => (cond ? [] : [{ field, message }]);

/* ================================================================== Kontakte */
/** 1.12 Abgleichstatus je Kontakt (nur Bücher mit eingerichtetem Abgleich). */
async function decorateContactSync(tx: Queryable, recs: Contact[]): Promise<void> {
  if (!recs.length) return;
  const rows = (
    await tx.query(
      `SELECT c.id::text AS id, b.name, s.enabled, cs.state, cs.etag, cs.conflict_kind, cs.conflict_card, cs.conflict_local, cs.conflict_at, cs.error, cs.synced_at, c.updated_at
         FROM contact c JOIN address_book b ON b.id = c.address_book_id JOIN address_book_sync s ON s.book_id = b.id
         LEFT JOIN contact_sync cs ON cs.book_id = b.id AND cs.contact_id = c.id
        WHERE c.id = ANY($1::uuid[])`,
      [recs.map((r) => r.id)],
    )
  ).rows;
  const by = new Map(rows.map((r) => [r.id as string, r]));
  const summary = (card: string | null) => {
    const imp = card ? parseSingleCard(card) : null;
    return imp ? cardSummary(imp) : null;
  };
  for (const c of recs) {
    const r = by.get(c.id);
    if (!r) {
      delete c.sync; // ohne Abgleich: Feld entfällt (gleiche Datenform wie Frontend Edition)
      continue;
    }
    const pending = !r.state || r.etag === null || (r.synced_at && new Date(r.updated_at) > new Date(r.synced_at));
    const info: ContactSyncInfo = {
      bookName: r.name,
      state: r.state === 'conflict' || r.state === 'failed' ? r.state : pending ? 'pending' : 'synced',
      conflict: r.state === 'conflict' ? { kind: r.conflict_kind, local: summary(r.conflict_local), remote: summary(r.conflict_card), detectedAt: new Date(r.conflict_at).toISOString() } : null,
      error: r.error ?? null,
      syncedAt: r.synced_at ? new Date(r.synced_at).toISOString() : null,
    };
    c.sync = info;
  }
}

export const contacts: EntityDef<Contact, ContactInput> = {
  resource: 'contacts',
  entity: 'contact',
  module: 'contacts',
  table: 'contact',
  cols: [
    oneOf('kind', 'kind', ['person', 'organization']),
    text('displayName', 'display_name'),
    text('firstName', 'first_name'),
    text('lastName', 'last_name'),
    text('companyName', 'company_name'),
    ref('legalFormId', 'legal_form_id', { lookup: 'contact.legalForm' }),
    text('website', 'website'),
    date('foundedOn', 'founded_on'),
    date('customerSince', 'customer_since'),
    text('customerNumber', 'customer_number'),
    text('hrId', 'hr_id'),
    oneOf('status', 'status', ['active', 'inactive', 'pause', 'stop', 'blocked']),
    bool('isOwnCompany', 'is_own_company'),
    text('vatNumber', 'vat_number'),
    ref('logoFileId', 'logo_file_id'),
    ref('photoFileId', 'photo_file_id'),
    ref('organizationId', 'organization_id'),
    ref('levelId', 'level_id', { lookup: 'contact.level' }),
    ref('responsibleUserId', 'responsible_user_id'),
    { f: 'addressBookId', c: 'address_book_id', t: 'uuid' },
  ],
  children: [
    // G11: allgemeine Kontaktdaten der Organisation
    { f: 'channels', table: 'contact_channel', fk: 'contact_id', position: 'position', cols: [ID, oneOf('type', 'type', ['email', 'phone', 'mobile', 'fax', 'website', 'messenger', 'social', 'other']), text('value', 'value'), bool('isDefault', 'is_default'), text('label', 'label'), bool('portal', 'portal')] },
    {
      f: 'persons',
      table: 'contact_person',
      fk: 'contact_id',
      position: 'position',
      cols: [ID, bool('isDefault', 'is_default'), ref('salutationId', 'salutation_id', { lookup: 'contact.salutation' }), text('firstName', 'first_name'), text('lastName', 'last_name'), text('jobTitle', 'job_title'), text('department', 'department'), text('role', 'role'), text('greeting', 'greeting'), date('birthday', 'birthday'), text('label', 'label')],
      children: [{ f: 'channels', table: 'communication_channel', fk: 'contact_person_id', position: 'position', cols: [ID, oneOf('type', 'type', ['email', 'phone', 'mobile', 'fax', 'website', 'messenger', 'social', 'other']), text('value', 'value'), bool('isDefault', 'is_default'), text('label', 'label'), bool('portal', 'portal')] }],
    },
    {
      f: 'addresses',
      table: 'address',
      fk: 'contact_id',
      position: 'position',
      cols: [ID, oneOf('kind', 'kind', ['business', 'billing', 'delivery', 'private', 'other']), bool('isDelivery', 'is_delivery'), text('street', 'street'), text('houseNumber', 'house_number'), text('addition', 'addition'), text('poBox', 'po_box'), text('postalCode', 'postal_code'), text('city', 'city'), text('countryCode', 'country_code'), text('region', 'region'), text('label', 'label'), { f: 'latitude', c: 'latitude', t: 'num', nullable: true }, { f: 'longitude', c: 'longitude', t: 'num', nullable: true }],
    },
    { f: 'relations', table: 'contact_relation', fk: 'contact_id', position: 'position', cols: [ID, { f: 'relatedContactId', c: 'related_contact_id', t: 'uuid' }, ref('relationTypeId', 'relation_type_id', { lookup: 'contact.relationType' }), text('note', 'note')] },
    {
      f: 'activities',
      table: 'activity',
      fk: 'contact_id',
      position: 'position',
      stampCreatedBy: 'created_by',
      cols: [ID, text('service', 'service'), text('product', 'product'), num('durationHours', 'duration_hours'), light('info', 'info'), date('date', 'occurred_on', false), { f: 'time', c: 'occurred_at', t: 'time' }, bool('billable', 'billable'), bool('billed', 'billed'), oneOf('source', 'source', ['manual', 'videoconference', 'sms']), ref('articleId', 'article_id')],
    },
    noteChild('contact'),
  ],
  sets: [
    { f: 'categoryIds', table: 'contact_category', fk: 'contact_id', vc: 'lookup_id', t: 'uuid', lookup: 'contact.category' },
    { f: 'projectIds', table: 'contact_project', fk: 'contact_id', vc: 'project_id', t: 'uuid' },
    { f: 'fileIds', table: 'file_link', fk: 'entity_id', vc: 'file_id', t: 'uuid', fixed: { entity_type: 'contact' }, position: 'position' },
  ],
  customFieldsModule: 'contacts',
  listExpr: {
    name: contactNameSql('t'),
    organization: `(CASE WHEN t.kind = 'person' THEN ${contactNameOf('t.organization_id')} END)`,
    // G11: allgemeine Kontaktdaten der Organisation vor denen des Standard-Ansprechpartners
    email: `COALESCE((SELECT value FROM contact_channel WHERE contact_id = t.id AND type = 'email' AND btrim(value) <> '' ORDER BY is_default DESC, position LIMIT 1), (SELECT ch.value FROM (SELECT id FROM contact_person WHERE contact_id = t.id ORDER BY is_default DESC, position LIMIT 1) p JOIN communication_channel ch ON ch.contact_person_id = p.id WHERE ch.type = 'email' ORDER BY ch.position LIMIT 1))`,
    phone: `COALESCE((SELECT value FROM contact_channel WHERE contact_id = t.id AND type IN ('phone','mobile') AND btrim(value) <> '' ORDER BY is_default DESC, position LIMIT 1), (SELECT ch.value FROM (SELECT id FROM contact_person WHERE contact_id = t.id ORDER BY is_default DESC, position LIMIT 1) p JOIN communication_channel ch ON ch.contact_person_id = p.id WHERE ch.type IN ('phone','mobile') ORDER BY ch.position LIMIT 1))`,
    categories: lookupSetLabels('contact_category', 'contact_id'),
    birthday: `(SELECT birthday::text FROM contact_person WHERE contact_id = t.id ORDER BY is_default DESC, position LIMIT 1)`,
    // Kurzinfo aller Ansprechpartner und Adressen, nur für die Suche
    info: `(SELECT string_agg(x.label, ' ') FROM (SELECT label FROM contact_person WHERE contact_id = t.id UNION ALL SELECT label FROM address WHERE contact_id = t.id) x WHERE x.label <> '')`,
    kind: `(CASE WHEN t.kind = 'person' THEN 'person' ELSE 'organisation' END)`,
    status: labelExpr('t.status', Object.fromEntries(Object.entries(CONTACT_STATUS).map(([k, v]) => [k, v.label]))),
    level: lookupLabelOf('t.level_id'),
  },
  searchKeys: ['name', 'organization', 'email', 'phone', 'info'],
  titleExpr: contactNameSql('t'),
  title: (c) => contactListName(c),
  href: (id) => `#/contacts/${id}?module=start`,
  // 1.12 Sichtbarkeit über das Adressbuch (Privat nur Eigentümer, Team nur Gruppe + Administration)
  rowAccess: (actor) => `book_visible(t.address_book_id, $UID, ${actor.user.role === 'admin'})`,
  normalize: (c) => {
    if (!c.addressBookId) c.addressBookId = DEFAULT_ADDRESS_BOOK_ID;
    if (Array.isArray(c.addresses)) c.addresses = normalizeDeliveryFlag(c.addresses);
    if (Array.isArray(c.channels)) c.channels = normalizePortal(c.channels);
    if (Array.isArray(c.persons)) for (const p of c.persons) if (Array.isArray(p?.channels)) p.channels = normalizePortal(p.channels);
  },
  async decorate(recs, { tx, actor }) {
    const r = await tx.query('SELECT contact_id FROM user_self_contact WHERE user_id = $1', [actor.user.id]);
    const mine = r.rows[0]?.contact_id as string | undefined;
    for (const c of recs) c.isMe = c.id === mine;
    await decorateContactSync(tx, recs);
  },
  async validate(c, existing, { tx, actor }) {
    const errs: FieldError[] = [];
    if (!UUID_RE.test(c.addressBookId ?? '') || !(await tx.query('SELECT book_visible($1::uuid, $2::uuid, $3) AS ok', [c.addressBookId, actor.user.id, actor.user.role === 'admin'])).rows[0]?.ok)
      errs.push({ field: 'addressBookId', message: 'Adressbuch existiert nicht oder ist für dich nicht sichtbar.' });
    if (c.kind === 'person' && !c.firstName.trim() && !c.lastName.trim() && !c.displayName.trim()) errs.push({ field: 'displayName', message: 'Name ist erforderlich.' });
    if (c.kind === 'organization' && !c.companyName.trim() && !c.displayName.trim()) errs.push({ field: 'displayName', message: 'Firmenname ist erforderlich.' });
    if (typeof c.isMe !== 'boolean') errs.push({ field: 'isMe', message: 'Ja/Nein erwartet.' });
    if (c.kind === 'organization' && c.isMe) errs.push({ field: 'isMe', message: '„Das bin ich“ gilt nur für Personen.' });
    if (c.kind === 'person' && c.isOwnCompany) errs.push({ field: 'isOwnCompany', message: '„Unsere Firma / Belegaussteller“ gilt nur für Organisationen.' });
    if (c.isOwnCompany) {
      const other = await tx.query('SELECT 1 FROM contact WHERE is_own_company AND deleted_at IS NULL AND id <> $1', [existing?.id ?? '00000000-0000-0000-0000-000000000000']);
      if (other.rowCount) errs.push({ field: 'isOwnCompany', message: 'Es ist bereits eine andere Organisation als Belegaussteller markiert. Bitte dort zuerst entfernen.' });
    }
    if (c.isMe) {
      const self = await tx.query('SELECT contact_id FROM user_self_contact WHERE user_id = $1', [actor.user.id]);
      if (self.rows[0] && self.rows[0].contact_id !== existing?.id) errs.push({ field: 'isMe', message: 'Eine andere Person ist bereits als „Das bin ich“ markiert.' });
    }
    if (c.organizationId) {
      const o = await tx.query("SELECT 1 FROM contact WHERE id = $1 AND kind = 'organization' AND deleted_at IS NULL", [c.organizationId]);
      if (!o.rowCount || c.organizationId === existing?.id) errs.push({ field: 'organizationId', message: 'Organisation existiert nicht.' });
    }
    if (c.kind === 'person' && (c.channels ?? []).length) errs.push({ field: 'channels', message: 'Allgemeine Kontaktdaten gelten nur für Organisationen; bei Personen gehören sie zum Ansprechpartner.' });
    (c.channels ?? []).forEach((ch, j) => {
      if (ch.type === 'email' && ch.value.trim() && !emailRe.test(ch.value.trim())) errs.push({ field: `channels.${j}`, message: 'Ungültige E-Mail-Adresse.' });
    });
    (c.persons ?? []).forEach((p, i) =>
      (p.channels ?? []).forEach((ch, j) => {
        if (ch.type === 'email' && ch.value.trim() && !emailRe.test(ch.value.trim())) errs.push({ field: `persons.${i}.channels.${j}`, message: 'Ungültige E-Mail-Adresse.' });
      }),
    );
    const contactCountries = (c.addresses ?? []).length ? (await loadModuleCountries(tx)).contacts : [];
    const previousCountries = (existing?.addresses ?? []).map((a) => a.countryCode);
    (c.addresses ?? []).forEach((a, i) => {
      if (!/^[A-Z]{2}$/.test(a.countryCode)) errs.push({ field: `addresses.${i}.countryCode`, message: 'Ländercode muss zweistellig sein (ISO 3166-1).' });
      else if (!allowedOrUnchanged(a.countryCode, contactCountries, previousCountries))
        errs.push({ field: `addresses.${i}.countryCode`, message: `${countryName(a.countryCode)} ist nicht in der Länderauswahl der Kontakte.` });
      errs.push(...addressPointIssues(a, `addresses.${i}.`));
    });
    (c.relations ?? []).forEach((r, i) => {
      if (existing && r.relatedContactId === existing.id) errs.push({ field: `relations.${i}.relatedContactId`, message: 'Ein Kontakt kann nicht mit sich selbst verknüpft werden.' });
    });
    return errs;
  },
  prepare: (c, existing) => ({
    display_name: c.displayName.trim() || contactListName({ ...c, displayName: '' }),
    // Kundennummer: beim Anlegen automatisch, wenn leer (auch über Import, KI und Schnittstelle); danach frei änderbar
    ...(!existing && !c.customerNumber?.trim() ? { customer_number: customerNumberFor() } : {}),
  }),
  async after(rec, input, existing, { tx, actor }) {
    // Ansprechpartner-Reihenfolge gilt je Organisation: Wechsel der Organisation → hinten anfügen
    if (existing && existing.organizationId !== input.organizationId) await tx.query('UPDATE contact SET org_position = NULL WHERE id = $1', [rec.id]);
    // R05 „Das bin ich“ ist benutzergebunden (user_self_contact)
    if (input.isMe) await tx.query('INSERT INTO user_self_contact (user_id, contact_id) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET contact_id = EXCLUDED.contact_id', [actor.user.id, rec.id]);
    else await tx.query('DELETE FROM user_self_contact WHERE user_id = $1 AND contact_id = $2', [actor.user.id, rec.id]);
    // Benutzername = Name des „Das bin ich“-Kontakts (17.12.2026); ohne Verknüpfung gilt bei der nächsten Anmeldung wieder Pocket ID
    await tx.query(
      `UPDATE app_user u SET display_name = left(${contactNameSql('c')}, 200) FROM user_self_contact s JOIN contact c ON c.id = s.contact_id
       WHERE s.contact_id = $1 AND u.id = s.user_id AND nullif(trim(${contactNameSql('c')}), '') IS NOT NULL`,
      [rec.id],
    );
  },
  duplicate: (d) => {
    d.isOwnCompany = false;
    d.isMe = false;
    // der Zugang zum Kundenportal gehört zum Ursprungskontakt (Regel 152)
    for (const x of [d, ...((d.persons as Record<string, unknown>[]) ?? [])]) for (const ch of (x.channels as Record<string, unknown>[]) ?? []) ch.portal = false;
  },
};

/* ================================================================== Artikel */
export const articles: EntityDef<Article, ArticleInput> = {
  resource: 'articles',
  entity: 'article',
  module: 'articles',
  table: 'article',
  cols: [text('title', 'title'), text('number', 'number'), text('description', 'description'), oneOf('kind', 'kind', ['product', 'service']), oneOf('billing', 'billing', ['once', 'subscription', 'effort']), { f: 'billingUnit', c: 'billing_unit', t: 'textnull', oneOf: ['month', 'year', 'hour'] }, text('currency', 'currency'), num('vatPercent', 'vat_percent'), bool('active', 'active'), bool('pageEnabled', 'page_enabled'), ref('imageFileId', 'image_file_id'), ref('brandId', 'brand_id', { lookup: 'article.brand' }), bool('digital', 'digital'), ref('shippingMethodId', 'shipping_method_id', { lookup: 'article.shipping' }), ref('slaLevelId', 'sla_level_id', { lookup: 'ticket.slaLevel' }), num('shippingCost', 'shipping_cost'), int('bookingMinutes', 'booking_minutes'), bool('bookingMeet', 'booking_meet'), bool('bookingOpen', 'booking_open'), oneOf('structure', 'structure', ['variants', 'parts']), ref('responsibleUserId', 'responsible_user_id')],
  children: [
    {
      f: 'variants',
      table: 'article_variant',
      fk: 'article_id',
      position: 'position',
      cols: [ID, bool('isDefault', 'is_default'), text('name', 'name'), text('number', 'number'), num('quantity', 'quantity'), text('size', 'size'), text('color', 'color'), ref('unitId', 'unit_id', { lookup: 'article.unit' }), num('purchasePrice', 'purchase_price'), num('effort', 'effort'), num('salesPrice', 'sales_price'), num('costPrice', 'cost_price'), oneOf('status', 'status', ['available', 'limited', 'unavailable', 'discontinued']), light('receiptDescription', 'receipt_description'), bool('onlineShop', 'online_shop'), oneOf('partsPrice', 'parts_price', ['calculated', 'fixed'])],
      children: [{ f: 'parts', table: 'article_part', fk: 'variant_id', position: 'position', cols: [ID, ref('articleId', 'part_article_id'), ref('variantId', 'part_variant_id'), num('quantity', 'quantity')] }, { f: 'bookingUsers', table: 'article_variant_booking_user', fk: 'variant_id', position: 'position', cols: [ID, ref('userId', 'user_id')] }],
    },
    { f: 'suppliers', table: 'article_supplier', fk: 'article_id', position: 'position', cols: [ID, ref('supplierContactId', 'supplier_contact_id'), text('supplierArticleNumber', 'supplier_article_number'), num('supplierPrice', 'supplier_price'), text('source', 'source'), int('leadTimeDays', 'lead_time_days'), num('stock', 'stock'), light('note', 'note')] },
    { f: 'links', table: 'article_link', fk: 'article_id', position: 'position', keepIfMissing: true, cols: [ID, text('title', 'title'), text('url', 'url'), bool('public', 'public')] },
    noteChild('article'),
  ],
  sets: [
    { f: 'categoryIds', table: 'article_category', fk: 'article_id', vc: 'lookup_id', t: 'uuid', lookup: 'article.category' },
    { f: 'typeIds', table: 'article_type', fk: 'article_id', vc: 'lookup_id', t: 'uuid', lookup: 'article.type' },
    { f: 'fileIds', table: 'file_link', fk: 'entity_id', vc: 'file_id', t: 'uuid', fixed: { entity_type: 'article' }, position: 'position' },
    { f: 'publicFileIds', table: 'article_public_file', fk: 'article_id', vc: 'file_id', t: 'uuid' },
    { f: 'bookingUserIds', table: 'article_booking_user', fk: 'article_id', vc: 'user_id', t: 'uuid', position: 'position' },
  ],
  customFieldsModule: 'articles',
  listExpr: {
    category: lookupSetLabels('article_category', 'article_id'),
    // Titel und ab zwei Varianten deren Bezeichnungen (Regel 167); sortiert wird nur nach dem Titel
    title: `concat_ws(', ', t.title, (SELECT string_agg(coalesce(nullif(btrim(v.name), ''), concat_ws(' · ', nullif(btrim(v.size), ''), nullif(btrim(v.color), ''))), ', ' ORDER BY v.position) FROM article_variant v WHERE v.article_id = t.id HAVING count(*) > 1))`,
    // Hauptnummer und die Nummern aller Varianten (Filter trifft jede Variante)
    number: `concat_ws(', ', nullif(t.number, ''), (SELECT string_agg(nullif(v.number, ''), ', ' ORDER BY v.position) FROM article_variant v WHERE v.article_id = t.id))`,
    notes: `regexp_replace(t.description, '<[^>]*>', ' ', 'g')`,
    description: `regexp_replace(t.description, '<[^>]*>', ' ', 'g')`,
    price: `(SELECT v.sales_price::text FROM article_variant v WHERE v.article_id = t.id ORDER BY v.is_default DESC, v.position LIMIT 1)`,
    // wie angezeigt: Status der Standardvariante, inaktive Artikel „Ausgelaufen“
    status: labelExpr("(SELECT CASE WHEN t.active THEN v.status ELSE 'discontinued' END FROM article_variant v WHERE v.article_id = t.id ORDER BY v.is_default DESC, v.position LIMIT 1)", VARIANT_STATUS_TEXT),
    structure: `(CASE WHEN t.structure = 'parts' THEN 'parts' WHEN (SELECT count(*) FROM article_variant v WHERE v.article_id = t.id) > 1 THEN 'variants' ELSE 'single' END)`,
    kind: `(CASE t.kind WHEN 'product' THEN 'Produkt product' ELSE 'Dienstleistung service' END)`,
    brand: `(SELECT l.label FROM lookup_value l WHERE l.id = t.brand_id)`,
    supplier: `(SELECT string_agg(${contactNameSql('c2')}, ', ' ORDER BY s.position) FROM article_supplier s JOIN contact c2 ON c2.id = s.supplier_contact_id WHERE s.article_id = t.id)`,
    shop: `(SELECT bool_or(v.online_shop)::text FROM article_variant v WHERE v.article_id = t.id)`,
  },
  sortExpr: { title: 't.title' },
  searchKeys: ['title', 'number', 'description'],
  titleExpr: 't.title',
  title: (a) => a.title,
  href: (id) => `#/articles/${id}?module=business`,
  // Nummern, Kreise und Preise hängen von anderen Artikeln ab
  serialize: 'article',
  decorate: (recs, { tx }) => decorateNumberLock(tx, recs),
  complete: (a, existing, ctx) => {
    // Terminbuchung ohne Angabe, wer sie anbietet (z. B. über die Schnittstelle): bisherige, sonst die zuständige Person
    if (a.bookingUserIds === undefined) a.bookingUserIds = existing?.bookingUserIds?.length ? existing.bookingUserIds : [a.responsibleUserId ?? ctx.actor.user.id];
    return completeArticleInput(articles as never, a, existing, ctx);
  },
  validate: async (a, existing, ctx) => {
    const { tx } = ctx;
    const e = required(!!a.title.trim(), 'title', 'Titel ist erforderlich.');
    e.push(...(await articleInputIssues(a, existing, ctx)));
    if (!/^[A-Z]{3}$/.test(a.currency)) e.push({ field: 'currency', message: 'Währung als ISO-Code (z. B. CHF).' });
    else if (!allowedOrUnchanged(a.currency, currenciesFor((await loadModuleCountries(tx)).articles), existing ? [existing.currency] : []))
      e.push({ field: 'currency', message: `Währung ${a.currency} gehört zu keinem Land der Artikel-Länderauswahl.` });
    if (a.vatPercent != null && !(a.vatPercent >= 0 && a.vatPercent <= 100)) e.push({ field: 'vatPercent', message: 'MWST muss zwischen 0 und 100 % liegen.' });
    if (a.description.length > RICH_TEXT_MAX) e.push({ field: 'description', message: 'Beschreibung ist zu lang.' });
    if (a.shippingCost != null && !(a.shippingCost >= 0 && a.shippingCost <= 1_000_000)) e.push({ field: 'shippingCost', message: 'Versandkosten müssen 0 oder mehr sein.' });
    e.push(...articleLinkIssues(a.links));
    if (a.bookingMinutes != null && !(a.bookingMinutes >= 5 && a.bookingMinutes <= BOOKING_MINUTES_MAX)) e.push({ field: 'bookingMinutes', message: `Dauer zwischen 5 und ${BOOKING_MINUTES_MAX} Minuten.` });
    e.push(...bookingFieldIssues(a));
    return e;
  },
  // Altversion: SK = EK + Aufwand; Beschreibung als bereinigter formatierter Text
  normalize: (a) => {
    a.variants = a.variants.map(withVariantCost);
    Object.assign(a, normalizeArticleBilling(a));
    // Versand nur bei Produkten, die nicht digital sind (Online-Shop 20.12.2026)
    if (a.kind !== 'product' || a.digital) Object.assign(a, { shippingMethodId: null, shippingCost: null });
    if (a.kind !== 'product') a.digital = false;
    // Terminbuchung (Regel 190) nur bei Dienstleistungen mit Dauer
    Object.assign(a, normalizeBookingFields(a));
    a.variants = normalizeBookingVariants(a);
    // SLAs (20.12.2026): Service-Level nur bei Abo-Artikeln
    if (a.billing !== 'subscription') a.slaLevelId = null;
    if (typeof a.description === 'string') a.description = sanitizeRichText(a.description);
    if (a.pageEnabled == null) a.pageEnabled = false;
    // Kundenseite (Regel 148): sichtbar kann nur sein, was am Artikel hängt
    if (Array.isArray(a.publicFileIds) && Array.isArray(a.fileIds)) a.publicFileIds = a.publicFileIds.filter((f) => a.fileIds.includes(f));
  },
  // ein Duplikat zeigt Kunden erst etwas, wenn man es einschaltet
  duplicate: (d) => {
    d.pageEnabled = false;
    d.bookingOpen = false;
    d.number = ''; // Nummern sind eindeutig: das Duplikat erhält eigene
    for (const v of d.variants as ArticleVariant[]) v.number = '';
  },
  after: async (rec, _input, _existing, { tx, actor }) => {
    await registerNumbers(tx, rec);
    await refreshPartOwners(tx, articles as never, rec.id, actor);
  },
  afterTouch: (rec, action, { tx, actor }) => checkPartsOnTouch(tx, articles as never, rec, action, actor),
};

/* ================================================================== Freigaben je Eintrag (Altversion) */
/** Zeilenrecht über die SQL-Funktion record_level (Migration 0034); Administration uneingeschränkt. */
const grantAccess = (entity: GrantEntity) => (actor: Actor, mode: 'read' | 'write' | 'comment') =>
  actor.user.role === 'admin' ? null : `record_level('${entity}', t.id, $UID) >= ${mode === 'read' ? 1 : mode === 'comment' ? 2 : 3}`;
/** Eigene Zugriffsstufe als lesendes Feld (UI: schreibgeschützt, Freigaben verwalten). */
async function decorateAccess(entity: GrantEntity, recs: { id: string; myAccess?: GrantLevel }[], tx: Queryable, actor: Actor) {
  if (!recs.length) return;
  if (actor.user.role === 'admin') {
    for (const r of recs) r.myAccess = 'manage';
    return;
  }
  const rows = (await tx.query('SELECT id, record_level($1, id, $2::uuid) AS lvl FROM unnest($3::uuid[]) AS id', [entity, actor.user.id, recs.map((r) => r.id)])).rows;
  const name: Record<number, GrantLevel> = { 1: 'read', 2: 'comment', 3: 'edit', 4: 'manage' };
  for (const r of recs) r.myAccess = name[rows.find((x) => x.id === r.id)?.lvl as number] ?? 'read';
}

/* ================================================================== Konfigurierbare Status (Altversion) */
/** Listen/Filter zeigen den konfigurierten Status; ohne Zuordnung die Grundbedeutung. */
const statusLabelExpr = (text: Record<string, string>) => `coalesce((SELECT sl.label FROM lookup_value sl WHERE sl.id = t.status_id), ${labelExpr('t.status', text)})`;
/** Konfigurierten Status und Grundbedeutung gemeinsam schreiben (Regel in contracts/labels.ts). */
export async function statusColumns(tx: Tx, type: StatusLookupType, input: { status: string; statusId?: string | null }, existing: { status: string; statusId?: string | null } | null) {
  const values = (await tx.query('SELECT id, type, category, active, sort_order AS "sortOrder" FROM lookup_value WHERE type = $1', [type])).rows;
  const r = resolveStatus(values, type, input, existing);
  return { status: r.status, status_id: r.statusId };
}

/* ================================================================== Belege */
export const receipts: EntityDef<Receipt, ReceiptInput> = {
  resource: 'receipts',
  entity: 'receipt',
  module: 'receipts',
  table: 'receipt',
  cols: [
    oneOf('area', 'area', ['sales', 'purchase', 'other']),
    oneOf('type', 'type', ['quote', 'order_confirmation', 'delivery_note', 'invoice', 'credit_note', 'receipt']),
    oneOf('origin', 'origin', ['created', 'received']),
    ref('originalFileId', 'original_file_id'),
    bool('vatIncluded', 'vat_included'),
    num('manualAmount', 'manual_amount'),
    text('subject', 'subject'),
    { f: 'number', c: 'number', t: 'textnull', readOnly: true },
    light('introText', 'intro_text'),
    ref('projectId', 'project_id'),
    ref('contactId', 'contact_id'),
    ref('billingAddressId', 'billing_address_id'),
    text('postalAddress', 'postal_address'),
    date('receiptDate', 'receipt_date', false),
    date('dueDate', 'due_date'),
    date('validUntil', 'valid_until'),
    { f: 'servicePeriod', c: 'service_period', t: 'textnull' },
    date('serviceFrom', 'service_from'),
    date('serviceTo', 'service_to'),
    text('currency', 'currency'),
    ref('bankAccountId', 'bank_account_id'),
    // Wiederkehrender Versand (22.12.2026): automatisch erstellte Rechnung → Vorlage (nur lesend, vom Server gesetzt)
    { ...ref('templateReceiptId', 'template_receipt_id'), readOnly: true },
    oneOf('qrStandard', 'qr_standard', ['auto', 'swiss', 'epc', 'none']),
    date('paidOn', 'paid_on'),
    oneOf('paymentStatus', 'payment_status', ['not_recorded', 'open', 'partial', 'paid', 'overdue']),
    text('paymentMethod', 'payment_method'),
    text('paymentReason', 'payment_reason'),
    light('paymentTerms', 'payment_terms'),
    oneOf('status', 'status', ['draft', 'review', 'sent', 'accepted', 'cancelled']),
    ref('responsibleUserId', 'responsible_user_id'),
    int('filingYear', 'filing_year'),
  ],
  children: [
    {
      f: 'positions',
      table: 'receipt_position',
      fk: 'receipt_id',
      position: 'position',
      cols: [ID, oneOf('kind', 'kind', ['section', 'article', 'server', 'instance', 'text']), { f: 'title', c: 'title', t: 'textnull' }, ref('articleId', 'article_id'), ref('variantId', 'variant_id'), { f: 'articleNumber', c: 'article_number', t: 'textnull' }, ref('serverId', 'server_id'), ref('instanceId', 'instance_id'), num('quantity', 'quantity'), num('unitPrice', 'unit_price'), num('discountPercent', 'discount_percent'), num('discountAmount', 'discount_amount'), num('vatPercent', 'vat_percent'), light('note', 'note'), ref('unitId', 'unit_id', { lookup: 'article.unit' }), ref('timeEntryId', 'time_entry_id'), ref('workItemId', 'work_item_id'), ref('fixedProjectId', 'fixed_project_id'), bool('showParts', 'show_parts'), bool('partsCalculated', 'parts_calculated')],
      children: [
        {
          f: 'parts',
          table: 'receipt_position_part',
          fk: 'receipt_position_id',
          position: 'position',
          self: { f: 'parentId', c: 'parent_id' },
          cols: [ID, ref('parentId', 'parent_id'), ref('articleId', 'article_id'), ref('variantId', 'variant_id'), text('title', 'title'), text('number', 'number'), num('quantity', 'quantity', false), num('baseQuantity', 'base_quantity'), ref('unitId', 'unit_id', { lookup: 'article.unit' }), oneOf('group', 'part_group', ['material', 'work', 'service']), num('cost', 'cost'), num('salesPrice', 'sales_price')],
        },
      ],
    },
    { f: 'partialPayments', table: 'partial_payment', fk: 'receipt_id', position: 'position', cols: [ID, date('date', 'paid_on', false), num('amount', 'amount', false), text('note', 'note')] },
    noteChild('receipt'),
  ],
  sets: [{ f: 'fileIds', table: 'file_link', fk: 'entity_id', vc: 'file_id', t: 'uuid', fixed: { entity_type: 'receipt' }, position: 'position' }],
  // Altversion: zugeordnete Bankzahlungen zählen als bezahlt (ohne Zahlungen im Papierkorb)
  async decorate(recs, { tx }) {
    if (!recs.length) return;
    const r = await tx.query(
      `SELECT a.receipt_id, a.transaction_id, a.amount, t.booking_date::text AS d, t.counterparty FROM payment_allocation a
       JOIN payment_transaction t ON t.id = a.transaction_id WHERE t.deleted_at IS NULL AND a.receipt_id = ANY($1::uuid[]) ORDER BY t.booking_date, a.position`,
      [recs.map((x) => x.id)],
    );
    // Vorlage mit wiederkehrender Rechnung (Markierung in Liste und Editor)
    const rec2 = new Set(
      (await tx.query("SELECT DISTINCT receipt_id::text AS id FROM receipt_delivery_rule WHERE mode = 'invoice' AND state IN ('active','blocked') AND receipt_id = ANY($1::uuid[])", [recs.map((x) => x.id)])).rows.map((x) => x.id as string),
    );
    for (const rec of recs) {
      rec.assignedPayments = r.rows.filter((x) => x.receipt_id === rec.id).map((x) => ({ transactionId: x.transaction_id as string, date: x.d as string, amount: Number(x.amount), counterparty: x.counterparty as string }));
      rec.recurringTemplate = rec2.has(rec.id);
    }
    // Verweise zwischen Original und Kopie mit anderem Typ (Regel 165), ohne Belege im Papierkorb
    const chain = await tx.query(
      `WITH RECURSIVE up(id, source) AS (
         SELECT id, source_receipt_id FROM receipt WHERE id = ANY($1::uuid[])
         UNION SELECT r.id, r.source_receipt_id FROM up JOIN receipt r ON r.id = up.source
       ), chain(id) AS (
         SELECT id FROM up WHERE source IS NULL
         UNION SELECT r.id FROM chain JOIN receipt r ON r.source_receipt_id = chain.id
       )
       SELECT r.id::text, r.type, coalesce(r.number, '') AS number, r.source_receipt_id::text AS "sourceId", r.deleted_at IS NOT NULL AS deleted
         FROM receipt r JOIN chain USING (id) ORDER BY r.created_at, r.type DESC, r.number`,
      [recs.map((x) => x.id)],
    );
    if (chain.rows.some((x) => x.sourceId)) for (const rec of recs) Object.assign(rec, receiptLinks(rec.id, chain.rows));
    await decorateFiling(recs, tx);
    await decorateShopDelivery(recs, tx);
  },
  listExpr: {
    shopDelivery: DELIVERY_LIST_SQL,
    customer: contactNameOf('t.contact_id'),
    notes: lightTextSql('t.intro_text'),
    status: labelExpr('t.status', RECEIPT_STATUS_TEXT),
    // G16: Typ und Zahlungsstatus als Text (Filter, Sortierung)
    type: labelExpr('t.type', RECEIPT_TYPE_TEXT),
    // wie in der Liste angezeigt: eine unbezahlte Rechnung nach ihrer Fälligkeit ist überfällig (isReceiptOverdue)
    // erst beim Abfragen: „heute“ richtet sich nach der Zeitzone des Landes
    get paymentStatus() {
      return `(CASE WHEN t.type = 'invoice' AND t.status <> 'cancelled' AND t.payment_status <> 'paid' AND t.due_date < (now() AT TIME ZONE '${regionTimeZone()}')::date THEN ${sqlLit(`${PAYMENT_STATUS_TEXT.overdue} overdue`)} ELSE ${labelExpr('t.payment_status', PAYMENT_STATUS_TEXT)} END)`;
    },
    origin: labelExpr('t.origin', RECEIPT_ORIGIN_TEXT),
    receiptDate: 't.receipt_date::text',
    dueDate: 't.due_date::text',
    serviceFrom: 't.service_from::text',
    serviceTo: 't.service_to::text',
  },
  searchKeys: ['subject', 'number', 'customer'],
  // Originalbeleg gehört nur zum Ursprungsbeleg
  duplicate: (d) => {
    if (repeatsReceiptNumber(d as unknown as Receipt)) d.subject = ''; // Betreff = alte Nummer: prepare setzt die neue
    d.originalFileId = null;
    d.filingYear = null;
    // versendete PDFs ebenso
    d.fileIds = (d.fileIds as string[]).filter((id) => !(d.sentFileIds as string[] | undefined)?.includes(id));
    d.positions = (d.positions as ReceiptPosition[]).map(withoutSource); // die Leistungen bleiben beim Ursprungsbeleg
  },
  titleExpr: `trim(coalesce(t.number, 'Beleg') || ' ' || t.subject)`,
  title: (r) => `${r.number || 'Beleg'} ${r.subject}`.trim(),
  href: (id) => `#/receipts/${id}?module=business`,
  complete: (r, existing, { tx, actor, takeover }) => completeReceiptPositions(tx, articles as never, r, existing, actor, takeover),
  async validate(r, existing, { tx, manual }) {
    // Betreff leer → Belegnummer (prepare, Entscheid 14.12.2026)
    const errs: FieldError[] = manual ? positionIssues(r.positions, existing?.positions) : [];
    // Altversion: Originalbeleg nur beim Fremdbeleg, genau eine PDF/PNG/JPEG-Datei
    if (r.originalFileId) {
      if (r.origin !== 'received') errs.push({ field: 'originalFileId', message: 'Ein Originalbeleg kann nur bei einem Fremdbeleg hinzugefügt werden.' });
      const f = (await tx.query('SELECT mime_type FROM file WHERE id = $1 AND deleted_at IS NULL', [r.originalFileId])).rows[0];
      if (!f) errs.push({ field: 'originalFileId', message: 'Originalbeleg nicht gefunden.' });
      else if (!(ORIGINAL_RECEIPT_MIME as readonly string[]).includes(f.mime_type)) errs.push({ field: 'originalFileId', message: 'Originalbeleg muss PDF, PNG oder JPEG sein.' });
    }
    if (r.contactId) {
      const c = await tx.query('SELECT 1 FROM contact WHERE id = $1 AND deleted_at IS NULL', [r.contactId]);
      if (!c.rowCount) errs.push({ field: 'contactId', message: 'Kontakt existiert nicht.' });
    }
    if (r.billingAddressId) {
      const a = await tx.query('SELECT 1 FROM address WHERE id = $1 AND contact_id = $2', [r.billingAddressId, r.contactId]);
      if (!a.rowCount) errs.push({ field: 'billingAddressId', message: 'Die Adresse gehört nicht zum gewählten Kontakt.' });
    }
    if (!/^[A-Z]{3}$/.test(r.currency)) errs.push({ field: 'currency', message: 'Währung als ISO-Code (z. B. CHF).' });
    else if (!allowedOrUnchanged(r.currency, currenciesFor((await loadModuleCountries(tx)).receipts), existing ? [existing.currency] : []))
      errs.push({ field: 'currency', message: `Währung ${r.currency} gehört zu keinem Land der Beleg-Länderauswahl.` });
    // G03: manuell gewählter QR-Standard muss zu Bankverbindung und Währung passen
    if (r.qrStandard === 'swiss' || r.qrStandard === 'epc') {
      const b = r.bankAccountId ? await tx.query('SELECT iban, sepa_enabled, bic FROM bank_account WHERE id = $1 AND deleted_at IS NULL', [r.bankAccountId]) : null;
      if (!b?.rowCount) errs.push({ field: 'qrStandard', message: 'Für einen Zahlungs-QR ist eine Bankverbindung nötig.' });
      else {
        const o = qrStandardOptions({ iban: b.rows[0].iban, currency: r.currency, sepaEnabled: b.rows[0].sepa_enabled, bic: b.rows[0].bic });
        if (!o.allowed.includes(r.qrStandard)) errs.push({ field: 'qrStandard', message: o.blocked[r.qrStandard] ?? 'QR-Standard nicht zulässig.' });
      }
    }
    if (r.servicePeriod && !/^\d{4}-(0[1-9]|1[0-2])$/.test(r.servicePeriod)) errs.push({ field: 'servicePeriod', message: 'Leistungszeitraum als Monat (JJJJ-MM).' });
    if (r.filingYear && (r.filingYear < 1990 || r.filingYear > 2100)) errs.push({ field: 'filingYear', message: 'Jahr zwischen 1990 und 2100.' });
    if (r.serviceFrom && r.serviceTo && r.serviceTo < r.serviceFrom) errs.push({ field: 'serviceTo', message: '„Leistung bis“ liegt vor „Leistung von“.' });
    r.positions.forEach((p, i) => {
      if (p.vatPercent != null && (p.vatPercent < 0 || p.vatPercent > 100)) errs.push({ field: `positions.${i}.vatPercent`, message: 'MWST muss zwischen 0 und 100 % liegen.' });
      if (p.discountPercent != null && (p.discountPercent < 0 || p.discountPercent > 100)) errs.push({ field: `positions.${i}.discountPercent`, message: 'Rabatt muss zwischen 0 und 100 % liegen.' });
      if (p.discountAmount != null && p.discountAmount < 0) errs.push({ field: `positions.${i}.discountPercent`, message: 'Rabatt darf nicht negativ sein.' });
      p.parts?.forEach((x, k) => x.quantity! < 0 && errs.push({ field: `positions.${i}.parts.${k}.quantity`, message: 'Menge darf nicht negativ sein.' }));
      if (p.parts && !partOrderOk(p.parts)) errs.push({ field: `positions.${i}.parts`, message: 'Ein Unterteil gehört zu keiner Komponente dieser Position.' });
      if (p.discountAmount != null && p.discountPercent != null) errs.push({ field: `positions.${i}.discountPercent`, message: 'Rabatt entweder als Betrag oder in %, nicht beides.' });
    });
    return errs;
  },
  /** R06: Server- und Instanzposition haben kein Titelfeld; Abschnitte/Texte ohne MWST (O7). */
  normalize(r) {
    if (!r.qrStandard) r.qrStandard = 'auto'; // ältere Clients/Sicherungen ohne Feld
    for (const p of Array.isArray(r.positions) ? r.positions : []) {
      if (p && typeof p === 'object' && (p.kind === 'server' || p.kind === 'instance')) p.title = '';
      if (p && typeof p === 'object' && (p.kind === 'section' || p.kind === 'text')) p.vatPercent = null;
      if (!p || typeof p !== 'object') continue;
      p.showParts ??= false;
      p.partsCalculated ??= false;
      for (const x of Array.isArray(p.parts) ? p.parts : []) if (x && typeof x === 'object') Object.assign(x, { quantity: x.quantity ?? 0, group: x.group || 'material' });
    }
  },
  /**
   * G18: Nummer beim Anlegen aus Typ und Erstellungszeit (Zürich), danach unveränderlich; gleiche Sekunde → „-2“ …
   * Eine Transaktionssperre serialisiert die Vergabe (die Spalte ist zusätzlich eindeutig).
   */
  async prepare(r, existing, { tx }) {
    // Betreff leer → Belegnummer übernehmen (überschreibbar, Entscheid 14.12.2026)
    // Rechnung über 0 ist sofort erledigt (Regel 151)
    const settled = freeInvoiceStatus(r, existing);
    const free = settled ? { payment_status: settled.paymentStatus, paid_on: settled.paidOn } : {};
    const subject = (n: string) => ({ ...(r.subject?.trim() ? {} : { subject: n }), ...free });
    if (existing?.number) {
      // Belegtyp geändert, noch nicht versendet: Kürzel der Nummer anpassen (Entscheid 14.12.2026)
      const base = RECEIPT_RENUMBER_STATUS.includes(existing.status) ? retypeReceiptNumber(existing.number, r.type) : null;
      if (!base) return subject(existing.number);
      await tx.query(`SELECT pg_advisory_xact_lock(hashtext('cmx.receipt_number'))`);
      const taken = new Set((await tx.query(`SELECT number FROM receipt WHERE (number = $1 OR number LIKE $1 || '-%') AND id <> $2`, [base, existing.id])).rows.map((x) => x.number as string));
      const number = uniqueReceiptNumber(base, (n) => taken.has(n));
      // automatisch übernommener Betreff (= alte Nummer) zieht mit
      return { number, ...free, ...(!r.subject?.trim() || r.subject.trim() === existing.number ? { subject: number } : {}) };
    }
    await tx.query(`SELECT pg_advisory_xact_lock(hashtext('cmx.receipt_number'))`);
    const base = receiptNumberBase(r.type, new Date());
    const taken = new Set((await tx.query(`SELECT number FROM receipt WHERE number = $1 OR number LIKE $1 || '-%'`, [base])).rows.map((x) => x.number as string));
    const number = uniqueReceiptNumber(base, (n) => taken.has(n));
    return { number, ...subject(number) };
  },
  /** Erste Rechnung an einen Kontakt: leeres „Kunde seit“ erhält das Rechnungsdatum (17.12.2026). */
  async after(rec, _input, existing, { tx, actor }) {
    await syncServiceClaims(tx, rec, existing, actor);
    await keepSentFiles(tx, rec.id);
    await fileReceiptDocuments(tx, rec);
    if (rec.type !== 'invoice' || rec.area === 'purchase' || rec.status === 'cancelled' || !rec.contactId || !rec.receiptDate) return;
    await tx.query('UPDATE contact SET customer_since = $2, version = version + 1, updated_at = now(), updated_by = $3 WHERE id = $1 AND customer_since IS NULL AND deleted_at IS NULL', [rec.contactId, rec.receiptDate, actor.user.id]);
  },
  /** Papierkorb gibt die verrechneten Leistungen frei; beim Wiederherstellen müssen sie noch offen sein. */
  async afterTouch(rec, action, { tx, actor }) {
    // Vorher lag der Beleg im Papierkorb und verrechnete nichts: Festpreise werden neu geprüft
    if (action !== 'archive') await syncServiceClaims(tx, rec, action === 'restore' ? { ...rec, deletedAt: rec.updatedAt } : rec, actor);
    // PDF aus dem Postfach: ohne Beleg gehört es zurück nach «Noch zu prüfen»
    if (action === 'delete') await reviewReceiptDocuments(tx, rec);
    if (action === 'restore') await fileReceiptDocuments(tx, rec);
  },
};
/* ================================================================== Zahlungen */
/** Art des Kontos für den Listenfilter, gleich wie in der Oberfläche (isQrIban, isSepaIban) */
const BANK_IBAN = `upper(regexp_replace(t.iban, '\\s', '', 'g'))`;
const BANK_KIND = `(CASE WHEN ${BANK_IBAN} ~ '^(CH|LI)[0-9]{2}3[01][0-9]{15}$' THEN 'QR-IBAN qr' WHEN t.sepa_enabled AND left(${BANK_IBAN}, 2) IN (${[...SEPA_IBAN_COUNTRIES].map(sqlLit).join(', ')}) THEN 'IBAN · SEPA sepa' ELSE 'IBAN iban' END)`;
export const bankAccounts: EntityDef<BankAccount, BankAccountInput> = {
  resource: 'bank-accounts',
  entity: 'bankaccount',
  module: 'payments',
  table: 'bank_account',
  cols: [text('label', 'label'), text('bankName', 'bank_name'), text('iban', 'iban'), text('currency', 'currency'), text('holder', 'holder'), bool('active', 'active'), bool('isDefault', 'is_default'), bool('sepaEnabled', 'sepa_enabled'), text('bic', 'bic'), ref('responsibleUserId', 'responsible_user_id')],
  children: [noteChild('bankAccount')],
  listExpr: {
    active: `(CASE WHEN t.active THEN 'ja true' ELSE 'nein false' END)`,
    kind: BANK_KIND,
  },
  searchKeys: ['label', 'iban'],
  titleExpr: 't.label',
  title: (b) => b.label,
  href: (id) => `#/bank-accounts/${id}?module=business`,
  validate: (b) => {
    const e = b.label.trim() && b.iban.trim() ? [] : [{ field: 'iban', message: 'Bezeichnung und IBAN sind erforderlich.' }];
    if (b.iban.trim() && !/^[A-Z]{2}\d{2}[A-Z0-9 ]{10,40}$/.test(b.iban.trim().toUpperCase())) e.push({ field: 'iban', message: 'Ungültige IBAN.' });
    if (!/^[A-Z]{3}$/.test(b.currency)) e.push({ field: 'currency', message: 'Währung als ISO-Code (z. B. CHF).' });
    if (b.isDefault && !b.active) e.push({ field: 'isDefault', message: 'Eine inaktive Bank kann nicht Standard sein.' });
    if (b.bic.trim() && !isValidBic(b.bic)) e.push({ field: 'bic', message: 'BIC ungültig (8 oder 11 Zeichen, z. B. UBSWCHZH80A).' });
    return e;
  },
  normalize(b) {
    if (b.sepaEnabled === undefined || b.sepaEnabled === null) b.sepaEnabled = true; // ältere Sicherungen ohne Feld
  },
  // G39: neue Standardbank löst die bisherige ab (gleiche Transaktion, Version erhöht → Konflikterkennung bleibt korrekt)
  async prepare(b, existing, { tx }) {
    if (b.isDefault) await tx.query('UPDATE bank_account SET is_default = false, version = version + 1, updated_at = now() WHERE is_default AND deleted_at IS NULL AND id <> $1', [existing?.id ?? '00000000-0000-0000-0000-000000000000']);
    return {};
  },
  duplicate: (d) => {
    d.isDefault = false;
  },
};

const PAYMENT_STATUS_LABEL = { not_recorded: 'nicht erfasst', open: 'offen', partial: 'teilweise bezahlt', paid: 'bezahlt', overdue: 'überfällig' } as const;
/** Zahlungsstatus der betroffenen Belege nach geänderten Zuordnungen nachführen (bezahlt / teilweise / wieder offen). */
export async function syncReceiptPayments(tx: Tx, ids: (string | null | undefined)[], actor: Actor): Promise<void> {
  const uniq = [...new Set(ids.filter((x): x is string => !!x))];
  if (!uniq.length) return;
  for (const r of await loadRecords<Receipt>(tx, receipts as never, uniq, actor)) {
    const next = derivedPaymentStatus(r);
    if (!next) continue;
    await tx.query('UPDATE receipt SET payment_status = $2, paid_on = $3, version = version + 1, updated_at = now(), updated_by = $4 WHERE id = $1', [r.id, next.paymentStatus, next.paidOn, actor.user.id]);
    await audit(tx, actor, 'receipt', r.id, 'update', `${r.number || r.subject}: Zahlungsstatus ${PAYMENT_STATUS_LABEL[next.paymentStatus]} (Zahlungszuordnung)`);
  }
}

export const transactions: EntityDef<PaymentTransaction, PaymentTransactionInput> = {
  resource: 'transactions',
  entity: 'transaction',
  module: 'payments',
  table: 'payment_transaction',
  cols: [ref('bankAccountId', 'bank_account_id'), date('bookingDate', 'booking_date', false), num('amount', 'amount', false), text('currency', 'currency'), text('counterparty', 'counterparty'), { f: 'counterpartyIban', c: 'counterparty_iban', t: 'text', readOnly: true }, text('reference', 'reference'), ref('receiptId', 'receipt_id'), { f: 'externalRef', c: 'external_ref', t: 'text', readOnly: true }, { f: 'camtImportId', c: 'camt_import_id', t: 'uuid', nullable: true, readOnly: true }, ref('reversalOfId', 'reversal_of_id'), date('valueDate', 'value_date'), text('purpose', 'purpose'), ref('contactId', 'contact_id'), ref('responsibleUserId', 'responsible_user_id')],
  children: [{ f: 'allocations', table: 'payment_allocation', fk: 'transaction_id', position: 'position', cols: [ID, ref('receiptId', 'receipt_id', { nullable: false }), num('amount', 'amount', false)] }, noteChild('transaction')],
  listExpr: {
    receipt: `(SELECT concat_ws(' · ', nullif(r.number, ''), nullif(r.subject, '')) FROM receipt r WHERE r.id = t.receipt_id)`,
    bankAccount: '(SELECT b.label FROM bank_account b WHERE b.id = t.bank_account_id)',
    state: `(CASE WHEN t.reversal_of_id IS NOT NULL THEN 'Rückbuchung' WHEN NOT EXISTS (SELECT 1 FROM payment_allocation a WHERE a.transaction_id = t.id) THEN 'Ungeklärt'
      WHEN t.amount = (SELECT sum(a.amount) FROM payment_allocation a WHERE a.transaction_id = t.id) THEN 'Zugeordnet' ELSE 'Teilzuordnung' END)`,
    remaining: `(t.amount - coalesce((SELECT sum(a.amount) FROM payment_allocation a WHERE a.transaction_id = t.id), 0))::text`,
    bookingDate: 't.booking_date::text',
  },
  searchKeys: ['counterparty', 'reference', 'purpose'],
  titleExpr: `t.booking_date::text || ' ' || t.counterparty`,
  title: (t) => `${t.bookingDate} ${t.counterparty}`,
  href: (id) => `#/payments/${id}?module=business`,
  // Ältere Clients setzen nur receiptId → eine Zuordnung über den ganzen Betrag; sonst ist receiptId der erste Beleg
  normalize(t) {
    if (!Array.isArray(t.allocations)) t.allocations = [];
    if (!t.allocations.length && t.receiptId && typeof t.amount === 'number' && t.amount !== 0) t.allocations = [{ id: randomUUID(), receiptId: t.receiptId, amount: t.amount }];
    t.receiptId = t.allocations[0]?.receiptId ?? null;
  },
  async validate(t, existing, { tx, takeover }) {
    const errs: FieldError[] = /^[A-Z]{3}$/.test(t.currency) ? [] : [{ field: 'currency', message: 'Währung als ISO-Code (z. B. CHF).' }];
    if (!takeover) errs.push(...amountIssues(t, existing));
    const ids = t.allocations.map((a) => a.receiptId).filter((x) => typeof x === 'string');
    const rs = ids.length ? (await tx.query('SELECT id, currency FROM receipt WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL', [ids])).rows : [];
    errs.push(...allocationIssues(t, rs as { id: string; currency: string }[]));
    if (t.reversalOfId) {
      if (existing && t.reversalOfId === existing.id) errs.push({ field: 'reversalOfId', message: 'Eine Transaktion kann sich nicht selbst zurückbuchen.' });
      const o = await tx.query('SELECT amount FROM payment_transaction WHERE id = $1 AND deleted_at IS NULL', [t.reversalOfId]);
      if (!o.rowCount) errs.push({ field: 'reversalOfId', message: 'Ursprüngliche Zahlung nicht gefunden.' });
      else if (t.amount >= 0) errs.push({ field: 'amount', message: 'Eine Rückbuchung ist eine Belastung (negativer Betrag).' });
    }
    return errs;
  },
  after: (rec, _input, existing, { tx, actor }) => syncReceiptPayments(tx, [...(existing?.allocations ?? []), ...rec.allocations].map((a) => a.receiptId), actor),
  afterTouch: (rec, action, { tx, actor }) => (action === 'archive' ? undefined : syncReceiptPayments(tx, rec.allocations.map((a) => a.receiptId), actor)),
  // Eine Kopie ist eine neue Zahlung: Zuordnungen nicht übernehmen (sonst doppelt bezahlt)
  duplicate: (d) => {
    d.allocations = [];
    d.receiptId = null;
    withoutNotes(d);
  },
};

/* ================================================================== Inventar */
const partStatusCol: Col = oneOf('partStatus', 'part_status', INVENTORY_PART_STATUSES);
export const inventory: EntityDef<InventoryItem, InventoryItemInput> = {
  resource: 'inventory',
  entity: 'inventory',
  module: 'inventory',
  table: 'inventory_item',
  cols: [
    { f: 'inventoryNumber', c: 'inventory_number', t: 'text', readOnly: true },
    text('name', 'name'),
    ref('categoryId', 'category_id', { lookup: 'inventory.category' }),
    ref('subcategoryId', 'subcategory_id', { lookup: 'inventory.subcategory' }),
    ref('manufacturerId', 'manufacturer_id', { lookup: 'inventory.manufacturer' }),
    text('model', 'model'),
    text('serialNumber', 'serial_number'),
    light('description', 'description'),
    ref('conditionId', 'condition_id', { lookup: 'inventory.condition' }),
    partStatusCol,
    date('purchaseDate', 'purchase_date'),
    num('purchasePrice', 'purchase_price'),
    ref('supplierContactId', 'supplier_contact_id'),
    date('warrantyUntil', 'warranty_until'),
    ref('contactId', 'contact_id'),
    ref('locationId', 'location_id', { lookup: 'inventory.location' }),
    ref('assignedToUserId', 'assigned_to_user_id'),
    ref('responsibleUserId', 'responsible_user_id'),
    int('diskCount', 'disk_count'),
    num('sizeGb', 'size_gb'),
    ref('osId', 'os_id', { lookup: 'inventory.os' }),
    { f: 'ipAddress', c: 'ip_address', t: 'inet' },
    { f: 'deviceId', c: 'device_id', t: 'uuid', nullable: true, readOnly: true },
    ref('articleId', 'article_id'),
    { f: 'pageKey', c: 'page_key', t: 'text', readOnly: true },
  ],
  children: [noteChild('inventory')],
  sets: [
    { f: 'tags', table: 'inventory_item_tag', fk: 'item_id', vc: 'tag', t: 'text' },
    { f: 'fileIds', table: 'file_link', fk: 'entity_id', vc: 'file_id', t: 'uuid', fixed: { entity_type: 'inventory' }, position: 'position' },
  ],
  listExpr: {
    category: lookupLabelOf('t.category_id'),
    condition: lookupLabelOf('t.condition_id'),
    partStatus: labelExpr('t.part_status', PART_STATUS_TEXT),
    supplier: contactNameOf('t.supplier_contact_id'),
    contact: contactNameOf('t.contact_id'),
    assigned: userNameOf('t.assigned_to_user_id'),
    set: `(SELECT d.set_number || ' ' || d.name FROM inventory_device d WHERE d.id = t.device_id)`,
  },
  searchKeys: ['inventoryNumber', 'name', 'serialNumber', 'model'],
  titleExpr: `t.inventory_number || ' ' || t.name`,
  title: (i) => `${i.inventoryNumber} ${i.name}`,
  href: (id) => `#/inventory/${id}?module=inventory`,
  validate: (i) => {
    const e = required(!!i.name.trim(), 'name', 'Bezeichnung ist erforderlich.');
    if (i.sizeGb != null && i.sizeGb < 0) e.push({ field: 'sizeGb', message: 'Grösse muss eine positive Zahl sein.' });
    if (i.diskCount != null && i.diskCount < 0) e.push({ field: 'diskCount', message: 'Anzahl darf nicht negativ sein.' });
    if (i.purchasePrice != null && i.purchasePrice < 0) e.push({ field: 'purchasePrice', message: 'Kaufpreis darf nicht negativ sein.' });
    if (i.purchaseDate && i.warrantyUntil && i.warrantyUntil < i.purchaseDate) e.push({ field: 'warrantyUntil', message: 'Garantie endet vor dem Kaufdatum.' });
    return e;
  },
};

export const devices: EntityDef<InventoryDevice, InventoryDeviceInput> = {
  resource: 'inventory-devices',
  entity: 'device',
  module: 'inventory',
  table: 'inventory_device',
  cols: [{ f: 'setNumber', c: 'set_number', t: 'text', readOnly: true }, text('name', 'name'), light('description', 'description'), ref('responsibleUserId', 'responsible_user_id')],
  children: [noteChild('device')],
  listExpr: {
    components: `(SELECT count(*)::text FROM inventory_item i WHERE i.device_id = t.id AND i.deleted_at IS NULL)`,
    state: labelExpr("(SELECT CASE count(DISTINCT i.part_status) WHEN 0 THEN 'empty' WHEN 1 THEN min(i.part_status) ELSE 'mixed' END FROM inventory_item i WHERE i.device_id = t.id AND i.deleted_at IS NULL AND NOT i.archived)", SET_STATE_TEXT),
  },
  searchKeys: ['setNumber', 'name'],
  titleExpr: `t.set_number || ' ' || t.name`,
  title: (d) => `${d.setNumber} ${d.name}`,
  href: (id) => `#/inventory-sets/${id}?module=inventory`,
  async decorate(recs, { tx }) {
    if (!recs.length) return;
    const r = await tx.query('SELECT id, device_id FROM inventory_item WHERE device_id = ANY($1::uuid[]) ORDER BY inventory_number COLLATE cmx_sort', [recs.map((d) => d.id)]);
    for (const d of recs) d.componentIds = r.rows.filter((x) => x.device_id === d.id).map((x) => x.id);
  },
  async validate(d, existing, { tx }) {
    const e = required(!!d.name.trim(), 'name', 'Name ist erforderlich.');
    const ids = Array.isArray(d.componentIds) ? d.componentIds : [];
    if (!Array.isArray(d.componentIds)) e.push({ field: 'componentIds', message: 'Liste erwartet.' });
    if (ids.length) {
      const r = await tx.query('SELECT id, inventory_number, device_id FROM inventory_item WHERE id = ANY($1::uuid[]) FOR UPDATE', [ids]);
      if (r.rowCount !== new Set(ids).size) e.push({ field: 'componentIds', message: 'Komponente existiert nicht.' });
      const taken = r.rows.filter((x) => x.device_id && x.device_id !== existing?.id);
      if (taken.length) e.push({ field: 'componentIds', message: `${taken.map((t) => t.inventory_number).join(', ')} gehört bereits zu einem anderen Gerät.` });
    }
    return e;
  },
  // Komponentenzuordnung (inventory_item.device_id) in derselben Transaktion synchronisieren
  async after(dev, input, _existing, { tx }) {
    await tx.query('UPDATE inventory_item SET device_id = NULL, version = version + 1, updated_at = now() WHERE device_id = $1 AND NOT (id = ANY($2::uuid[]))', [dev.id, input.componentIds]);
    await tx.query('UPDATE inventory_item SET device_id = $1, version = version + 1, updated_at = now() WHERE id = ANY($2::uuid[]) AND device_id IS DISTINCT FROM $1', [dev.id, input.componentIds]);
  },
};

export const handovers: EntityDef<InventoryHandover, InventoryHandoverInput> = {
  resource: 'inventory-handovers',
  entity: 'handover',
  module: 'inventory',
  table: 'inventory_handover',
  cols: [oneOf('kind', 'kind', ['issue', 'sale', 'return']), ref('deviceId', 'device_id'), ref('contactId', 'contact_id'), ref('userId', 'user_id'), date('plannedDate', 'planned_date'), date('actualDate', 'actual_date'), ref('performedByUserId', 'performed_by_user_id'), text('accessories', 'accessories'), light('note', 'note')],
  children: [noteChild('handover')],
  sets: [{ f: 'itemIds', table: 'inventory_handover_item', fk: 'handover_id', vc: 'item_id', t: 'uuid' }],
  listExpr: {
    kind: `(CASE t.kind WHEN 'issue' THEN 'Ausgabe issue' WHEN 'sale' THEN 'Verkauf sale' ELSE 'Rückgabe return' END)`,
    contact: `concat_ws(' · ', ${contactNameOf('t.contact_id')}, ${userNameOf('t.user_id')})`,
    user: userNameOf('t.user_id'),
    performer: userNameOf('t.performed_by_user_id'),
    items: `(SELECT count(*)::text FROM inventory_handover_item x WHERE x.handover_id = t.id)`,
    pdf: `''`,
  },
  searchKeys: ['accessories', 'note'],
  titleExpr: `(CASE t.kind WHEN 'issue' THEN 'Ausgabe ' WHEN 'sale' THEN 'Verkauf ' ELSE 'Rückgabe ' END) || coalesce(t.actual_date, t.planned_date)::text`,
  title: (h) => `${HANDOVER_KIND_TEXT[h.kind] ?? 'Übergabe'} ${h.actualDate ?? h.plannedDate ?? ''}`.trim(),
  href: () => '#/inventory-handovers?module=inventory',
  normalize(h) {
    if (h.userId === undefined) h.userId = null;
  },
  validate: (h) => {
    const e: FieldError[] = h.itemIds?.length || h.deviceId ? [] : [{ field: 'itemIds', message: 'Mindestens ein Gerät oder ein Set auswählen.' }];
    if (h.kind === 'sale' && !h.contactId) e.push({ field: 'contactId', message: 'Für einen Verkauf einen Kunden wählen.' });
    return e;
  },
  /**
   * O6 (bestätigt, erweitert 17.12.2026): mit tatsächlichem Datum Ausgabe → verliehen (Kunde und/oder Mitarbeiter),
   * Verkauf → verkauft (Kunde), Rückgabe → Lager (Zuordnung leer). Gestohlen, defekt, verloren, entsorgt und
   * in Reparatur bleiben stehen.
   */
  async after(h, _input, _existing, { tx, restore }) {
    // Datensicherung: Status und Zuordnung der Geräte stehen in deren eigener Liste, alte Übergaben überschreiben sie nicht
    if (!h.actualDate || restore) return;
    const status = h.kind === 'issue' ? 'lent' : h.kind === 'sale' ? 'sold' : 'stock';
    const contact = h.kind === 'return' ? null : h.contactId;
    const user = h.kind === 'issue' ? (h.userId ?? null) : null;
    await tx.query(
      `UPDATE inventory_item SET part_status = $2, contact_id = $3, assigned_to_user_id = $4, version = version + 1, updated_at = now()
       WHERE id = ANY($1::uuid[]) AND NOT (part_status = ANY($5::text[]))
         AND (part_status <> $2 OR contact_id IS DISTINCT FROM $3 OR assigned_to_user_id IS DISTINCT FROM $4)`,
      [h.itemIds, status, contact, user, INVENTORY_STICKY_STATUSES],
    );
  },
};

/* ================================================================== Dateien */
/** Titel des Datensatzes, dem eine Datei zugeordnet ist (Alias `l` = file_link) */
const LINK_TITLE = `CASE l.entity_type
  WHEN 'contact' THEN (SELECT display_name FROM contact WHERE id = l.entity_id)
  WHEN 'article' THEN (SELECT title FROM article WHERE id = l.entity_id)
  WHEN 'receipt' THEN (SELECT coalesce(number, subject) FROM receipt WHERE id = l.entity_id)
  WHEN 'project' THEN (SELECT name FROM project WHERE id = l.entity_id)
  WHEN 'ticket' THEN (SELECT coalesce(number, subject) FROM ticket WHERE id = l.entity_id)
  WHEN 'inventory' THEN (SELECT name FROM inventory_item WHERE id = l.entity_id)
  WHEN 'server' THEN (SELECT name FROM server WHERE id = l.entity_id)
  WHEN 'knowledge' THEN (SELECT title FROM knowledge_entry WHERE id = l.entity_id)
  ELSE 'Übergabe' END`;
export const files: EntityDef<FileRecord, FileInput> = {
  resource: 'files',
  entity: 'file',
  module: 'files',
  table: 'file',
  creatable: false,
  cols: [
    text('name', 'name'),
    { f: 'mimeType', c: 'mime_type', t: 'text', readOnly: true },
    { f: 'sizeBytes', c: 'size_bytes', t: 'int', readOnly: true },
    oneOf('area', 'area', ['files', 'images', 'videos', 'projects', 'support', 'emails', 'business', 'office', 'dms']),
    ref('folderId', 'folder_id'),
    { f: 'uploadedAt', c: 'uploaded_at', t: 'text', readOnly: true },
    { f: 'modifiedAt', c: 'modified_at', t: 'text', readOnly: true },
    { f: 'revision', c: 'revision', t: 'int', readOnly: true },
    // 6.4 DMS-Angaben wie Altversion (Metadaten)
    ref('documentTypeId', 'document_type_id', { lookup: 'file.documentType' }),
    text('correspondent', 'correspondent'),
    date('documentDate', 'document_date'),
    light('description', 'description'),
  ],
  sets: [{ f: 'tagIds', table: 'file_tag', fk: 'file_id', vc: 'lookup_id', t: 'uuid', lookup: 'file.tag' }],
  listExpr: {
    type: `lower(substring(t.name from '\\.([^.]+)$'))`,
    size: 'lpad(t.size_bytes::text, 15, \'0\')',
    tags: lookupSetLabels('file_tag', 'file_id'),
    folder: `coalesce(t.folder_id::text, 'root')`,
    // Einheitliche Dateien-Seite (15.12.2026): Typfilter (Mehrfachauswahl, s. anyOfFilters) und „ohne Zuordnung“
    kind: `(CASE WHEN t.mime_type LIKE 'image/%' THEN 'bild' WHEN t.mime_type LIKE 'video/%' THEN 'video' ELSE 'dokument' END)`,
    // «Zugeordnet»: nach Kunde, Beleg … filtern; ohne Zuordnung «nein»
    linked: `coalesce((SELECT 'ja ' || string_agg(coalesce(${LINK_TITLE}, ''), ' ') FROM file_link l WHERE l.file_id = t.id), 'nein')`,
    modifiedAt: `to_char(t.modified_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS')`,
    uploadedAt: `to_char(t.uploaded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS')`,
    documentType: `(SELECT label FROM lookup_value WHERE id = t.document_type_id)`,
    documentDate: `t.document_date::text`,
    // 6.4 Volltext: erkannter Text der aktuellen Inhaltsversion (OCR/Textextraktion)
    content: `(SELECT ft.content FROM file_text ft WHERE ft.file_id = t.id AND ft.revision = t.revision)`,
  },
  anyOfFilters: ['kind'],
  searchKeys: ['name', 'correspondent', 'description', 'content'],
  titleExpr: 't.name',
  title: (f) => f.name,
  href: (id) => `#/files?module=business&id=${id}`,
  async decorate(recs, { tx }) {
    if (!recs.length) return;
    const r = await tx.query('SELECT file_id, entity_type, entity_id FROM file_link WHERE file_id = ANY($1::uuid[]) ORDER BY entity_type, entity_id', [recs.map((f) => f.id)]);
    // „Zugeordnet“: Titel des ersten verknüpften Datensatzes (Kontakt, Ticket, Projekt …)
    const titles = new Map<string, string>();
    if (r.rows.length) {
      const tr = await tx.query(
        `SELECT l.entity_type, l.entity_id, ${LINK_TITLE} AS title
           FROM file_link l WHERE l.file_id = ANY($1::uuid[])`,
        [recs.map((f) => f.id)],
      );
      for (const x of tr.rows) titles.set(`${x.entity_type}:${x.entity_id}`, (x.title as string | null) ?? '');
    }
    for (const f of recs) {
      f.links = r.rows.filter((x) => x.file_id === f.id).map((x) => `${x.entity_type}:${x.entity_id}`);
      const first = r.rows.find((x) => x.file_id === f.id);
      f.linkTitle = first ? (titles.get(`${first.entity_type}:${first.entity_id}`) ?? '') : '';
      f.uploadedAt = new Date(f.uploadedAt).toISOString();
      f.modifiedAt = new Date(f.modifiedAt).toISOString();
      // Bilder als Vorschau, abspielbare Videos für den Video-Player (6.4)
      f.previewUrl = f.mimeType.startsWith('image/') || PLAYABLE_VIDEO.test(f.mimeType) ? `/api/v1/files/${f.id}/content` : null;
    }
  },
  async validate(f, _existing, { tx }) {
    const e = required(!!f.name.trim(), 'name', 'Name ist erforderlich.');
    if (/[\\/\u0000]/.test(f.name)) e.push({ field: 'name', message: 'Name darf keine Pfadzeichen enthalten.' });
    if (f.correspondent.length > 255) e.push({ field: 'correspondent', message: 'Höchstens 255 Zeichen.' });
    if (f.description.length > 10000) e.push({ field: 'description', message: 'Höchstens 10 000 Zeichen.' });
    // Altversion CMX Files: Ordner muss existieren und zum Bereich der Datei gehören
    if (f.folderId) {
      const folder = (await tx.query('SELECT area FROM folder WHERE id = $1', [f.folderId])).rows[0];
      if (!folder) e.push({ field: 'folderId', message: 'Ordner nicht gefunden.' });
      else if (folder.area !== f.area) e.push({ field: 'folderId', message: 'Der Ordner gehört zu einem anderen Bereich.' });
    }
    return e;
  },
  prepare: () => ({ modified_at: new Date().toISOString() }),
  async after(f, input, _existing, { tx }) {
    await writeFileLinks(tx, f.id, input.links);
  },
};

export const LINK_RE = /^(contact|article|receipt|project|ticket|inventory|handover|server|knowledge):([0-9a-f-]{36})$/i;
export async function writeFileLinks(tx: import('./db/pool').Tx, fileId: string, links: unknown): Promise<void> {
  if (links === undefined) return;
  if (!Array.isArray(links) || links.some((l) => typeof l !== 'string' || !LINK_RE.test(l))) throw new ApiError('validation', 'Ungültige Dateiverknüpfung.', [{ field: 'links', message: 'Ungültige Verknüpfung.' }]);
  await tx.query('DELETE FROM file_link WHERE file_id = $1', [fileId]);
  for (const l of new Set(links as string[])) {
    const [, type, id] = LINK_RE.exec(l)!;
    await tx.query('INSERT INTO file_link (file_id, entity_type, entity_id, position) VALUES ($1, $2, $3, (SELECT coalesce(max(position) + 1, 0) FROM file_link WHERE entity_type = $2 AND entity_id = $3))', [fileId, type!.toLowerCase(), id!.toLowerCase()]);
  }
}

/* ================================================================== Projekte, Aufgaben, Tickets */
/** Originalfelder Schätzung / Pocket-ID-Gruppen (Projekte, Aufgaben): optional, Gruppen ohne Leerzeilen. */
function normalizeOriginalPlanning(x: Record<string, unknown>) {
  if (x.estimateMinutes === undefined || x.estimateMinutes === null) x.estimateMinutes = 0;
  if (Array.isArray(x.responsibleGroups)) x.responsibleGroups = x.responsibleGroups.map((g) => (typeof g === 'string' ? g.trim() : g)).filter((g) => g !== '');
}
/** Tags (Server, Instanzen): getrimmt, ohne Leere. */
function normalizeTags(x: Record<string, unknown>) {
  if (Array.isArray(x.tags)) x.tags = x.tags.map((g) => (typeof g === 'string' ? g.trim() : g)).filter((g) => g !== '');
}
const URL_RE = /^https?:\/\/[^\s/$.?#][^\s]*$/i;

export const projects: EntityDef<Project, ProjectInput> = {
  resource: 'projects',
  entity: 'project',
  module: 'projects',
  table: 'project',
  cols: [text('name', 'name'), light('description', 'description'), oneOf('status', 'status', ['planned', 'in_progress', 'done', 'on_hold']), ref('statusId', 'status_id', { lookup: 'project.status' }), int('progress', 'progress', false), date('startDate', 'start_date'), date('dueDate', 'due_date'), ref('contactId', 'contact_id'), ref('groupId', 'group_id', { lookup: 'project.group' }), ref('responsibleUserId', 'responsible_user_id'), oneOf('priority', 'priority', ['low', 'normal', 'high', 'urgent']), int('estimateMinutes', 'estimate_minutes', false), oneOf('billingMode', 'billing_mode', ['effort', 'fixed']), num('fixedPrice', 'fixed_price')],
  children: [noteChild('project')],
  sets: [
    { f: 'fileIds', table: 'file_link', fk: 'entity_id', vc: 'file_id', t: 'uuid', fixed: { entity_type: 'project' }, position: 'position' },
    { f: 'participantIds', table: 'project_participant', fk: 'project_id', vc: 'user_id', t: 'uuid', position: 'position' },
    { f: 'responsibleGroups', table: 'project_responsible_group', fk: 'project_id', vc: 'name', t: 'text', position: 'position' },
  ],
  listExpr: { priority: labelExpr('t.priority', PRIORITY_TEXT), responsible: userNameOf('t.responsible_user_id'), customer: contactNameOf('t.contact_id'), status: statusLabelExpr(PROJECT_STATUS_TEXT), statusId: 't.status_id::text', progress: "lpad(t.progress::text, 3, '0')" },
  searchKeys: ['name', 'description'],
  titleExpr: 't.name',
  title: (p) => p.name,
  href: (id) => `#/projects/${id}?module=projects`,
  validate: (p) => {
    const e = required(!!p.name.trim(), 'name', 'Name ist erforderlich.');
    if (p.startDate && p.dueDate && p.dueDate < p.startDate) e.push({ field: 'dueDate', message: 'Fälligkeit liegt vor dem Start.' });
    if (p.progress < 0 || p.progress > 100) e.push({ field: 'progress', message: 'Fortschritt 0–100 %.' });
    if (!Number.isInteger(p.estimateMinutes) || p.estimateMinutes! < 0 || p.estimateMinutes! > 10_000_000) e.push({ field: 'estimateMinutes', message: 'Geschätzte Arbeitszeit 0–10 000 000 Minuten.' });
    e.push(...projectBillingIssues(p));
    return e;
  },
  // Originalfelder (Migration 0065) sind für ältere Aufrufer und Sicherungen optional: Standard „Normal“ / 0 Minuten;
  // Pocket-ID-Gruppen ohne Leerzeilen
  normalize: (p) => {
    const x = p as unknown as Record<string, unknown>;
    if (x.priority === undefined || x.priority === null || x.priority === '') x.priority = 'normal';
    x.billingMode ||= 'effort';
    normalizeOriginalPlanning(x);
  },
  prepare: (p, existing, { tx }) => statusColumns(tx, 'project.status', p, existing),
  rowAccess: grantAccess('project'),
  duplicate: withoutNotes,
  async decorate(recs, { tx, actor }) {
    await decorateAccess('project', recs, tx, actor);
    const fixed = recs.filter((p) => p.billingMode === 'fixed');
    if (!fixed.length) return;
    const by = new Map((await tx.query(`SELECT p.id::text, ${fixedBilledSql()} AS billed FROM project p WHERE p.id = ANY($1::uuid[])`, [fixed.map((p) => p.id)])).rows.map((x) => [x.id as string, Number(x.billed)]));
    for (const p of fixed) p.fixedBilled = by.get(p.id) ?? 0;
  },
};

export const tasks: EntityDef<Task, TaskInput> = {
  resource: 'tasks',
  entity: 'task',
  module: 'tasks',
  table: 'task',
  cols: [text('title', 'title'), light('description', 'description'), oneOf('status', 'status', ['open', 'in_progress', 'done']), ref('statusId', 'status_id', { lookup: 'project.taskStatus' }), oneOf('priority', 'priority', ['low', 'normal', 'high', 'urgent']), ref('projectId', 'project_id'), date('startDate', 'start_date'), date('dueDate', 'due_date'), int('progress', 'progress', false), ref('responsibleUserId', 'responsible_user_id'), { f: 'timeSpentMinutes', c: 'time_spent_minutes', t: 'int', readOnly: true }, ref('parentTaskId', 'parent_task_id'), bool('isMilestone', 'is_milestone'), int('estimateMinutes', 'estimate_minutes', false)],
  children: [noteChild('task')],
  sets: [
    { f: 'dependsOnIds', table: 'task_dependency', fk: 'task_id', vc: 'requires_task_id', t: 'uuid', position: 'position' },
    { f: 'participantIds', table: 'task_participant', fk: 'task_id', vc: 'user_id', t: 'uuid', position: 'position' },
    { f: 'responsibleGroups', table: 'task_responsible_group', fk: 'task_id', vc: 'name', t: 'text', position: 'position' },
  ],
  // Originalfelder (Migration 0066) optional für ältere Aufrufer und Sicherungen
  normalize: (t) => normalizeOriginalPlanning(t as unknown as Record<string, unknown>),
  // G26: erfasste Zeit = Summe der Zeiteinträge (vom Server gepflegt, siehe timeEntries)
  rowAccess: grantAccess('task'),
  duplicate: withoutNotes,
  decorate: (recs, { tx, actor }) => decorateAccess('task', recs, tx, actor),
  prepare: (t, existing, { tx }) => statusColumns(tx, 'project.taskStatus', t, existing),
  listExpr: {
    parent: `(SELECT p.title FROM task p WHERE p.id = t.parent_task_id)`,
    parentTaskId: 't.parent_task_id::text',
    project: `(SELECT p.name FROM project p WHERE p.id = t.project_id)`,
    responsible: userNameOf('t.responsible_user_id'),
    status: statusLabelExpr(TASK_STATUS_TEXT),
    statusId: 't.status_id::text',
    priority: labelExpr('t.priority', PRIORITY_TEXT),
    responsibleUserId: 't.responsible_user_id::text',
    projectId: 't.project_id::text',
  },
  searchKeys: ['title'],
  titleExpr: 't.title',
  title: (t) => t.title,
  href: (id) => `#/tasks/${id}?module=projects`,
  async validate(t, existing, { tx }) {
    const e = required(!!t.title.trim(), 'title', 'Titel ist erforderlich.');
    if (t.progress < 0 || t.progress > 100) e.push({ field: 'progress', message: 'Fortschritt 0–100 %.' });
    if (!Number.isInteger(t.estimateMinutes) || t.estimateMinutes! < 0 || t.estimateMinutes! > 10_000_000) e.push({ field: 'estimateMinutes', message: 'Geschätzte Arbeitszeit 0–10 000 000 Minuten.' });
    const id = existing?.id ?? null;
    if (t.parentTaskId) {
      if (t.parentTaskId === id) e.push({ field: 'parentTaskId', message: 'Eine Aufgabe kann nicht ihre eigene Unteraufgabe sein.' });
      else if (id) {
        // keine Zyklen: die übergeordnete Aufgabe darf nicht unter dieser Aufgabe liegen
        const cyc = await tx.query(
          `WITH RECURSIVE up(id, parent) AS (SELECT id, parent_task_id FROM task WHERE id = $1 UNION SELECT t.id, t.parent_task_id FROM task t JOIN up ON t.id = up.parent) SELECT 1 FROM up WHERE id = $2`,
          [t.parentTaskId, id],
        );
        if (cyc.rowCount) e.push({ field: 'parentTaskId', message: 'Diese Zuordnung würde einen Kreis bilden.' });
      }
    }
    if (t.dependsOnIds?.length) {
      if (id && t.dependsOnIds.includes(id)) e.push({ field: 'dependsOnIds', message: 'Eine Aufgabe kann nicht von sich selbst abhängen.' });
      else if (id) {
        const cyc = await tx.query(
          `WITH RECURSIVE req(id) AS (SELECT unnest($1::uuid[]) UNION SELECT d.requires_task_id FROM task_dependency d JOIN req ON d.task_id = req.id) SELECT 1 FROM req WHERE id = $2`,
          [t.dependsOnIds, id],
        );
        if (cyc.rowCount) e.push({ field: 'dependsOnIds', message: 'Die Abhängigkeit würde einen Kreis bilden.' });
      }
    }
    return e;
  },
};

export const tickets: EntityDef<Ticket, TicketInput> = {
  resource: 'tickets',
  entity: 'ticket',
  module: 'tickets',
  table: 'ticket',
  cols: [{ f: 'number', c: 'number', t: 'textnull', readOnly: true }, text('subject', 'subject'), light('description', 'description'), oneOf('status', 'status', ['open', 'in_progress', 'waiting', 'closed']), ref('statusId', 'status_id', { lookup: 'project.ticketStatus' }), oneOf('priority', 'priority', ['low', 'normal', 'high', 'urgent']), ref('contactId', 'contact_id'), ref('projectId', 'project_id'), ref('serverId', 'server_id'), ref('groupId', 'group_id', { lookup: 'ticket.group' }), ref('responsibleUserId', 'responsible_user_id'), { f: 'timeSpentMinutes', c: 'time_spent_minutes', t: 'int', readOnly: true }, date('dueDate', 'due_date')],
  children: [noteChild('ticket')],
  sets: [{ f: 'fileIds', table: 'file_link', fk: 'entity_id', vc: 'file_id', t: 'uuid', fixed: { entity_type: 'ticket' }, position: 'position' }],
  listExpr: { contact: contactNameOf('t.contact_id'), contactId: 't.contact_id::text', responsible: userNameOf('t.responsible_user_id'), responsibleUserId: 't.responsible_user_id::text', projectId: 't.project_id::text', serverId: 't.server_id::text', groupId: 't.group_id::text', group: `(SELECT g.label FROM lookup_value g WHERE g.id = t.group_id)`, status: statusLabelExpr(TICKET_STATUS_TEXT), statusId: 't.status_id::text', priority: labelExpr('t.priority', PRIORITY_TEXT), attachments: `(SELECT lpad(count(*)::text, 5, '0') FROM file_link x WHERE x.entity_type = 'ticket' AND x.entity_id = t.id)` },
  searchKeys: ['number', 'subject', 'description'],
  titleExpr: "trim(t.number || ' ' || t.subject)",
  title: (t) => `${t.number ? `${t.number} ` : ''}${t.subject}`,
  href: (id) => `#/tickets/${id}?module=tickets`,
  validate: (t) => required(!!t.subject.trim(), 'subject', 'Betreff ist erforderlich.'),
  prepare: (t, existing, { tx }) => statusColumns(tx, 'project.ticketStatus', t, existing),
  rowAccess: grantAccess('ticket'),
  duplicate: withoutNotes,
  // SLA-Stand (20.12.2026) zusätzlich zur Zugriffsstufe
  decorate: async (recs, { tx, actor }) => {
    await decorateAccess('ticket', recs, tx, actor);
    await decorateTicketSla(tx, recs);
    const closed = (await tx.query("SELECT ticket_id::text AS id, max(at) AS at FROM ticket_status_history WHERE ticket_id = ANY($1::uuid[]) AND status = 'closed' GROUP BY ticket_id", [recs.map((r) => r.id)])).rows;
    // ohne Verlauf (übernommene Altdaten): letzte Änderung
    for (const r of recs) r.closedAt = r.status !== 'closed' ? null : ((closed.find((c) => c.id === r.id)?.at as string | undefined) ?? r.updatedAt);
  },
  // Altversion: jeder Statuswechsel wird für Durchlauf-/Wartezeit festgehalten
  async after(rec, _input, _existing, { tx, actor }) {
    const last = (await tx.query('SELECT status FROM ticket_status_history WHERE ticket_id = $1 ORDER BY at DESC, seq DESC LIMIT 1', [rec.id])).rows[0];
    if (!last && rec.status !== 'open') await tx.query("INSERT INTO ticket_status_history (ticket_id, status, at) VALUES ($1, 'open', $2)", [rec.id, rec.createdAt]);
    if (last?.status !== rec.status) await tx.query('INSERT INTO ticket_status_history (ticket_id, status, user_id) VALUES ($1, $2, $3)', [rec.id, rec.status, actor.user.id]);
    // SLAs (20.12.2026): Service-Level aus dem Abo des Kontakts übernehmen (Kontakt oder Priorität geändert)
    await assignTicketSla(tx, rec.id);
  },
};

/* ================================================================== Wissen (20.12.2026) */
/** Textbausteine und Anleitungen: „Für Kunden sichtbar“ zeigt den Eintrag auf der Hilfeseite help.<Domain>. */
export const knowledge: EntityDef<KnowledgeEntry, KnowledgeEntryInput> = {
  resource: 'knowledge',
  entity: 'knowledge',
  module: 'tickets',
  table: 'knowledge_entry',
  cols: [text('title', 'title'), text('body', 'body'), ref('categoryId', 'category_id', { lookup: 'ticket.knowledgeCategory' }), text('keywords', 'keywords'), bool('public', 'public'), ref('responsibleUserId', 'responsible_user_id')],
  children: [noteChild('knowledge')],
  sets: [{ f: 'fileIds', table: 'file_link', fk: 'entity_id', vc: 'file_id', t: 'uuid', fixed: { entity_type: 'knowledge' }, position: 'position' }],
  listExpr: {
    category: `(SELECT l.label FROM lookup_value l WHERE l.id = t.category_id)`,
    categoryId: 't.category_id::text',
    body: `regexp_replace(t.body, '<[^>]*>', ' ', 'g')`,
    public: `(CASE WHEN t.public THEN 'ja true sichtbar' ELSE 'nein false intern' END)`,
  },
  searchKeys: ['title', 'keywords', 'body'],
  titleExpr: 't.title',
  title: (k) => k.title,
  href: (id) => `#/knowledge/${id}?module=tickets`,
  validate: (k) => knowledgeIssues(k),
  normalize: (k) => {
    if (typeof k.title === 'string') k.title = k.title.trim();
    if (typeof k.keywords === 'string') k.keywords = k.keywords.trim();
    if (typeof k.body === 'string') k.body = sanitizeRichText(k.body);
  },
};

/* ================================================================== G25 Termine */
/** Phase 6: Abgleichstatus mit dem eigenen Stalwart-Kalender – nur für den angemeldeten Benutzer, nur mit eingerichtetem Abgleich. */
async function decorateAppointmentSync(tx: Queryable, recs: Appointment[], actor: Actor): Promise<void> {
  if (!recs.length) return;
  const on = (await tx.query('SELECT 1 FROM calendar_sync WHERE user_id = $1', [actor.user.id])).rowCount;
  const rows = on
    ? (
        await tx.query(
          'SELECT appointment_id::text AS id, state, etag, conflict_kind, conflict_ics, conflict_local, conflict_at, error, synced_at FROM appointment_sync WHERE user_id = $1 AND appointment_id = ANY($2::uuid[])',
          [actor.user.id, recs.map((r) => r.id)],
        )
      ).rows
    : [];
  const by = new Map(rows.map((r) => [r.id as string, r]));
  const summary = (ics: string | null) => {
    const p = ics ? parseEventIcs(ics) : null;
    return p?.ok ? eventSummary(p.event) : null;
  };
  const today = zurichLocalOf(Date.now()).date;
  for (const a of recs) {
    const r = by.get(a.id);
    // ohne Abgleich, ohne Teilnahme oder (neu) ausserhalb des Zeitfensters: Feld entfällt
    if (!on || (!r && (!a.userIds.includes(actor.user.id) || a.deletedAt || !eventInWindow(a, today)))) {
      delete a.sync;
      continue;
    }
    const pending = !r || r.etag === null || (r.synced_at && new Date(a.updatedAt) > new Date(r.synced_at));
    a.sync = {
      state: r?.state === 'conflict' || r?.state === 'failed' ? r.state : pending ? 'pending' : 'synced',
      conflict: r?.state === 'conflict' ? { kind: r.conflict_kind, local: summary(r.conflict_local), remote: summary(r.conflict_ics), detectedAt: new Date(r.conflict_at).toISOString() } : null,
      error: r?.error ?? null,
      syncedAt: r?.synced_at ? new Date(r.synced_at).toISOString() : null,
    };
  }
}

export const appointments: EntityDef<Appointment, AppointmentInput> = {
  resource: 'appointments',
  entity: 'appointment',
  module: 'tasks',
  table: 'appointment',
  cols: [
    text('title', 'title'),
    light('description', 'description'),
    text('location', 'location'),
    bool('allDay', 'all_day'),
    date('startDate', 'start_date', false),
    { f: 'startTime', c: 'start_time', t: 'time' },
    date('endDate', 'end_date', false),
    { f: 'endTime', c: 'end_time', t: 'time' },
    ref('contactId', 'contact_id'),
    ref('projectId', 'project_id'),
    ref('meetingId', 'meeting_id'),
    int('reminderMinutes', 'reminder_minutes'),
  ],
  children: [noteChild('appointment')],
  sets: [
    { f: 'userIds', table: 'appointment_user', fk: 'appointment_id', vc: 'user_id', t: 'uuid', position: 'position' },
    { f: 'contactIds', table: 'appointment_contact', fk: 'appointment_id', vc: 'contact_id', t: 'uuid', position: 'position' },
  ],
  listExpr: {
    contact: contactNameOf('t.contact_id'),
    contactId: 't.contact_id::text',
    projectId: 't.project_id::text',
    project: `(SELECT p.name FROM project p WHERE p.id = t.project_id)`,
    userIds: `(SELECT string_agg(x.user_id::text, ' ') FROM appointment_user x WHERE x.appointment_id = t.id)`,
    contactIds: `(SELECT string_agg(x.contact_id::text, ' ') FROM appointment_contact x WHERE x.appointment_id = t.id)`,
    start: `(t.start_date::text || 'T' || coalesce(to_char(t.start_time, 'HH24:MI'), '00:00'))`,
  },
  searchKeys: ['title', 'location', 'description'],
  titleExpr: 't.title',
  title: (a) => a.title,
  href: (id) => `#/appointments/${id}?module=projects`,
  decorate: (recs, { tx, actor }) => decorateAppointmentSync(tx, recs, actor),
  normalize: (a) => {
    // ganztägig: keine Uhrzeit speichern
    if (a && typeof a === 'object' && a.allDay === true) Object.assign(a, { startTime: '', endTime: '' });
  },
  async validate(a, _existing, { tx }) {
    const e = appointmentIssues(a);
    if (a.meetingId) {
      const m = await tx.query('SELECT 1 FROM video_meeting WHERE id = $1', [a.meetingId]);
      if (!m.rowCount) e.push({ field: 'meetingId', message: 'Meeting nicht gefunden.' });
    }
    return e;
  },
};

/* ================================================================== G26 Zeiterfassung */
const TE_PROJECT = `coalesce(t.project_id, (SELECT x.project_id FROM task x WHERE x.id = t.task_id), (SELECT x.project_id FROM ticket x WHERE x.id = t.ticket_id))`;
const TE_CONTACT = `coalesce((SELECT x.contact_id FROM ticket x WHERE x.id = t.ticket_id), (SELECT p.contact_id FROM project p WHERE p.id = ${TE_PROJECT}))`;
const TE_TARGET = `coalesce((SELECT x.title FROM task x WHERE x.id = t.task_id), (SELECT trim(coalesce(x.number, '') || ' ' || x.subject) FROM ticket x WHERE x.id = t.ticket_id), (SELECT x.name FROM project x WHERE x.id = t.project_id))`;
/** Projekt einer Leistung, auch über Aufgabe oder Ticket */
export const SERVICE_PROJECT = TE_PROJECT;
/** Zeit in einem Projekt zum Festpreis: nur zur Kontrolle */
export const SERVICE_COVERED = `coalesce((SELECT p.billing_mode = 'fixed' FROM project p WHERE p.id = ${TE_PROJECT}), false)`;
/** mögliche Rechnungsempfänger einer Leistung: Kontakt von Ticket und Projekt, je samt Organisation */
export const SERVICE_CONTACTS = contactIdsSql('(SELECT x.contact_id FROM ticket x WHERE x.id = t.ticket_id)', `(SELECT p.contact_id FROM project p WHERE p.id = ${TE_PROJECT})`);
/** Zugriff über den Bezug (Freigaben je Aufgabe/Ticket/Projekt); eigene Einträge mit Kommentarrecht änderbar. */
const teLevel = (n: number) =>
  `((t.task_id IS NULL OR record_level('task', t.task_id, $UID) >= ${n}) AND (t.ticket_id IS NULL OR record_level('ticket', t.ticket_id, $UID) >= ${n}) AND (t.project_id IS NULL OR record_level('project', t.project_id, $UID) >= ${n}))`;

/** Summen der Aufgabe/des Tickets nachführen (ohne Versionswechsel: reiner Zwischenspeicher für Listen). */
export async function syncTimeSums(tx: Queryable, refs: { taskId?: string | null; ticketId?: string | null }[]): Promise<void> {
  const tasks = [...new Set(refs.map((r) => r.taskId).filter(Boolean))] as string[];
  const tickets = [...new Set(refs.map((r) => r.ticketId).filter(Boolean))] as string[];
  if (tasks.length) await tx.query(`UPDATE task SET time_spent_minutes = coalesce((SELECT sum(minutes) FROM time_entry e WHERE e.task_id = task.id AND e.deleted_at IS NULL), 0) WHERE id = ANY($1::uuid[])`, [tasks]);
  if (tickets.length) await tx.query(`UPDATE ticket SET time_spent_minutes = coalesce((SELECT sum(minutes) FROM time_entry e WHERE e.ticket_id = ticket.id AND e.deleted_at IS NULL), 0) WHERE id = ANY($1::uuid[])`, [tickets]);
}

export const timeEntries: EntityDef<TimeEntry, TimeEntryInput> = {
  resource: 'time-entries',
  entity: 'timeEntry',
  module: 'tasks',
  table: 'time_entry',
  cols: [
    ref('userId', 'user_id'),
    date('date', 'entry_date', false),
    int('minutes', 'minutes', false),
    light('description', 'description'),
    bool('billable', 'billable'),
    num('rate', 'rate'),
    ref('taskId', 'task_id'),
    ref('ticketId', 'ticket_id'),
    ref('projectId', 'project_id'),
    // timestamptz wird als ISO-Text geliefert; nur lesend (Start/Stopp über eigene Aktionen)
    { f: 'runningSince', c: 'running_since', t: 'date', nullable: true, readOnly: true },
    { f: 'receiptId', c: 'receipt_id', t: 'uuid', nullable: true, readOnly: true },
  ],
  children: [noteChild('timeEntry')],
  listExpr: {
    target: TE_TARGET,
    effectiveProjectId: `${TE_PROJECT}::text`,
    project: `(SELECT p.name FROM project p WHERE p.id = ${TE_PROJECT})`,
    contactId: `${TE_CONTACT}::text`,
    contact: `(SELECT ${contactNameSql('c2')} FROM contact c2 WHERE c2.id = ${TE_CONTACT})`,
    user: userNameOf('t.user_id'),
    minutes: "lpad(t.minutes::text, 5, '0')",
    // „=<Zustand>“ wie das Schild in der Liste (Filter „Verrechnung“)
    billable: `((CASE WHEN t.billable THEN 'ja verrechenbar true' ELSE 'nein nicht verrechenbar false' END) || (CASE WHEN t.running_since IS NOT NULL THEN ' =läuft' WHEN t.receipt_id IS NOT NULL THEN ' =verrechnet' WHEN ${SERVICE_COVERED} THEN ' =festpreis' WHEN t.billable THEN ' =verrechenbar' ELSE ' =intern' END))`,
    billed: `(CASE WHEN t.receipt_id IS NOT NULL THEN 'verrechnet' WHEN ${SERVICE_COVERED} THEN 'festpreis' ELSE 'offen' END)`,
    receipt: '(SELECT r.number FROM receipt r WHERE r.id = t.receipt_id)',
    running: "(CASE WHEN t.running_since IS NULL THEN '' ELSE 'läuft' END)",
  },
  searchKeys: ['description', 'target'],
  titleExpr: `(to_char(t.entry_date, 'DD.MM.YYYY') || ' ' || ${TE_TARGET})`,
  title: (x) => `${x.date.split('-').reverse().join('.')} ${x.targetTitle ?? ''}`.trim(),
  href: (id) => `#/time/${id}?module=projects`,
  rowAccess: (actor, mode) => (actor.user.role === 'admin' ? null : mode === 'read' ? teLevel(1) : `((t.user_id = $UID AND ${teLevel(2)}) OR ${teLevel(3)})`),
  async validate(x, existing, { tx, actor }) {
    const e = timeEntryIssues(x, !!existing?.runningSince);
    if (existing?.receiptId) e.push({ field: 'receiptId', message: 'Verrechnete Zeit kann nicht mehr geändert werden.' });
    for (const [kind, id] of [['task', x.taskId], ['ticket', x.ticketId], ['project', x.projectId]] as const) {
      if (!id) continue;
      const r = (await tx.query(`SELECT record_level($1, $2::uuid, $3::uuid) AS l FROM ${kind} WHERE id = $2 AND deleted_at IS NULL`, [kind, id, actor.user.id])).rows[0];
      if (!r) e.push({ field: 'target', message: 'Bezug nicht gefunden.' });
      else if (actor.user.role !== 'admin' && r.l < (x.userId === actor.user.id ? 2 : 3)) e.push({ field: 'target', message: 'Für diesen Bezug fehlt die Freigabe.' });
    }
    return e;
  },
  async after(rec, _input, existing, { tx }) {
    await syncTimeSums(tx, [rec, ...(existing ? [existing] : [])]);
  },
  async afterTouch(rec, _action, { tx }) {
    await syncTimeSums(tx, [rec]);
  },
  async decorate(recs, { tx }) {
    if (!recs.length) return;
    const rows = (await tx.query(`SELECT t.id::text AS id, ${TE_TARGET} AS target, ${TE_PROJECT}::text AS project, ${TE_CONTACT}::text AS contact, ${SERVICE_COVERED} AS covered FROM time_entry t WHERE t.id = ANY($1::uuid[])`, [recs.map((r) => r.id)])).rows;
    const by = new Map(rows.map((r) => [r.id as string, r]));
    for (const r of recs) {
      const x = by.get(r.id);
      r.targetTitle = (x?.target as string) ?? '';
      r.effectiveProjectId = (x?.project as string) ?? null;
      r.contactId = (x?.contact as string) ?? null;
      r.covered = !!x?.covered;
    }
  },
};

/** Artikel an Aufgabe, Ticket oder Projekt (22.12.2026): Rechte und Bezug wie bei der Zeiterfassung */
export const workItems: EntityDef<WorkItem, WorkItemInput> = {
  resource: 'work-items',
  entity: 'workItem',
  module: 'tasks',
  table: 'work_item',
  cols: [
    date('date', 'item_date', false),
    ref('articleId', 'article_id'),
    ref('variantId', 'variant_id'),
    text('title', 'title'),
    num('quantity', 'quantity', false),
    ref('unitId', 'unit_id', { lookup: 'article.unit' }),
    num('unitPrice', 'unit_price'),
    light('note', 'note'),
    ref('taskId', 'task_id'),
    ref('ticketId', 'ticket_id'),
    ref('projectId', 'project_id'),
    { f: 'receiptId', c: 'receipt_id', t: 'uuid', nullable: true, readOnly: true },
  ],
  listExpr: {
    target: TE_TARGET,
    effectiveProjectId: `${TE_PROJECT}::text`,
    contactId: `${TE_CONTACT}::text`,
    billed: "(CASE WHEN t.receipt_id IS NULL THEN 'offen' ELSE 'verrechnet' END)",
  },
  searchKeys: ['title', 'target'],
  titleExpr: `(t.title || ' (' || ${TE_TARGET} || ')')`,
  title: (x) => `${x.title} (${x.targetTitle ?? ''})`,
  href: () => '#/time?module=projects',
  rowAccess: (actor, mode) => (actor.user.role === 'admin' ? null : mode === 'read' ? teLevel(1) : `((t.created_by = $UID AND ${teLevel(2)}) OR ${teLevel(3)})`),
  duplicate: (d) => {
    d.receiptId = null;
  },
  async validate(x, existing, { tx, actor }) {
    const e = workItemIssues(x);
    if (existing?.receiptId) e.push({ field: 'receiptId', message: 'Verrechnete Artikel können nicht mehr geändert werden.' });
    if (x.articleId && !(await tx.query('SELECT 1 FROM article WHERE id = $1', [x.articleId])).rowCount) e.push({ field: 'variantId', message: 'Artikel nicht gefunden.' });
    if (x.variantId && !(await tx.query('SELECT 1 FROM article_variant WHERE id = $1 AND article_id = $2', [x.variantId, x.articleId])).rowCount) e.push({ field: 'variantId', message: 'Artikelnummer gehört nicht zum Artikel.' });
    for (const [kind, id] of [['task', x.taskId], ['ticket', x.ticketId], ['project', x.projectId]] as const) {
      if (!id) continue;
      const r = (await tx.query(`SELECT record_level($1, $2::uuid, $3::uuid) AS l FROM ${kind} WHERE id = $2 AND deleted_at IS NULL`, [kind, id, actor.user.id])).rows[0];
      if (!r) e.push({ field: 'target', message: 'Bezug nicht gefunden.' });
      else if (actor.user.role !== 'admin' && r.l < (!existing || existing.createdBy === actor.user.id ? 2 : 3)) e.push({ field: 'target', message: 'Für diesen Bezug fehlt die Freigabe.' });
    }
    return e;
  },
  async decorate(recs, { tx }) {
    if (!recs.length) return;
    const rows = (await tx.query(`SELECT t.id::text AS id, ${TE_TARGET} AS target, ${TE_PROJECT}::text AS project, ${TE_CONTACT}::text AS contact FROM work_item t WHERE t.id = ANY($1::uuid[])`, [recs.map((r) => r.id)])).rows;
    const by = new Map(rows.map((r) => [r.id as string, r]));
    for (const r of recs) Object.assign(r, { targetTitle: by.get(r.id)?.target ?? '', effectiveProjectId: by.get(r.id)?.project ?? null, contactId: by.get(r.id)?.contact ?? null });
  },
};

/* ================================================================== Verträge und Abos (20.12.2026) */

const zurichToday = () => new Intl.DateTimeFormat('sv-SE', { timeZone: regionTimeZone() }).format(new Date());
const agState = () => `(CASE WHEN t.end_date IS NOT NULL AND t.end_date < (now() AT TIME ZONE '${regionTimeZone()}')::date THEN 'ended' WHEN t.end_date IS NOT NULL OR t.cancelled_on IS NOT NULL THEN 'cancelled' ELSE 'active' END)`;

export const agreements: EntityDef<Agreement, AgreementInput> = {
  resource: 'agreements',
  entity: 'agreement',
  module: 'receipts',
  table: 'agreement',
  cols: [
    { f: 'number', c: 'number', t: 'text', readOnly: true },
    text('title', 'title'),
    ref('contactId', 'contact_id'),
    oneOf('interval', 'interval', ['month', 'year']),
    int('freeMonths', 'free_months', false),
    num('discountPercent', 'discount_percent', false),
    date('startDate', 'start_date', false),
    int('noticeMonths', 'notice_months', false),
    date('cancelledOn', 'cancelled_on'),
    date('endDate', 'end_date'),
    date('nextInvoiceDate', 'next_invoice_date'),
    bool('autoInvoice', 'auto_invoice'),
    bool('autoSend', 'auto_send'),
    int('paymentDays', 'payment_days', false),
    ref('responsibleUserId', 'responsible_user_id'),
  ],
  // Mehrere Artikel je Vertrag (22.12.2026)
  children: [
    {
      f: 'positions',
      table: 'agreement_position',
      fk: 'agreement_id',
      position: 'position',
      cols: [ID, text('title', 'title'), ref('articleId', 'article_id'), num('quantity', 'quantity', false), num('monthlyPrice', 'monthly_price', false), num('vatPercent', 'vat_percent')],
    },
    noteChild('agreement'),
  ],
  listExpr: {
    contact: contactNameOf('t.contact_id'),
    article: `(SELECT string_agg(concat_ws(' ', nullif(p.title, ''), a.title), ', ' ORDER BY p.position) FROM agreement_position p LEFT JOIN article a ON a.id = p.article_id WHERE p.agreement_id = t.id)`,
    responsible: userNameOf('t.responsible_user_id'),
    // erst beim Abfragen: „heute“ richtet sich nach der Zeitzone des Landes
    get state() {
      return `(CASE ${agState()} ${Object.entries(AGREEMENT_STATE_TEXT).map(([k, v]) => `WHEN ${sqlLit(k)} THEN ${sqlLit(`${v} ${k}`)}`).join(' ')} END)`;
    },
    interval: labelExpr('t.interval', AGREEMENT_INTERVAL_TEXT),
    periodAmount: `lpad((SELECT coalesce(sum(round(p.quantity * p.monthly_price * (CASE WHEN t.interval = 'year' THEN 12 - t.free_months ELSE 1 END) * (1 - (CASE WHEN t.interval = 'year' THEN t.discount_percent ELSE 0 END) / 100), 2)), 0) FROM agreement_position p WHERE p.agreement_id = t.id)::text, 14, '0')`,
  },
  searchKeys: ['number', 'title', 'contact', 'article'],
  titleExpr: `t.number || ' ' || t.title`,
  title: (a) => `${a.number} ${a.title}`,
  href: (id) => `#/agreements/${id}?module=business`,
  // Listen-ZIP von vor dem 22.12.2026: Artikel, Menge und Preis standen direkt am Vertrag
  normalize(a) {
    const old = a as unknown as Partial<AgreementPosition>;
    if (!a.positions.length && typeof old.monthlyPrice === 'number') a.positions = [{ id: randomUUID(), title: a.title, articleId: old.articleId ?? null, quantity: old.quantity ?? 1, monthlyPrice: old.monthlyPrice, vatPercent: old.vatPercent ?? null }];
  },
  async validate(a, existing, { tx, takeover }) {
    const e = agreementIssues(a);
    if (e.length || takeover) return e;
    const ids = a.positions.map((p) => p.articleId).filter(Boolean);
    const billing = new Map((await tx.query('SELECT id::text, billing FROM article WHERE id = ANY($1::uuid[])', [ids])).rows.map((r) => [r.id as string, r.billing as ArticleBilling]));
    return agreementArticleIssues(a.positions, existing?.positions ?? [], (id) => billing.get(id.toLowerCase()));
  },
  async decorate(recs) {
    const today = zurichToday();
    for (const a of recs) {
      a.state = agreementState(a, today);
      a.periodAmount = agreementPeriodAmount(a);
    }
  },
};

/* ================================================================== Budgetposten (22.12.2026, Regel 114) */
export const budgetItems: EntityDef<BudgetItem, BudgetItemInput> = {
  resource: 'budgetItems',
  entity: 'budget',
  module: 'budget',
  table: 'budget_item',
  cols: [
    text('title', 'title'),
    oneOf('kind', 'kind', ['expense', 'income']),
    text('category', 'category'),
    oneOf('interval', 'interval', ['month', 'quarter', 'year']),
    num('amount', 'amount', false),
    date('startDate', 'start_date', false),
    date('endDate', 'end_date'),
    oneOf('source', 'source', ['contacts', 'rest', 'none']),
    num('bankVatPercent', 'bank_vat_percent'),
    ref('responsibleUserId', 'responsible_user_id'),
  ],
  children: [noteChild('budget')],
  sets: [{ f: 'contactIds', table: 'budget_item_contact', fk: 'budget_item_id', vc: 'contact_id', t: 'uuid', position: 'position' }],
  listExpr: {
    kind: labelExpr('t.kind', BUDGET_KIND_TEXT),
    interval: labelExpr('t.interval', BUDGET_INTERVAL_TEXT),
    amount: `lpad(t.amount::text, 14, '0')`,
    contact: `(SELECT string_agg(${contactNameOf('x.contact_id')}, ', ' ORDER BY x.position) FROM budget_item_contact x WHERE x.budget_item_id = t.id)`,
  },
  searchKeys: ['title', 'category', 'contact'],
  titleExpr: 't.title',
  title: (b) => b.title,
  href: (id) => `#/budget/${id}?module=business`,
  normalize(b) {
    if (typeof b.title === 'string') b.title = b.title.trim();
    if (typeof b.category === 'string') b.category = b.category.trim();
    if (b.source !== 'contacts') b.contactIds = [];
  },
  async validate(b, _existing, { tx, recordId, takeover }) {
    if (takeover) return budgetIssues(b, []);
    // zwei gleichzeitige Eingaben dürfen denselben Kontakt nicht doppelt zählen
    await tx.query(`SELECT pg_advisory_xact_lock(hashtext('budget_item'))`);
    const others = await tx.query(
      `SELECT t.title, t.kind, t.source, t.start_date AS "startDate", t.end_date AS "endDate",
              ARRAY(SELECT x.contact_id::text FROM budget_item_contact x WHERE x.budget_item_id = t.id) AS "contactIds"
         FROM budget_item t WHERE t.deleted_at IS NULL AND NOT t.archived AND t.id <> $1 ORDER BY t.created_at`,
      [recordId],
    );
    return budgetIssues({ ...b, contactIds: b.contactIds.map((x) => x.toLowerCase()) }, others.rows as never);
  },
};

/* ================================================================== Netzscans (28.12.2026, Regel 150) */
/** „Nummer · Name · Variante“ wie in der Artikelauswahl (`articleVariantTitle`) */
const articleLabelOf = (article: string, variant: string) => `(SELECT concat_ws(' · ', nullif(trim(coalesce(v.number, a.number)), ''), a.title,
    CASE WHEN (SELECT count(*) FROM article_variant x WHERE x.article_id = a.id) > 1 THEN coalesce(nullif(trim(v.name), ''), nullif(concat_ws(' · ', nullif(trim(v.size), ''), nullif(trim(v.color), '')), ''), nullif(trim(v.number), '')) END)
  FROM article a LEFT JOIN article_variant v ON v.id = ${variant} AND v.article_id = a.id WHERE a.id = ${article})`;
type ScanBilling = { articleId: string | null; variantId: string | null };
/** «Wird verrechnet mit» ist bei allen Scans gleich */
async function scanArticleIssues(tx: Queryable, n: ScanBilling, existing: ScanBilling | null | undefined): Promise<FieldError[]> {
  if ((!n.articleId && !n.variantId) || (existing?.articleId === n.articleId && existing?.variantId === n.variantId)) return [];
  const known = (await tx.query('SELECT 1 FROM article_variant v JOIN article a ON a.id = v.article_id WHERE a.id = $1 AND v.id = $2 AND a.deleted_at IS NULL', [n.articleId, n.variantId])).rowCount;
  return known ? [] : [{ field: 'articleId', message: 'Bitte einen Artikel aus der Liste wählen.' }];
}
/** Kontakt und Artikel zu Scans, für Liste und Editor */
async function scanLabels(tx: Queryable, table: 'net_scan_request' | 'web_scan' | 'site_scan', recs: { id: string }[]): Promise<Map<string, { customer: string; article: string }>> {
  const rows = (await tx.query(`SELECT t.id::text, coalesce(${contactNameOf('t.contact_id')}, '') AS customer, coalesce(${articleLabelOf('t.article_id', 't.variant_id')}, '') AS article FROM ${table} t WHERE t.id = ANY($1::uuid[])`, [recs.map((r) => r.id)])).rows;
  return new Map(rows.map((r) => [r.id as string, { customer: r.customer as string, article: r.article as string }]));
}
export const netscans: EntityDef<Netscan, NetscanInput> = {
  resource: 'netscans',
  entity: 'netscan',
  module: 'files',
  table: 'net_scan_request',
  cols: [
    ref('contactId', 'contact_id'),
    ref('articleId', 'article_id'),
    ref('variantId', 'variant_id'),
    bool('autoInvoice', 'auto_invoice'),
    ref('responsibleUserId', 'responsible_user_id'),
    { f: 'state', c: 'state', t: 'text', readOnly: true },
    { f: 'finishedAt', c: 'finished_at', t: 'text', readOnly: true },
  ],
  children: [noteChild('netscan')],
  listExpr: {
    customer: contactNameOf('t.contact_id'),
    state: labelExpr('t.state', NETSCAN_STATE_TEXT),
    article: articleLabelOf('t.article_id', 't.variant_id'),
    createdAt: `to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS')`,
    finishedAt: `to_char(t.finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS')`,
  },
  searchKeys: ['customer', 'article'],
  titleExpr: `trim('NetScan ' || coalesce(${contactNameOf('t.contact_id')}, ''))`,
  title: (n) => `NetScan ${n.customer}`.trim(),
  href: (id) => `#/netscan/${id}?module=system`,
  // nur Administration, wie die ganze Seite NetScan
  rowAccess: (actor) => (actor.user.role === 'admin' ? null : '$UID IS NULL'),
  /** Nur Kontakt und Artikel; Ergebnis, Rechnung, Link und Verlauf stehen nicht im Datensatz */
  duplicate: (d) => {
    withoutNotes(d);
    d.autoInvoice = false;
  },
  async decorate(recs, { tx }) {
    const labels = await scanLabels(tx, 'net_scan_request', recs);
    for (const r of recs) Object.assign(r, labels.get(r.id), { finishedAt: r.finishedAt ? new Date(r.finishedAt).toISOString() : null });
  },
  async validate(n, existing, { tx, actor }) {
    if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
    const e: FieldError[] = [];
    if (!n.contactId) e.push({ field: 'contactId', message: 'Bitte einen Kontakt wählen.' });
    else if (n.contactId !== existing?.contactId) {
      if (existing && existing.state !== 'new') e.push({ field: 'contactId', message: 'Der Link ist schon verschickt. Für einen anderen Kunden bitte einen neuen Netzscan anlegen.' });
      else if (!(await tx.query('SELECT 1 FROM contact WHERE id = $1 AND deleted_at IS NULL', [n.contactId])).rowCount) e.push({ field: 'contactId', message: 'Kontakt nicht gefunden.' });
    }
    e.push(...(await scanArticleIssues(tx, n, existing)));
    if (!n.articleId && !n.variantId && n.autoInvoice) e.push({ field: 'autoInvoice', message: 'Ohne Artikel entsteht keine Rechnung.' });
    return e;
  },
  prepare: (_n, existing): Record<string, unknown> => (existing ? {} : { link_token: randomUUID() }),
};

/* ================================================================== WebScan (29.12.2026, Regeln 123 und 169) */
const WEBSCAN_CUSTOMER = `coalesce(${contactNameOf('t.contact_id')}, t.name)`;
export const webscans: EntityDef<Webscan, WebscanInput> = {
  resource: 'webscans',
  entity: 'webscan',
  module: 'files',
  table: 'web_scan',
  cols: [
    ref('contactId', 'contact_id'),
    ref('targetServerId', 'target_server_id'),
    text('targets', 'targets'),
    text('domains', 'domains'),
    ref('articleId', 'article_id'),
    ref('variantId', 'variant_id'),
    ref('responsibleUserId', 'responsible_user_id'),
    { f: 'state', c: 'state', t: 'text', readOnly: true },
    { f: 'finishedAt', c: 'finished_at', t: 'text', readOnly: true },
    { f: 'customer', c: 'name', t: 'text', readOnly: true },
  ],
  children: [noteChild('webscan')],
  listExpr: {
    customer: WEBSCAN_CUSTOMER,
    state: labelExpr('t.state', WEBSCAN_STATE_TEXT),
    article: articleLabelOf('t.article_id', 't.variant_id'),
    targets: `concat_ws(', ', nullif(t.targets, ''), nullif(t.domains, ''))`,
    createdAt: `to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS')`,
    finishedAt: `to_char(t.finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS')`,
  },
  searchKeys: ['customer', 'targets', 'article'],
  titleExpr: `trim('WebScan ' || ${WEBSCAN_CUSTOMER})`,
  title: (n) => `WebScan ${n.customer}`.trim(),
  href: (id) => `#/webscan/${id}?module=system`,
  // nur Administration, wie die ganze Seite WebScan
  rowAccess: (actor) => (actor.user.role === 'admin' ? null : '$UID IS NULL'),
  /** Kontakt, Adressen und Artikel; so entsteht auch der nächste Scan desselben Kunden */
  duplicate: (d) => withoutNotes(d),
  async decorate(recs, { tx }) {
    const labels = await scanLabels(tx, 'web_scan', recs);
    for (const r of recs) {
      const l = labels.get(r.id);
      // Scan ohne Kunde (bis 1.0.80) oder Kontakt gelöscht: der damalige Name
      Object.assign(r, { customer: l?.customer || r.customer, article: l?.article ?? '', finishedAt: r.finishedAt ? new Date(r.finishedAt).toISOString() : null });
    }
  },
  normalize: (n) => {
    if (typeof n.targets === 'string' && typeof n.domains === 'string') Object.assign(n, webscanTexts(n));
  },
  async validate(n, existing, { tx, actor }) {
    if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
    const e: FieldError[] = [];
    const fixed = !!existing && existing.state !== 'new' && existing.state !== 'failed';
    const other = 'Der Scan ist schon gestartet. Für andere Angaben bitte duplizieren.';
    if (!n.contactId) {
      // Scans ohne Kunde gab es bis 1.0.80
      if (!fixed || existing.contactId) e.push({ field: 'contactId', message: 'Bitte einen Kontakt wählen.' });
    } else if (n.contactId !== existing?.contactId) {
      if (fixed && existing.contactId) e.push({ field: 'contactId', message: other });
      else if (!(await tx.query('SELECT 1 FROM contact WHERE id = $1 AND deleted_at IS NULL', [n.contactId])).rowCount) e.push({ field: 'contactId', message: 'Kontakt nicht gefunden.' });
    }
    if (!fixed) e.push(...webscanIssues(n));
    else for (const f of ['targets', 'domains'] as const) if (n[f] !== existing[f]) e.push({ field: f, message: other });
    e.push(...(await scanArticleIssues(tx, n, existing)));
    return e;
  },
  /** Geänderte Angaben sind nicht mehr geprüft; ohne neue Prüfung startet kein Scan */
  prepare: (n, existing): Record<string, unknown> => (existing && existing.contactId === n.contactId && existing.targets === n.targets && existing.domains === n.domains ? {} : existing && existing.state !== 'new' && existing.state !== 'failed' ? {} : { checked_at: null, ips: [] }),
};

/* ================================================================== SiteScan (28.12.2026, Regel 160) */
export const sitescans: EntityDef<Sitescan, SitescanInput> = {
  resource: 'sitescans',
  entity: 'sitescan',
  module: 'files',
  table: 'site_scan',
  cols: [
    ref('contactId', 'contact_id'),
    text('address', 'address'),
    ref('articleId', 'article_id'),
    ref('variantId', 'variant_id'),
    ref('responsibleUserId', 'responsible_user_id'),
    { f: 'state', c: 'state', t: 'text', readOnly: true },
    { f: 'score', c: 'score', t: 'int', readOnly: true },
    { f: 'scannedAt', c: 'scanned_at', t: 'text', readOnly: true },
  ],
  children: [noteChild('sitescan')],
  listExpr: {
    customer: contactNameOf('t.contact_id'),
    state: labelExpr('t.state', SITESCAN_STATE_TEXT),
    article: articleLabelOf('t.article_id', 't.variant_id'),
    createdAt: `to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS')`,
    scannedAt: `to_char(t.scanned_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS')`,
  },
  searchKeys: ['address', 'customer', 'article'],
  titleExpr: `'SiteScan ' || t.address`,
  title: (n) => `SiteScan ${n.address}`.trim(),
  href: (id) => `#/sitescan/${id}?module=system`,
  // nur Administration, wie die ganze Seite SiteScan
  rowAccess: (actor) => (actor.user.role === 'admin' ? null : '$UID IS NULL'),
  /** Nur Kontakt, Adresse und Artikel; so entsteht auch der zweite Scan für vorher und nachher */
  duplicate: (d) => withoutNotes(d),
  async decorate(recs, { tx }) {
    const labels = await scanLabels(tx, 'site_scan', recs);
    for (const r of recs) Object.assign(r, labels.get(r.id), { scannedAt: r.scannedAt ? new Date(r.scannedAt).toISOString() : null });
  },
  normalize: (n) => {
    if (typeof n.address === 'string') n.address = sitescanAddress(n.address) ?? n.address.trim();
  },
  async validate(n, existing, { tx, actor }) {
    if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
    const e: FieldError[] = [];
    if (!n.contactId) e.push({ field: 'contactId', message: 'Bitte einen Kontakt wählen.' });
    else if (n.contactId !== existing?.contactId) {
      if (existing && existing.state !== 'new' && existing.state !== 'failed') e.push({ field: 'contactId', message: 'Die Website ist schon gescannt. Für einen anderen Kunden bitte einen neuen SiteScan anlegen.' });
      else if (!(await tx.query('SELECT 1 FROM contact WHERE id = $1 AND deleted_at IS NULL', [n.contactId])).rowCount) e.push({ field: 'contactId', message: 'Kontakt nicht gefunden.' });
    }
    if (!sitescanAddress(n.address)) e.push({ field: 'address', message: 'Bitte eine Webadresse angeben, z. B. muster.ch.' });
    else if (existing && n.address !== existing.address && existing.state !== 'new' && existing.state !== 'failed') e.push({ field: 'address', message: 'Diese Website ist schon gescannt. Für eine andere bitte einen neuen SiteScan anlegen.' });
    e.push(...(await scanArticleIssues(tx, n, existing)));
    return e;
  },
};

/* ================================================================== MailScan (24.12.2026, Regeln 125 und 169) */
const MAILSCAN_CUSTOMER = `coalesce(${userNameOf('t.user_id')}, ${contactNameOf('t.contact_id')})`;
export const mailscans: EntityDef<Mailscan, MailscanInput> = {
  resource: 'mailscans',
  entity: 'mailscan',
  module: 'files',
  table: 'spam_mailbox',
  cols: [
    ref('contactId', 'contact_id'),
    ref('responsibleUserId', 'responsible_user_id'),
    text('username', 'username'),
    text('imapHost', 'imap_host'),
    int('imapPort', 'imap_port', false),
    oneOf('imapTls', 'imap_tls', ['imaps', 'starttls']),
    text('folder', 'folder'),
    bool('active', 'active'),
    { f: 'checkedAt', c: 'checked_at', t: 'text', readOnly: true },
  ],
  children: [noteChild('mailscan')],
  listExpr: {
    customer: MAILSCAN_CUSTOMER,
    username: MAILSCAN_USER,
    state: MAILSCAN_STATE_LABEL,
    spamWeek: `lpad(${mailscanWeek('t.id').spam}::text, 9, '0')`,
    createdAt: `to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS')`,
    checkedAt: `to_char(t.checked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS')`,
  },
  searchKeys: ['username', 'customer'],
  titleExpr: `'MailScan ' || ${MAILSCAN_USER}`,
  title: (n) => `MailScan ${n.username}`.trim(),
  href: (id) => `#/mailscan/${id}?module=system`,
  // nur Administration; Postfächer der Benutzer sind nicht änderbar, ihre Ergebnisse sieht nur die Person selbst
  rowAccess: (actor, mode) => (actor.user.role !== 'admin' ? '$UID IS NULL' : `$UID IS NOT NULL AND ${mode === 'read' ? MAILSCAN_VISIBLE : 't.user_id IS NULL'}`),
  duplicate: (d) => withoutNotes(d),
  decorate: (recs, { tx }) => decorateMailscans(tx, recs, contactNameOf('t.contact_id')),
  normalize: (n) => {
    for (const f of ['username', 'imapHost', 'folder'] as const) if (typeof n[f] === 'string') n[f] = n[f].trim();
    n.folder ||= 'INBOX';
  },
  async validate(n, existing, { tx, actor, recordId }) {
    if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
    const e: FieldError[] = mailscanIssues(n);
    if (n.contactId && n.contactId !== existing?.contactId && !(await tx.query('SELECT 1 FROM contact WHERE id = $1 AND deleted_at IS NULL', [n.contactId])).rowCount) e.push({ field: 'contactId', message: 'Kontakt nicht gefunden.' });
    if (!n.password && !(existing && mailscanSameLogin(existing, n))) e.push({ field: 'password', message: existing ? 'Anderer Server oder Benutzer: Kennwort neu eingeben.' : 'Bitte das Kennwort eingeben.' });
    return e.length ? e : mailscanDuplicate(tx, recordId, n);
  },
  prepare(n, existing, { actor, recordId }): Record<string, unknown> {
    // geänderter Zugang oder wieder eingeschaltet: gleich neu prüfen
    const fresh = existing && (n.password || !mailscanSameLogin(existing, n) || existing.imapTls !== n.imapTls || existing.folder !== n.folder || existing.active !== n.active);
    if (n.password && !actor.keys?.available) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
    return { ...(n.password ? { password: encField(actor.keys!.sharedKey(), ...BOX_PWD(recordId), n.password) } : {}), ...(fresh ? { error: '', failed_since: null, next_at: new Date() } : {}) };
  },
  /** Archiviert oder im Papierkorb wird nicht geprüft; ein gemeldeter Ausfall gilt damit als erledigt */
  async afterTouch(rec, _action, { tx }) {
    await tx.query("UPDATE spam_mailbox SET error = '', failed_since = NULL, next_at = now() WHERE id = $1", [rec.id]);
  },
};

/* ================================================================== Server, Instanzen, Snippets, Schlüssel (R10) */
const health = ['active', 'warning', 'error', 'unknown'] as const;
export const servers: EntityDef<Server, ServerInput> = {
  resource: 'servers',
  entity: 'server',
  module: 'servers',
  table: 'server',
  cols: [text('name', 'name'), oneOf('status', 'status', health), text('hostname', 'hostname'), { f: 'ipAddress', c: 'ip_address', t: 'inet' }, text('os', 'os'), num('ramUsagePercent', 'ram_usage_percent'), num('diskUsagePercent', 'disk_usage_percent'), ref('contactId', 'contact_id'), ref('responsibleUserId', 'responsible_user_id'), int('sshPort', 'ssh_port', false), text('sshUser', 'ssh_user'), text('provider', 'provider'), bool('external', 'external')],
  children: [noteChild('server')],
  sets: [
    { f: 'sshKeyIds', table: 'server_ssh_key', fk: 'server_id', vc: 'key_id', t: 'uuid' },
    { f: 'tags', table: 'server_tag', fk: 'server_id', vc: 'tag', t: 'text', position: 'position' },
  ],
  normalize: (x) => {
    normalizeTags(x as unknown as Record<string, unknown>);
    x.external ??= false;
    // externe Server überwacht CMX nicht: kein Zustand, also auch keine Warnung (Regel 123)
    if (x.external) Object.assign(x, { status: 'unknown', ramUsagePercent: null, diskUsagePercent: null });
  },
  decorate: async (recs, { tx }) => {
    const own = await ownServerId(tx);
    for (const s of recs) if (s.id === own) s.own = true;
  },
  listExpr: { external: "CASE WHEN t.external THEN 'Extern' ELSE 'Verwaltet' END", tags: `(SELECT string_agg(x.tag, ', ' ORDER BY x.position) FROM server_tag x WHERE x.server_id = t.id)`, customer: contactNameOf('t.contact_id'), status: labelExpr('t.status', HEALTH_TEXT), ram: "lpad(t.ram_usage_percent::text, 6, '0')", disk: "lpad(t.disk_usage_percent::text, 6, '0')" },
  searchKeys: ['name', 'hostname', 'ipAddress'],
  titleExpr: 't.name',
  title: (s) => s.name,
  href: (id) => `#/servers/${id}?module=server`,
  validate: async (s, existing, { tx }) => {
    const e = required(!!s.name.trim(), 'name', 'Name ist erforderlich.');
    if (s.external && existing && !existing.external && (await tx.query('SELECT 1 FROM server s WHERE s.id = $1 AND (s.access_verified_at IS NOT NULL OR EXISTS (SELECT 1 FROM server_hosting h WHERE h.server_id = s.id))', [existing.id])).rowCount)
      e.push({ field: 'external', message: 'Dieser Server wird von CMX One verwaltet und kann nicht extern sein.' });
    for (const k of ['ramUsagePercent', 'diskUsagePercent'] as const) if (s[k] != null && (s[k]! < 0 || s[k]! > 100)) e.push({ field: k, message: '0–100 %.' });
    if (!Number.isInteger(s.sshPort) || s.sshPort < 1 || s.sshPort > 65535) e.push({ field: 'sshPort', message: 'Port 1–65535.' });
    if (s.sshUser && !SSH_USER_RE.test(s.sshUser)) e.push({ field: 'sshUser', message: 'Ungültiger SSH-Benutzer.' });
    return e;
  },
};

/** Instanzen, die CMX auf ihrem Server angelegt und dort nicht wieder entfernt hat (Regel 149); auch fehlgeschlagenes Anlegen kann dort Teile hinterlassen */
async function hostedInstances(q: { query: Tx['query'] }, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const r = await q.query(
    `SELECT i.id::text AS id FROM instance i JOIN server s ON s.id = i.server_id AND s.deleted_at IS NULL
      WHERE i.id = ANY($1::uuid[]) AND EXISTS (
        SELECT 1 FROM hosting_run c WHERE c.instance_id = i.id AND c.server_id = i.server_id AND c.kind = 'create'
           AND NOT EXISTS (SELECT 1 FROM hosting_run r WHERE r.instance_id = i.id AND r.server_id = i.server_id AND r.kind = 'remove' AND r.state = 'ok' AND r.started_at > c.started_at))`,
    [ids],
  );
  return new Set(r.rows.map((x) => x.id as string));
}

export const instances: EntityDef<Instance, InstanceInput> = {
  resource: 'instances',
  entity: 'instance',
  module: 'instances',
  table: 'instance',
  cols: [text('name', 'name'), oneOf('status', 'status', health), ref('serverId', 'server_id'), text('domain', 'domain'), text('application', 'application'), text('appVersion', 'app_version'), ref('contactId', 'contact_id'), ref('responsibleUserId', 'responsible_user_id'), text('installPath', 'install_path'), text('url', 'url')],
  children: [noteChild('instance')],
  sets: [{ f: 'tags', table: 'instance_tag', fk: 'instance_id', vc: 'tag', t: 'text', position: 'position' }],
  normalize: (x) => normalizeTags(x as unknown as Record<string, unknown>),
  decorate: async (recs, { tx }) => {
    const hosted = await hostedInstances(tx, recs.map((i) => i.id));
    for (const i of recs) if (hosted.has(i.id)) i.hosted = true;
  },
  listExpr: { tags: `(SELECT string_agg(x.tag, ', ' ORDER BY x.position) FROM instance_tag x WHERE x.instance_id = t.id)`, server: `(SELECT s.name FROM server s WHERE s.id = t.server_id)`, customer: contactNameOf('t.contact_id'), status: labelExpr('t.status', HEALTH_TEXT) },
  searchKeys: ['name', 'domain'],
  titleExpr: 't.name',
  title: (s) => s.name,
  href: (id) => `#/instances/${id}?module=server`,
  validate: (s, existing) => {
    const e = required(!!s.name.trim(), 'name', 'Name ist erforderlich.');
    if (existing?.hosted && s.serverId?.toLowerCase() !== existing.serverId) e.push({ field: 'serverId', message: INSTANCE_HOSTED_TEXT });
    if (s.url && (s.url.length > 2048 || !URL_RE.test(s.url))) e.push({ field: 'url', message: 'Adresse mit http:// oder https://.' });
    if (s.installPath && (!s.installPath.startsWith('/') || s.installPath.length > 2048 || /[\u0000-\u001f\u007f]|(^|\/)\.\.(\/|$)/.test(s.installPath))) e.push({ field: 'installPath', message: 'Absoluter Pfad, z. B. /srv/www/kunde.' });
    return e;
  },
};

/** Snippet.targetId wird je nach Geltungsbereich auf server_id oder instance_id abgebildet. */
export const snippets: EntityDef<Snippet, SnippetInput> = {
  resource: 'snippets',
  entity: 'snippet',
  module: 'snippets',
  table: 'snippet',
  cols: [text('name', 'name'), oneOf('scope', 'scope', ['general', 'server', 'instance']), text('content', 'content'), ref('contactId', 'contact_id'), ref('responsibleUserId', 'responsible_user_id')],
  children: [noteChild('snippet')],
  listExpr: {
    scope: labelExpr('t.scope', SNIPPET_SCOPE_TEXT),
  },
  searchKeys: ['name', 'content'],
  titleExpr: 't.name',
  title: (s) => s.name,
  href: (id) => `#/snippets/${id}?module=server`,
  validate: (s) => (s.name.trim() && s.content.trim() ? [] : [{ field: 'name', message: 'Name und Inhalt sind erforderlich.' }]),
  // Die frühere Zuordnung (server_id/instance_id) wirkt nicht mehr (Regel 128) und bleibt beim Speichern stehen; nur beim
  // Wechsel von „Verfügbar für“ muss sie weg, weil sie zum neuen Wert nicht passt (CHECK der Tabelle).
  prepare: (s, existing) => (existing && existing.scope !== s.scope ? { server_id: null, instance_id: null } : {}),
};

/** Ausschliesslich öffentliche Schlüssel; Fingerprint und Typ berechnet der Server, nie vom Client übernommen. */
export const sshKeys: EntityDef<SshPublicKey, SshPublicKeyInput> = {
  resource: 'ssh-keys',
  entity: 'sshkey',
  module: 'sshkeys',
  table: 'ssh_public_key',
  cols: [text('name', 'name'), { f: 'keyType', c: 'key_type', t: 'text', readOnly: true }, { f: 'fingerprint', c: 'fingerprint', t: 'text', readOnly: true }, text('fileName', 'file_name'), text('publicKey', 'public_key'), ref('contactId', 'contact_id'), ref('responsibleUserId', 'responsible_user_id')],
  searchKeys: ['name', 'fingerprint'],
  titleExpr: 't.name',
  title: (k) => k.name,
  href: (id) => `#/keys/${id}?module=server`,
  validate: (k) => {
    const r = parsePublicSshKey(k.publicKey);
    if ('error' in r) return [{ field: 'publicKey', message: r.error }];
    const bin = Buffer.from(r.body, 'base64');
    if (bin.length < 32) return [{ field: 'publicKey', message: 'Kein gültiger öffentlicher OpenSSH-Schlüssel.' }];
    return required(!!k.name.trim(), 'name', 'Name ist erforderlich.');
  },
  prepare: (k, existing, { actor }) => {
    const r = parsePublicSshKey(k.publicKey) as { keyType: string; body: string };
    const fp = `SHA256:${createHash('sha256').update(Buffer.from(r.body, 'base64')).digest('base64').replace(/=+$/, '')}`;
    return { key_type: r.keyType, fingerprint: fp, public_key: k.publicKey.trim(), ...(existing ? {} : { owner_user_id: actor.user.id }) };
  },
};


/* ================================================================== Zugangsdaten (O10/O14) */
type CredRow = Credential & { _username: Buffer | null; _password: Buffer | null; _address: Buffer | null; _notes: Buffer | null };
const CRED_FIELDS = [
  ['username', '_username', 'username_enc'],
  ['address', '_address', 'address_enc'],
  ['notes', '_notes', 'notes_enc'],
] as const;

export const credentials: EntityDef<Credential, CredentialInput> = {
  resource: 'credentials',
  entity: 'credential',
  module: 'credentials',
  table: 'credential',
  cols: [
    text('title', 'title'),
    ref('serverId', 'server_id'),
    ref('instanceId', 'instance_id'),
    int('port', 'port'),
    ref('contactId', 'contact_id'),
    ref('responsibleUserId', 'responsible_user_id'),
    { f: 'ownerUserId', c: 'owner_user_id', t: 'uuid', readOnly: true },
    { f: '_username', c: 'username_enc', t: 'bytes', readOnly: true },
    { f: '_password', c: 'password_enc', t: 'bytes', readOnly: true },
    { f: '_address', c: 'address_enc', t: 'bytes', readOnly: true },
    { f: '_notes', c: 'notes_enc', t: 'bytes', readOnly: true },
  ],
  sets: [{ f: 'sharedWithUserIds', table: 'credential_share', fk: 'credential_id', vc: 'user_id', t: 'uuid' }],
  listExpr: {
    target: `coalesce((SELECT s.name FROM server s WHERE s.id = t.server_id), (SELECT i.name FROM instance i WHERE i.id = t.instance_id), '')`,
    owner: userNameOf('t.owner_user_id'),
  },
  searchKeys: ['title'],
  titleExpr: 't.title',
  title: (c) => c.title,
  href: (id) => `#/credentials/${id}?module=server`,
  /** Lesen: Besitzer, Freigabe, Admins. Ändern: nur Besitzer. */
  rowAccess: (actor, mode) =>
    mode === 'write' ? 't.owner_user_id = $UID' : actor.user.role === 'admin' ? null : '(t.owner_user_id = $UID OR EXISTS (SELECT 1 FROM credential_share cs WHERE cs.credential_id = t.id AND cs.user_id = $UID))',
  async decorate(recs, { tx, actor }) {
    const rows = recs as unknown as CredRow[];
    const keys = new Map<string, Buffer>();
    for (const r of rows) {
      if (!actor.keys) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
      if (!keys.has(r.ownerUserId)) keys.set(r.ownerUserId, await actor.keys.userKey(tx, r.ownerUserId));
      const k = keys.get(r.ownerUserId)!;
      const rec = r as unknown as Record<string, unknown>;
      for (const [f, hidden, col] of CRED_FIELDS) {
        rec[f] = decField(k, 'credential', col.replace('_enc', ''), r.id, rec[hidden] as Buffer | null);
        delete rec[hidden];
      }
      r.hasPassword = !!r._password;
      delete rec._password;
      r.canEdit = r.ownerUserId === actor.user.id;
    }
    const foreign = rows.filter((r) => r.ownerUserId !== actor.user.id && !r.sharedWithUserIds.includes(actor.user.id));
    if (foreign.length && actor.user.role === 'admin') {
      await audit(tx, actor, 'credential', foreign.length === 1 ? foreign[0]!.id : 'liste', 'access', `Admin-Zugriff auf ${foreign.length} fremde Zugangsdaten: ${foreign.map((r) => r.title).join(', ').slice(0, 300)}`);
    }
  },
  async validate(c, existing, { tx, actor }) {
    const e = required(typeof c.title === 'string' && !!c.title.trim(), 'title', 'Bezeichnung ist erforderlich.');
    for (const f of ['username', 'address', 'notes'] as const) {
      if (c[f] !== undefined && c[f] !== null && typeof c[f] !== 'string') e.push({ field: f, message: 'Text erwartet.' });
      else if ((c[f] ?? '').length > 10_000) e.push({ field: f, message: 'Text ist zu lang.' });
    }
    if (c.password !== undefined && c.password !== null && (typeof c.password !== 'string' || c.password.length > 4096)) e.push({ field: 'password', message: 'Ungültiges Passwort.' });
    if (c.serverId && c.instanceId) e.push({ field: 'instanceId', message: 'Entweder Server oder Instanz zuordnen.' });
    if (c.port != null && (c.port < 1 || c.port > 65535)) e.push({ field: 'port', message: 'Port 1–65535.' });
    const owner = existing?.ownerUserId ?? actor.user.id;
    const shares = c.sharedWithUserIds ?? [];
    if (shares.includes(owner)) e.push({ field: 'sharedWithUserIds', message: 'Der Besitzer braucht keine Freigabe.' });
    if (shares.length) {
      const ok = await tx.query('SELECT count(*)::int AS n FROM app_user WHERE id = ANY($1::uuid[]) AND active', [shares]);
      if (ok.rows[0].n !== shares.length) e.push({ field: 'sharedWithUserIds', message: 'Freigabe nur für aktive Benutzer.' });
    }
    return e;
  },
  async prepare(c, existing, { tx, actor, recordId }) {
    if (!actor.keys) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
    const owner = existing?.ownerUserId ?? actor.user.id;
    const k = await actor.keys.userKey(tx, owner);
    const out: Record<string, unknown> = {};
    for (const [f, , col] of CRED_FIELDS) out[col] = encField(k, 'credential', col.replace('_enc', ''), recordId, f === 'notes' ? cleanLight((c[f] as string | undefined) ?? '') : ((c[f] as string | undefined) ?? ''));
    if (c.password !== null && c.password !== undefined) out.password_enc = encField(k, 'credential', 'password', recordId, c.password);
    if (!existing) out.owner_user_id = owner;
    return out;
  },
  duplicate: (d) => {
    d.title = `${String(d.title)} (Kopie)`;
    d.password = null;
  },
};

export const ENTITIES = [contacts, articles, receipts, agreements, budgetItems, bankAccounts, transactions, inventory, devices, handovers, files, projects, tasks, tickets, knowledge, appointments, timeEntries, workItems, servers, instances, snippets, sshKeys, credentials, netscans, webscans, sitescans, mailscans] as unknown as EntityDef[];
export const byResource = new Map(ENTITIES.map((e) => [e.resource, e]));
export const byEntity = new Map(ENTITIES.map((e) => [e.entity, e]));
