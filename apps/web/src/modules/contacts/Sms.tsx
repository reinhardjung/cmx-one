import { ApiError, smsNumber, smsSegments, SMS_MAX_LENGTH, SMS_STATE_TEXT, type CommunicationChannel, type SmsMessage, type SmsSettings } from '@cmx/contracts';
import { useLiveErrors } from '../../app/live-errors';
import { Button, Checkbox, Dialog, FormGrid, MessageSquare, notify, RadioGroup, SelectField, StatusChip, TextArea, TextField, useFormat } from '@cmx/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';

const fieldError = (e: unknown, field: string) => (e instanceof ApiError ? e.fieldErrors.find((f) => f.field === field)?.message : undefined);

const newKey = () => (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`).replace(/[^A-Za-z0-9_-]/g, '');
const STATE_TONE: Record<SmsMessage['state'], 'success' | 'danger' | 'warning' | 'neutral'> = { accepted: 'success', failed: 'danger', unknown: 'warning', sending: 'neutral' };

/**
 * 8.5 „SMS senden“ wie Altversion (sms_app.py): Mobilnummer aus dem Kontakt oder frei, Nachricht mit Zeichen- und
 * Teilezähler; je geöffnetem Dialog eine Versandkennung – doppeltes Absenden löst keine zweite SMS aus.
 */
export function SmsDialog({ open, onClose, contactId, channels, onSent }: { open: boolean; onClose: () => void; contactId: string | null; channels: CommunicationChannel[]; onSent?: () => void }) {
  const { api } = useApp();
  const numbers = useMemo(
    () =>
      channels
        .filter((c) => c.type === 'mobile' || c.type === 'phone')
        .map((c) => ({ raw: c.value, normalized: smsNumber(c.value), mobile: c.type === 'mobile' }))
        .filter((c): c is { raw: string; normalized: string; mobile: boolean } => !!c.normalized)
        .sort((a, b) => Number(b.mobile) - Number(a.mobile)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(channels.map((c) => [c.type, c.value]))],
  );
  const firstNumber = numbers[0]?.normalized ?? '';
  const [settings, setSettings] = useState<SmsSettings | null>(null);
  const [recipient, setRecipient] = useState('');
  const [message, setMessage] = useState('');
  /** 14.12.2026: Versand per SMS (SMSly) oder WhatsApp (öffnet WhatsApp mit fertigem Text) */
  const [via, setVia] = useState<'sms' | 'whatsapp'>('sms');
  const [key, setKey] = useState(newKey);
  const [busy, setBusy] = useState(false);
  const [saveErr, setErr] = useState<unknown>(null);
  const err = useLiveErrors(saveErr, { recipient, message });
  const [result, setResult] = useState<SmsMessage | null>(null);
  // Zurücksetzen nur beim Öffnen (nicht bei jedem Neuzeichnen der Kontaktseite)
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) {
      setRecipient(firstNumber);
      setMessage('');
      setKey(newKey());
      setErr(null);
      setResult(null);
      api.sms.settings().then(setSettings, () => setSettings(null));
    }
    wasOpen.current = open;
  }, [api, open, firstNumber]);
  const seg = smsSegments(message);
  const normalized = smsNumber(recipient);
  const openWhatsApp = () => {
    const n = (normalized ?? recipient).replace(/[^\d]/g, '');
    window.open(`https://wa.me/${n}?text=${encodeURIComponent(message)}`, '_blank', 'noopener');
    notify.success('WhatsApp geöffnet', 'Die Nachricht wird in WhatsApp abgeschickt.');
    onClose();
  };
  const send = async () => {
    if (via === 'whatsapp') return openWhatsApp();
    setBusy(true);
    setErr(null);
    try {
      const r = await api.sms.send({ idempotencyKey: key, recipient: normalized ?? recipient, message, contactId });
      setResult(r);
      if (r.state === 'accepted') notify.success('SMS vom Anbieter angenommen', 'Die Annahme ist kein Zustellnachweis.');
      else notify.error(SMS_STATE_TEXT[r.state], r.error ?? undefined);
      onSent?.();
    } catch (e) {
      setErr(e);
      notify.error('SMS nicht gesendet', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={via === 'whatsapp' ? 'WhatsApp senden' : 'SMS senden'}
      size="md"
      testId="sms-dialog"
      footer={
        <>
          <Button onPress={onClose}>{result ? 'Schliessen' : 'Abbrechen'}</Button>
          {!result ? (
            <Button variant="primary" icon={MessageSquare} isPending={busy} isDisabled={(via === 'sms' && !settings?.configured) || !normalized || !message.trim() || message.length > SMS_MAX_LENGTH} onPress={() => void send()} data-testid="sms-send">
              {via === 'whatsapp' ? 'In WhatsApp öffnen' : 'Senden'}
            </Button>
          ) : null}
        </>
      }
    >
      <div className="space-y-3">
        <RadioGroup
          label="Senden per"
          value={via}
          onChange={(v) => setVia(v as 'sms' | 'whatsapp')}
          options={[
            { value: 'sms', label: 'SMS' },
            { value: 'whatsapp', label: 'WhatsApp' },
          ]}
        />
        {via === 'sms' && settings && !settings.configured ? (
          <p className="text-sm rounded-lg border border-[var(--border)] px-3 py-2" data-testid="sms-not-configured">
            SMS ist noch nicht eingerichtet. Die Administration hinterlegt den SMSly-Zugang unter Einstellungen → SMS.
          </p>
        ) : null}
        {numbers.length > 1 ? (
          <SelectField label="Nummer aus dem Kontakt" value={normalized && numbers.some((n) => n.normalized === normalized) ? normalized : ''} onChange={(v) => v && setRecipient(v)} options={numbers.map((n) => ({ value: n.normalized, label: `${n.raw}${n.mobile ? ' (Mobil)' : ''}` }))} data-testid="sms-number-pick" />
        ) : null}
        <TextField label="Empfänger (Mobilnummer)" value={recipient} onChange={setRecipient} required disabled={!!result} placeholder="+41791234567" error={fieldError(err, 'recipient') ?? (recipient && !normalized ? 'Mobiltelefonnummer im internationalen Format eingeben, z. B. +41791234567.' : undefined)} data-testid="sms-recipient" />
        <TextArea label="Nachricht" value={message} onChange={setMessage} rows={5} required disabled={!!result} maxLength={SMS_MAX_LENGTH} error={fieldError(err, 'message')} data-testid="sms-message" />
        <p className="text-xs text-[var(--muted)]" data-testid="sms-counter">
          {message.length} / {SMS_MAX_LENGTH} Zeichen · {seg.parts} SMS{seg.unicode ? ' (Sonderzeichen: kürzere Teile)' : ''}
        </p>
        {result ? (
          <p className="text-sm" data-testid="sms-result">
            <StatusChip tone={STATE_TONE[result.state]}>{SMS_STATE_TEXT[result.state]}</StatusChip>
            {result.error ? <span className="ml-2 text-[var(--muted)]">{result.error}</span> : null}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

/** Postausgang wie Altversion (Administration: alle, sonst eigene) */
export function SmsOutbox({ reload }: { reload: number }) {
  const { api } = useApp();
  const fmt = useFormat();
  const [items, setItems] = useState<SmsMessage[] | null>(null);
  useEffect(() => {
    api.sms.outbox().then(setItems, () => setItems([]));
  }, [api, reload]);
  return (
    <section className="space-y-2" data-testid="sms-outbox">
      <h3 className="font-semibold">Postausgang</h3>
      {items === null ? (
        <p className="text-sm text-[var(--muted)]">Wird geladen …</p>
      ) : items.length ? (
        <ul className="divide-y divide-[var(--separator)] text-sm">
          {items.map((m) => (
            <li key={m.id} className="py-2 flex flex-wrap items-start gap-x-3 gap-y-1" data-testid="sms-outbox-item">
              <div className="flex-1 min-w-[14rem]">
                <div className="font-medium">
                  {m.recipient} <span className="text-xs text-[var(--muted)]">· {fmt.dateTime(m.createdAt)} · {m.userName}{m.purpose === 'alarm' ? ' · Alarm' : m.purpose === 'test' ? ' · Test' : ''}</span>
                </div>
                <div className="text-[var(--muted)] line-clamp-2">{m.message}</div>
                {m.error ? <div className="text-xs text-[var(--muted)]">{m.error}</div> : null}
              </div>
              <StatusChip tone={STATE_TONE[m.state]}>{SMS_STATE_TEXT[m.state]}</StatusChip>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-[var(--muted)]">Noch keine SMS versendet.</p>
      )}
    </section>
  );
}

/** 8.5 Einstellungen → SMS: eigener SMSly-Zugang (Schlüssel nur auf dem Server), Zugang prüfen ohne Versand, Postausgang */
export function SmsSettingsPanel() {
  const { api } = useApp();
  const [saved, setSaved] = useState<SmsSettings | null>(null);
  const [sender, setSender] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [clear, setClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [saveErr, setErr] = useState<unknown>(null);
  const err = useLiveErrors(saveErr, { sender, apiKey });
  const [reload, setReload] = useState(0);
  useEffect(() => {
    api.sms.settings().then(
      (s) => (setSaved(s), setSender(s.sender)),
      (e) => notify.error('SMS-Einstellungen nicht geladen', errorMessage(e)),
    );
  }, [api]);
  if (!saved) return null;
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const s = await api.sms.saveSettings({ sender, apiKey: apiKey || undefined, clearApiKey: clear || undefined, expectedVersion: saved.version });
      setSaved(s);
      setSender(s.sender);
      setApiKey('');
      setClear(false);
      notify.success('SMS-Einstellungen gespeichert', 'Keine SMS versendet.');
    } catch (e) {
      setErr(e);
      notify.error('Nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const check = async () => {
    setChecking(true);
    try {
      const r = await api.sms.check();
      notify.success('SMSly-Zugang und Absender geprüft', `Guthaben: ${r.credits} Credits. Keine SMS versendet.`);
    } catch (e) {
      notify.error('SMSly-Zugang nicht bestätigt', errorMessage(e));
    } finally {
      setChecking(false);
    }
  };
  return (
    <div className="space-y-5">
      <section className="space-y-3" data-testid="sms-settings">
        <h3 className="font-semibold flex items-center gap-2">
          <MessageSquare size={18} className="text-[var(--accent)]" aria-hidden /> SMS über SMSly
        </h3>
        <p className="text-sm text-[var(--muted)]">
          Eigenes Konto bei SMSly (app.smsly.ch). Der API-Schlüssel bleibt verschlüsselt auf dem Server und wird nie angezeigt. Eine Annahme durch SMSly ist kein Zustellnachweis; unklare Antworten werden nie automatisch erneut gesendet.
        </p>
        <FormGrid cols={2}>
          <TextField label="Freigegebener Absender" value={sender} onChange={setSender} maxLength={11} error={fieldError(err, 'sender')} placeholder="z. B. CMXOne" data-testid="sms-sender" />
          <TextField
            label="SMSly-API-Schlüssel"
            type="password"
            autoComplete="new-password"
            value={apiKey}
            onChange={setApiKey}
            disabled={clear}
            error={fieldError(err, 'apiKey')}
            placeholder={saved.apiKeyConfigured ? 'Gespeichert – leer lassen zum Beibehalten' : ''}
            data-testid="sms-api-key"
          />
          <div />
          <Checkbox label="Gespeicherten API-Schlüssel löschen" checked={clear} onChange={(v) => (setClear(v), setApiKey(''))} isDisabled={!saved.apiKeyConfigured} />
        </FormGrid>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" isPending={busy} onPress={() => void save()} isDisabled={sender === saved.sender && !apiKey && !clear} data-testid="sms-settings-save">
            Speichern
          </Button>
          <Button isPending={checking} isDisabled={!saved.configured} onPress={() => void check()} data-testid="sms-check">
            Zugang prüfen
          </Button>
          <span className="self-center text-sm text-[var(--muted)]" data-testid="sms-settings-state">
            {saved.configured ? 'Eingerichtet' : 'Nicht eingerichtet'}
          </span>
        </div>
      </section>
      <div className="border-t border-[var(--border)] pt-4">
        <SmsOutbox reload={reload} />
        <Button size="sm" variant="ghost" onPress={() => setReload((x) => x + 1)}>
          Aktualisieren
        </Button>
      </div>
    </div>
  );
}
