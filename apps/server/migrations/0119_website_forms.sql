-- Formulare auf Astro-Websites (Regel 90, Reiny 20.12.2026): je Website eine Formular-Adresse forms.<Domain>/f/<Schlüssel>
-- und ein Versandweg für alle Formulare der Website. Standard: eigenes Absender-Postfach in Stalwart (web-<domain>@<Maildomain>),
-- sonst eigener SMTP-Server. Kennwörter mit dem Instanzschlüssel verschlüsselt. Einsendungen werden nicht gespeichert.
CREATE TABLE website_form (
  instance_id      uuid PRIMARY KEY REFERENCES website(instance_id) ON DELETE CASCADE,
  form_key         text NOT NULL UNIQUE CHECK (form_key ~ '^[A-Za-z0-9_-]{20,64}$'),
  mode             text NOT NULL DEFAULT 'stalwart' CHECK (mode IN ('stalwart','custom')),
  smtp_host        text NOT NULL DEFAULT '' CHECK (length(smtp_host) <= 253),
  smtp_port        int NOT NULL DEFAULT 587 CHECK (smtp_port BETWEEN 1 AND 65535),
  smtp_tls         text NOT NULL DEFAULT 'starttls' CHECK (smtp_tls IN ('starttls','smtps')),
  smtp_user        text NOT NULL DEFAULT '' CHECK (length(smtp_user) <= 255),
  smtp_password    bytea,
  from_address     text NOT NULL DEFAULT '' CHECK (length(from_address) <= 254),
  -- Absender-Postfach in Stalwart (nur Modus stalwart), angelegt beim ersten Speichern
  mailbox_address  text CHECK (mailbox_address IS NULL OR length(mailbox_address) <= 254),
  mailbox_password bytea,
  recipients       text[] NOT NULL DEFAULT '{}' CHECK (cardinality(recipients) <= 5),
  version          int NOT NULL DEFAULT 1,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
