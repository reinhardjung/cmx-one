import { compactBic, EEA_IBAN_COUNTRIES, groupIban, ibanCountry, isQrIban, isSepaIban, isSwissIban, isValidBic, isValidIban, type BankAccount, type BankAccountInput } from '@cmx/contracts';
import { Checkbox, EditorHeader, ErrorState, ForbiddenState, FormGrid, Landmark, LoadingState, notify, SectionCard, Settings, TextField, Users } from '@cmx/core';
import { useMemo } from 'react';
import { useApp, useCan } from '../../app/context';
import { href, navigate, useRoute } from '../../app/router';
import { useBackToSettings } from '../shared/backTo';
import { EditorActions } from '../shared/EditorActions';
import { EditorAside } from '../shared/EditorAside';
import { UserField } from '../shared/fields';
import { NotesCard } from '../shared/NotesCard';
import { useEditor } from '../shared/useEditor';

/** Hinweis, welche QR-Standards dieses Konto ermöglicht (G03, Wahl je Beleg); null = IBAN ungültig */
function ibanHint(d: BankAccountInput): string | null | undefined {
  if (!d.iban.trim()) return undefined;
  if (!isValidIban(d.iban)) return null;
  if (isQrIban(d.iban)) return 'Gültige QR-IBAN – Swiss QR-Rechnung mit QR-Referenz (CHF/EUR); kein SEPA/EPC.';
  if (isSwissIban(d.iban)) return `Gültige ${ibanCountry(d.iban)}-IBAN – Swiss QR-Rechnung mit RF-Referenz (CHF/EUR)${d.sepaEnabled ? '; in EUR wahlweise EPC-QR' : ''}.`;
  if (isSepaIban(d.iban)) return d.sepaEnabled ? 'Gültige SEPA-IBAN – Rechnungen in EUR erhalten einen EPC-QR.' : 'Gültige IBAN – ohne SEPA-Fähigkeit kein Zahlungs-QR.';
  return 'Gültige IBAN ausserhalb des SEPA-Raums – kein Zahlungs-QR, nur Bankverbindung.';
}

/** Bankkonto auf eigener Seite (Regel 176), geöffnet aus Zahlungen → Bankkonten oder aus den Einstellungen */
export function BankAccountEditor({ id }: { id: string }) {
  const { api, settings, session } = useApp();
  const can = useCan();
  const params = useRoute().params;
  const mod = params.get('module') ?? 'business';
  const settingsBack = useBackToSettings('banks');
  // nur aus den Einstellungen geöffnet steht der Ausgangsort in der Adresse
  const back = params.get('from') ? settingsBack.back : () => navigate(href('payments', 'business', { tab: 'accounts' }));
  const { extra } = settingsBack;
  const service = useMemo(
    () => ({
      get: (rid: string) => api.bankAccounts.get(rid),
      save: (cmd: Parameters<typeof api.bankAccounts.save>[0]) => api.bankAccounts.save({ ...cmd, data: { ...cmd.data, iban: groupIban(cmd.data.iban), bic: compactBic(cmd.data.bic) } }),
    }),
    [api],
  );
  const ed = useEditor<BankAccount, BankAccountInput>(service, id, () => ({
    label: '',
    bankName: '',
    iban: '',
    currency: settings.defaultCurrency,
    holder: '',
    active: true,
    isDefault: false,
    sepaEnabled: true,
    bic: '',
    responsibleUserId: session.user.id,
  }));
  if (ed.status === 'loading') return <LoadingState rows={6} />;
  if (ed.status === 'forbidden') return <ForbiddenState what="dieses Bankkonto" />;
  if (ed.status === 'error') return <ErrorState message={ed.loadError} onRetry={ed.reload} />;
  const ro = !can('payments.write');
  const d = ed.draft;
  const set = ed.update;
  const hint = ibanHint(d);
  const bic = d.bic ?? '';
  const sepaPossible = isValidIban(d.iban) && isSepaIban(d.iban) && !isQrIban(d.iban);
  return (
    <div className="pb-6" data-testid="account-editor">
      <EditorHeader
        title={d.label || (ed.isNew ? 'Neues Bankkonto' : 'Bankkonto')}
        subtitle="Bankkonto"
        onAdd={ro ? undefined : ed.isNew ? ed.reset : () => navigate(href('bank-accounts/new', mod, extra), { force: true })}
        addLabel="Bankkonto: neu anlegen"
        extraActions={
          <EditorActions
            record={ed.record}
            noun="Bankkonto"
            readOnly={ro}
            canDelete={can('payments.delete')}
            dirty={ed.dirty}
            onDuplicate={(rid) => api.bankAccounts.duplicate(rid)}
            onArchive={(rid, a) => api.bankAccounts.setArchived(rid, a)}
            onRemove={(rid, v) => api.bankAccounts.remove(rid, v)}
            onDuplicated={(nid) => navigate(href(`bank-accounts/${nid}`, mod, extra))}
            onDone={back}
            testIdPrefix="account"
          />
        }
        dirty={ed.dirty}
        onBack={back}
        onCancel={() => (ed.dirty ? (ed.reset(), notify.info('Änderungen verworfen')) : back())}
        onSave={
          ro
            ? undefined
            : async () => {
                const s = await ed.save();
                if (s && ed.isNew) navigate(href(`bank-accounts/${s.id}`, mod, extra), { replace: true });
              }
        }
        saving={ed.saving}
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Bankkonto" icon={Landmark}>
            <FormGrid cols={2}>
              <TextField label="Bezeichnung" required value={d.label} onChange={(v) => set({ label: v })} error={ed.fieldErrors.label} disabled={ro} data-testid="account-label" />
              <TextField label="Bankname" value={d.bankName} onChange={(v) => set({ bankName: v })} error={ed.fieldErrors.bankName} disabled={ro} />
              <TextField
                label="IBAN"
                required
                value={d.iban}
                onChange={(v) => set({ iban: v.toUpperCase() })}
                hint={hint ?? undefined}
                error={hint === null ? 'IBAN ungültig (Prüfziffer stimmt nicht).' : ed.fieldErrors.iban}
                disabled={ro}
                data-testid="account-iban"
              />
              <TextField
                label="BIC"
                value={bic}
                onChange={(v) => set({ bic: v.toUpperCase() })}
                maxLength={11}
                error={bic.trim() && !isValidBic(bic) ? 'BIC ungültig (8 oder 11 Zeichen).' : ed.fieldErrors.bic}
                hint={sepaPossible && d.sepaEnabled && !EEA_IBAN_COUNTRIES.has(ibanCountry(d.iban)) && !bic.trim() ? `Für EPC-QR nötig (${ibanCountry(d.iban)} liegt ausserhalb des EWR).` : undefined}
                disabled={ro}
                data-testid="account-bic"
              />
              <TextField label="Währung" value={d.currency} onChange={(v) => set({ currency: v.toUpperCase() })} maxLength={3} error={ed.fieldErrors.currency} disabled={ro} />
              <TextField label="Kontoinhaber" value={d.holder} onChange={(v) => set({ holder: v })} error={ed.fieldErrors.holder} hint="Erscheint als Zahlungsempfänger auf der QR-Rechnung." disabled={ro} />
            </FormGrid>
          </SectionCard>
          <NotesCard notes={d.notes} onChange={(notes) => set({ notes })} pending={ed.pending} setPending={ed.setPending} disabled={ro} errors={ed.fieldErrors} origin={`Bankkonto „${d.label}“`} />
        </div>
        <EditorAside>
          <SectionCard title="Zuständig" icon={Users}>
            <UserField label="Verantwortlich" value={d.responsibleUserId ?? null} onChange={(v) => set({ responsibleUserId: v })} disabled={ro} />
          </SectionCard>
          <SectionCard title="Verwendung" icon={Settings}>
            <div className="grid justify-items-start gap-2">
              <Checkbox label="Aktiv" checked={d.active} isDisabled={ro} onChange={(v) => set({ active: v, isDefault: v ? d.isDefault : false })} />
              <Checkbox label="Standardbank für neue Belege" checked={d.isDefault} isDisabled={ro || !d.active} onChange={(v) => set({ isDefault: v })} data-testid="account-default" />
              <Checkbox label="SEPA-fähig (EUR-Überweisungen, EPC-QR)" checked={d.sepaEnabled && sepaPossible} isDisabled={ro || !sepaPossible} onChange={(v) => set({ sepaEnabled: v })} data-testid="account-sepa" />
            </div>
            {ed.fieldErrors.isDefault ? <p className="mt-2 text-sm text-[var(--danger)]">{ed.fieldErrors.isDefault}</p> : null}
          </SectionCard>
        </EditorAside>
      </div>
    </div>
  );
}
