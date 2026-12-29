import {
  defaultMailSignature,
  fillReceiptMail,
  letterheadContact,
  RECEIPT_MAIL_PLACEHOLDERS,
  receiptMail,
  receiptMailTemplate,
  sanitizeMailHtml,
  SIGNATURE_MAX,
  type ReceiptMailData,
  type ReceiptMailSettings,
  type ReceiptType,
} from '@cmx/contracts';
import { Button, Mail, notify, SelectField, TextArea, TextField } from '@cmx/core';
import { useMemo, useState } from 'react';
import { useApp, useLookupLabel } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { useContactOptions } from '../shared/fields';
import { LightTextField } from '../shared/RichTextField';
import { RECEIPT_TYPES } from './Receipts';

/** Beispiel für die Vorschau; echte Angaben kommen aus dem Beleg */
const SAMPLE = { number: 'RE-2026-0142', subject: 'Webseite' };
const sampleData = (type: ReceiptType, title: string): ReceiptMailData => ({
  type,
  title,
  subject: SAMPLE.subject,
  rows: [
    { label: 'Betrag', value: 'CHF 1’250.00', strong: true },
    ...(type === 'invoice'
      ? [
          { label: 'Zahlbar bis', value: '27.01.2027' },
          { label: 'IBAN', value: 'CH00 0000 0000 0000 0000 0' },
        ]
      : []),
  ],
  payUrl: type === 'invoice' ? '#' : null,
  viewUrl: type === 'invoice' || type === 'quote' ? '#' : null,
});

/** Einstellungen → Belege → E-Mail zum Beleg (Regel 151): Vorlage je Belegtyp, eine HTML-Signatur für alle, Vorschau */
export function ReceiptMailEditor({ manage }: { manage: boolean }) {
  const { settings, updateSettings } = useApp();
  const lookupLabel = useLookupLabel();
  const contacts = useContactOptions();
  const [d, setD] = useState<ReceiptMailSettings>(() => structuredClone(settings.receiptMail));
  const [type, setType] = useState<ReceiptType>('invoice');
  const [saving, setSaving] = useState(false);
  const own = d.types[type];
  const set = (patch: Partial<typeof own>) => setD({ ...d, types: { ...d.types, [type]: { ...own, ...patch } } });
  const auto = useMemo(() => defaultMailSignature(letterheadContact({ area: 'sales', contactId: null }, contacts.map((c) => c.contact)), lookupLabel), [contacts, lookupLabel]);
  const label = RECEIPT_TYPES.find((t) => t.value === type)!.label;
  const preview = useMemo(() => {
    const t = fillReceiptMail(receiptMailTemplate(d, type), { type, ...SAMPLE });
    return { subject: t.subject, html: receiptMail(t.body, sampleData(type, `${label} ${SAMPLE.number}`), sanitizeMailHtml(d.signature) || auto).html };
  }, [d, type, label, auto]);
  const [saved, setSaved] = useState(() => JSON.stringify(settings.receiptMail));
  const dirty = JSON.stringify(d) !== saved;
  const save = async () => {
    setSaving(true);
    try {
      const clean = { ...d, signature: sanitizeMailHtml(d.signature) };
      await updateSettings({ receiptMail: clean });
      setD(clean);
      setSaved(JSON.stringify(clean));
      notify.success('E-Mail zum Beleg gespeichert');
    } catch (e) {
      notify.error('Speichern fehlgeschlagen', errorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className="space-y-3 border-t border-[var(--border)] pt-4" data-testid="receipt-mail-settings">
      <h3 className="font-semibold flex items-center gap-2">
        <Mail size={18} className="text-[var(--accent)]" aria-hidden /> E-Mail zum Beleg
      </h3>
      <p className="text-sm text-[var(--muted)]">
        So sieht jede E-Mail aus, mit der du einen Beleg verschickst. Betrag, Zahlungsfrist und Bankverbindung setzt CMX One selbst ein, das PDF hängt immer an. Im Text kannst du {RECEIPT_MAIL_PLACEHOLDERS.join(', ')} verwenden.
      </p>
      <div className="grid gap-3 sm:grid-cols-[220px_1fr]">
        <SelectField<ReceiptType> label="Belegtyp" value={type} onChange={(v) => v && setType(v)} options={RECEIPT_TYPES} allowEmpty={false} data-testid="receipt-mail-type" />
        <TextField label="Betreff" value={own.subject} onChange={(v) => set({ subject: v })} disabled={!manage} maxLength={300} data-testid="receipt-mail-subject" />
      </div>
      <LightTextField key={type} label="Text" rows={4} value={own.body} onChange={(v) => set({ body: v })} disabled={!manage} hint="Leer = Standardtext." data-testid="receipt-mail-body" />
      <TextArea
        label="Signatur (HTML), für alle Belegtypen"
        rows={4}
        value={d.signature}
        onChange={(v) => setD({ ...d, signature: v })}
        disabled={!manage}
        maxLength={SIGNATURE_MAX}
        hint="Leer = Gruss, Name, Adresse, Telefon und E-Mail deiner Firma. Bilder nur mit https-Adresse."
        className="font-mono text-xs"
        data-testid="receipt-mail-signature"
      />
      <figure>
        <figcaption className="text-xs text-[var(--muted)] mb-1">
          Vorschau, Betreff: <span data-testid="receipt-mail-preview-subject">{preview.subject}</span>
        </figcaption>
        {/* wie im Postfach des Kunden: eigene, abgeschottete Seite auf Weiss */}
        <iframe title="Vorschau der E-Mail" sandbox="" srcDoc={preview.html} className="w-full h-[30rem] rounded-xl border border-[var(--border)] bg-white" data-testid="receipt-mail-preview" />
      </figure>
      {manage ? (
        <div className="flex justify-end">
          <Button variant="primary" onPress={() => void save()} isDisabled={!dirty} isPending={saving} data-testid="receipt-mail-save">
            Speichern
          </Button>
        </div>
      ) : null}
    </section>
  );
}
