import { ACCOUNT_LABEL, ACCOUNTING_PROGRAM_TEXT, accountFields, formatRate, isApiError, type AccountingProgram, type AccountingSettings } from '@cmx/contracts';
import { Button, CreditCard, FormGrid, notify, SelectField, TextField } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { listAll } from '../shared/DataBackup';

const LINK = 'text-[var(--accent)] hover:underline';
type Draft = Omit<AccountingSettings, 'bexio' | 'version'> & { bexioClientId: string; bexioClientSecret: string };
const draftOf = ({ bexio, version: _, ...s }: AccountingSettings): Draft => ({ ...structuredClone(s), bexioClientId: bexio.clientId, bexioClientSecret: '' });
const HINT: Record<AccountingProgram, string> = {
  banana: 'Unter Zahlungen entsteht eine Datei mit fertigen Buchungen und allen PDFs, die der Treuhänder in Banana einliest.',
  abacus: 'Unter Zahlungen entsteht eine Datei mit allen Rechnungen und PDFs, die der Treuhänder in Abacus einliest.',
  bexio: 'Unter Zahlungen gehen Kontakte, Rechnungen und Lieferantenbelege direkt an bexio.',
};
const EXAMPLE = { receivables: 'z. B. 1100', payables: 'z. B. 2000', revenue: 'z. B. 3400', expense: 'z. B. 4400' };

/** Einstellungen → Buchhaltung (Regel 135, nur Administration): Programm, Konten und MWST-Codes, wie sie der Treuhänder vorgibt */
export function AccountingSettingsPanel() {
  const { api } = useApp();
  const [saved, setSaved] = useState<AccountingSettings | null>(null);
  const [d, setD] = useState<Draft | null>(null);
  const [banks, setBanks] = useState<Map<string, string>>(new Map());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<'save' | 'bexio' | null>(null);
  const take = (s: AccountingSettings) => (setSaved(s), setD(draftOf(s)));
  useEffect(() => {
    let alive = true;
    Promise.all([api.bookkeeping.settings(), listAll(api.bankAccounts, {})]).then(
      ([s, b]) => alive && (take(s), setBanks(new Map(b.map((x) => [x.id, x.label])))),
      (e) => alive && notify.error('Einstellungen der Buchhaltung nicht geladen', errorMessage(e)),
    );
    return () => {
      alive = false;
    };
  }, [api]);
  if (!saved || !d) return null;
  const set = (p: Partial<Draft>) => (setD({ ...d, ...p }), setErrors({}));
  const dirty = JSON.stringify(d) !== JSON.stringify(draftOf(saved));
  const save = async () => {
    setBusy('save');
    try {
      const { bexioClientSecret, ...rest } = d;
      take(await api.bookkeeping.saveSettings({ ...rest, bexioClientSecret: bexioClientSecret.trim() || undefined, expectedVersion: saved.version }));
      notify.success('Einstellungen der Buchhaltung gespeichert');
    } catch (e) {
      setErrors(isApiError(e) ? Object.fromEntries(e.fieldErrors.map((f) => [f.field, f.message])) : {});
      notify.error('Nicht gespeichert', errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const bexio = async () => {
    setBusy('bexio');
    try {
      if (saved.bexio.company) take(await api.bookkeeping.bexioDisconnect());
      else window.location.assign((await api.bookkeeping.bexioConnect()).url);
    } catch (e) {
      notify.error('Verbindung mit bexio nicht möglich', errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="space-y-4" data-testid="accounting-settings">
      <h3 className="font-semibold flex items-center gap-2">
        <CreditCard size={18} className="text-[var(--accent)]" aria-hidden /> Buchhaltung
      </h3>
      <FormGrid cols={2}>
        <SelectField
          label="Programm des Treuhänders"
          value={d.program ?? ''}
          onChange={(v) => set({ program: (v || null) as AccountingProgram | null })}
          options={(Object.keys(ACCOUNTING_PROGRAM_TEXT) as AccountingProgram[]).map((p) => ({ value: p, label: ACCOUNTING_PROGRAM_TEXT[p] }))}
          placeholder="Keines"
          error={errors.program}
          data-testid="accounting-program"
        />
      </FormGrid>
      {d.program ? (
        <>
          <p className="text-sm text-[var(--muted)]">{HINT[d.program]} Konten und MWST-Codes gibt der Treuhänder vor.</p>
          {d.program === 'bexio' ? (
            <div className="space-y-3 rounded-xl border border-[var(--border)] p-3" data-testid="accounting-bexio">
              <p className="text-sm text-[var(--muted)]">
                Einmalig im{' '}
                <a className={LINK} href="https://developer.bexio.com" target="_blank" rel="noopener noreferrer">
                  Entwicklerportal von bexio
                </a>{' '}
                eine App anlegen, dort die Rücksprungadresse eintragen und die beiden Angaben hier speichern.
              </p>
              <TextField label="Rücksprungadresse" value={saved.bexio.redirectUrl} onChange={() => {}} readOnly data-testid="bexio-redirect" />
              <FormGrid cols={2}>
                <TextField label="Client-ID" value={d.bexioClientId} onChange={(bexioClientId) => set({ bexioClientId })} error={errors.bexioClientId} data-testid="bexio-client-id" />
                <TextField label="Client-Secret" type="password" autoComplete="new-password" value={d.bexioClientSecret} onChange={(bexioClientSecret) => set({ bexioClientSecret })} placeholder={saved.bexio.secretConfigured ? 'Gespeichert – leer lassen zum Beibehalten' : ''} error={errors.bexioClientSecret} data-testid="bexio-client-secret" />
              </FormGrid>
              <div className="flex flex-wrap items-center gap-2">
                <Button isPending={busy === 'bexio'} isDisabled={dirty || !saved.bexio.secretConfigured || saved.program !== 'bexio'} onPress={() => void bexio()} data-testid="bexio-connect">
                  {saved.bexio.company ? 'Verbindung trennen' : 'Mit bexio verbinden'}
                </Button>
                <span className="text-sm text-[var(--muted)]" data-testid="bexio-state">
                  {saved.bexio.company ? `Verbunden mit ${saved.bexio.company}` : 'Nicht verbunden'}
                </span>
              </div>
            </div>
          ) : null}
          <h4 className="text-sm font-medium">Konten</h4>
          <FormGrid cols={2}>
            {accountFields(d.program).map((f) => (
              <TextField key={f} label={ACCOUNT_LABEL[f]} value={d[f]} onChange={(v) => set({ [f]: v.trim() })} placeholder={EXAMPLE[f]} error={errors[f]} data-testid={`accounting-${f}`} />
            ))}
          </FormGrid>
          <div className="space-y-2">
            <h4 className="text-sm font-medium">MWST-Codes</h4>
            <div className="grid grid-cols-[4rem_1fr_1fr] gap-2 text-sm" aria-hidden>
              <span />
              <span className="cmx-label">Verkauf</span>
              <span className="cmx-label">Einkauf</span>
            </div>
            {d.vatCodes.map((v, i) => (
              <div key={v.rate} className="grid grid-cols-[4rem_1fr_1fr] gap-2 items-start" data-testid={`accounting-vat-${v.rate}`}>
                <span className="text-sm tabular-nums pt-2">{formatRate(v.rate)}</span>
                {(['sales', 'purchase'] as const).map((side) => (
                  <TextField
                    key={side}
                    aria-label={`${side === 'sales' ? 'Verkauf' : 'Einkauf'} ${formatRate(v.rate)}`}
                    value={v[side]}
                    onChange={(x) => set({ vatCodes: d.vatCodes.map((c, n) => (n === i ? { ...c, [side]: x.trim() } : c)) })}
                    error={errors[`vatCodes.${i}.${side}`]}
                    data-testid={`accounting-vat-${v.rate}-${side}`}
                  />
                ))}
              </div>
            ))}
          </div>
          {d.program === 'banana' && d.banks.length ? (
            <div className="space-y-2">
              <h4 className="text-sm font-medium">Bankkonten</h4>
              <p className="text-sm text-[var(--muted)]">Leer lassen, wenn der Treuhänder die Kontoauszüge selbst in Banana einliest.</p>
              <FormGrid cols={2}>
                {d.banks.map((b, i) => (
                  <TextField key={b.bankAccountId} label={banks.get(b.bankAccountId) ?? 'Bankkonto'} value={b.account} onChange={(v) => set({ banks: d.banks.map((x, n) => (n === i ? { ...x, account: v.trim() } : x)) })} placeholder="z. B. 1020" error={errors[`banks.${i}.account`]} data-testid={`accounting-bank-${i}`} />
                ))}
              </FormGrid>
            </div>
          ) : null}
        </>
      ) : null}
      <Button variant="primary" isPending={busy === 'save'} isDisabled={!dirty} onPress={() => void save()} data-testid="accounting-save">
        Speichern
      </Button>
    </section>
  );
}
