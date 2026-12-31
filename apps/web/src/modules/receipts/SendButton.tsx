import {
  ApiError,
  bytesToBase64,
  defaultSendTime,
  fillReceiptMail,
  nowSendTime,
  receiptMailTemplate,
  regionTimeZone,
  SEND_UNDO_SECONDS,
  sendAt,
  tomorrowSendTime,
  todayIn,
  type Receipt,
  type ReceiptDelivery,
  type SendReceiptCommand,
  type SendTime,
} from '@cmx/contracts';
import { Button, DateField, notify, RadioGroup, Send, SplitButton, TextField, useFormat, stopOnInvalidDate } from '@cmx/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { ReceiptSendDialog, requestId, uncertainError, useMailSettings, type MakePdf } from './Delivery';

/** läuft noch: Auftrag angelegt, aber weder übergeben noch gescheitert oder abgebrochen */
const running = (d: ReceiptDelivery | null) => !!d && (d.state === 'pending' || d.state === 'leased' || d.state === 'sending');

/**
 * Beleg mit einem Klick verschicken (28.12.2026, Reiny, Regel 151): Der Klick sendet ohne Fenster an die Rechnungs-E-Mail
 * des Kontakts, der Pfeil öffnet Empfänger, Zeitpunkt und „Text anpassen“. Vor 9:00 geht der Beleg um 9:00 raus, danach
 * sofort mit fünf Sekunden Zeit zum Abbrechen.
 */
export function SendButton({ receipt, emails, makePdf, blocked, onSent }: { receipt: Receipt | null; emails: string[]; makePdf: MakePdf; blocked: string | null; onSent: () => void }) {
  const { api, settings: system } = useApp();
  const fmt = useFormat();
  const mail = useMailSettings();
  const tz = mail?.timezone || regionTimeZone();
  const [picked, setPicked] = useState<string | null>(null);
  const [time, setTime] = useState<SendTime | null>(null);
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [busy, setBusy] = useState(false);
  const [current, setCurrent] = useState<ReceiptDelivery | null>(null);
  const payload = useRef<SendReceiptCommand | null>(null);
  /** in diesem Fenster beauftragt: nur dazu gibt es eine Meldung */
  const mine = useRef<string | null>(null);
  const sent = useRef(onSent);
  sent.current = onSent;
  // die Vorgabe „9:00 oder jetzt“ zieht mit der Uhr mit
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 15_000);
    return () => clearInterval(t);
  }, []);

  const to = picked && emails.includes(picked) ? picked : (emails[0] ?? '');
  const id = receipt?.id;
  const version = receipt?.version;
  const load = useCallback(async () => {
    if (!id) return;
    const list = await api.deliveries.list(id).catch(() => null);
    if (list) setCurrent((cur) => list.find((d) => d.id === (mine.current ?? cur?.id)) ?? list.find((d) => !d.ruleId && running(d)) ?? null);
  }, [api, id]);
  useEffect(() => void load(), [load]);

  const active = running(current);
  const scheduled = active && current?.scheduledAt ? current : null;
  const [since, setSince] = useState(0);
  useEffect(() => {
    if (!active) return;
    // sofort: jede Sekunde nachsehen, geplant oder bei Wiederholungen seltener
    const t = setInterval(() => (setSince((n) => n + 1), void load()), scheduled || since > 30 ? 20_000 : 1000);
    return () => clearInterval(t);
  }, [active, scheduled, since, load]);

  useEffect(() => {
    if (!current || current.id !== mine.current || running(current)) return;
    mine.current = null;
    setSince(0);
    if (current.state === 'accepted') (notify.success('Beleg versendet', `An ${current.recipient}`), sent.current());
    else if (current.state === 'unknown') notify.error('Unklar, ob der Beleg angekommen ist', `Bitte im Postfach unter „Gesendet“ nachsehen, bevor du ihn nochmals sendest. ${current.error}`);
    else if (current.state === 'failed') notify.error('Beleg nicht versendet', current.error || undefined);
  }, [current]);

  // geplant, danach geändert: die Mail enthielte das alte PDF
  const outdated = scheduled && version !== undefined && scheduled.receiptVersion < version && scheduled.state === 'pending' ? scheduled.id : null;
  useEffect(() => {
    if (!outdated) return;
    api.deliveries.cancel(outdated).then(
      (d) => (setCurrent(d), notify.info('Geplanter Versand aufgehoben', 'Der Beleg wurde geändert. Bitte nochmals senden.')),
      () => void load(),
    );
  }, [api, outdated, load]);

  const send = async () => {
    if (stopOnInvalidDate()) return;
    if (!receipt) return;
    if (mail && !mail.configured) return setDialog(true);
    setOpen(false);
    setBusy(true);
    try {
      // nach einem Netzfehler dieselbe Anfrage nochmals, damit nichts doppelt rausgeht
      const again = payload.current?.receiptId === receipt.id && payload.current.receiptVersion === receipt.version && payload.current.to === to ? payload.current : null;
      if (!again) {
        const when = time ?? defaultSendTime(tz);
        const pdf = await makePdf();
        payload.current = {
          receiptId: receipt.id,
          receiptVersion: receipt.version,
          requestId: requestId(),
          to,
          ...fillReceiptMail(receiptMailTemplate(system.receiptMail, receipt.type), receipt),
          pdf: { name: pdf.fileName, content: bytesToBase64(pdf.bytes) },
          attachments: [],
          confirmed: true,
          ...(sendAt(when, tz) ? { sendLocal: `${when.date}T${when.time}`, timezone: tz } : { delaySeconds: SEND_UNDO_SECONDS }),
        };
      }
      const d = await api.deliveries.send(payload.current!);
      payload.current = null;
      mine.current = d.id;
      setSince(0);
      setCurrent(d);
      setTime(null);
      if (d.scheduledAt) notify.success(`Versand geplant: ${fmt.dateTime(d.scheduledAt)}`, `An ${d.recipient}`);
    } catch (e) {
      if (payload.current && uncertainError(e)) notify.error('Unklar, ob der Auftrag angekommen ist', 'Bitte nochmals auf „Senden“ klicken. Der Beleg geht dabei nicht doppelt raus.');
      else {
        payload.current = null;
        notify.error('Beleg nicht versendet', (e instanceof ApiError && e.fieldErrors[0]?.message) || errorMessage(e));
      }
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    if (!current) return;
    try {
      const d = await api.deliveries.cancel(current.id);
      mine.current = null;
      setCurrent(d);
      notify.success('Versand abgebrochen');
    } catch (e) {
      notify.error('Nicht abgebrochen', errorMessage(e));
      void load();
    }
  };

  /** „9:00“, an einem anderen Tag mit Datum */
  const short = (t: SendTime) => `${t.date === todayIn(tz) ? '' : `${fmt.date(t.date).replace(/\d{4}$/, '').replace(/[/-]$/, '')} `}${t.time.replace(/^0/, '')}`;
  const local = (iso: string): SendTime => nowSendTime(tz, new Date(iso));
  const chosen = time ?? defaultSendTime(tz);
  const later = !!chosen.date && !!chosen.time && !!sendAt(chosen, tz);
  const idle = later ? `Senden um ${short(chosen)}`.replace(/um (\d+\.\d+\.)/, 'am $1') : 'Senden';
  const sending = busy || (active && !scheduled);
  const label = scheduled ? `Geplant ${short(local(scheduled.scheduledAt!))}` : sending ? 'Wird versendet' : idle;
  const tooltip =
    blocked ??
    (scheduled
      ? `Beleg wird am ${fmt.dateTime(scheduled.scheduledAt!)} versendet an ${scheduled.recipient}`
      : sending
        ? current?.error && active
          ? `Noch nicht versendet, CMX One versucht es weiter: ${current.error}`
          : `Beleg wird versendet an ${active ? current!.recipient : to}`
        : to
          ? `Beleg wird versendet an ${to}`
          : 'Beim Kontakt ist keine E-Mail-Adresse eingetragen');
  const quick = (text: string, t: SendTime) => (
    <button type="button" className="text-xs font-medium text-[var(--foreground)] hover:text-[var(--accent)] px-1 cursor-pointer pointer-coarse:py-2.5 pointer-coarse:-my-2.5" onClick={() => setTime(t)}>
      {text}
    </button>
  );

  return (
    <>
      <SplitButton
        icon={Send}
        label={label}
        labels={['Wird versendet']}
        tooltip={tooltip}
        onPress={() => void send()}
        isDisabled={!!blocked || !to || sending || !!scheduled}
        menuLabel="Empfänger und Zeitpunkt wählen"
        isMenuDisabled={!!blocked || busy}
        onCancel={active && current?.state === 'pending' ? () => void cancel() : undefined}
        cancelLabel="Versand abbrechen"
        open={open}
        onOpenChange={setOpen}
        testId="receipt-send"
      >
        <div className="space-y-4">
          {emails.length > 1 ? (
            <RadioGroup label="Empfänger" orientation="vertical" value={to} onChange={setPicked} options={emails.map((m) => ({ value: m, label: m }))} />
          ) : (
            <p className="text-sm [overflow-wrap:anywhere]" data-testid="receipt-send-only">
              {to || 'Beim Kontakt ist keine E-Mail-Adresse eingetragen. Unter „Text anpassen“ kannst du eine eingeben.'}
            </p>
          )}
          <div className="grid grid-cols-[minmax(0,1fr)_7.5rem] gap-3 items-end">
            <DateField
              label="Senden am"
              value={chosen.date}
              onChange={(date) => setTime(date ? { ...chosen, date } : null)}
              labelAction={
                <span className="flex gap-0.5 mb-1" role="group" aria-label="Zeitpunkt Schnellwahl">
                  {quick('Jetzt', nowSendTime(tz))}
                  {quick('Morgen', tomorrowSendTime(tz))}
                </span>
              }
              data-testid="receipt-send-date"
            />
            <TextField label="Uhrzeit" type="time" value={chosen.time} onChange={(t) => setTime(t ? { ...chosen, time: t } : null)} data-testid="receipt-send-time" />
          </div>
          <Button size="sm" onPress={() => (setOpen(false), setDialog(true))} data-testid="receipt-send-edit">
            Text anpassen
          </Button>
        </div>
      </SplitButton>
      {dialog && receipt ? <ReceiptSendDialog open onClose={() => (setDialog(false), void load())} receipt={receipt} emails={emails} makePdf={makePdf} to={to} at={time} /> : null}
    </>
  );
}
