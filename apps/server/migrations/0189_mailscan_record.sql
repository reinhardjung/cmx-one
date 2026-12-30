-- MailScan aufgebaut wie die anderen Scans (29.12.2026, Reiny, Regeln 125 und 169): Jedes geprüfte Kundenpostfach ist ein
-- Datensatz mit Liste und Editor, dazu Zuständig, Notizen, Archiv und Papierkorb. An der Prüfung selbst ändert sich nichts.
ALTER TABLE spam_mailbox
  ADD COLUMN responsible_user_id uuid REFERENCES app_user (id) ON DELETE SET NULL,
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN created_by uuid REFERENCES app_user (id),
  ADD COLUMN updated_by uuid REFERENCES app_user (id),
  ADD COLUMN deleted_at timestamptz,
  ADD COLUMN archived boolean NOT NULL DEFAULT false;
-- wer das Postfach wann eingerichtet hat, steht im Protokoll
UPDATE spam_mailbox b SET created_at = a.at, updated_at = a.at, created_by = a.actor, updated_by = a.actor, responsible_user_id = a.actor
  FROM (SELECT DISTINCT ON (l.entity_id) l.entity_id, l.at, u.id AS actor FROM audit_log l LEFT JOIN app_user u ON u.id = l.actor_id
         WHERE l.entity = 'spam' AND l.action = 'create' ORDER BY l.entity_id, l.at) a
 WHERE a.entity_id = b.id::text AND b.user_id IS NULL;
DROP INDEX spam_mailbox_account_idx;
CREATE UNIQUE INDEX spam_mailbox_account_idx ON spam_mailbox (lower(imap_host), lower(username), folder) WHERE user_id IS NULL AND deleted_at IS NULL;

-- Kachel «Interne Notizen» (Regel 106)
ALTER TABLE note DROP CONSTRAINT IF EXISTS note_owner_type_check;
ALTER TABLE note ADD CONSTRAINT note_owner_type_check CHECK (owner_type IN (
  'contact','article','receipt','server','instance','project','task','ticket','knowledge','appointment',
  'inventory','device','handover','agreement','meeting','display','display_tile','display_template','budget','netscan','sitescan','webscan','mailscan'));
CREATE OR REPLACE FUNCTION note_owner_table(owner_type text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE owner_type
    WHEN 'contact' THEN 'contact' WHEN 'article' THEN 'article' WHEN 'receipt' THEN 'receipt'
    WHEN 'server' THEN 'server' WHEN 'instance' THEN 'instance' WHEN 'project' THEN 'project'
    WHEN 'task' THEN 'task' WHEN 'ticket' THEN 'ticket' WHEN 'knowledge' THEN 'knowledge_entry'
    WHEN 'appointment' THEN 'appointment' WHEN 'inventory' THEN 'inventory_item' WHEN 'device' THEN 'inventory_device'
    WHEN 'handover' THEN 'inventory_handover' WHEN 'agreement' THEN 'agreement' WHEN 'meeting' THEN 'video_meeting'
    WHEN 'display' THEN 'display_device' WHEN 'display_tile' THEN 'display_tile' WHEN 'display_template' THEN 'display_template'
    WHEN 'budget' THEN 'budget_item' WHEN 'netscan' THEN 'net_scan_request' WHEN 'sitescan' THEN 'site_scan' WHEN 'webscan' THEN 'web_scan'
    WHEN 'mailscan' THEN 'spam_mailbox' END
$$;
CREATE TRIGGER spam_mailbox_purge_notes BEFORE DELETE ON spam_mailbox FOR EACH ROW EXECUTE FUNCTION purge_notes('mailscan');
