-- Verträge und Abos (20.12.2026, Reiny): je Kontakt ein Vertrag über einen Abo-Artikel, Zahlung monatlich oder
-- jährlich im Voraus (jährlich mit Jahresrabatt in geschenkten Monaten), Kündigungsfrist, automatischer Rechnungslauf
-- als Entwurf. Nummer VT-JJ-NNNN wie die Sets (JJ = Jahr der Erfassung, NNNN fortlaufend über alle Jahre).
CREATE SEQUENCE IF NOT EXISTS agreement_number_seq;

CREATE TABLE agreement (
  id uuid PRIMARY KEY,
  number text NOT NULL UNIQUE DEFAULT (
    'VT-' || to_char(now() AT TIME ZONE 'Europe/Zurich', 'YY') || '-' || lpad(nextval('agreement_number_seq')::text, 4, '0')
  ),
  title text NOT NULL,
  contact_id uuid REFERENCES contact(id),
  article_id uuid REFERENCES article(id),
  quantity numeric(12,3) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  monthly_price numeric(14,2) NOT NULL DEFAULT 0 CHECK (monthly_price >= 0),
  interval text NOT NULL DEFAULT 'month' CHECK (interval IN ('month','year')),
  free_months int NOT NULL DEFAULT 1 CHECK (free_months BETWEEN 0 AND 6),
  vat_percent numeric(5,2) CHECK (vat_percent IS NULL OR vat_percent BETWEEN 0 AND 100),
  start_date date NOT NULL,
  notice_months int NOT NULL DEFAULT 0 CHECK (notice_months BETWEEN 0 AND 12),
  cancelled_on date,
  end_date date,
  next_invoice_date date,
  auto_invoice boolean NOT NULL DEFAULT true,
  payment_days int NOT NULL DEFAULT 30 CHECK (payment_days BETWEEN 0 AND 365),
  note text NOT NULL DEFAULT '',
  responsible_user_id uuid REFERENCES app_user(id),
  -- Erinnerung an die Kündigungsfrist genau einmal je Frist (Datum der Frist)
  notice_reminded_for date,
  version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id), updated_by uuid REFERENCES app_user(id), deleted_at timestamptz, archived boolean NOT NULL DEFAULT false,
  CONSTRAINT agreement_end_after_start CHECK (end_date IS NULL OR end_date >= start_date)
);
CREATE INDEX agreement_contact_idx ON agreement (contact_id);
CREATE INDEX agreement_due_idx ON agreement (next_invoice_date) WHERE deleted_at IS NULL AND NOT archived AND auto_invoice;

-- Verrechnete Perioden: je Vertrag und Periodenbeginn höchstens eine Rechnung (Rechnungslauf idempotent)
CREATE TABLE agreement_invoice (
  agreement_id uuid NOT NULL REFERENCES agreement(id) ON DELETE CASCADE,
  period_from date NOT NULL,
  period_to date NOT NULL,
  receipt_id uuid NOT NULL REFERENCES receipt(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agreement_id, period_from)
);
CREATE INDEX agreement_invoice_receipt_idx ON agreement_invoice (receipt_id);
