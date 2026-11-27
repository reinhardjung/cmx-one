-- =====================================================================================
-- CMX One – relationales Zielmodell (Phase 0, Entwurf für Phase 4)
-- HISTORISCH: Verbindlich ist ab Phase 4 apps/server/migrations/ (inkl. Entscheidungen O5/O7/O14).
-- PostgreSQL 16+. Verbindlich: KEINE json-/jsonb-Spalten (ADR-04).
-- Eine Datenbank je Kundeninstallation (ADR-01) – daher keine tenant_id.
-- Geprüft: isoliert gegen postgres:16 angewendet (siehe 06-machbarkeit-stack.md).
-- Konventionen: uuid-PK, version für optimistische Sperre, deleted_at = Papierkorb,
-- Fremdschlüssel mit ON DELETE RESTRICT, ausser reine Kind-/Zuordnungstabellen (CASCADE).
-- =====================================================================================

CREATE EXTENSION IF NOT EXISTS citext;

-- ---------------------------------------------------------------- Basis: Benutzer, Rollen, Rechte
CREATE TABLE app_user (
  id              uuid PRIMARY KEY,
  oidc_subject    text NOT NULL UNIQUE,              -- Pocket ID "sub"
  display_name    text NOT NULL,
  email           citext NOT NULL,
  role            text NOT NULL CHECK (role IN ('admin','member','readonly')),
  active          boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- Feingranulare Rechte (Abweichung von Rollenstandard), serverseitig ausgewertet
CREATE TABLE user_permission (
  user_id     uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  permission  text NOT NULL CHECK (permission ~ '^[a-z]+\.(read|write|delete|export|import|manage)$'),
  granted     boolean NOT NULL,
  PRIMARY KEY (user_id, permission)
);

CREATE TABLE user_session (
  id            uuid PRIMARY KEY,
  user_id       uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  token_hash    bytea NOT NULL UNIQUE,               -- nur Hash, nie das Token
  csrf_hash     bytea NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  revoked_at    timestamptz,
  user_agent    text,
  ip_address    inet
);
CREATE INDEX user_session_user_idx ON user_session(user_id) WHERE revoked_at IS NULL;

-- ---------------------------------------------------------------- Einstellungen & Präferenzen
CREATE TABLE system_setting (
  key    text PRIMARY KEY CHECK (key IN ('date_format','default_currency','storage_quota_bytes')),
  value  text NOT NULL
);

CREATE TABLE default_country (
  code      char(2) PRIMARY KEY CHECK (code ~ '^[A-Z]{2}$'),
  name      text NOT NULL,
  currency  char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  sort_order int NOT NULL DEFAULT 0
);

CREATE TABLE user_preference (
  user_id  uuid PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
  theme    text NOT NULL DEFAULT 'system' CHECK (theme IN ('light','dark','system'))
);
CREATE TABLE user_hidden_module (user_id uuid REFERENCES app_user(id) ON DELETE CASCADE, module_key text, PRIMARY KEY (user_id, module_key));
CREATE TABLE user_hidden_tile   (user_id uuid REFERENCES app_user(id) ON DELETE CASCADE, tile_key text,   PRIMARY KEY (user_id, tile_key));
CREATE TABLE user_list_column (
  user_id     uuid REFERENCES app_user(id) ON DELETE CASCADE,
  list_key    text NOT NULL,
  column_key  text NOT NULL,
  position    int  NOT NULL,
  visible     boolean NOT NULL,
  width_px    int  NOT NULL CHECK (width_px BETWEEN 60 AND 800),
  PRIMARY KEY (user_id, list_key, column_key)
);
CREATE TABLE user_list_view (user_id uuid REFERENCES app_user(id) ON DELETE CASCADE, list_key text, view text NOT NULL CHECK (view IN ('list','grid')), PRIMARY KEY (user_id, list_key));

-- ---------------------------------------------------------------- Nachschlagewerte (R13)
CREATE TABLE lookup_value (
  id          uuid PRIMARY KEY,
  type        text NOT NULL,                         -- nur freigegebene Typen (Anwendung + CHECK)
  label       text NOT NULL CHECK (length(trim(label)) > 0),
  normalized  text NOT NULL,                         -- trim/lower/Mehrfachleerzeichen
  sort_order  int  NOT NULL DEFAULT 0,
  active      boolean NOT NULL DEFAULT true,
  created_by  uuid REFERENCES app_user(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lookup_type_allowed CHECK (type IN (
    'contact.category','contact.level','contact.legalForm','contact.salutation','contact.relationType','contact.noteSubject',
    'article.category','article.type','article.brand','article.unit',
    'inventory.category','inventory.subcategory','inventory.manufacturer','inventory.condition','inventory.os','inventory.location',
    'file.tag','project.group')),
  -- Duplikat- und Konkurrenzschutz: zwei parallele Anlagen desselben Werts scheitern an diesem Index;
  -- das Backend nutzt INSERT … ON CONFLICT (type, normalized) DO NOTHING + SELECT in derselben Transaktion.
  CONSTRAINT lookup_unique UNIQUE (type, normalized)
);

-- ---------------------------------------------------------------- Gemeinsame Spalten (als Kommentar; je Tabelle ausgeschrieben)
-- version int NOT NULL DEFAULT 1, created_at/updated_at timestamptz, created_by/updated_by uuid, deleted_at timestamptz, archived boolean

-- ---------------------------------------------------------------- Kontakte (R04, R05, R16, R19)
CREATE TABLE contact (
  id                 uuid PRIMARY KEY,
  kind               text NOT NULL CHECK (kind IN ('person','organization')),
  display_name       text NOT NULL,
  first_name         text NOT NULL DEFAULT '',
  last_name          text NOT NULL DEFAULT '',
  company_name       text NOT NULL DEFAULT '',
  legal_form_id      uuid REFERENCES lookup_value(id),
  website            text NOT NULL DEFAULT '',
  founded_on         date,
  customer_since     date,
  customer_number    text NOT NULL DEFAULT '',
  hr_id              text NOT NULL DEFAULT '',
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  is_own_company     boolean NOT NULL DEFAULT false,
  vat_number         text NOT NULL DEFAULT '',
  logo_file_id       uuid,                                  -- FK nach file (unten)
  organization_id    uuid REFERENCES contact(id),
  level_id           uuid REFERENCES lookup_value(id),
  responsible_user_id uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id), updated_by uuid REFERENCES app_user(id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false,
  CONSTRAINT own_company_only_org CHECK (NOT is_own_company OR kind = 'organization')
);
-- R05: höchstens ein aktiver Belegaussteller (Annahme, siehe 00-analyse.md)
CREATE UNIQUE INDEX contact_one_own_company ON contact ((true)) WHERE is_own_company AND deleted_at IS NULL;
CREATE INDEX contact_name_idx ON contact (lower(display_name)) WHERE deleted_at IS NULL;

-- R05 „Das bin ich“: benutzergebunden statt global
CREATE TABLE user_self_contact (
  user_id    uuid PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL UNIQUE REFERENCES contact(id)
);

CREATE TABLE contact_person (
  id            uuid PRIMARY KEY,
  contact_id    uuid NOT NULL REFERENCES contact(id) ON DELETE CASCADE,
  position      int  NOT NULL,
  is_default    boolean NOT NULL DEFAULT false,
  salutation_id uuid REFERENCES lookup_value(id),
  first_name    text NOT NULL DEFAULT '',
  last_name     text NOT NULL DEFAULT '',
  job_title     text NOT NULL DEFAULT '',
  department    text NOT NULL DEFAULT '',
  role          text NOT NULL DEFAULT '',
  greeting      text NOT NULL DEFAULT '',
  birthday      date
);
CREATE UNIQUE INDEX contact_person_one_default ON contact_person(contact_id) WHERE is_default;

CREATE TABLE communication_channel (
  id                uuid PRIMARY KEY,
  contact_person_id uuid NOT NULL REFERENCES contact_person(id) ON DELETE CASCADE,
  position          int  NOT NULL,
  type              text NOT NULL CHECK (type IN ('email','phone','mobile','fax','website','other')),
  value             text NOT NULL,
  is_default        boolean NOT NULL DEFAULT false
);

CREATE TABLE address (
  id           uuid PRIMARY KEY,
  contact_id   uuid NOT NULL REFERENCES contact(id) ON DELETE CASCADE,
  position     int  NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('business','billing','delivery','private','other')),
  is_default   boolean NOT NULL DEFAULT false,
  is_billing   boolean NOT NULL DEFAULT false,       -- R07
  street       text NOT NULL DEFAULT '',
  house_number text NOT NULL DEFAULT '',
  addition     text NOT NULL DEFAULT '',
  po_box       text NOT NULL DEFAULT '',
  postal_code  text NOT NULL DEFAULT '',
  city         text NOT NULL DEFAULT '',
  country_code char(2) NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  region       text NOT NULL DEFAULT '',
  label        text NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX address_one_billing ON address(contact_id) WHERE is_billing;

CREATE TABLE contact_relation (
  id                 uuid PRIMARY KEY,
  contact_id         uuid NOT NULL REFERENCES contact(id) ON DELETE CASCADE,
  related_contact_id uuid NOT NULL REFERENCES contact(id),
  relation_type_id   uuid REFERENCES lookup_value(id),
  note               text NOT NULL DEFAULT '',
  CHECK (contact_id <> related_contact_id)
);
CREATE TABLE contact_category (contact_id uuid REFERENCES contact(id) ON DELETE CASCADE, lookup_id uuid REFERENCES lookup_value(id), PRIMARY KEY (contact_id, lookup_id));

CREATE TABLE activity (
  id             uuid PRIMARY KEY,
  contact_id     uuid NOT NULL REFERENCES contact(id) ON DELETE CASCADE,
  service        text NOT NULL DEFAULT '',
  product        text NOT NULL DEFAULT '',
  duration_hours numeric(8,2) CHECK (duration_hours >= 0),
  info           text NOT NULL DEFAULT '',
  occurred_on    date NOT NULL,
  occurred_at    time NOT NULL,
  billable       boolean NOT NULL,
  billed         boolean NOT NULL DEFAULT false,
  source         text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','videoconference')),
  created_by     uuid REFERENCES app_user(id)
);

CREATE TABLE note (
  id          uuid PRIMARY KEY,
  owner_type  text NOT NULL CHECK (owner_type IN ('contact','article','receipt')),
  owner_id    uuid NOT NULL,                          -- polymorph; Integrität per Trigger in Phase 4
  subject_id  uuid REFERENCES lookup_value(id),
  noted_on    date NOT NULL,
  noted_at    time,
  text        text NOT NULL DEFAULT ''
);
CREATE INDEX note_owner_idx ON note(owner_type, owner_id);

-- Zusatzfelder (EAV statt JSON)
CREATE TABLE custom_field_definition (
  id          uuid PRIMARY KEY,
  module      text NOT NULL CHECK (module IN ('contacts','articles')),
  label       text NOT NULL,
  type        text NOT NULL CHECK (type IN ('text','number','date','checkbox')),
  sort_order  int NOT NULL DEFAULT 0,
  UNIQUE (module, label)
);
CREATE TABLE custom_field_value (
  field_id    uuid NOT NULL REFERENCES custom_field_definition(id) ON DELETE CASCADE,
  record_id   uuid NOT NULL,
  value_text  text,
  value_num   numeric,
  value_date  date,
  value_bool  boolean,
  PRIMARY KEY (field_id, record_id)
);

-- ---------------------------------------------------------------- Projekte, Aufgaben, Tickets (R09)
CREATE TABLE project (
  id uuid PRIMARY KEY,
  name text NOT NULL, description text NOT NULL DEFAULT '',
  status text NOT NULL CHECK (status IN ('planned','in_progress','done','on_hold')),
  progress smallint NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  start_date date, due_date date,
  contact_id uuid REFERENCES contact(id), group_id uuid REFERENCES lookup_value(id),
  responsible_user_id uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id), updated_by uuid REFERENCES app_user(id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false,
  CHECK (due_date IS NULL OR start_date IS NULL OR due_date >= start_date)
);
CREATE TABLE contact_project (contact_id uuid REFERENCES contact(id) ON DELETE CASCADE, project_id uuid REFERENCES project(id) ON DELETE CASCADE, PRIMARY KEY (contact_id, project_id));

CREATE TABLE task (
  id uuid PRIMARY KEY,
  title text NOT NULL, description text NOT NULL DEFAULT '',
  status text NOT NULL CHECK (status IN ('open','in_progress','done')),
  priority text NOT NULL CHECK (priority IN ('low','normal','high','urgent')),
  project_id uuid REFERENCES project(id), start_date date, due_date date,
  progress smallint NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  responsible_user_id uuid REFERENCES app_user(id), time_spent_minutes int NOT NULL DEFAULT 0 CHECK (time_spent_minutes >= 0),
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id), updated_by uuid REFERENCES app_user(id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false
);

CREATE TABLE ticket (
  id uuid PRIMARY KEY,
  subject text NOT NULL, description text NOT NULL DEFAULT '',
  status text NOT NULL CHECK (status IN ('open','in_progress','waiting','closed')),
  priority text NOT NULL CHECK (priority IN ('low','normal','high','urgent')),
  contact_id uuid REFERENCES contact(id), project_id uuid REFERENCES project(id),
  responsible_user_id uuid REFERENCES app_user(id), time_spent_minutes int NOT NULL DEFAULT 0,
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id), updated_by uuid REFERENCES app_user(id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false
);

-- ---------------------------------------------------------------- Artikel (R06)
CREATE TABLE article (
  id uuid PRIMARY KEY,
  title text NOT NULL, number text NOT NULL DEFAULT '', description text NOT NULL DEFAULT '',
  kind text NOT NULL CHECK (kind IN ('product','service')),
  currency char(3) NOT NULL, active boolean NOT NULL DEFAULT true,
  image_file_id uuid, brand_id uuid REFERENCES lookup_value(id),
  responsible_user_id uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id), updated_by uuid REFERENCES app_user(id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false
);
CREATE TABLE article_category (article_id uuid REFERENCES article(id) ON DELETE CASCADE, lookup_id uuid REFERENCES lookup_value(id), PRIMARY KEY (article_id, lookup_id));
CREATE TABLE article_type     (article_id uuid REFERENCES article(id) ON DELETE CASCADE, lookup_id uuid REFERENCES lookup_value(id), PRIMARY KEY (article_id, lookup_id));
CREATE TABLE article_variant (
  id uuid PRIMARY KEY,
  article_id uuid NOT NULL REFERENCES article(id) ON DELETE CASCADE,
  position int NOT NULL, is_default boolean NOT NULL DEFAULT false,
  name text NOT NULL DEFAULT '', number text NOT NULL DEFAULT '', quantity numeric(14,3), size text NOT NULL DEFAULT '', color text NOT NULL DEFAULT '',
  unit_id uuid REFERENCES lookup_value(id),
  purchase_price numeric(14,2), effort numeric(14,2), sales_price numeric(14,2), cost_price numeric(14,2),
  status text NOT NULL CHECK (status IN ('available','limited','unavailable','discontinued')),
  receipt_description text NOT NULL DEFAULT '', online_shop boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX article_variant_one_default ON article_variant(article_id) WHERE is_default;
CREATE TABLE article_supplier (
  id uuid PRIMARY KEY,
  article_id uuid NOT NULL REFERENCES article(id) ON DELETE CASCADE,
  supplier_contact_id uuid REFERENCES contact(id),
  supplier_article_number text NOT NULL DEFAULT '', supplier_price numeric(14,2), source text NOT NULL DEFAULT '',
  lead_time_days int CHECK (lead_time_days >= 0), stock numeric(14,3), note text NOT NULL DEFAULT ''
);

-- ---------------------------------------------------------------- Server, Instanzen, Schlüssel, Snippets (R10)
CREATE TABLE server (
  id uuid PRIMARY KEY,
  name text NOT NULL, status text NOT NULL CHECK (status IN ('active','warning','error','unknown')),
  hostname text NOT NULL DEFAULT '', ip_address inet, os text NOT NULL DEFAULT '',
  ram_usage_percent numeric(5,2), disk_usage_percent numeric(5,2),
  contact_id uuid REFERENCES contact(id), notes text NOT NULL DEFAULT '', responsible_user_id uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id), updated_by uuid REFERENCES app_user(id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false
);
CREATE TABLE instance (
  id uuid PRIMARY KEY,
  name text NOT NULL, status text NOT NULL CHECK (status IN ('active','warning','error','unknown')),
  server_id uuid REFERENCES server(id), domain text NOT NULL DEFAULT '', application text NOT NULL DEFAULT '', app_version text NOT NULL DEFAULT '',
  contact_id uuid REFERENCES contact(id), notes text NOT NULL DEFAULT '', responsible_user_id uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id), updated_by uuid REFERENCES app_user(id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false
);
CREATE TABLE ssh_public_key (
  id uuid PRIMARY KEY,
  owner_user_id uuid REFERENCES app_user(id),
  name text NOT NULL, key_type text NOT NULL, fingerprint text NOT NULL UNIQUE, file_name text NOT NULL DEFAULT '',
  public_key text NOT NULL CHECK (public_key !~ 'PRIVATE KEY'),
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id), updated_by uuid REFERENCES app_user(id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false
);
CREATE TABLE server_ssh_key (server_id uuid REFERENCES server(id) ON DELETE CASCADE, key_id uuid REFERENCES ssh_public_key(id), PRIMARY KEY (server_id, key_id));
CREATE TABLE snippet (
  id uuid PRIMARY KEY,
  name text NOT NULL, scope text NOT NULL CHECK (scope IN ('general','server','instance')),
  server_id uuid REFERENCES server(id), instance_id uuid REFERENCES instance(id), content text NOT NULL,
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id), updated_by uuid REFERENCES app_user(id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false,
  CHECK ((scope = 'general' AND server_id IS NULL AND instance_id IS NULL) OR (scope = 'server' AND instance_id IS NULL) OR (scope = 'instance' AND server_id IS NULL))
);

-- ---------------------------------------------------------------- Zahlungen & Belege (R06, R07)
CREATE TABLE bank_account (
  id uuid PRIMARY KEY,
  label text NOT NULL, bank_name text NOT NULL DEFAULT '', iban text NOT NULL, currency char(3) NOT NULL, holder text NOT NULL DEFAULT '', active boolean NOT NULL DEFAULT true,
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id), updated_by uuid REFERENCES app_user(id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false
);

CREATE TABLE receipt_number_counter (
  receipt_type text NOT NULL, year int NOT NULL, last_value int NOT NULL DEFAULT 0, PRIMARY KEY (receipt_type, year)
);

CREATE TABLE receipt (
  id uuid PRIMARY KEY,
  area text NOT NULL CHECK (area IN ('sales','purchase','other')),
  type text NOT NULL CHECK (type IN ('quote','order_confirmation','delivery_note','invoice','credit_note','receipt')),
  subject text NOT NULL, number text UNIQUE, intro_text text NOT NULL DEFAULT '',
  project_id uuid REFERENCES project(id), contact_id uuid REFERENCES contact(id),
  billing_address_id uuid REFERENCES address(id),
  postal_address text NOT NULL DEFAULT '',
  -- Ausstellerdaten werden beim Versand eingefroren (Belege bleiben historisch korrekt)
  issuer_contact_id uuid REFERENCES contact(id), issuer_name_snapshot text, issuer_address_snapshot text, issuer_vat_snapshot text,
  vat_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (vat_percent BETWEEN 0 AND 100),
  receipt_date date NOT NULL, due_date date, valid_until date, service_period char(7),
  currency char(3) NOT NULL, bank_account_id uuid REFERENCES bank_account(id),
  paid_on date,
  payment_status text NOT NULL CHECK (payment_status IN ('not_recorded','open','partial','paid','overdue')),
  payment_method text NOT NULL DEFAULT '', payment_reason text NOT NULL DEFAULT '', payment_terms text NOT NULL DEFAULT '',
  status text NOT NULL CHECK (status IN ('draft','review','sent','accepted','cancelled')),
  responsible_user_id uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id), updated_by uuid REFERENCES app_user(id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false
);
CREATE TABLE receipt_position (
  id uuid PRIMARY KEY,
  receipt_id uuid NOT NULL REFERENCES receipt(id) ON DELETE CASCADE,
  position int NOT NULL,
  kind text NOT NULL CHECK (kind IN ('section','article','server','text')),
  title text,                                         -- R06: bei server NULL
  article_id uuid REFERENCES article(id), variant_id uuid REFERENCES article_variant(id), server_id uuid REFERENCES server(id),
  quantity numeric(14,3), unit_price numeric(14,2), discount_percent numeric(5,2) CHECK (discount_percent BETWEEN 0 AND 100),
  note text NOT NULL DEFAULT '',
  UNIQUE (receipt_id, position),
  CHECK (kind <> 'server' OR title IS NULL)
);
CREATE TABLE partial_payment (
  id uuid PRIMARY KEY, receipt_id uuid NOT NULL REFERENCES receipt(id) ON DELETE CASCADE,
  paid_on date NOT NULL, amount numeric(14,2) NOT NULL, note text NOT NULL DEFAULT ''
);
CREATE TABLE camt_import (
  id uuid PRIMARY KEY, file_name text NOT NULL, imported_at timestamptz NOT NULL DEFAULT now(),
  transaction_count int NOT NULL DEFAULT 0, file_sha256 bytea NOT NULL UNIQUE, imported_by uuid REFERENCES app_user(id)
);
CREATE TABLE payment_transaction (
  id uuid PRIMARY KEY,
  bank_account_id uuid REFERENCES bank_account(id), camt_import_id uuid REFERENCES camt_import(id),
  booking_date date NOT NULL, amount numeric(14,2) NOT NULL, currency char(3) NOT NULL,
  counterparty text NOT NULL DEFAULT '', reference text NOT NULL DEFAULT '', receipt_id uuid REFERENCES receipt(id),
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id), updated_by uuid REFERENCES app_user(id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false
);

-- ---------------------------------------------------------------- Inventar (R11, R12)
CREATE SEQUENCE inventory_number_seq;
CREATE TABLE inventory_device (
  id uuid PRIMARY KEY, name text NOT NULL, description text NOT NULL DEFAULT '',
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id), updated_by uuid REFERENCES app_user(id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false
);
CREATE TABLE inventory_item (
  id uuid PRIMARY KEY,
  inventory_number text NOT NULL UNIQUE DEFAULT ('INV-' || lpad(nextval('inventory_number_seq')::text, 5, '0')),
  name text NOT NULL,
  category_id uuid REFERENCES lookup_value(id), subcategory_id uuid REFERENCES lookup_value(id), manufacturer_id uuid REFERENCES lookup_value(id),
  model text NOT NULL DEFAULT '', serial_number text NOT NULL DEFAULT '', description text NOT NULL DEFAULT '',
  condition_id uuid REFERENCES lookup_value(id),
  part_status text NOT NULL CHECK (part_status IN ('stock','lent','stolen','defective')),
  contact_id uuid REFERENCES contact(id), location_id uuid REFERENCES lookup_value(id),
  assigned_to_user_id uuid REFERENCES app_user(id), responsible_user_id uuid REFERENCES app_user(id),
  notes text NOT NULL DEFAULT '', disk_count int CHECK (disk_count >= 0), size_gb numeric(12,2) CHECK (size_gb >= 0),
  os_id uuid REFERENCES lookup_value(id), ip_address inet,
  device_id uuid REFERENCES inventory_device(id),
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id), updated_by uuid REFERENCES app_user(id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false
);
CREATE TABLE inventory_item_tag (item_id uuid REFERENCES inventory_item(id) ON DELETE CASCADE, tag text NOT NULL, PRIMARY KEY (item_id, tag));
CREATE TABLE inventory_handover (
  id uuid PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('issue','return')),
  device_id uuid REFERENCES inventory_device(id), contact_id uuid REFERENCES contact(id),
  planned_date date, actual_date date, performed_by_user_id uuid REFERENCES app_user(id),
  accessories text NOT NULL DEFAULT '', note text NOT NULL DEFAULT '',
  protocol_file_id uuid,                               -- erzeugtes PDF-Übergabeprotokoll
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id), updated_by uuid REFERENCES app_user(id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false
);
CREATE TABLE inventory_handover_item (handover_id uuid REFERENCES inventory_handover(id) ON DELETE CASCADE, item_id uuid REFERENCES inventory_item(id), PRIMARY KEY (handover_id, item_id));

-- ---------------------------------------------------------------- Dateien (R08)
CREATE TABLE folder (
  id uuid PRIMARY KEY, name text NOT NULL, parent_id uuid REFERENCES folder(id),
  area text NOT NULL CHECK (area IN ('files','images','videos','projects','support','emails','business','office','dms'))
);
CREATE TABLE file (
  id uuid PRIMARY KEY,
  name text NOT NULL, mime_type text NOT NULL, size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  sha256 bytea NOT NULL,
  storage_key text NOT NULL UNIQUE,                    -- Ablage im Objektspeicher, nie Pfad aus Benutzereingabe
  area text NOT NULL CHECK (area IN ('files','images','videos','projects','support','emails','business','office','dms')),
  folder_id uuid REFERENCES folder(id),
  uploaded_at timestamptz NOT NULL DEFAULT now(), modified_at timestamptz NOT NULL DEFAULT now(),
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id), updated_by uuid REFERENCES app_user(id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false
);
CREATE TABLE file_tag  (file_id uuid REFERENCES file(id) ON DELETE CASCADE, lookup_id uuid REFERENCES lookup_value(id), PRIMARY KEY (file_id, lookup_id));
-- Datei-/DMS-Bezüge: relationale Zuordnung statt eingebetteter Listen
CREATE TABLE file_link (
  file_id     uuid NOT NULL REFERENCES file(id) ON DELETE CASCADE,
  entity_type text NOT NULL CHECK (entity_type IN ('contact','article','receipt','project','ticket','inventory','handover')),
  entity_id   uuid NOT NULL,
  position    int NOT NULL DEFAULT 0,
  PRIMARY KEY (file_id, entity_type, entity_id)
);
CREATE INDEX file_link_entity_idx ON file_link(entity_type, entity_id);

ALTER TABLE contact ADD CONSTRAINT contact_logo_fk FOREIGN KEY (logo_file_id) REFERENCES file(id);
ALTER TABLE article ADD CONSTRAINT article_image_fk FOREIGN KEY (image_file_id) REFERENCES file(id);
ALTER TABLE inventory_handover ADD CONSTRAINT handover_protocol_fk FOREIGN KEY (protocol_file_id) REFERENCES file(id);

-- Tresor: nur verschlüsselte Blobs und Schlüsselmaterial-Hüllen; Klartext/Passphrase verlassen das Gerät nie
CREATE TABLE vault (
  user_id         uuid PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
  kdf             text NOT NULL,                       -- z. B. argon2id; Parameter separat
  kdf_salt        bytea NOT NULL,
  kdf_iterations  int  NOT NULL,
  kdf_memory_kib  int,
  wrapped_key     bytea NOT NULL,                      -- mit Passphrase-Schlüssel verpackter Datenschlüssel
  recovery_wrapped_key bytea,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE vault_entry (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES vault(user_id) ON DELETE CASCADE,
  ciphertext bytea NOT NULL, nonce bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- Benachrichtigungen, Audit
CREATE TABLE notification (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(), title text NOT NULL, body text NOT NULL DEFAULT '', href text, read_at timestamptz
);

-- Append-only; UPDATE/DELETE werden per Rechteentzug für die Anwendungsrolle verhindert
CREATE TABLE audit_log (
  id          bigserial PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  actor_id    uuid REFERENCES app_user(id),
  actor_name  text NOT NULL,
  entity      text NOT NULL,
  entity_id   text NOT NULL,
  action      text NOT NULL CHECK (action IN ('create','update','delete','restore','archive','login','logout','export','import')),
  summary     text NOT NULL,
  ip_address  inet
);
CREATE INDEX audit_entity_idx ON audit_log(entity, entity_id, at DESC);
