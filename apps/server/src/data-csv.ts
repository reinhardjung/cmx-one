import {
  AGREEMENT_INTERVAL_TEXT, ARTICLE_BILLING_TEXT, ARTICLE_BILLING_UNIT_TEXT, BUDGET_INTERVAL_TEXT, BUDGET_KIND_TEXT, CONTACT_STATUS, ENTITY_LABEL,
  HANDOVER_KIND_TEXT, HEALTH_TEXT, ADDRESS_KIND_LABEL, PART_STATUS_TEXT, PAYMENT_STATUS_TEXT, POSITION_KIND_LABEL, PRIORITY_TEXT, PROJECT_BILLING_TEXT,
  PROJECT_STATUS_TEXT, RECEIPT_ORIGIN_TEXT, RECEIPT_STATUS_TEXT, RECEIPT_TYPE_TEXT, TASK_STATUS_TEXT, TICKET_STATUS_TEXT, VARIANT_STATUS_TEXT,
  csvDay, csvFile, csvReadme, isReceiptOverdue, positionTotal, receiptTotals, richTextToPlain, zoneDay, zoneTime, type ReceiptPosition, type ZipEntry,
} from '@cmx/contracts';
import type { Queryable } from './db/pool';

/**
 * Ordner „CSV“ im Gesamtexport (Regel 40). Jede Spalte ist hier einzeln genannt: Neues kommt nie von selbst hinein, damit
 * keine Zugangsdaten in eine lesbare Datei geraten. Neue Module mit eigenen Einträgen hier ergänzen.
 */
type Row = Record<string, unknown>;
type Format = 'text' | 'day' | 'time' | 'bool' | 'money' | Record<string, string>;
/** Titel, SQL-Ausdruck oder berechneter Wert, Darstellung */
type Col = [title: string, value: string | ((r: Row) => unknown), format?: Format];
interface Area {
  file: string;
  from: string;
  order: string;
  cols: Col[];
  /** Tabelle mit Papierkorb (Alias t) */
  trash?: false;
  /** Zusatzfelder dieses Bereichs als weitere Spalten */
  custom?: 'contacts' | 'articles';
  /** zusätzliche Spalten nur zum Rechnen */
  extra?: string;
}

const lookup = (col: string) => `(SELECT label FROM lookup_value WHERE id = ${col})`;
const person = (col: string) => `(SELECT display_name FROM app_user WHERE id = ${col})`;
const contact = (col: string) => `(SELECT display_name FROM contact WHERE id = ${col})`;
const of = (table: string, field: string, col: string) => `(SELECT ${field} FROM ${table} WHERE id = ${col})`;
const receiptNo = (col: string) => of('receipt', "coalesce(nullif(number, ''), subject)", col);
/** Allgemeine Kontaktdaten der Organisation, sonst (und bei Personen immer) die des Hauptansprechpartners */
const channel = (type: string) =>
  `coalesce((SELECT string_agg(value, ', ' ORDER BY is_default DESC, position) FROM contact_channel WHERE contact_id = t.id AND type = '${type}'), (SELECT string_agg(value, ', ' ORDER BY is_default DESC, position) FROM communication_channel WHERE type = '${type}' AND contact_person_id = (SELECT id FROM contact_person WHERE contact_id = t.id ORDER BY is_default DESC, position LIMIT 1)))`;
const personChannel = (type: string) => `(SELECT string_agg(value, ', ' ORDER BY is_default DESC, position) FROM communication_channel WHERE contact_person_id = p.id AND type = '${type}')`;
/** Hauptadresse wie pickMainAddress (Regel 141): „Geschäftlich“, sonst die erste */
const address = (f: string) => `(SELECT ${f} FROM address WHERE contact_id = t.id ORDER BY (kind = 'business') DESC, position LIMIT 1)`;
const CREATED: Col[] = [['Erstellt am', 't.created_at', 'time'], ['Archiviert', 't.archived', 'bool']];
const CONTACT_STATUS_TEXT = Object.fromEntries(Object.entries(CONTACT_STATUS).map(([k, v]) => [k, v.label]));
const AREA_TEXT = { sales: 'Verkauf', purchase: 'Einkauf', other: 'Andere' };

const POSITIONS = `(SELECT coalesce(json_agg(json_build_object('kind', kind, 'quantity', quantity, 'unitPrice', unit_price, 'discountPercent', discount_percent, 'discountAmount', discount_amount, 'vatPercent', vat_percent)), '[]') FROM receipt_position WHERE receipt_id = t.id) AS positions,
  (SELECT coalesce(json_agg(json_build_object('amount', amount)), '[]') FROM partial_payment WHERE receipt_id = t.id) AS partial,
  (SELECT coalesce(json_agg(json_build_object('amount', a.amount)), '[]') FROM payment_allocation a JOIN payment_transaction x ON x.id = a.transaction_id WHERE a.receipt_id = t.id AND x.deleted_at IS NULL) AS assigned,
  t.area, t.type, t.status, t.currency, t.vat_included, t.manual_amount, t.due_date, t.payment_status`;
const asReceipt = (r: Row) =>
  ({ area: r.area, type: r.type, status: r.status, currency: r.currency, vatIncluded: r.vat_included, manualAmount: r.manual_amount == null ? null : Number(r.manual_amount), dueDate: r.due_date, paymentStatus: r.payment_status, positions: r.positions, partialPayments: r.partial, assignedPayments: r.assigned }) as never;
const total = (k: 'net' | 'vat' | 'gross' | 'paid' | 'open') => (r: Row) => receiptTotals(asReceipt(r))[k];
const lineTotal = (r: Row) =>
  r.kind === 'section' || r.kind === 'text' ? null : positionTotal({ kind: r.kind, quantity: r.quantity, unitPrice: r.unit_price, discountPercent: r.discount_percent, discountAmount: r.discount_amount } as ReceiptPosition);

const AREAS: Area[] = [
  {
    file: 'Kontakte', from: 'contact t', order: 't.display_name', custom: 'contacts',
    cols: [
      ['Kundennummer', 't.customer_number'], ['Art', 't.kind', { person: 'Person', organization: 'Organisation' }], ['Name', 't.display_name'], ['Firma', 't.company_name'],
      ['Vorname', 't.first_name'], ['Nachname', 't.last_name'], ['Organisation', contact('t.organization_id')], ['Rechtsform', lookup('t.legal_form_id')],
      ['Kategorien', "(SELECT string_agg(l.label, ', ' ORDER BY l.label) FROM contact_category c JOIN lookup_value l ON l.id = c.lookup_id WHERE c.contact_id = t.id)"],
      ['Stufe', lookup('t.level_id')], ['Status', 't.status', CONTACT_STATUS_TEXT],
      ['E-Mail', channel('email')], ['Telefon', channel('phone')], ['Mobile', channel('mobile')], ['Website', 't.website'],
      ['Strasse', address('street')], ['Hausnummer', address('house_number')], ['Adresszusatz', address('addition')], ['Postfach', address('po_box')], ['PLZ', address('postal_code')], ['Ort', address('city')], ['Region', address('region')], ['Land', address('country_code')],
      ['MWST-Nummer', 't.vat_number'], ['Handelsregister-Nummer', 't.hr_id'], ['Gegründet am', 't.founded_on', 'day'], ['Kunde seit', 't.customer_since', 'day'],
      ['Verantwortlich', person('t.responsible_user_id')], ['Adressbuch', of('address_book', 'name', 't.address_book_id')], ...CREATED,
    ],
  },
  {
    file: 'Adressen', from: 'address a JOIN contact t ON t.id = a.contact_id', order: 't.display_name, a.position',
    cols: [['Kundennummer', 't.customer_number'], ['Kontakt', 't.display_name'], ['Art', 'a.kind', ADDRESS_KIND_LABEL], ['Bezeichnung', 'a.label'], ['Auch Lieferadresse', 'a.is_delivery', 'bool'], ['Strasse', 'a.street'], ['Hausnummer', 'a.house_number'], ['Adresszusatz', 'a.addition'], ['Postfach', 'a.po_box'], ['PLZ', 'a.postal_code'], ['Ort', 'a.city'], ['Region', 'a.region'], ['Land', 'a.country_code']],
  },
  {
    file: 'Ansprechpartner', from: 'contact_person p JOIN contact t ON t.id = p.contact_id', order: 't.display_name, p.position',
    cols: [['Kundennummer', 't.customer_number'], ['Kontakt', 't.display_name'], ['Anrede', lookup('p.salutation_id')], ['Vorname', 'p.first_name'], ['Nachname', 'p.last_name'], ['Position', 'p.job_title'], ['Abteilung', 'p.department'], ['Rolle', 'p.role'], ['Hauptansprechpartner', 'p.is_default', 'bool'], ['E-Mail', personChannel('email')], ['Telefon', personChannel('phone')], ['Mobile', personChannel('mobile')], ['Geburtstag', 'p.birthday', 'day']],
  },
  {
    // je Variante eine Zeile; ein Artikel hat immer mindestens eine
    file: 'Artikel', from: 'article t LEFT JOIN article_variant v ON v.article_id = t.id', order: 't.title, t.id, v.position', custom: 'articles',
    cols: [
      ['Artikelnummer', "coalesce(nullif(v.number, ''), t.number)"], ['Titel', 't.title'], ['Variante', 'v.name'], ['Art', 't.kind', { product: 'Produkt', service: 'Dienstleistung' }], ['Marke', lookup('t.brand_id')],
      ['Kategorien', "(SELECT string_agg(l.label, ', ' ORDER BY l.label) FROM article_category c JOIN lookup_value l ON l.id = c.lookup_id WHERE c.article_id = t.id)"],
      ['Beschreibung', 't.description'], ['Grösse', 'v.size'], ['Farbe', 'v.color'], ['Menge', 'v.quantity'], ['Einheit', lookup('v.unit_id')], ['Währung', 't.currency'],
      ['Einkaufspreis', 'v.purchase_price', 'money'], ['Selbstkosten', 'v.cost_price', 'money'], ['Verkaufspreis', 'v.sales_price', 'money'], ['MWST %', 't.vat_percent'],
      ['Abrechnung', 't.billing', ARTICLE_BILLING_TEXT], ['Abrechnungseinheit', 't.billing_unit', ARTICLE_BILLING_UNIT_TEXT], ['Status', 'v.status', VARIANT_STATUS_TEXT], ['Aktiv', 't.active', 'bool'], ['Im Online-Shop', 'v.online_shop', 'bool'], ...CREATED,
    ],
  },
  {
    file: 'Belege', from: 'receipt t', order: 't.receipt_date, t.number', extra: POSITIONS,
    cols: [
      ['Nummer', 't.number'], ['Bereich', 't.area', AREA_TEXT], ['Typ', 't.type', RECEIPT_TYPE_TEXT], ['Herkunft', 't.origin', RECEIPT_ORIGIN_TEXT], ['Betreff', 't.subject'], ['Kundennummer', of('contact', 'customer_number', 't.contact_id')], ['Kontakt', contact('t.contact_id')], ['Anschrift', 't.postal_address'], ['Projekt', of('project', 'name', 't.project_id')],
      ['Datum', 't.receipt_date', 'day'], ['Fällig am', 't.due_date', 'day'], ['Gültig bis', 't.valid_until', 'day'], ['Leistung von', 't.service_from', 'day'], ['Leistung bis', 't.service_to', 'day'], ['Status', 't.status', RECEIPT_STATUS_TEXT],
      ['Zahlungsstatus', (r) => PAYMENT_STATUS_TEXT[isReceiptOverdue(asReceipt(r), zoneDay()) ? 'overdue' : (r.payment_status as keyof typeof PAYMENT_STATUS_TEXT)]],
      ['Bezahlt am', 't.paid_on', 'day'], ['Zahlungsart', 't.payment_method'], ['Zahlungsbedingungen', 't.payment_terms'], ['Währung', 't.currency'], ['Netto', total('net'), 'money'], ['MWST', total('vat'), 'money'], ['Total', total('gross'), 'money'], ['Bezahlt', total('paid'), 'money'], ['Offen', total('open'), 'money'], ['Preise inkl. MWST', 't.vat_included', 'bool'],
      ['Verantwortlich', person('t.responsible_user_id')], ...CREATED,
    ],
  },
  {
    file: 'Belegpositionen', from: 'receipt_position p JOIN receipt t ON t.id = p.receipt_id', order: 't.receipt_date, t.number, t.id, p.position',
    extra: 'p.kind, p.quantity, p.unit_price, p.discount_percent, p.discount_amount',
    cols: [['Beleg', 't.number'], ['Typ', 't.type', RECEIPT_TYPE_TEXT], ['Datum', 't.receipt_date', 'day'], ['Kontakt', contact('t.contact_id')], ['Zeile', 'row_number() OVER (PARTITION BY t.id ORDER BY p.position)'], ['Art', 'p.kind', POSITION_KIND_LABEL], ['Artikelnummer', 'p.article_number'], ['Titel', 'p.title'], ['Notiz', 'p.note'], ['Menge', 'p.quantity'], ['Einheit', lookup('p.unit_id')], ['Einzelpreis', 'p.unit_price', 'money'], ['Rabatt %', 'p.discount_percent'], ['Rabatt Betrag', 'p.discount_amount', 'money'], ['MWST %', 'p.vat_percent'], ['Betrag', lineTotal, 'money'], ['Währung', 't.currency']],
  },
  {
    file: 'Zahlungen', from: 'payment_transaction t', order: 't.booking_date, t.created_at',
    cols: [['Buchungsdatum', 't.booking_date', 'day'], ['Valuta', 't.value_date', 'day'], ['Bankkonto', of('bank_account', 'label', 't.bank_account_id')], ['Betrag', 't.amount', 'money'], ['Währung', 't.currency'], ['Gegenpartei', 't.counterparty'], ['IBAN Gegenpartei', 't.counterparty_iban'], ['Kontakt', contact('t.contact_id')], ['Zweck', 't.purpose'], ['Referenz', 't.reference'],
      ['Belege', "(SELECT string_agg(coalesce(nullif(r.number, ''), r.subject), ', ' ORDER BY a.position) FROM payment_allocation a JOIN receipt r ON r.id = a.receipt_id WHERE a.transaction_id = t.id)"], ['Den Belegen zugeordnet', '(SELECT sum(amount) FROM payment_allocation WHERE transaction_id = t.id)', 'money'], ...CREATED],
  },
  {
    file: 'Teilzahlungen', from: 'partial_payment p JOIN receipt t ON t.id = p.receipt_id', order: 'p.paid_on, t.number, p.position',
    cols: [['Beleg', 't.number'], ['Kontakt', contact('t.contact_id')], ['Datum', 'p.paid_on', 'day'], ['Betrag', 'p.amount', 'money'], ['Währung', 't.currency'], ['Notiz', 'p.note']],
  },
  { file: 'Bankkonten', from: 'bank_account t', order: 't.label', cols: [['Bezeichnung', 't.label'], ['Bank', 't.bank_name'], ['Inhaber', 't.holder'], ['IBAN', 't.iban'], ['BIC', 't.bic'], ['Währung', 't.currency'], ['Aktiv', 't.active', 'bool'], ...CREATED] },
  {
    file: 'Projekte', from: 'project t', order: 't.name',
    cols: [['Name', 't.name'], ['Beschreibung', 't.description'], ['Kontakt', contact('t.contact_id')], ['Status', `coalesce(${lookup('t.status_id')}, t.status)`, PROJECT_STATUS_TEXT], ['Priorität', 't.priority', PRIORITY_TEXT], ['Fortschritt %', 't.progress'], ['Gruppe', lookup('t.group_id')], ['Beginn', 't.start_date', 'day'], ['Fällig am', 't.due_date', 'day'], ['Schätzung in Minuten', 't.estimate_minutes'], ['Abrechnung', 't.billing_mode', PROJECT_BILLING_TEXT], ['Festpreis', 't.fixed_price', 'money'], ['Verantwortlich', person('t.responsible_user_id')], ...CREATED],
  },
  {
    file: 'Aufgaben', from: 'task t', order: 't.created_at',
    cols: [['Titel', 't.title'], ['Beschreibung', 't.description'], ['Projekt', of('project', 'name', 't.project_id')], ['Übergeordnete Aufgabe', of('task', 'title', 't.parent_task_id')], ['Status', `coalesce(${lookup('t.status_id')}, t.status)`, TASK_STATUS_TEXT], ['Priorität', 't.priority', PRIORITY_TEXT], ['Fortschritt %', 't.progress'], ['Meilenstein', 't.is_milestone', 'bool'], ['Beginn', 't.start_date', 'day'], ['Fällig am', 't.due_date', 'day'], ['Schätzung in Minuten', 't.estimate_minutes'], ['Verantwortlich', person('t.responsible_user_id')], ...CREATED],
  },
  {
    file: 'Tickets', from: 'ticket t', order: 't.created_at',
    cols: [['Nummer', 't.number'], ['Betreff', 't.subject'], ['Beschreibung', 't.description'], ['Kontakt', contact('t.contact_id')], ['Projekt', of('project', 'name', 't.project_id')], ['Server', of('server', 'name', 't.server_id')], ['Gruppe', lookup('t.group_id')], ['Status', `coalesce(${lookup('t.status_id')}, t.status)`, TICKET_STATUS_TEXT], ['Priorität', 't.priority', PRIORITY_TEXT], ['Service-Level', lookup('t.sla_level_id')], ['Fällig am', 't.due_date', 'day'], ['Verantwortlich', person('t.responsible_user_id')], ...CREATED],
  },
  {
    file: 'Zeiten', from: 'time_entry t LEFT JOIN ticket k ON k.id = t.ticket_id', order: 't.entry_date, t.created_at',
    cols: [['Datum', 't.entry_date', 'day'], ['Person', person('t.user_id')], ['Minuten', 't.minutes'], ['Beschreibung', 't.description'], ['Projekt', of('project', 'name', 't.project_id')], ['Aufgabe', of('task', 'title', 't.task_id')], ['Ticketnummer', 'k.number'], ['Ticket', 'k.subject'], ['Verrechenbar', 't.billable', 'bool'], ['Stundenansatz', 't.rate', 'money'], ['Verrechnet mit', receiptNo('t.receipt_id')], ...CREATED],
  },
  {
    file: 'Erfasste Artikel', from: 'work_item t LEFT JOIN ticket k ON k.id = t.ticket_id', order: 't.item_date, t.created_at',
    cols: [['Datum', 't.item_date', 'day'], ['Titel', 't.title'], ['Menge', 't.quantity'], ['Einheit', lookup('t.unit_id')], ['Einzelpreis', 't.unit_price', 'money'], ['Notiz', 't.note'], ['Projekt', of('project', 'name', 't.project_id')], ['Aufgabe', of('task', 'title', 't.task_id')], ['Ticketnummer', 'k.number'], ['Ticket', 'k.subject'], ['Verrechnet mit', receiptNo('t.receipt_id')], ...CREATED],
  },
  {
    file: 'Verträge', from: 'agreement t', order: 't.number',
    cols: [['Nummer', 't.number'], ['Titel', 't.title'], ['Kontakt', contact('t.contact_id')], ['Rechnungsstellung', 't.interval', AGREEMENT_INTERVAL_TEXT], ['Beginn', 't.start_date', 'day'], ['Ende', 't.end_date', 'day'], ['Gratismonate', 't.free_months'], ['Kündigungsfrist in Monaten', 't.notice_months'], ['Gekündigt am', 't.cancelled_on', 'day'], ['Nächste Rechnung', 't.next_invoice_date', 'day'], ['Automatisch verrechnen', 't.auto_invoice', 'bool'], ['Zahlungsfrist in Tagen', 't.payment_days'], ['Rabatt %', 't.discount_percent'], ['Notiz', 't.note'], ['Verantwortlich', person('t.responsible_user_id')], ...CREATED],
  },
  {
    file: 'Vertragspositionen', from: 'agreement_position p JOIN agreement t ON t.id = p.agreement_id', order: 't.number, p.position',
    cols: [['Vertrag', 't.number'], ['Vertragstitel', 't.title'], ['Kontakt', contact('t.contact_id')], ['Titel', 'p.title'], ['Menge', 'p.quantity'], ['Preis pro Monat', 'p.monthly_price', 'money'], ['MWST %', 'p.vat_percent']],
  },
  {
    file: 'Geräte', from: 'inventory_item t', order: 't.inventory_number',
    cols: [['Inventarnummer', 't.inventory_number'], ['Name', 't.name'], ['Kategorie', lookup('t.category_id')], ['Unterkategorie', lookup('t.subcategory_id')], ['Hersteller', lookup('t.manufacturer_id')], ['Modell', 't.model'], ['Seriennummer', 't.serial_number'], ['Beschreibung', 't.description'], ['Zustand', lookup('t.condition_id')], ['Status', 't.part_status', PART_STATUS_TEXT], ['Kontakt', contact('t.contact_id')], ['Standort', lookup('t.location_id')], ['Zugewiesen an', person('t.assigned_to_user_id')], ['Set', of('inventory_device', 'name', 't.device_id')], ['Artikel', of('article', 'title', 't.article_id')], ['Betriebssystem', lookup('t.os_id')], ['Speicher in GB', 't.size_gb'], ['Anzahl Datenträger', 't.disk_count'], ['IP-Adresse', 'host(t.ip_address)'], ['Gekauft am', 't.purchase_date', 'day'], ['Kaufpreis', 't.purchase_price', 'money'], ['Lieferant', contact('t.supplier_contact_id')], ['Garantie bis', 't.warranty_until', 'day'], ['Notizen', 't.notes'], ['Verantwortlich', person('t.responsible_user_id')], ...CREATED],
  },
  { file: 'Gerätesets', from: 'inventory_device t', order: 't.name', cols: [['Nummer', 't.set_number'], ['Name', 't.name'], ['Beschreibung', 't.description'], ['Geräte', "(SELECT string_agg(concat_ws(' ', nullif(i.inventory_number, ''), i.name), ', ' ORDER BY i.inventory_number) FROM inventory_item i WHERE i.device_id = t.id AND i.deleted_at IS NULL)"], ...CREATED] },
  { file: 'Übergaben', from: 'inventory_handover t', order: 't.created_at', cols: [['Art', 't.kind', HANDOVER_KIND_TEXT], ['Set', of('inventory_device', 'name', 't.device_id')], ['Kontakt', contact('t.contact_id')], ['Mitarbeiter', person('t.user_id')], ['Geplant am', 't.planned_date', 'day'], ['Erfolgt am', 't.actual_date', 'day'], ['Durchgeführt von', person('t.performed_by_user_id')], ['Zubehör', 't.accessories'], ['Notiz', 't.note'], ...CREATED] },
  { file: 'Server', from: 'server t', order: 't.name', cols: [['Name', 't.name'], ['Status', 't.status', HEALTH_TEXT], ['Hostname', 't.hostname'], ['IP-Adresse', 'host(t.ip_address)'], ['Betriebssystem', 't.os'], ['Anbieter', 't.provider'], ['Extern', 't.external', 'bool'], ['Kontakt', contact('t.contact_id')], ['Notizen', 't.notes'], ['Verantwortlich', person('t.responsible_user_id')], ...CREATED] },
  { file: 'Instanzen', from: 'instance t', order: 't.name', cols: [['Name', 't.name'], ['Status', 't.status', HEALTH_TEXT], ['Server', of('server', 'name', 't.server_id')], ['Domain', 't.domain'], ['Adresse', 't.url'], ['Anwendung', 't.application'], ['Version', 't.app_version'], ['Kontakt', contact('t.contact_id')], ['Notizen', 't.notes'], ['Verantwortlich', person('t.responsible_user_id')], ...CREATED] },
  { file: 'Budget', from: 'budget_item t', order: 't.title', cols: [['Titel', 't.title'], ['Art', 't.kind', BUDGET_KIND_TEXT], ['Kategorie', 't.category'], ['Rhythmus', 't.interval', BUDGET_INTERVAL_TEXT], ['Betrag', 't.amount', 'money'], ['Beginn', 't.start_date', 'day'], ['Ende', 't.end_date', 'day'], ['Verantwortlich', person('t.responsible_user_id')], ...CREATED] },
  { file: 'Termine', from: 'appointment t', order: 't.start_date, t.start_time', cols: [['Titel', 't.title'], ['Beginn', 't.start_date', 'day'], ['Beginn Uhrzeit', 't.start_time'], ['Ende', 't.end_date', 'day'], ['Ende Uhrzeit', 't.end_time'], ['Ganztägig', 't.all_day', 'bool'], ['Ort', 't.location'], ['Beschreibung', 't.description'], ['Kontakt', contact('t.contact_id')], ['Projekt', of('project', 'name', 't.project_id')], ...CREATED] },
  { file: 'Wissen', from: 'knowledge_entry t', order: 't.title', cols: [['Titel', 't.title'], ['Kategorie', lookup('t.category_id')], ['Stichwörter', 't.keywords'], ['Text', 't.body'], ['Öffentlich', 't.public', 'bool'], ...CREATED] },
  {
    // interne Notizen (Regel 106) der Bereiche, die hier als Datei vorkommen
    file: 'Interne Notizen', trash: false, order: 'e.type, e.label, n.position',
    from: `note n JOIN (${[
      ['contact', 'contact', 'display_name'], ['article', 'article', 'title'], ['receipt', 'receipt', "coalesce(nullif(number, ''), subject)"], ['project', 'project', 'name'], ['task', 'task', 'title'], ['ticket', 'ticket', "concat_ws(' ', number, subject)"],
      ['agreement', 'agreement', "concat_ws(' ', number, title)"], ['inventory', 'inventory_item', "concat_ws(' ', nullif(inventory_number, ''), name)"], ['device', 'inventory_device', 'name'], ['server', 'server', 'name'], ['instance', 'instance', 'name'], ['budget', 'budget_item', 'title'], ['appointment', 'appointment', 'title'], ['knowledge', 'knowledge_entry', 'title'],
    ].map(([type, table, label]) => `SELECT '${type}' AS type, id, ${label} AS label FROM ${table} WHERE deleted_at IS NULL`).join(' UNION ALL ')}) e ON e.type = n.owner_type AND e.id = n.owner_id`,
    cols: [['Bereich', 'e.type', { ...ENTITY_LABEL, inventory: 'Gerät', agreement: 'Vertrag', budget: 'Budget', knowledge: 'Wissen' }], ['Eintrag', 'e.label'], ['Datum', 'n.noted_on', 'day'], ['Uhrzeit', 'n.noted_at'], ['Betreff', lookup('n.subject_id')], ['Text', 'n.text'], ['Von', person('n.created_by')]],
  },
  { file: 'Dateien', from: 'file t', order: 't.name', cols: [['Name', 't.name'], ['Grösse in Byte', 't.size_bytes'], ['Hochgeladen am', 't.uploaded_at', 'time'], ['Dokumentart', lookup('t.document_type_id')], ['Absender', 't.correspondent'], ['Dokumentdatum', 't.document_date', 'day'], ['Beschreibung', 't.description'], ['Datei in dieser ZIP', "'files/' || t.storage_key"], ['Archiviert', 't.archived', 'bool']] },
];

function show(v: unknown, format: Format = 'text'): string {
  if (v === null || v === undefined || v === '') return '';
  if (typeof format === 'object') return format[String(v)] ?? String(v);
  if (format === 'day') return csvDay(String(v));
  if (format === 'time') return `${csvDay(zoneDay(String(v)))} ${zoneTime(String(v))}`;
  if (format === 'bool') return v === true || v === 'true' ? 'Ja' : 'Nein';
  if (format === 'money') return Number(v).toFixed(2);
  return typeof v === 'string' ? richTextToPlain(v) : String(v);
}

/** Ein Eintrag je Bereich, in derselben Transaktion wie der übrige Export (gleicher Stand) */
export async function csvEntries(tx: Queryable): Promise<ZipEntry[]> {
  const out: ZipEntry[] = [csvReadme()];
  const defs = (await tx.query("SELECT id::text, module, label, type FROM custom_field_definition WHERE type <> 'secret' ORDER BY module, sort_order, label")).rows;
  for (const a of AREAS) {
    const cols: Col[] = [...a.cols];
    for (const d of defs)
      if (d.module === a.custom) {
        const field = d.type === 'number' || d.type === 'integer' ? 'value_num' : d.type === 'date' ? 'value_date' : d.type === 'checkbox' ? 'value_bool' : 'value_text';
        cols.push([d.label as string, `(SELECT ${field} FROM custom_field_value WHERE field_id = '${d.id as string}' AND record_id = t.id)`, d.type === 'date' ? 'day' : d.type === 'checkbox' ? 'bool' : 'text']);
      }
    const select = cols.flatMap(([, v], i) => (typeof v === 'string' ? [`${v} AS c${i}`] : []));
    if (a.extra) select.push(a.extra);
    const res = await tx.query(`SELECT ${select.join(', ')} FROM ${a.from}${a.trash === false ? '' : ' WHERE t.deleted_at IS NULL'} ORDER BY ${a.order}`);
    out.push(csvFile(a.file, cols.map((c) => c[0]), res.rows.map((r: Row) => cols.map(([, v, f], i) => show(typeof v === 'string' ? r[`c${i}`] : v(r), f)))));
  }
  return out;
}
