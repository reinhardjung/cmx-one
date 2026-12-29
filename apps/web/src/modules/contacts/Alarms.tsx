import { ALARM_DELIVERY_TEXT, ALARM_SOURCES, ApiError, type AlarmIncident, type AlarmKey, type AlarmSettings, type AlarmSource } from '@cmx/contracts';
import { useLiveErrors } from '../../app/live-errors';
import { Button, ConfirmDialog, FormGrid, notify, SelectField, Siren, StatusChip, TextField, Trash2, useFormat } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { notifyMailError, SendersLink, SenderSetupHint } from '../shared/Mailbox';
import { CopyRow } from '../files/WebDavAccess';

const fieldError = (e: unknown, field: string) => (e instanceof ApiError ? e.fieldErrors.find((f) => f.field === field)?.message : undefined);

/**
 * 8.5 Alarmierung wie Altversion (Administration → Alarmempfänger, Monitoring-Eingang): Systemalarme werden zu
 * Tickets „[System]“; Alarmempfänger per E-Mail und SMS mit Testversand; Alarm-Schlüssel je Quelle (einmal sichtbar).
 */
export function AlarmSettingsPanel() {
  const { api } = useApp();
  const fmt = useFormat();
  const [saved, setSaved] = useState<AlarmSettings | null>(null);
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [saveErr, setErr] = useState<unknown>(null);
  const err = useLiveErrors(saveErr, { email, phone });
  const [busy, setBusy] = useState(false);
  const [keys, setKeys] = useState<AlarmKey[]>([]);
  const [label, setLabel] = useState('');
  const [source, setSource] = useState<AlarmSource>('uptime-kuma');
  const [created, setCreated] = useState<{ key: string; source: AlarmSource } | null>(null);
  const [revoke, setRevoke] = useState<AlarmKey | null>(null);
  const [incidents, setIncidents] = useState<AlarmIncident[] | null>(null);
  useEffect(() => {
    api.alarms.settings().then(
      (s) => (setSaved(s), setEmail(s.email), setPhone(s.phone)),
      (e) => notify.error('Alarm-Einstellungen nicht geladen', errorMessage(e)),
    );
    api.alarms.keys().then(setKeys, () => setKeys([]));
    api.alarms.incidents().then(setIncidents, () => setIncidents([]));
  }, [api]);
  if (!saved) return null;
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const s = await api.alarms.saveSettings({ email, phone, expectedVersion: saved.version });
      setSaved(s);
      setEmail(s.email);
      setPhone(s.phone);
      notify.success('Alarmempfänger gespeichert');
    } catch (e) {
      setErr(e);
      notify.error('Nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const test = async (channel: 'email' | 'sms') => {
    try {
      const r = await api.alarms.test(channel);
      if (r.state === 'accepted') notify.success(`Test-${channel === 'email' ? 'E-Mail' : 'SMS'} übergeben`, 'Die Übergabe ist kein Zustellnachweis.');
      else notifyMailError(`Test-${channel === 'email' ? 'E-Mail' : 'SMS'}: ${ALARM_DELIVERY_TEXT[r.state]}`, r.error ?? '');
    } catch (e) {
      notify.error('Test nicht möglich', errorMessage(e));
    }
  };
  const endpoint = (s: AlarmSource) => `${location.origin}/api/v1/monitoring/${s}`;
  return (
    <div className="space-y-5">
      <section className="space-y-3" data-testid="alarm-settings">
        <h3 className="font-semibold flex items-center gap-2">
          <Siren size={18} className="text-[var(--accent)]" aria-hidden /> Alarmierung
        </h3>
        <p className="text-sm text-[var(--muted)]">
          Systemalarme (Uptimes, Beszel, Wazuh, CrowdSec, Kopia …) werden zu Tickets „[System]“ – ein Ticket je aktivem Vorfall, Entstörungen als interner Kommentar. Die Alarmempfänger erhalten bei jedem neuen Vorfall und jeder Entstörung eine E-Mail bzw. SMS. SMS gehen über SMSly{saved.mailSenderName ? <>, E-Mails über „{saved.mailSenderName}“ (<SendersLink>E-Mail-Absender ändern</SendersLink>)</> : null}.
        </p>
        {saved.mailSenderName ? null : <SenderSetupHint what="Berichte und Alarme" />}
        <FormGrid cols={2}>
          <TextField label="Alarmempfänger E-Mail" type="email" value={email} onChange={setEmail} error={fieldError(err, 'email')} hint="An diese Adresse gehen die Alarme." data-testid="alarm-email" />
          <TextField label="Alarmempfänger Mobilnummer" value={phone} onChange={setPhone} error={fieldError(err, 'phone')} placeholder="+41791234567" hint="Für Alarme per SMS, mit Landesvorwahl." data-testid="alarm-phone" />
        </FormGrid>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" isPending={busy} isDisabled={email === saved.email && phone === saved.phone} onPress={() => void save()} data-testid="alarm-save">
            Speichern
          </Button>
          <Button isDisabled={!saved.email} onPress={() => void test('email')} data-testid="alarm-test-email">
            Test-E-Mail
          </Button>
          <Button isDisabled={!saved.phone} onPress={() => void test('sms')} data-testid="alarm-test-sms">
            Test-SMS
          </Button>
        </div>
      </section>

      <section className="space-y-3 border-t border-[var(--border)] pt-4" data-testid="alarm-keys">
        <h3 className="font-semibold">Alarm-Schlüssel</h3>
        <p className="text-sm text-[var(--muted)]">Jede Quelle meldet mit eigenem Schlüssel (Bearer) an ihre Adresse. Der Schlüssel wird nur einmal angezeigt.</p>
        <div className="flex flex-wrap items-end gap-2">
          <TextField label="Bezeichnung" value={label} onChange={setLabel} placeholder="z. B. Uptimes Zürich" maxLength={80} className="flex-1 min-w-[14rem]" data-testid="alarm-key-label" />
          <SelectField label="Quelle" value={source} onChange={(v) => v && setSource(v as AlarmSource)} options={Object.entries(ALARM_SOURCES).map(([value, l]) => ({ value, label: l }))} data-testid="alarm-key-source" />
          <Button
            variant="primary"
            isDisabled={!label.trim()}
            data-testid="alarm-key-create"
            onPress={async () => {
              try {
                const r = await api.alarms.createKey(label, source);
                setKeys((k) => [r.item, ...k]);
                setCreated({ key: r.key, source });
                setLabel('');
              } catch (e) {
                notify.error('Schlüssel nicht erstellt', errorMessage(e));
              }
            }}
          >
            Schlüssel erstellen
          </Button>
        </div>
        {created ? (
          <div className="rounded-xl border border-[var(--accent)] p-3 space-y-2" data-testid="alarm-key-created">
            <CopyRow label="Adresse" value={endpoint(created.source)} testId="alarm-key-url" />
            <CopyRow label="Alarm-Schlüssel (Authorization: Bearer …)" value={created.key} testId="alarm-key-value" />
            <p className="text-xs text-[var(--muted)]">
              {created.source === 'uptime-kuma'
                ? 'Uptimes: Benachrichtigung „Webhook“, Anfragetext „Vorgegeben – application/json“, zusätzlicher Header {"Authorization": "Bearer <Schlüssel>"}.'
                : 'Ereignisse als JSON senden (kanonisch: schema 1, event_id, incident_key, summary, message, state firing|resolved, occurred_at, severity).'}{' '}
              Dieser Schlüssel wird nur einmal angezeigt.
            </p>
          </div>
        ) : null}
        {keys.length ? (
          <ul className="divide-y divide-[var(--separator)] text-sm">
            {keys.map((k) => (
              <li key={k.id} className="py-1.5 flex items-center gap-3" data-testid="alarm-key-item">
                <div className="flex-1 min-w-0">
                  <div className="font-medium truncate">
                    {k.label} <span className="text-xs text-[var(--muted)]">· {ALARM_SOURCES[k.source]}</span>
                  </div>
                  <div className="text-xs text-[var(--muted)]">
                    Erstellt {fmt.dateTime(k.createdAt)} · {k.lastUsedAt ? `zuletzt gemeldet ${fmt.dateTime(k.lastUsedAt)}` : 'noch nie verwendet'}
                  </div>
                </div>
                <Button size="sm" variant="ghost" icon={Trash2} onPress={() => setRevoke(k)} data-testid="alarm-key-revoke">
                  Widerrufen
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-[var(--muted)]">Noch keine Alarm-Schlüssel.</p>
        )}
      </section>

      <section className="space-y-2 border-t border-[var(--border)] pt-4" data-testid="alarm-incidents">
        <h3 className="font-semibold">Letzte Vorfälle</h3>
        {incidents === null ? (
          <p className="text-sm text-[var(--muted)]">Wird geladen …</p>
        ) : incidents.length ? (
          <ul className="divide-y divide-[var(--separator)] text-sm">
            {incidents.map((i) => (
              <li key={i.id} className="py-2" data-testid="alarm-incident">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusChip tone={i.state === 'firing' ? 'danger' : 'success'}>{i.state === 'firing' ? 'Aktiv' : 'Entstört'}</StatusChip>
                  <span className="font-medium">{i.summary}</span>
                  {i.ticketId ? (
                    <a className="text-[var(--accent)]" href={`#/tickets/${i.ticketId}?module=tickets`}>
                      {i.ticketNumber ?? 'Ticket'}
                    </a>
                  ) : null}
                </div>
                <div className="text-xs text-[var(--muted)]">
                  {ALARM_SOURCES[i.source]} · {fmt.dateTime(i.lastEventAt)} · {i.events} Meldung(en)
                  {i.deliveries.length ? ` · ${i.deliveries.map((d) => `${d.channel === 'email' ? 'E-Mail' : 'SMS'} ${d.kind === 'resolved' ? '(Entstörung)' : ''} ${ALARM_DELIVERY_TEXT[d.state]}`.replace(/\s+/g, ' ')).join(', ')}` : ''}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-[var(--muted)]">Noch keine Systemalarme eingegangen.</p>
        )}
      </section>
      {revoke ? (
        <ConfirmDialog
          open
          title="Alarm-Schlüssel widerrufen?"
          message={`Die Quelle „${revoke.label}“ kann danach keine Alarme mehr melden.`}
          confirmLabel="Widerrufen"
          danger
          onClose={() => setRevoke(null)}
          onConfirm={async () => {
            const k = revoke;
            setRevoke(null);
            try {
              await api.alarms.revokeKey(k.id);
              setKeys((x) => x.filter((i) => i.id !== k.id));
              notify.success('Alarm-Schlüssel widerrufen');
            } catch (e) {
              notify.error('Widerrufen fehlgeschlagen', errorMessage(e));
            }
          }}
        />
      ) : null}
    </div>
  );
}
