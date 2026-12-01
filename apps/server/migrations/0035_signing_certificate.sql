-- Altversion „PDF-Signatur (Zertifikat)“: eigenes Signaturzertifikat; privater Schlüssel verschlüsselt (Instanzschlüssel)
CREATE TABLE signing_certificate (
  id uuid PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES app_user(id),
  subject text NOT NULL,
  serial text NOT NULL,
  not_before timestamptz NOT NULL,
  not_after timestamptz NOT NULL,
  fingerprint text NOT NULL,
  cert_der bytea NOT NULL,
  key_enc bytea NOT NULL,
  active boolean NOT NULL DEFAULT true,
  enabled boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX signing_certificate_one_active ON signing_certificate (active) WHERE active;
