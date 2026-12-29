import { ApiError, type MailboxSettings, type WeatherPlace, type WeatherSettings } from '@cmx/contracts';
import { useLiveErrors } from '../app/live-errors';
import { Button, Checkbox, CloudSun, FormGrid, Inbox, MapPin, notify, Search, SelectField, SwitchField, TextField } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../app/context';
import { errorMessage } from '../app/hooks';

const fieldError = (e: unknown, field: string) => (e instanceof ApiError ? e.fieldErrors.find((f) => f.field === field)?.message : undefined);
const placeText = (p: WeatherPlace) => [p.name, p.region && p.region !== p.name ? p.region : '', p.country].filter(Boolean).join(', ');

/** 8.3 Wetter neben der Uhr: Ort und Anzeige für alle (Administration). */
export function WeatherSettingsPanel({ manage }: { manage: boolean }) {
  const { api } = useApp();
  const [saved, setSaved] = useState<WeatherSettings | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<WeatherPlace[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.weather.settings().then(setSaved, (e) => notify.error('Wettereinstellungen nicht geladen', errorMessage(e)));
  }, [api]);
  if (!saved) return null;
  const save = async (next: WeatherSettings) => {
    setBusy(true);
    try {
      setSaved(await api.weather.saveSettings(next));
      setResults(null);
      setQuery('');
      window.dispatchEvent(new Event('cmx:weather-changed'));
      notify.success('Wettereinstellungen gespeichert');
    } catch (e) {
      notify.error('Nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const search = async () => {
    setSearching(true);
    try {
      setResults(await api.weather.searchPlaces(query.trim()));
    } catch (e) {
      notify.error('Ortssuche fehlgeschlagen', errorMessage(e));
    } finally {
      setSearching(false);
    }
  };
  return (
    <section className="space-y-3" data-testid="weather-settings">
      <h3 className="font-semibold flex items-center gap-2">
        <CloudSun size={18} className="text-[var(--accent)]" aria-hidden /> Wetter neben der Uhr
      </h3>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <SwitchField label="Wetter anzeigen" checked={saved.enabled} onChange={(v) => void save({ ...saved, enabled: v })} isDisabled={!manage || busy} />
        <span className="inline-flex items-center gap-1.5" data-testid="weather-place">
          <MapPin size={14} className="text-[var(--muted)]" aria-hidden />
          {placeText(saved.place)}
        </span>
      </div>
      {manage ? (
        <>
          <form
            className="flex gap-2 items-end"
            onSubmit={(e) => {
              e.preventDefault();
              if (query.trim().length >= 2) void search();
            }}
          >
            <div className="flex-1">
              <TextField label="Anderen Ort suchen" value={query} onChange={setQuery} placeholder="z. B. Bern" data-testid="weather-search" />
            </div>
            <Button type="submit" icon={Search} isPending={searching} isDisabled={query.trim().length < 2} data-testid="weather-search-go">
              Suchen
            </Button>
          </form>
          {results ? (
            results.length ? (
              <ul className="rounded-xl border border-[var(--border)] divide-y divide-[var(--separator)]" data-testid="weather-results">
                {results.map((p) => (
                  <li key={`${p.latitude},${p.longitude}`}>
                    <button type="button" className="w-full text-left px-3 py-2 text-sm hover:bg-[var(--default)] flex gap-2" onClick={() => void save({ ...saved, place: p })} disabled={busy}>
                      <span className="font-medium">{p.name}</span>
                      <span className="text-[var(--muted)] truncate">{[p.region, p.country].filter(Boolean).join(', ')}</span>
                      <span className="ml-auto text-xs text-[var(--muted)] tabular-nums">
                        {p.latitude.toFixed(2)}, {p.longitude.toFixed(2)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-[var(--muted)]">Kein Ort gefunden.</p>
            )
          ) : null}
        </>
      ) : null}
      <p className="text-xs text-[var(--muted)]">
        Die Wetterdaten stammen von Open-Meteo. Der CMX-Server fragt sie höchstens alle 10 Minuten ab und übermittelt dabei nur die Koordinaten des Orts – keine Personen- oder Benutzerdaten.
      </p>
    </section>
  );
}

/** 8.3 „Neue E-Mails“: persönliches Postfach (IMAP), ausschliesslich lesend. */
export function MailboxPanel() {
  const { api } = useApp();
  const [saved, setSaved] = useState<MailboxSettings | null>(null);
  const [draft, setDraft] = useState<MailboxSettings | null>(null);
  const [password, setPassword] = useState('');
  const [clear, setClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saveErr, setErr] = useState<unknown>(null);
  const err = useLiveErrors(saveErr, draft);
  useEffect(() => {
    api.mailbox.settings().then(
      (s) => (setSaved(s), setDraft(s)),
      (e) => notify.error('Postfach-Einstellungen nicht geladen', errorMessage(e)),
    );
  }, [api]);
  if (!draft || !saved) return null;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved) || password !== '' || clear;
  const set = (p: Partial<MailboxSettings>) => setDraft({ ...draft, ...p });
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const s = await api.mailbox.save({ ...draft, password: password || undefined, clearPassword: clear || undefined, expectedVersion: saved.version });
      setSaved(s);
      setDraft(s);
      setPassword('');
      setClear(false);
      window.dispatchEvent(new Event('cmx:mailbox-changed'));
      notify.success('Postfach gespeichert');
    } catch (e) {
      setErr(e);
      notify.error('Nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="space-y-3" data-testid="mailbox-settings">
      <h3 className="font-semibold flex items-center gap-2">
        <Inbox size={18} className="text-[var(--accent)]" aria-hidden /> Mein Postfach (Kachel „Neue E-Mails“)
      </h3>
      <FormGrid cols={2}>
        <TextField label="IMAP-Server" value={draft.imapHost} onChange={(v) => set({ imapHost: v })} error={fieldError(err, 'imapHost')} placeholder="z. B. mail.example.ch" data-testid="mailbox-host" />
        <TextField label="IMAP-Port" type="number" value={String(draft.imapPort)} onChange={(v) => set({ imapPort: Number(v) })} error={fieldError(err, 'imapPort')} data-testid="mailbox-port" />
        <SelectField<MailboxSettings['imapTls']>
          label="Verschlüsselung"
          value={draft.imapTls}
          onChange={(v) => v && set({ imapTls: v, imapPort: draft.imapPort === (draft.imapTls === 'imaps' ? 993 : 143) ? (v === 'imaps' ? 993 : 143) : draft.imapPort })}
          options={[
            { value: 'imaps', label: 'IMAPS (SSL/TLS)' },
            { value: 'starttls', label: 'STARTTLS' },
          ]}
          data-testid="mailbox-tls"
        />
        <TextField label="Ordner" value={draft.folder} onChange={(v) => set({ folder: v })} error={fieldError(err, 'folder')} data-testid="mailbox-folder" />
        <TextField label="Benutzername" value={draft.username} onChange={(v) => set({ username: v })} error={fieldError(err, 'username')} autoComplete="off" data-testid="mailbox-user" />
        <TextField
          label="Passwort"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={setPassword}
          disabled={clear}
          placeholder={draft.passwordConfigured ? 'Gespeichert – leer lassen zum Beibehalten' : ''}
          data-testid="mailbox-password"
        />
        <TextField label="Webmail-Adresse (optional)" value={draft.webmailUrl} onChange={(v) => set({ webmailUrl: v })} error={fieldError(err, 'webmailUrl')} placeholder="https://mail.example.ch" data-testid="mailbox-webmail" />
        <div className="flex items-end pb-2">
          <Checkbox label="Postfach trennen (Passwort löschen)" checked={clear} onChange={(v) => (setClear(v), setPassword(''))} isDisabled={!draft.passwordConfigured} />
        </div>
      </FormGrid>
      <p className="text-xs text-[var(--muted)]">
        Das Postfach wird nur gelesen: CMX zeigt Absender, Betreff und Datum ungelesener Nachrichten und markiert nichts als gelesen. Einzige Ausnahme ist MailScan, das erkannten Spam in den Spam-Ordner verschiebt. Nur verschlüsselte Verbindungen mit Zertifikatsprüfung; das Passwort wird verschlüsselt gespeichert und nie zurückgegeben.
      </p>
      <div className="flex justify-end gap-2">
        <Button
          onPress={async () => {
            setTesting(true);
            try {
              const r = await api.mailbox.test();
              notify.success('Postfach erreichbar', r.message);
            } catch (e) {
              notify.error('Verbindung fehlgeschlagen', errorMessage(e));
            } finally {
              setTesting(false);
            }
          }}
          isDisabled={dirty || !saved.configured}
          isPending={testing}
          data-testid="mailbox-test"
        >
          Verbindung testen
        </Button>
        <Button variant="primary" onPress={save} isDisabled={!dirty} isPending={busy} data-testid="mailbox-save">
          Postfach speichern
        </Button>
      </div>
    </section>
  );
}
