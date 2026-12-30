import { ApiError, PAYREXX_LOOK_ERROR, PAYREXX_LOOK_RE, type PayrexxSettings } from '@cmx/contracts';
import { useLiveErrors } from '../../app/live-errors';
import { Button, Checkbox, FormGrid, notify, TextField } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';

const fieldError = (e: unknown, field: string) => (e instanceof ApiError ? e.fieldErrors.find((f) => f.field === field)?.message : undefined);

/**
 * Einstellungen → Belege → Payrexx-Zugang (22.12.2026): API-Schlüssel (nur schreibend) und Verbindungsprüfung für
 * Rechnungen und Online-Shop. Mit Schlüssel führt „Online bezahlen“ über CMX, Zahlungen werden automatisch verbucht.
 */
export function PayrexxSettingsPanel({ manage }: { manage: boolean }) {
  const { api, settings } = useApp();
  const [saved, setSaved] = useState<PayrexxSettings | null>(null);
  const [secret, setSecret] = useState('');
  const [clear, setClear] = useState(false);
  const [look, setLook] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [saveErr, setErr] = useState<unknown>(null);
  const err = useLiveErrors(saveErr, { secret, lookAndFeel: look });
  useEffect(() => {
    if (!manage) return;
    api.payrexx.settings().then(setSaved, (e) => notify.error('Payrexx-Einstellungen nicht geladen', errorMessage(e)));
  }, [api, manage, settings.receiptPrint?.payrexxInstance]);
  if (!manage || !saved) return null;
  const secretChanged = !!secret.trim() || clear;
  const lookChanged = look !== null && look.trim() !== saved.lookAndFeel;
  const lookOk = look === null || PAYREXX_LOOK_RE.test(look.trim());
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      let s = saved;
      if (lookChanged) {
        s = await api.payrexx.saveLook({ lookAndFeel: look.trim(), version: s.version });
        setSaved(s);
        setLook(null);
      }
      if (secretChanged) {
        s = await api.payrexx.saveSecret({ secret: clear ? '' : secret.trim(), version: s.version });
        setSaved(s);
        setSecret('');
        setClear(false);
      }
      notify.success(!secretChanged ? 'Payrexx-Einstellungen gespeichert' : s.configured ? 'Payrexx-API-Schlüssel gespeichert' : 'Payrexx-API-Schlüssel entfernt');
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
      const r = await api.payrexx.check();
      notify.success('Payrexx-Zugang funktioniert', `Instanz ${r.instance}. Es wurde nichts bezahlt.`);
    } catch (e) {
      notify.error('Payrexx-Zugang nicht bestätigt', errorMessage(e));
    } finally {
      setChecking(false);
    }
  };
  const ready = saved.configured && !!saved.instance;
  return (
    <section className="space-y-3 border-t border-[var(--border)] pt-4" data-testid="payrexx-settings">
      <h3 className="font-semibold">Payrexx-Zugang</h3>
      <p className="text-sm text-[var(--muted)]">
        Mit API-Schlüssel führt „Online bezahlen“ auf Rechnungen und im Online-Shop über CMX: Payrexx kennt dann die Rechnung, und bezahlte Beträge werden automatisch verbucht. Ohne Schlüssel bleibt der Link auf das virtuelle Terminal, dort eingegangene Zahlungen müssen von Hand verbucht werden. Den Schlüssel (API Secret) erzeugst Du im Payrexx-Konto; er bleibt verschlüsselt auf dem Server und wird nie angezeigt.
      </p>
      <FormGrid cols={2}>
        <TextField label="Payrexx-Instanz" value={saved.instance || 'noch leer (Druckvorlage oben)'} onChange={() => {}} readOnly data-testid="payrexx-instance" />
        <TextField
          label="Payrexx-API-Schlüssel"
          type="password"
          autoComplete="new-password"
          value={secret}
          onChange={setSecret}
          disabled={clear}
          error={fieldError(err, 'secret')}
          placeholder={saved.configured ? 'Gespeichert – leer lassen zum Beibehalten' : ''}
          data-testid="payrexx-secret"
        />
        <TextField label="Webhook-Adresse (in Payrexx unter Webhooks eintragen)" value={saved.webhookUrl} onChange={() => {}} readOnly data-testid="payrexx-webhook" />
        <TextField
          label="Look-&-Feel-Profil (ID aus Payrexx)"
          value={look ?? saved.lookAndFeel}
          onChange={setLook}
          error={lookOk ? fieldError(err, 'lookAndFeel') : PAYREXX_LOOK_ERROR}
          hint="Bestimmt Logo und Farben der Zahlungsseite. Leer = Standardprofil bei Payrexx."
          data-testid="payrexx-look"
        />
        <Checkbox label="Gespeicherten API-Schlüssel löschen" checked={clear} onChange={(v) => (setClear(v), setSecret(''))} isDisabled={!saved.configured} />
      </FormGrid>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" isPending={busy} onPress={() => void save()} isDisabled={(!secretChanged && !lookChanged) || !lookOk} data-testid="payrexx-save">
          Speichern
        </Button>
        <Button isPending={checking} isDisabled={!ready} onPress={() => void check()} data-testid="payrexx-check">
          Verbindung prüfen
        </Button>
        <span className="self-center text-sm text-[var(--muted)]" data-testid="payrexx-state">
          {ready ? 'Eingerichtet – Zahlungen werden automatisch verbucht' : saved.configured ? 'Schlüssel gespeichert, Instanz fehlt' : 'Kein API-Schlüssel'}
        </span>
      </div>
    </section>
  );
}
