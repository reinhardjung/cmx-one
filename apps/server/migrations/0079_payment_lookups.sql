-- Zahlungsarten und Zahlungsgründe als Nachschlagetabellen mit Standardwerten (Entscheid 14.12.2026);
-- vorhandene Werte bleiben. Zahlungsgrund = wofür die Zahlung ist (Voll-, An-, Teil-, Restzahlung …).
INSERT INTO lookup_value (id, type, label, normalized, sort_order)
SELECT gen_random_uuid(), d.type, d.label, lower(d.label), d.ord
FROM (VALUES
  ('receipt.paymentMethod', 'Bank', 0), ('receipt.paymentMethod', 'Bar', 1), ('receipt.paymentMethod', 'Kreditkarte', 2), ('receipt.paymentMethod', 'TWINT', 3),
  ('receipt.paymentReason', 'Vollzahlung', 0), ('receipt.paymentReason', 'Anzahlung', 1), ('receipt.paymentReason', 'Teilzahlung', 2),
  ('receipt.paymentReason', 'Restzahlung', 3), ('receipt.paymentReason', 'Rückerstattung', 4), ('receipt.paymentReason', 'Verrechnung mit Gutschrift', 5)
) AS d(type, label, ord)
ON CONFLICT ON CONSTRAINT lookup_unique DO NOTHING;
