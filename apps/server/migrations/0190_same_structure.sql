-- Alle Module gleich aufgebaut wie Kontakte (30.12.2026, Reiny, Regeln 176 und 177)
-- Zuständig bei Set, Wissen, Bankkonto und Absender-Konto
ALTER TABLE inventory_device ADD COLUMN responsible_user_id uuid REFERENCES app_user (id) ON DELETE SET NULL;
ALTER TABLE knowledge_entry ADD COLUMN responsible_user_id uuid REFERENCES app_user (id) ON DELETE SET NULL;
ALTER TABLE bank_account ADD COLUMN responsible_user_id uuid REFERENCES app_user (id) ON DELETE SET NULL;
ALTER TABLE sender_account ADD COLUMN responsible_user_id uuid REFERENCES app_user (id) ON DELETE SET NULL;

-- Kachel «Interne Notizen» (Regel 106) bei Bankkonto, Transaktion, Arbeitszeit und Snippet
ALTER TABLE note DROP CONSTRAINT IF EXISTS note_owner_type_check;
ALTER TABLE note ADD CONSTRAINT note_owner_type_check CHECK (owner_type IN (
  'contact','article','receipt','server','instance','project','task','ticket','knowledge','appointment',
  'inventory','device','handover','agreement','meeting','display','display_tile','display_template','budget','netscan','sitescan','webscan','mailscan',
  'bankAccount','transaction','timeEntry','snippet'));
CREATE OR REPLACE FUNCTION note_owner_table(owner_type text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE owner_type
    WHEN 'contact' THEN 'contact' WHEN 'article' THEN 'article' WHEN 'receipt' THEN 'receipt'
    WHEN 'server' THEN 'server' WHEN 'instance' THEN 'instance' WHEN 'project' THEN 'project'
    WHEN 'task' THEN 'task' WHEN 'ticket' THEN 'ticket' WHEN 'knowledge' THEN 'knowledge_entry'
    WHEN 'appointment' THEN 'appointment' WHEN 'inventory' THEN 'inventory_item' WHEN 'device' THEN 'inventory_device'
    WHEN 'handover' THEN 'inventory_handover' WHEN 'agreement' THEN 'agreement' WHEN 'meeting' THEN 'video_meeting'
    WHEN 'display' THEN 'display_device' WHEN 'display_tile' THEN 'display_tile' WHEN 'display_template' THEN 'display_template'
    WHEN 'budget' THEN 'budget_item' WHEN 'netscan' THEN 'net_scan_request' WHEN 'sitescan' THEN 'site_scan' WHEN 'webscan' THEN 'web_scan'
    WHEN 'mailscan' THEN 'spam_mailbox'
    WHEN 'bankAccount' THEN 'bank_account' WHEN 'transaction' THEN 'payment_transaction' WHEN 'timeEntry' THEN 'time_entry' WHEN 'snippet' THEN 'snippet' END
$$;
CREATE TRIGGER bank_account_purge_notes BEFORE DELETE ON bank_account FOR EACH ROW EXECUTE FUNCTION purge_notes('bankAccount');
CREATE TRIGGER payment_transaction_purge_notes BEFORE DELETE ON payment_transaction FOR EACH ROW EXECUTE FUNCTION purge_notes('transaction');
CREATE TRIGGER time_entry_purge_notes BEFORE DELETE ON time_entry FOR EACH ROW EXECUTE FUNCTION purge_notes('timeEntry');
CREATE TRIGGER snippet_purge_notes BEFORE DELETE ON snippet FOR EACH ROW EXECUTE FUNCTION purge_notes('snippet');

-- Ticket-E-Mail-Eingang entfernen: Die Zeile bleibt (ohne Passwort) stehen, weil der Mailverlauf der Tickets daran hängt.
-- Die Adresse wird für einen neuen Eingang frei.
ALTER TABLE ticket_inbox ADD COLUMN deleted_at timestamptz;
ALTER TABLE ticket_inbox DROP CONSTRAINT ticket_inbox_address_key;
CREATE UNIQUE INDEX ticket_inbox_address_key ON ticket_inbox (address) WHERE deleted_at IS NULL;
