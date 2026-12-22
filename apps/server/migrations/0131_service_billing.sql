-- Leistungen abrechnen (Reiny 22.12.2026): Artikel an Aufgabe, Ticket oder Projekt, Projekte zum Festpreis, und die
-- Belegposition weiss, welche Leistung sie verrechnet. So wird eine Leistung wieder offen, wenn ihre Position, der Beleg
-- oder der Beleg durch Storno wegfällt.

CREATE TABLE work_item (
  id            uuid PRIMARY KEY,
  item_date     date NOT NULL,
  article_id    uuid REFERENCES article(id),
  variant_id    uuid REFERENCES article_variant(id) ON DELETE SET NULL,
  title         text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 300),
  quantity      numeric(14,3) NOT NULL CHECK (quantity > 0),
  unit_id       uuid REFERENCES lookup_value(id),
  unit_price    numeric(14,2) CHECK (unit_price IS NULL OR unit_price >= 0),
  note          text NOT NULL DEFAULT '',
  task_id       uuid REFERENCES task(id),
  ticket_id     uuid REFERENCES ticket(id),
  project_id    uuid REFERENCES project(id),
  receipt_id    uuid REFERENCES receipt(id),
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id), updated_by uuid REFERENCES app_user(id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false,
  CHECK (num_nonnulls(task_id, ticket_id, project_id) = 1)
);
CREATE INDEX work_item_task_idx ON work_item (task_id) WHERE task_id IS NOT NULL;
CREATE INDEX work_item_ticket_idx ON work_item (ticket_id) WHERE ticket_id IS NOT NULL;
CREATE INDEX work_item_project_idx ON work_item (project_id) WHERE project_id IS NOT NULL;
CREATE INDEX work_item_receipt_idx ON work_item (receipt_id) WHERE receipt_id IS NOT NULL;

ALTER TABLE project
  ADD COLUMN billing_mode text NOT NULL DEFAULT 'effort' CHECK (billing_mode IN ('effort', 'fixed')),
  ADD COLUMN fixed_price numeric(14,2) CHECK (fixed_price IS NULL OR fixed_price >= 0);

-- höchstens eine Quelle je Position; ohne Quelle = von Hand erfasste Position
ALTER TABLE receipt_position
  ADD COLUMN time_entry_id uuid REFERENCES time_entry(id) ON DELETE SET NULL,
  ADD COLUMN work_item_id uuid REFERENCES work_item(id) ON DELETE SET NULL,
  ADD COLUMN fixed_project_id uuid REFERENCES project(id) ON DELETE SET NULL,
  ADD CONSTRAINT receipt_position_one_source CHECK (num_nonnulls(time_entry_id, work_item_id, fixed_project_id) <= 1);
CREATE INDEX receipt_position_time_idx ON receipt_position (time_entry_id) WHERE time_entry_id IS NOT NULL;
CREATE INDEX receipt_position_item_idx ON receipt_position (work_item_id) WHERE work_item_id IS NOT NULL;
CREATE INDEX receipt_position_fixed_idx ON receipt_position (fixed_project_id) WHERE fixed_project_id IS NOT NULL;

-- Bisher übernommene Arbeitszeit mit ihrer Position verbinden, wo Text, Menge und Satz unverändert sind.
-- Nicht zuordenbare Zeit bleibt verrechnet, bis der Beleg storniert oder gelöscht wird.
WITH pos AS (
  SELECT p.id, p.receipt_id, p.title, p.quantity, p.unit_price,
         row_number() OVER (PARTITION BY p.receipt_id, p.title, p.quantity, p.unit_price ORDER BY p.position) AS n
    FROM receipt_position p
   WHERE p.kind = 'article' AND p.article_id IS NULL AND EXISTS (SELECT 1 FROM time_entry e WHERE e.receipt_id = p.receipt_id)
), te AS (
  SELECT x.*, row_number() OVER (PARTITION BY x.receipt_id, x.title, x.quantity, x.rate ORDER BY x.entry_date, x.created_at) AS n
    FROM (
      SELECT e.id, e.receipt_id, e.rate, e.entry_date, e.created_at, round(e.minutes / 60.0, 2) AS quantity,
             left(coalesce(nullif(btrim(e.description), ''),
                           (SELECT t.title FROM task t WHERE t.id = e.task_id),
                           (SELECT btrim(coalesce(t.number, '') || ' ' || t.subject) FROM ticket t WHERE t.id = e.ticket_id),
                           (SELECT p.name FROM project p WHERE p.id = e.project_id)), 300) AS title
        FROM time_entry e WHERE e.receipt_id IS NOT NULL
    ) x
)
UPDATE receipt_position p SET time_entry_id = te.id
  FROM pos JOIN te ON te.receipt_id = pos.receipt_id AND te.title = pos.title AND te.quantity = pos.quantity AND te.rate = pos.unit_price AND te.n = pos.n
 WHERE p.id = pos.id;

-- Zeit auf stornierten Belegen und solchen im Papierkorb ist wieder offen (gilt ab jetzt für jeden Beleg).
UPDATE time_entry e SET receipt_id = NULL
  FROM receipt r
 WHERE r.id = e.receipt_id AND (r.deleted_at IS NOT NULL OR r.status = 'cancelled');
