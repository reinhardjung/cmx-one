import { ApiError, type ShopSettings } from '@cmx/contracts';
import { useLiveErrors } from '../../app/live-errors';
import { Button, Checkbox, FormGrid, NumberField, notify, ShoppingCart, TextField } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { SendersLink, SenderSetupHint } from '../shared/Mailbox';
import { UserField } from '../shared/fields';

const fieldError = (e: unknown, field: string) => (e instanceof ApiError ? e.fieldErrors.find((f) => f.field === field)?.message : undefined);

/** Einstellungen · Online-Shop: Freischaltung, Absender der Rechnungen, Zahlungsfrist, Payrexx-API-Schlüssel (nur schreibend). */
export function ShopSettingsPanel() {
  const { api } = useApp();
  const [from, setFrom] = useState<string | null | undefined>();
  const [saved, setSaved] = useState<ShopSettings | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [sender, setSender] = useState<string | null>(null);
  const [days, setDays] = useState<number | null>(30);
  const [busy, setBusy] = useState(false);
  const [saveErr, setErr] = useState<unknown>(null);
  const err = useLiveErrors(saveErr, { senderUserId: sender, paymentDays: days });
  // von welcher Adresse der Shop verschickt; hängt auch von der gespeicherten Person ab
  const take = (s: ShopSettings) => (void api.senders.overview().then((o) => setFrom(o.from.shop), () => undefined), setSaved(s), setEnabled(s.enabled), setSender(s.senderUserId), setDays(s.paymentDays));
  useEffect(() => {
    api.shop.settings().then(take, (e) => notify.error('Shop-Einstellungen nicht geladen', errorMessage(e)));
  }, [api]);
  if (!saved) return null;
  const dirty = enabled !== saved.enabled || sender !== saved.senderUserId || days !== saved.paymentDays;
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const s = await api.shop.saveSettings({ enabled, senderUserId: sender, paymentDays: days ?? -1, version: saved.version });
      take(s);
      notify.success('Shop-Einstellungen gespeichert');
    } catch (e) {
      setErr(e);
      notify.error('Nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="space-y-3" data-testid="shop-settings">
      <h3 className="font-semibold flex items-center gap-2">
        <ShoppingCart size={18} className="text-[var(--accent)]" aria-hidden /> Online-Shop
      </h3>
      <p className="text-sm text-[var(--muted)]">
        Geschäftskunden registrieren sich, bestätigen ihre E-Mail-Adresse und bestellen Artikel mit Kennzeichen „Online-Shop“. Jede Bestellung wird als Rechnung angelegt und automatisch versendet. Preise ohne MWST.
      </p>
      {from === null ? <SenderSetupHint what="Rechnungen und Bestätigungen des Shops" /> : null}
      <FormGrid cols={2}>
        <Checkbox label="Online-Shop freigeschaltet" checked={enabled} onChange={setEnabled} data-testid="shop-enabled" />
        <TextField label="Adresse des Shops" value={saved.url} onChange={() => {}} readOnly data-testid="shop-url" />
        <div>
          <UserField label="Absender (Rechnungen und E-Mails)" value={sender} onChange={setSender} />
          {from ? (
            <p className="mt-1 text-xs text-[var(--muted)]" data-testid="shop-from">
              Verschickt wird von {from}. <SendersLink>Anderes Konto wählen</SendersLink>
            </p>
          ) : null}
          {fieldError(err, 'senderUserId') ? <p className="mt-1 text-xs text-[var(--danger)]">{fieldError(err, 'senderUserId')}</p> : null}
        </div>
        <NumberField label="Zahlungsfrist (Tage)" value={days} onChange={(v) => setDays(v == null ? null : Math.round(v))} step={1} error={fieldError(err, 'paymentDays')} data-testid="shop-payment-days" />
      </FormGrid>
      <p className="text-sm text-[var(--muted)]" data-testid="shop-payrexx-hint">
        Zahlung mit Payrexx: {saved.payrexxConfigured && saved.payrexxInstance ? 'eingerichtet.' : 'nicht eingerichtet, im Shop steht nur „Rechnung“ (Bank, QR-Rechnung) zur Wahl.'} Instanz und API-Schlüssel stehen unter Einstellungen → Belege → Payrexx-Zugang.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" isPending={busy} onPress={() => void save()} isDisabled={!dirty} data-testid="shop-settings-save">
          Speichern
        </Button>
        <span className="self-center text-sm text-[var(--muted)]" data-testid="shop-settings-state">
          {saved.enabled ? 'Freigeschaltet' : 'Nicht freigeschaltet'} · Payrexx {saved.payrexxConfigured && saved.payrexxInstance ? 'eingerichtet' : 'nicht eingerichtet'}
        </span>
      </div>
    </section>
  );
}
