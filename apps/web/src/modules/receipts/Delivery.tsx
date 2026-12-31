import {
  regionTimeZone,
  ApiError,
  bytesToBase64,
  DELIVERY_FREQUENCY_TEXT,
  DELIVERY_RULE_MODE_TEXT,
  DELIVERY_RULE_STATE_TEXT,
  DELIVERY_STATE_TEXT,
  defaultSendTime,
  fillReceiptMail,
  receiptMailTemplate,
  SEND_TIME,
  sendAt,
  EVERY5MIN_MAX_RUNS,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  todayIn,
  type DeliveryAttachment,
  type DeliveryFrequency,
  type DeliveryRule,
  type DeliveryRuleMode,
  type MailSettings,
  type Receipt,
  type ReceiptDelivery,
  type SendReceiptCommand,
  type SendTime,
  type SmtpTls,
} from '@cmx/contracts';
import { useLiveErrors } from '../../app/live-errors';
import { Button, Checkbox, Clock, DateField, Dialog, FormGrid, IconButton, Mail, notify, Paperclip, SectionCard, SelectField, TextField, useFormat, X, stopOnInvalidDate } from '@cmx/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { MailSetupHint, takeMailboxScroll } from '../shared/Mailbox';
import { LightTextField } from '../shared/RichTextField';

/**
 * Altversion „Beleg per E-Mail versenden“ (core/ui ReceiptDelivery): ausdrücklich bestätigter Versand genau dieses
 * gespeicherten PDFs an genau einen Empfänger, optional zu einem Termin oder wiederkehrend. Eine SMTP-Annahme
 * bestätigt keine Zustellung beim Empfänger.
 */
export type MakePdf = () => Promise<{ bytes: Uint8Array; fileName: string }>;

const zones = (current: string) => {
  const all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? ['Europe/Zurich', 'Europe/Berlin', 'UTC'];
  return Array.from(new Set([current, 'UTC', ...all].filter(Boolean))).map((z) => ({ value: z, label: z }));
};
export const requestId = () => [...globalThis.crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
/** Netz-/Serverfehler: unklar, ob der Auftrag angelegt wurde → dieselbe Anfrage erneut prüfen statt neu senden */
export const uncertainError = (e: unknown) => !(e instanceof ApiError) || e.code === 'internal' || e.code === 'unavailable';
const fieldError = (e: unknown, field: string) => (e instanceof ApiError ? e.fieldErrors.find((f) => f.field === field)?.message : undefined);

async function readAttachments(files: File[]): Promise<DeliveryAttachment[]> {
  if (files.length > MAX_ATTACHMENTS || files.reduce((s, f) => s + f.size, 0) > MAX_ATTACHMENT_BYTES) throw new Error(`Höchstens ${MAX_ATTACHMENTS} Anhänge mit zusammen 8 MiB auswählen.`);
  return Promise.all(files.map(async (f) => ({ name: f.name, mime: f.type || 'application/octet-stream', content: bytesToBase64(new Uint8Array(await f.arrayBuffer())) })));
}

export function useMailSettings() {
  const { api } = useApp();
  const [value, setValue] = useState<MailSettings | null>(null);
  useEffect(() => {
    api.mail.settings().then(setValue, () => setValue(null));
  }, [api]);
  useMailSettingsSaved(setValue);
  return value;
}
/** Postfach gespeichert: offene Fenster übernehmen es ohne Neuladen */
const MAIL_SETTINGS_SAVED = 'cmx:mail-settings-saved';
function useMailSettingsSaved(set: (s: MailSettings) => void) {
  useEffect(() => {
    const saved = (e: Event) => set((e as CustomEvent<MailSettings>).detail);
    window.addEventListener(MAIL_SETTINGS_SAVED, saved);
    return () => window.removeEventListener(MAIL_SETTINGS_SAVED, saved);
  }, [set]);
}

/* ------------------------------------------------------------------------------- Einstellungen */
/** Persönlicher E-Mail-Versand (Einstellungen → Belege). Passwort wird verschlüsselt gespeichert und nie angezeigt. */
export function MailSettingsPanel() {
  const { api, session } = useApp();
  const can = useCan();
  const ro = !can('receipts.write');
  const [saved, setSaved] = useState<MailSettings | null>(null);
  const [draft, setDraft] = useState<MailSettings | null>(null);
  const [password, setPassword] = useState('');
  const [clear, setClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveErr, setErr] = useState<unknown>(null);
  const err = useLiveErrors(saveErr, draft);
  useEffect(() => {
    api.mail.settings().then(
      (s) => (setSaved(s), setDraft(s)),
      (e) => notify.error('Versandeinstellungen nicht geladen', errorMessage(e)),
    );
  }, [api]);
  const zoneOptions = useMemo(() => zones(draft?.timezone ?? ''), [draft?.timezone]);
  const section = useRef<HTMLElement>(null);
  const loaded = !!draft;
  useEffect(() => {
    const el = section.current;
    if (!el || !takeMailboxScroll()) return;
    // Die Bereiche darüber laden noch und verschieben die Stelle: kurz nachführen
    const watch = new ResizeObserver(() => el.scrollIntoView({ block: 'start' }));
    watch.observe(el.parentElement!);
    const end = setTimeout(() => watch.disconnect(), 1500);
    return () => (clearTimeout(end), watch.disconnect());
  }, [loaded]);
  if (!draft || !saved) return null;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved) || password !== '' || clear;
  const set = (p: Partial<MailSettings>) => setDraft({ ...draft, ...p });
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const s = await api.mail.saveSettings({ ...draft, password: password || undefined, clearPassword: clear || undefined, expectedVersion: saved.version });
      setSaved(s);
      setDraft(s);
      setPassword('');
      setClear(false);
      window.dispatchEvent(new CustomEvent(MAIL_SETTINGS_SAVED, { detail: s }));
      notify.success('Versandeinstellungen gespeichert', 'Keine Test-E-Mail versendet.');
    } catch (e) {
      setErr(e);
      notify.error('Nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section ref={section} className="space-y-3" data-testid="mail-settings">
      <h3 className="font-semibold flex items-center gap-2">
        <Mail size={18} className="text-[var(--accent)]" aria-hidden /> Persönlicher E-Mail-Versand
      </h3>
      <p className="text-sm text-[var(--muted)]">
        Von diesem Postfach verschickt CMX One deine Belege und Einladungen. Du trägst es nur einmal ein.{session.user.role === 'admin' ? ' Berichte und Alarme gehen auch davon aus, solange unter „E-Mail-Absender“ kein anderes Konto gewählt ist.' : ''} Die Angaben stehen bei deinem E-Mail-Anbieter, meist in der Anleitung für E-Mail-Programme unter „Postausgang“ oder „SMTP“.
      </p>
      <FormGrid cols={2}>
        <TextField label="SMTP-Server" value={draft.smtpHost} onChange={(v) => set({ smtpHost: v })} disabled={ro} error={fieldError(err, 'smtpHost')} data-testid="smtp-host" placeholder="z. B. mail.example.ch" hint="Adresse des Postausgangs bei deinem Anbieter." />
        <TextField label="SMTP-Port" type="number" value={String(draft.smtpPort)} onChange={(v) => set({ smtpPort: Number(v) })} disabled={ro} error={fieldError(err, 'smtpPort')} data-testid="smtp-port" hint="Meist 587 bei STARTTLS, 465 bei SMTPS (auch „SSL/TLS“ genannt)." />
        <SelectField<SmtpTls>
          label="SMTP-Verschlüsselung"
          value={draft.smtpTls}
          onChange={(v) => v && set({ smtpTls: v, smtpPort: draft.smtpPort === (draft.smtpTls === 'smtps' ? 465 : 587) ? (v === 'smtps' ? 465 : 587) : draft.smtpPort })}
          options={[
            { value: 'starttls', label: 'STARTTLS' },
            { value: 'smtps', label: 'SMTPS' },
          ]}
          isDisabled={ro}
          data-testid="smtp-tls"
        />
        <TextField label="SMTP-Benutzername" value={draft.smtpUser} onChange={(v) => set({ smtpUser: v })} disabled={ro} autoComplete="off" data-testid="smtp-user" hint="Meist deine ganze E-Mail-Adresse." />
        <TextField
          label="SMTP-Passwort"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={setPassword}
          disabled={ro || clear}
          placeholder={draft.passwordConfigured ? 'Gespeichert – leer lassen zum Beibehalten' : ''}
          data-testid="smtp-password"
          hint="Das Passwort dieses Postfachs. Manche Anbieter verlangen ein App-Passwort."
        />
        <div className="flex items-end pb-2">
          <Checkbox label="Gespeichertes SMTP-Passwort ausdrücklich löschen" checked={clear} onChange={(v) => (setClear(v), setPassword(''))} isDisabled={ro || !draft.passwordConfigured} />
        </div>
        <TextField label="Absender-E-Mail" type="email" value={draft.fromAddress} onChange={(v) => set({ fromAddress: v })} disabled={ro} error={fieldError(err, 'fromAddress')} data-testid="smtp-from" hint="Diese Adresse sehen deine Kunden." />
        <TextField label="Absendername" value={draft.fromName} onChange={(v) => set({ fromName: v })} disabled={ro} data-testid="smtp-name" hint="Dein Name oder deine Firma." />
        <SelectField label="Zeitzone für Versandtermine" value={draft.timezone} onChange={(v) => v && set({ timezone: v })} options={zoneOptions} isDisabled={ro} data-testid="smtp-timezone" />
      </FormGrid>
      <p className="text-xs text-[var(--muted)]">
        Nur verschlüsselte Verbindungen (STARTTLS oder SMTPS) mit Zertifikatsprüfung. Das Passwort wird verschlüsselt gespeichert und nie zurückgegeben. Geänderte Versandeinstellungen halten bereits bestätigte Versandaufträge an, bis sie erneut bestätigt werden.
      </p>
      {ro ? null : (
        <div className="flex justify-end">
          <Button variant="primary" onPress={save} isDisabled={!dirty} isPending={busy} data-testid="smtp-save">
            Versandeinstellungen speichern
          </Button>
        </div>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------------------- Versanddialog */
/** Empfänger im Satz des Bestätigungs-Häkchens: die eingetragene Adresse, solange sie fehlt „den Empfänger“ */
const recipientText = (to: string) => to.trim() || 'den Empfänger';

function History({ items, onCancel }: { items: ReceiptDelivery[]; onCancel?: (d: ReceiptDelivery) => void }) {
  const fmt = useFormat();
  if (!items.length) return null;
  return (
    <section className="mt-4" data-testid="delivery-history">
      <h3 className="font-semibold text-sm mb-2">Bisherige Versandaufträge</h3>
      <ul className="space-y-2 text-sm">
        {items.map((d) => (
          <li key={d.id} className="rounded-lg border border-[var(--border)] px-3 py-2" data-testid="delivery-item">
            <div className="flex items-center gap-2">
              <strong className={d.state === 'failed' || d.state === 'unknown' ? 'text-[var(--danger)]' : undefined}>{DELIVERY_STATE_TEXT[d.state]}</strong>
              <span className="ml-auto text-xs text-[var(--muted)] tabular-nums">{fmt.dateTime(d.acceptedAt ?? d.scheduledAt ?? d.createdAt)}</span>
              {d.state === 'pending' && onCancel ? <IconButton icon={X} size="sm" label="Eingeplanten Versand abbrechen" onPress={() => onCancel(d)} data-testid="delivery-cancel" /> : null}
            </div>
            <p className="truncate">
              {d.recipient} · {d.subject}
            </p>
            <p className="text-xs text-[var(--muted)] truncate">{[d.pdfName, ...d.attachments].join(', ')}</p>
            {d.error ? <p className="text-xs text-[var(--danger)]">{d.error}</p> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Versand mit angepasstem Text (Pfeil neben „Senden“) und aus der Belegliste; `to` und `at` sind dort bereits gewählt. */
export function ReceiptSendDialog({ open, onClose, receipt, emails, makePdf, to: preset, at }: { open: boolean; onClose: () => void; receipt: Receipt; emails: string[]; makePdf: MakePdf; to?: string; at?: SendTime | null }) {
  const { api, settings: system } = useApp();
  const settings = useMailSettings();
  const [template] = useState(() => fillReceiptMail(receiptMailTemplate(system.receiptMail, receipt.type), receipt));
  const [to, setTo] = useState(preset ?? emails[0] ?? '');
  const [subject, setSubject] = useState(template.subject);
  const [body, setBody] = useState(template.body);
  const [scheduled, setScheduled] = useState(false);
  const [date, setDate] = useState('');
  const [time, setTime] = useState(SEND_TIME);
  const [zone, setZone] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [saveErr, setErr] = useState<unknown>(null);
  const err = useLiveErrors(saveErr, { to, subject, body, sendLocal: [date, time], attachments: files.map((f) => f.name) });
  const [result, setResult] = useState<ReceiptDelivery | null>(null);
  const [history, setHistory] = useState<ReceiptDelivery[]>([]);
  const payload = useRef<SendReceiptCommand | null>(null);
  const rid = useRef(requestId());
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!settings || zone) return;
    setZone(settings.timezone);
    // gleiche Vorgabe wie der Knopf „Senden“ (Regel 151): vor 9:00 um 9:00, danach sofort
    const t = at ?? defaultSendTime(settings.timezone);
    setDate(t.date);
    setTime(t.time);
    setScheduled(!!sendAt(t, settings.timezone));
  }, [settings, zone, at]);
  useEffect(() => {
    if (open) api.deliveries.list(receipt.id).then(setHistory, () => setHistory([]));
  }, [api, open, receipt.id]);
  const zoneOptions = useMemo(() => zones(zone), [zone]);
  const blocked = busy || uncertain;
  // ohne Postfach bleibt nur der Sendeknopf gesperrt; Empfänger und Text lassen sich trotzdem vorbereiten (Reiny 29.12.2026)
  const disabled = blocked || !!result;

  const send = async (retry = false) => {
    if (stopOnInvalidDate()) return;
    setBusy(true);
    setErr(null);
    try {
      if (!retry || !payload.current) {
        if (scheduled && (!date || !time || !zone)) throw new ApiError('validation', 'Bitte einen Versandtermin wählen.', [{ field: 'sendLocal', message: 'Datum und Uhrzeit wählen.' }]);
        const pdf = await makePdf();
        payload.current = {
          receiptId: receipt.id,
          receiptVersion: receipt.version,
          requestId: rid.current,
          to: to.trim(),
          subject,
          body,
          pdf: { name: pdf.fileName, content: bytesToBase64(pdf.bytes) },
          attachments: await readAttachments(files),
          confirmed,
          ...(scheduled ? { sendLocal: `${date}T${time}`, timezone: zone } : {}),
        };
      }
      const d = await api.deliveries.send(payload.current);
      setResult(d);
      setUncertain(false);
      setHistory((h) => [d, ...h.filter((x) => x.id !== d.id)]);
      notify.success(DELIVERY_STATE_TEXT[d.state], d.state === 'pending' ? 'Der Versand ist eingeplant.' : 'Eine SMTP-Annahme bestätigt keine Zustellung beim Empfänger.');
    } catch (e) {
      setErr(e);
      if (payload.current && uncertainError(e)) setUncertain(true);
      else payload.current = null;
    } finally {
      setBusy(false);
    }
  };
  const cancel = async (d: ReceiptDelivery) => {
    try {
      const c = await api.deliveries.cancel(d.id);
      setHistory((h) => h.map((x) => (x.id === c.id ? c : x)));
      notify.success('Versand abgebrochen');
    } catch (e) {
      notify.error('Nicht abgebrochen', errorMessage(e));
    }
  };

  return (
    <Dialog
      open={open}
      onClose={() => !blocked && onClose()}
      dismissable={!blocked}
      size="lg"
      title="Beleg per E-Mail versenden"
      description={`PDF von „${receipt.number || receipt.subject}“, gespeicherte Version ${receipt.version}. Der Auftrag erzeugt keinen neuen Beleg.`}
      testId="send-dialog"
      footer={
        <>
          <Button onPress={onClose} isDisabled={blocked}>
            {result ? 'Schliessen' : 'Abbrechen'}
          </Button>
          {result ? null : (
            <Button variant="primary" icon={Mail} onPress={() => send()} isDisabled={disabled || !confirmed || !settings?.configured} isPending={busy && !uncertain} data-testid="send-submit">
              {scheduled ? 'Versand einplanen' : 'Versand beauftragen'}
            </Button>
          )}
        </>
      }
    >
      {settings && !settings.configured ? (
        <MailSetupHint what="Belege" />
      ) : null}
      {err && !uncertain ? (
        <p role="alert" className="rounded-lg border border-[var(--danger)] p-3 text-sm text-[var(--danger)] mb-3" data-testid="send-error">
          {errorMessage(err)}
        </p>
      ) : null}
      {uncertain ? (
        <div role="alert" className="rounded-lg border border-[var(--warning,var(--border))] p-3 text-sm mb-3 space-y-2" data-testid="send-uncertain">
          <p>Unklar, ob der Auftrag angelegt wurde ({errorMessage(err)}). Keine neue Anfrage erzeugen.</p>
          <Button size="sm" onPress={() => send(true)} isPending={busy}>
            Dieselbe Versandanfrage erneut prüfen
          </Button>
        </div>
      ) : null}
      {result ? (
        <p className="rounded-lg bg-[var(--accent-soft)] p-3 text-sm mb-3 text-[var(--accent-soft-foreground)]" data-testid="send-result">
          {DELIVERY_STATE_TEXT[result.state]}. Eine SMTP-Annahme bestätigt keine Zustellung beim Empfänger.
        </p>
      ) : null}
      <FormGrid cols={2}>
        <TextField label="Empfänger" type="email" required value={to} onChange={setTo} disabled={disabled} error={fieldError(err, 'to')} autoFocus data-testid="send-to" />
        <TextField label="Betreff" required value={subject} onChange={setSubject} disabled={disabled} maxLength={500} error={fieldError(err, 'subject')} data-testid="send-subject" />
      </FormGrid>
      {emails.length > 1 ? (
        <div className="flex flex-wrap gap-1.5 mt-2" aria-label="E-Mail-Adressen des Kontakts">
          {emails.map((m) => (
            <button key={m} type="button" className="text-xs rounded-full border border-[var(--border)] px-2 py-0.5 enabled:hover:border-[var(--accent)] cursor-pointer disabled:cursor-default disabled:opacity-60" onClick={() => setTo(m)} disabled={disabled}>
              {m}
            </button>
          ))}
        </div>
      ) : null}
      <LightTextField label="E-Mail-Text" required className="mt-3" rows={5} value={body} onChange={setBody} disabled={disabled} error={fieldError(err, 'body')} hint="Die wichtigsten Angaben zum Beleg und die Signatur stehen automatisch darunter." data-testid="send-body" />
      <Checkbox className="mt-3" label="Zu einem bestimmten Termin versenden" checked={scheduled} onChange={setScheduled} isDisabled={disabled} data-testid="send-scheduled" />
      {scheduled ? (
        <FormGrid cols={3} className="mt-2">
          <DateField label="Versanddatum" value={date} onChange={setDate} disabled={disabled} error={fieldError(err, 'sendLocal')} data-testid="send-date" />
          <TextField label="Uhrzeit (24 Stunden)" type="time" value={time} onChange={setTime} disabled={disabled} data-testid="send-time" />
          <SelectField label="Zeitzone" value={zone} onChange={(v) => v && setZone(v)} options={zoneOptions} isDisabled={disabled} />
        </FormGrid>
      ) : null}
      <div className="mt-3">
        <Button size="sm" variant="ghost" icon={Paperclip} onPress={() => input.current?.click()} isDisabled={disabled} data-testid="send-attach">
          Weitere Anhänge auswählen
        </Button>
        <input
          ref={input}
          type="file"
          multiple
          hidden
          data-testid="send-attach-input"
          onChange={(e) => {
            // Dateien sofort übernehmen: das Zurücksetzen leert die FileList, bevor React den Updater ausführt
            const picked = Array.from(e.target.files ?? []);
            setFiles((f) => [...f, ...picked]);
            e.target.value = '';
          }}
        />
        <ul className="mt-1 text-sm space-y-1">
          <li className="text-[var(--muted)]">Beleg-PDF (wird beim Beauftragen erzeugt)</li>
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-1" data-testid="send-attachment">
              {f.name}
              <IconButton icon={X} size="sm" label={`${f.name} aus Versand entfernen`} onPress={() => setFiles((l) => l.filter((_, j) => j !== i))} isDisabled={disabled} />
            </li>
          ))}
        </ul>
        {fieldError(err, 'attachments') ? <p className="text-xs text-[var(--danger)]">{fieldError(err, 'attachments')}</p> : null}
      </div>
      <Checkbox className="mt-3 [overflow-wrap:anywhere]" label={`Ja, alles geprüft: Beleg ${scheduled ? 'zum gewählten Termin' : 'jetzt'} an ${recipientText(to)} senden.`} checked={confirmed} onChange={setConfirmed} isDisabled={disabled} data-testid="send-confirm" />
      <History items={history} onCancel={cancel} />
    </Dialog>
  );
}

/* ------------------------------------------------------------------------------- Versandplan */
/** „Alle 5 Minuten“ nur für die Administration (Test, endet nach EVERY5MIN_MAX_RUNS Versänden) */
const frequencies = (admin: boolean) =>
  (Object.keys(DELIVERY_FREQUENCY_TEXT) as DeliveryFrequency[]).filter((f) => f !== 'never' && (admin || f !== 'every5min')).map((f) => ({ value: f, label: f === 'every5min' ? `${DELIVERY_FREQUENCY_TEXT[f]}, endet nach ${EVERY5MIN_MAX_RUNS}` : DELIVERY_FREQUENCY_TEXT[f] }));
const MODES = (Object.keys(DELIVERY_RULE_MODE_TEXT) as DeliveryRuleMode[]).map((m) => ({ value: m, label: DELIVERY_RULE_MODE_TEXT[m] }));

/**
 * Wiederkehrender Versand: entweder genau dieses PDF eingefroren und wiederholt versendet (keine neuen Belege oder
 * Nummern) oder – bei Rechnungen (Reiny 22.12.2026) – der Beleg als Vorlage, jeder Termin erstellt eine neue Rechnung.
 */
export function DeliveryRuleCard({ receipt, emails, makePdf, disabled }: { receipt: Receipt; emails: string[]; makePdf: MakePdf; disabled: boolean }) {
  const { api, session, settings: system } = useApp();
  // neue Rechnungen: Platzhalter bleiben stehen, der Server setzt sie je Rechnung ein
  const template = receiptMailTemplate(system.receiptMail, receipt.type);
  const fmt = useFormat();
  const [settings, setSettings] = useState<MailSettings | null>(null);
  useMailSettingsSaved(setSettings);
  const [rule, setRule] = useState<DeliveryRule | null | undefined>(undefined);
  const [draft, setDraft] = useState<Omit<DeliveryRule, 'id' | 'nextAt' | 'lastAt' | 'state' | 'lastError' | 'pdfSha256' | 'attachments' | 'runs'> | null>(null);
  const isInvoice = receipt.area === 'sales' && receipt.type === 'invoice';
  const admin = session.user.role === 'admin';
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveErr, setErr] = useState<unknown>(null);
  const err = useLiveErrors(saveErr, draft);
  useEffect(() => {
    api.deliveries.rule(receipt.id).then(setRule, () => setRule(null));
  }, [api, receipt.id]);
  const zoneOptions = useMemo(() => zones(draft?.timezone ?? ''), [draft?.timezone]);
  const active = rule && rule.frequency !== 'never';
  const edit = async () => {
    // aktueller Stand (Einstellungen können seit dem Öffnen des Belegs geändert worden sein)
    const st = await api.mail.settings().catch(() => null);
    setSettings(st);
    const tz = rule?.timezone || st?.timezone || regionTimeZone();
    setDraft(
      rule && rule.frequency !== 'never'
        ? { ...rule, mode: rule.mode ?? 'resend', receiptVersion: receipt.version }
        : { receiptId: receipt.id, receiptVersion: receipt.version, version: rule?.version ?? 0, frequency: 'monthly', mode: isInvoice ? 'invoice' : 'resend', startDate: todayIn(tz), endDate: null, sendTime: '09:00', timezone: tz, to: rule?.to || emails[0] || '', ...(isInvoice ? template : fillReceiptMail(template, receipt)) },
    );
    setConfirmed(false);
    setErr(null);
  };
  const save = async () => {
    if (stopOnInvalidDate()) return;
    if (!draft) return;
    setBusy(true);
    setErr(null);
    try {
      const pdf = await makePdf();
      const r = await api.deliveries.saveRule(receipt.id, { ...draft, pdf: { name: pdf.fileName, content: bytesToBase64(pdf.bytes) }, attachments: [], confirmed, expectedVersion: rule?.version ?? 0 });
      setRule(r);
      setDraft(null);
      notify.success('Versandplan gespeichert', r.nextAt ? `Nächster Termin: ${fmt.dateTime(r.nextAt)}` : undefined);
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  const stop = async () => {
    if (!rule) return;
    setBusy(true);
    try {
      const r = await api.deliveries.saveRule(receipt.id, { receiptVersion: receipt.version, frequency: 'never', mode: rule.mode, startDate: rule.startDate, endDate: rule.endDate, sendTime: rule.sendTime, timezone: rule.timezone, to: rule.to, subject: rule.subject, body: rule.body, pdf: { name: 'x.pdf', content: '' }, attachments: [], confirmed: false, expectedVersion: rule.version });
      setRule(r);
      notify.success('Wiederkehrender Versand gestoppt');
    } catch (e) {
      notify.error('Nicht gestoppt', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const set = (p: Partial<NonNullable<typeof draft>>) => draft && setDraft({ ...draft, ...p });

  return (
    <SectionCard title="Wiederkehrender Versand" icon={Clock}>
      <div className="space-y-2 text-sm" data-testid="delivery-rule">
        {rule === undefined ? <p className="text-[var(--muted)]">Wird geladen …</p> : null}
        {receipt.templateReceiptId ? (
          <p data-testid="receipt-template-link">
            Automatisch erstellt aus{' '}
            <a className="text-[var(--accent)] underline" href={`#/receipts/${receipt.templateReceiptId}?module=business`}>
              Ursprungsbeleg
            </a>
          </p>
        ) : null}
        {rule !== undefined && !active ? <p>Kein wiederkehrender Versand aktiviert.</p> : null}
        {active ? (
          <>
            <p data-testid="delivery-rule-summary">
              {DELIVERY_FREQUENCY_TEXT[rule.frequency]} · {rule.sendTime} · {rule.timezone} · {rule.to}
            </p>
            {rule.mode === 'invoice' ? <p className="text-xs">{DELIVERY_RULE_MODE_TEXT.invoice}: Dieser Beleg ist die Vorlage.</p> : null}
            {rule.frequency === 'every5min' ? <p className="text-xs text-[var(--muted)]">Testlauf: {rule.runs} von {EVERY5MIN_MAX_RUNS} Versänden</p> : null}
            <p className="text-xs text-[var(--muted)]">
              Status: {DELIVERY_RULE_STATE_TEXT[rule.state]}
              {rule.nextAt && rule.state === 'active' ? ` · Nächster Termin: ${fmt.dateTime(rule.nextAt)}` : ''}
            </p>
            <p className="text-xs text-[var(--muted)]">
              Bestätigtes PDF (SHA-256): <code title={rule.pdfSha256}>{rule.pdfSha256.slice(0, 16)}…</code>
            </p>
            {rule.state === 'blocked' ? <p className="text-xs text-[var(--danger)]">Plan angehalten: {rule.lastError}. Erst den Beleg prüfen und den Versandplan erneut bestätigen.</p> : null}
          </>
        ) : null}
        {rule !== undefined ? (
          <div className="flex flex-wrap gap-2 pt-1">
            <Button size="sm" onPress={edit} isDisabled={disabled || busy} data-testid="delivery-rule-edit">
              {active ? 'Versandplan bearbeiten' : isInvoice ? 'Wiederkehrend versenden' : 'Gespeicherten Beleg erneut versenden'}
            </Button>
            {active && rule.state !== 'paused' ? (
              <Button size="sm" variant="ghost" onPress={stop} isDisabled={disabled || busy} data-testid="delivery-rule-stop">
                Wiederkehrenden Versand stoppen
              </Button>
            ) : null}
          </div>
        ) : null}
        {disabled ? <p className="text-xs text-[var(--muted)]">Zuerst den Beleg speichern.</p> : null}
      </div>
      {draft ? (
        <Dialog
          open
          onClose={() => !busy && setDraft(null)}
          size="lg"
          title={draft.mode === 'invoice' ? 'Wiederkehrende Rechnung' : 'Gespeicherten Beleg erneut versenden'}
          description={
            draft.mode === 'invoice'
              ? `„${receipt.number || receipt.subject}“ ist die Vorlage: Zu jedem Termin entsteht eine neue Rechnung mit eigener Nummer, Rechnungsdatum und Leistungszeitraum bis zum nächsten Termin; sie wird erstellt und an den Empfänger versendet. Jede neue Rechnung verweist auf diesen Beleg. Änderungen an der Vorlage, Archivierung, Papierkorb oder geänderte Versandeinstellungen halten den Auftrag an. Ausgelassene Termine werden nicht nachgeholt.`
              : `„${receipt.number || receipt.subject}“, Version ${receipt.version}: Beim Bestätigen wird genau dieses PDF eingefroren und wiederholt versendet. Es entstehen keine neuen Belege, Nummern oder Forderungen. Änderungen, Archivierung, Papierkorb oder geänderte Versandeinstellungen halten den Auftrag an. Ausgelassene Termine werden nicht nachgeholt.`
          }
          testId="rule-dialog"
          footer={
            <>
              <Button onPress={() => setDraft(null)} isDisabled={busy}>
                Abbrechen
              </Button>
              <Button variant="primary" onPress={save} isDisabled={!confirmed || !settings?.configured} isPending={busy} data-testid="rule-save">
                Versandplan speichern
              </Button>
            </>
          }
        >
          {settings && !settings.configured ? <MailSetupHint what="Belege" /> : null}
          {err ? (
            <p role="alert" className="rounded-lg border border-[var(--danger)] p-3 text-sm text-[var(--danger)] mb-3" data-testid="rule-error">
              {errorMessage(err)}
            </p>
          ) : null}
          <FormGrid cols={2}>
            {isInvoice ? <SelectField<DeliveryRuleMode> label="Was wird versendet" value={draft.mode} onChange={(v) => v && set({ mode: v })} options={MODES} allowEmpty={false} data-testid="rule-mode" /> : null}
            <SelectField<DeliveryFrequency> label="Versandrhythmus" value={draft.frequency} onChange={(v) => v && set({ frequency: v })} options={frequencies(admin)} error={fieldError(err, 'frequency')} data-testid="rule-frequency" />
            <TextField label="Uhrzeit (24 Stunden)" type="time" value={draft.sendTime} onChange={(v) => set({ sendTime: v })} error={fieldError(err, 'sendTime')} data-testid="rule-time" />
            <DateField label="Beginn" value={draft.startDate} onChange={(v) => set({ startDate: v })} error={fieldError(err, 'startDate')} data-testid="rule-start" />
            <DateField label="Ende (optional)" value={draft.endDate ?? ''} onChange={(v) => set({ endDate: v || null })} error={fieldError(err, 'endDate')} data-testid="rule-end" />
            <SelectField label="Zeitzone" value={draft.timezone} onChange={(v) => v && set({ timezone: v })} options={zoneOptions} />
            <TextField label="Empfänger" type="email" value={draft.to} onChange={(v) => set({ to: v })} error={fieldError(err, 'to')} data-testid="rule-to" />
          </FormGrid>
          <TextField label="Betreff" className="mt-3" value={draft.subject} onChange={(v) => set({ subject: v })} maxLength={500} error={fieldError(err, 'subject')} />
          <LightTextField label="Nachricht" className="mt-3" rows={4} value={draft.body} onChange={(v) => set({ body: v })} error={fieldError(err, 'body')} />
          <Checkbox className="mt-3 [overflow-wrap:anywhere]" label={`Ja, ${draft.mode === 'invoice' ? 'diese Rechnungen' : 'dieses PDF immer wieder'} automatisch an ${recipientText(draft.to)} senden.`} checked={confirmed} onChange={setConfirmed} data-testid="rule-confirm" />
        </Dialog>
      ) : null}
    </SectionCard>
  );
}
