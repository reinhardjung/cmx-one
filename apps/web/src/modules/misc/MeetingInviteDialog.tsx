import { lightEmpty, lightToPlain, contactChannels, contactListName, smsNumber, zurichLocalToIso, type Contact } from '@cmx/contracts';
import { Button, Calendar, Checkbox, DateField, Dialog, notify, RadioGroup, TextField, todayIso, Video } from '@cmx/core';
import { useMemo, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { LightTextField } from '../shared/RichTextField';

const pad = (n: number) => String(n).padStart(2, '0');
/** nächste Viertelstunde, Format HH:mm */
const nextQuarter = () => {
  const d = new Date(Date.now() + 15 * 60_000);
  d.setMinutes(Math.floor(d.getMinutes() / 15) * 15);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const plusMinutes = (date: string, time: string, min: number) => {
  const [h, m] = time.split(':').map(Number) as [number, number];
  const t = new Date(`${date}T00:00:00`);
  t.setHours(h, m + min);
  return { date: `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`, time: `${pad(t.getHours())}:${pad(t.getMinutes())}` };
};

/**
 * Meeting mit einem Kontakt (14.12.2026): sofort oder zu einem Zeitpunkt, Einladungslink per E-Mail und/oder SMS.
 * Geplant: Meeting + Termin im Kalender (Klick im Termin → „Meeting öffnen“ = teilnehmen). Sofort: Meeting startet,
 * der Raum öffnet sich und der Kontakt erhält den Link.
 */
export function MeetingInviteDialog({ contact, onClose, returnTo }: { contact: Contact; onClose: () => void; returnTo?: { path: string; module: string } }) {
  const { api, session } = useApp();
  const name = contactListName(contact);
  const channels = contactChannels(contact);
  const emails = useMemo(() => Array.from(new Set(channels.filter((c) => c.type === 'email' && c.value.trim()).map((c) => c.value.trim()))), [channels]);
  const phones = useMemo(
    () =>
      Array.from(
        new Map(
          channels
            .filter((c) => c.type === 'mobile' || c.type === 'phone')
            .map((c) => [smsNumber(c.value), { raw: c.value, mobile: c.type === 'mobile' }] as const)
            .filter(([n]) => !!n),
        ),
      )
        .map(([n, v]) => ({ number: n!, ...v }))
        .sort((a, b) => Number(b.mobile) - Number(a.mobile)),
    [channels],
  );
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [date, setDate] = useState(todayIso());
  const [time, setTime] = useState(nextQuarter());
  const [minutes, setMinutes] = useState('30');
  const [mailTo, setMailTo] = useState<string[]>(emails.slice(0, 1));
  const [smsTo, setSmsTo] = useState<string[]>(phones.filter((p) => p.mobile).slice(0, 1).map((p) => p.number));
  const [message, setMessage] = useState('');
  /** Telefon: SMS über den SMS-Dienst von CMX oder WhatsApp (öffnet WhatsApp mit fertigem Text) */
  const [phoneVia, setPhoneVia] = useState<'sms' | 'whatsapp'>('sms');
  const [busy, setBusy] = useState(false);
  const toggle = (list: string[], v: string, on: boolean) => (on ? [...list, v] : list.filter((x) => x !== v));
  const whenText = when === 'now' ? 'jetzt' : `am ${date.split('-').reverse().join('.')} um ${time} Uhr`;

  const submit = async () => {
    if (when === 'later' && (!date || !/^\d{2}:\d{2}$/.test(time))) return notify.error('Zeitpunkt fehlt', 'Bitte Datum und Uhrzeit angeben.');
    // WhatsApp-Fenster beim Klick öffnen, sonst blockiert der Browser das Pop-up
    const wa = phoneVia === 'whatsapp' && smsTo.length ? window.open('', '_blank') : null;
    setBusy(true);
    try {
      const plannedAt = when === 'later' ? zurichLocalToIso(date, time) : null;
      const m = await api.meetings.save(null, { title: `Meeting mit ${name}`, plannedAt, contactIds: [contact.id], notes: [] });
      const intro = (!lightEmpty(message) && message.trim()) || `Guten Tag ${name}, hier ist der Link zu unserem Meeting ${whenText}:`;
      const problems: string[] = [];
      if (mailTo.length) await api.meetings.invite(m.id, { recipients: mailTo.map((email) => ({ email, name })), message: intro }).catch((e) => problems.push(`E-Mail: ${errorMessage(e)}`));
      if (phoneVia === 'whatsapp' && smsTo.length) {
        const text = encodeURIComponent(`${intro}\n${m.inviteUrl || ''}`);
        if (wa) wa.location.href = `https://wa.me/${smsTo[0]!.replace(/^\+/, '')}?text=${text}`;
      } else
      for (const n of smsTo)
        await api.sms
          .send({ idempotencyKey: `meeting-${m.id}-${n}`, recipient: n, contactId: contact.id, message: `${lightToPlain(intro)}\n${m.inviteUrl || '(Link folgt)'}` })
          .catch((e) => problems.push(`SMS ${n}: ${errorMessage(e)}`));
      if (when === 'later') {
        // Termin im Kalender: Klick darauf öffnet den Termin mit „Meeting öffnen“ (teilnehmen)
        const end = plusMinutes(date, time, Number(minutes) || 30);
        await api.appointments.save({
          data: {
            title: `Meeting mit ${name}`,
            description: m.inviteUrl ? `Link für Gäste: ${m.inviteUrl}` : '',
            location: 'Online-Meeting',
            allDay: false,
            startDate: date,
            startTime: time,
            endDate: end.date,
            endTime: end.time,
            userIds: [session.user.id],
            contactIds: [contact.id],
            contactId: contact.id,
            projectId: null,
            meetingId: m.id,
            reminderMinutes: 15,
          },
        });
      }
      const sent = [mailTo.length ? `${mailTo.length} E-Mail` : '', smsTo.length ? (phoneVia === 'whatsapp' ? 'WhatsApp' : `${smsTo.length} SMS`) : ''].filter(Boolean).join(' und ');
      if (problems.length) notify.error('Einladung nicht vollständig versendet', problems.join('\n'));
      else notify.success(when === 'now' ? 'Meeting gestartet' : 'Meeting geplant', sent ? `Link per ${sent} gesendet.` : 'Ohne Einladung.');
      onClose();
      if (when === 'now') {
        await api.meetings.start(m.id);
        navigate(href('meeting-call', 'meeting', { id: m.id, ...(returnTo ? { return: returnTo.path, returnModule: returnTo.module } : {}) }));
      }
    } catch (e) {
      wa?.close();
      notify.error('Meeting nicht erstellt', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Meeting mit ${name}`}
      testId="meeting-invite-dialog"
      footer={
        <>
          <Button variant="ghost" onPress={onClose}>
            Abbrechen
          </Button>
          <Button variant="primary" icon={when === 'now' ? Video : Calendar} onPress={() => void submit()} isPending={busy} data-testid="meeting-invite-submit">
            {when === 'now' ? 'Jetzt starten' : 'Planen und einladen'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <RadioGroup
          label="Zeitpunkt"
          value={when}
          onChange={(v) => setWhen(v as 'now' | 'later')}
          options={[
            { value: 'now', label: 'Jetzt' },
            { value: 'later', label: 'Termin planen' },
          ]}
        />
        {when === 'later' ? (
          <div className="grid grid-cols-3 gap-3">
            <DateField label="Datum" value={date} onChange={(v) => setDate(v || todayIso())} />
            <TextField label="Uhrzeit" type="time" value={time} onChange={setTime} data-testid="meeting-time" />
            <TextField label="Dauer (Min.)" type="number" value={minutes} onChange={setMinutes} />
          </div>
        ) : null}
        <div>
          <p className="cmx-label">Link senden per E-Mail</p>
          {emails.length ? (
            <div className="space-y-1.5">
              {emails.map((e) => (
                <Checkbox key={e} label={e} checked={mailTo.includes(e)} onChange={(on) => setMailTo((l) => toggle(l, e, on))} />
              ))}
            </div>
          ) : (
            <p className="text-sm text-[var(--muted)]">Beim Kontakt ist keine E-Mail-Adresse hinterlegt.</p>
          )}
        </div>
        <div>
          <p className="cmx-label">Link senden an Telefon</p>
          {phones.length ? (
            <div className="space-y-1.5">
              <RadioGroup
                label={undefined}
                value={phoneVia}
                onChange={(v) => (setPhoneVia(v as 'sms' | 'whatsapp'), v === 'whatsapp' && setSmsTo((l) => l.slice(0, 1)))}
                options={[
                  { value: 'sms', label: 'SMS' },
                  { value: 'whatsapp', label: 'WhatsApp' },
                ]}
              />
              {phones.map((p) => (
                <Checkbox key={p.number} label={`${p.raw}${p.mobile ? ' (Mobil)' : ''}`} checked={smsTo.includes(p.number)} onChange={(on) => setSmsTo((l) => (phoneVia === 'whatsapp' ? (on ? [p.number] : []) : toggle(l, p.number, on)))} />
              ))}
            </div>
          ) : (
            <p className="text-sm text-[var(--muted)]">Beim Kontakt ist keine Telefonnummer hinterlegt.</p>
          )}
        </div>
        <LightTextField label="Nachricht (optional)" rows={2} value={message} onChange={setMessage} placeholder={`Guten Tag ${name}, hier ist der Link zu unserem Meeting ${whenText}:`} />
      </div>
    </Dialog>
  );
}
