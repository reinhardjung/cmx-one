-- Terminbuchung durch Kunden (Reiny 1.1.2027, Regel 190), Teil 2: Buchungen, gewählte Termine und E-Mails.
-- booking = ein Anspruch auf `quantity` Termine, aus einem Kauf (source 'purchase') oder frei gebucht ('open'). token = Teil der
-- Adresse /termin/<token>, dauerhaft. shop_key = Bestellposition, damit ein Kauf nur einmal zählt.
CREATE TABLE booking (
  id uuid PRIMARY KEY,
  token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  shop_key text UNIQUE,
  source text NOT NULL CHECK (source IN ('purchase', 'open')),
  article_id uuid REFERENCES article(id) ON DELETE SET NULL,
  variant_id uuid REFERENCES article_variant(id) ON DELETE SET NULL,
  title text NOT NULL,
  minutes integer NOT NULL CHECK (minutes BETWEEN 5 AND 480),
  meet boolean NOT NULL DEFAULT false,
  -- ein Meeting-Raum für alle Termine dieser Buchung: bei mehreren Stunden am Stück wechselt niemand den Link
  room text NOT NULL CHECK (room ~ '^cmx-[a-f0-9]{32}$'),
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 100),
  contact_id uuid REFERENCES contact(id) ON DELETE SET NULL,
  receipt_id uuid REFERENCES receipt(id) ON DELETE SET NULL,
  -- vom Kunden gewählte Person; NULL = „Egal wer“ oder keine Auswahl
  person_id uuid REFERENCES app_user(id) ON DELETE SET NULL,
  -- Person, bei der die Termine stehen
  user_id uuid REFERENCES app_user(id) ON DELETE SET NULL,
  name text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  message text NOT NULL DEFAULT '',
  invited_at timestamptz,
  reminded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX booking_receipt ON booking (receipt_id);
CREATE INDEX booking_contact ON booking (contact_id);
CREATE INDEX booking_email ON booking (lower(email));
-- gewählte Termine; der Termin selbst steht im Kalender (appointment). Gelöscht = der Kunde kann neu wählen.
CREATE TABLE booking_slot (
  booking_id uuid NOT NULL REFERENCES booking(id) ON DELETE CASCADE,
  position integer NOT NULL,
  appointment_id uuid REFERENCES appointment(id) ON DELETE SET NULL,
  meeting_id uuid REFERENCES video_meeting(id) ON DELETE SET NULL,
  sequence integer NOT NULL DEFAULT 0,
  -- Beginn, den der Kunde zuletzt erfahren hat; weicht der Kalender davon ab, geht eine E-Mail hinaus. NULL = abgesagt
  told_start timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (booking_id, position)
);
CREATE INDEX booking_slot_appointment ON booking_slot (appointment_id);
CREATE INDEX booking_slot_meeting ON booking_slot (meeting_id);
-- E-Mails dazu, je Art und Termin; ein Worker verschickt sie und versucht es bei Fehlern erneut
CREATE TABLE booking_mail (
  id uuid PRIMARY KEY,
  booking_id uuid NOT NULL REFERENCES booking(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('invite', 'reminder', 'confirm', 'moved', 'cancelled', 'host', 'host_moved', 'host_cancelled')),
  position integer,
  -- nur bei einer Absage: der abgesagte Beginn
  start timestamptz,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'sending', 'sent', 'failed', 'skipped')),
  attempts integer NOT NULL DEFAULT 0,
  next_at timestamptz NOT NULL DEFAULT now(),
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE INDEX booking_mail_due ON booking_mail (next_at) WHERE state IN ('pending', 'sending');
