-- Budgetposten (22.12.2026, Reiny, Regel 114): Plan je Monat, Quartal oder Jahr ohne MWST. Das Ist kommt aus den
-- Belegen der gewählten Kontakte (contacts), aus allen übrigen Belegen (rest) oder ohne Beleg am Fälligkeitstag (none).
CREATE TABLE budget_item (
  id uuid PRIMARY KEY,
  title text NOT NULL,
  kind text NOT NULL DEFAULT 'expense' CHECK (kind IN ('expense','income')),
  category text NOT NULL DEFAULT '',
  interval text NOT NULL DEFAULT 'month' CHECK (interval IN ('month','quarter','year')),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  start_date date NOT NULL,
  end_date date,
  source text NOT NULL DEFAULT 'contacts' CHECK (source IN ('contacts','rest','none')),
  responsible_user_id uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id), updated_by uuid REFERENCES app_user(id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false,
  CONSTRAINT budget_item_end_after_start CHECK (end_date IS NULL OR end_date >= start_date)
);
CREATE TABLE budget_item_contact (
  budget_item_id uuid NOT NULL REFERENCES budget_item(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES contact(id) ON DELETE CASCADE,
  position int NOT NULL DEFAULT 0,
  PRIMARY KEY (budget_item_id, contact_id)
);
CREATE INDEX budget_item_contact_contact_idx ON budget_item_contact (contact_id);

-- Kachel «Interne Notizen» (Regel 106)
ALTER TABLE note DROP CONSTRAINT IF EXISTS note_owner_type_check;
ALTER TABLE note ADD CONSTRAINT note_owner_type_check CHECK (owner_type IN (
  'contact','article','receipt','server','instance','project','task','ticket','knowledge','appointment',
  'inventory','device','handover','agreement','meeting','display','display_tile','display_template','budget'));
CREATE OR REPLACE FUNCTION note_owner_table(owner_type text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE owner_type
    WHEN 'contact' THEN 'contact' WHEN 'article' THEN 'article' WHEN 'receipt' THEN 'receipt'
    WHEN 'server' THEN 'server' WHEN 'instance' THEN 'instance' WHEN 'project' THEN 'project'
    WHEN 'task' THEN 'task' WHEN 'ticket' THEN 'ticket' WHEN 'knowledge' THEN 'knowledge_entry'
    WHEN 'appointment' THEN 'appointment' WHEN 'inventory' THEN 'inventory_item' WHEN 'device' THEN 'inventory_device'
    WHEN 'handover' THEN 'inventory_handover' WHEN 'agreement' THEN 'agreement' WHEN 'meeting' THEN 'video_meeting'
    WHEN 'display' THEN 'display_device' WHEN 'display_tile' THEN 'display_tile' WHEN 'display_template' THEN 'display_template'
    WHEN 'budget' THEN 'budget_item' END
$$;
CREATE TRIGGER budget_item_purge_notes BEFORE DELETE ON budget_item FOR EACH ROW EXECUTE FUNCTION purge_notes('budget');
