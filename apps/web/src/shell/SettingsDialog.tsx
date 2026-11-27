import type { CustomFieldDefinition, CustomFieldType, DateFormat } from '@cmx/contracts';
import { BankAccountsManager } from '../modules/payments/BankAccounts';
import { Button, Dialog, IconButton, notify, SelectField, TextField, Trash2, useTheme, Tabs, useFormat, ForbiddenState } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp, useCan } from '../app/context';
import { errorMessage } from '../app/hooks';

const DATE_FORMATS: { value: DateFormat; label: string }[] = [
  { value: 'dd.MM.yyyy', label: 'TT.MM.JJJJ (26.11.2026)' },
  { value: 'dd.MM.yy', label: 'TT.MM.JJ (26.11.26)' },
  { value: 'yyyy-MM-dd', label: 'JJJJ-MM-TT (2026-11-26)' },
];

export function SettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { settings, updateSettings } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const { mode, setMode } = useTheme();
  const [tab, setTab] = useState<'general' | 'contacts' | 'articles' | 'banks'>('general');
  const [dateFormat, setDateFormat] = useState<DateFormat>(settings.dateFormat);
  const [currency, setCurrency] = useState(settings.defaultCurrency);
  const [saving, setSaving] = useState(false);
  const manage = can('settings.manage');
  useEffect(() => {
    if (open) {
      setDateFormat(settings.dateFormat);
      setCurrency(settings.defaultCurrency);
    }
  }, [open, settings]);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Einstellungen"
      size="lg"
      testId="settings-dialog"
      footer={
        tab === 'general' ? (
          <>
            <Button onPress={onClose}>Schliessen</Button>
            <Button
              variant="primary"
              isDisabled={!manage}
              isPending={saving}
              data-testid="settings-save"
              onPress={async () => {
                setSaving(true);
                try {
                  await updateSettings({ dateFormat, defaultCurrency: currency.toUpperCase() });
                  notify.success('Einstellungen gespeichert');
                  onClose();
                } catch (e) {
                  notify.error('Speichern fehlgeschlagen', errorMessage(e));
                } finally {
                  setSaving(false);
                }
              }}
            >
              Speichern
            </Button>
          </>
        ) : (
          <Button onPress={onClose}>Schliessen</Button>
        )
      }
    >
      <Tabs
        label="Einstellungsbereiche"
        selected={tab}
        onChange={setTab}
        tabs={[
          { key: 'general', label: 'Allgemein' },
          { key: 'contacts', label: 'Zusatzfelder Kontakte' },
          { key: 'articles', label: 'Zusatzfelder Artikel' },
          { key: 'banks', label: 'Banken' },
        ]}
      />
      <div className="mt-4">
        {tab === 'general' ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField label="Datumsformat (systemweit)" value={dateFormat} onChange={(v) => v && setDateFormat(v)} options={DATE_FORMATS} required isDisabled={!manage} data-testid="date-format" />
            <TextField label="Standardwährung (ISO)" value={currency} onChange={setCurrency} maxLength={3} disabled={!manage} />
            <SelectField
              label="Darstellung (persönlich)"
              value={mode}
              onChange={(v) => v && setMode(v)}
              required
              options={[
                { value: 'system', label: 'Wie System' },
                { value: 'light', label: 'Hell' },
                { value: 'dark', label: 'Dunkel' },
              ]}
            />
            <div className="text-sm text-[var(--muted)] self-end pb-2">Vorschau: {fmt.date('2026-11-26')}</div>
            {!manage ? <p className="sm:col-span-2 text-sm text-[var(--muted)]">Systemeinstellungen kann nur ein Admin ändern.</p> : null}
          </div>
        ) : tab === 'banks' ? (
          <BankAccountsManager compact />
        ) : manage ? (
          <CustomFieldsEditor module={tab} key={tab} />
        ) : (
          <ForbiddenState what="die Verwaltung der Zusatzfelder" />
        )}
      </div>
    </Dialog>
  );
}

function CustomFieldsEditor({ module }: { module: CustomFieldDefinition['module'] }) {
  const { api } = useApp();
  const [defs, setDefs] = useState<CustomFieldDefinition[]>([]);
  const [label, setLabel] = useState('');
  const [type, setType] = useState<CustomFieldType>('text');
  const load = () => api.customFields.list(module).then(setDefs, (e) => notify.error('Laden fehlgeschlagen', errorMessage(e)));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [module]);
  return (
    <div className="space-y-3" data-testid="custom-fields">
      <p className="text-sm text-[var(--muted)]">Zusatzfelder erscheinen im Editor unter „Zusatzfelder“. Werte werden relational gespeichert (keine JSON-Felder).</p>
      <ul className="space-y-2">
        {defs.map((d) => (
          <li key={d.id} className="flex items-center gap-3 rounded-xl border border-[var(--border)] px-3 py-2">
            <span className="flex-1 text-sm font-medium">{d.label}</span>
            <span className="text-xs text-[var(--muted)]">{{ text: 'Text', number: 'Zahl', date: 'Datum', checkbox: 'Ja/Nein' }[d.type]}</span>
            <IconButton icon={Trash2} label={`${d.label} löschen`} size="sm" onPress={() => void api.customFields.remove(d.id).then(load)} />
          </li>
        ))}
        {defs.length === 0 ? <li className="text-sm text-[var(--muted)]">Noch keine Zusatzfelder.</li> : null}
      </ul>
      <div className="grid gap-2 sm:grid-cols-[1fr_180px_auto] items-end">
        <TextField label="Neues Feld" value={label} onChange={setLabel} placeholder="z. B. Lieblingsfarbe" data-testid="cf-label" />
        <SelectField
          label="Typ"
          value={type}
          required
          onChange={(v) => v && setType(v)}
          options={[
            { value: 'text', label: 'Text' },
            { value: 'number', label: 'Zahl' },
            { value: 'date', label: 'Datum' },
            { value: 'checkbox', label: 'Ja/Nein' },
          ]}
        />
        <Button
          variant="primary"
          isDisabled={!label.trim()}
          data-testid="cf-add"
          onPress={async () => {
            try {
              await api.customFields.save({ module, label: label.trim(), type, sortOrder: defs.length });
              setLabel('');
              await load();
            } catch (e) {
              notify.error('Feld konnte nicht angelegt werden', errorMessage(e));
            }
          }}
        >
          Hinzufügen
        </Button>
      </div>
    </div>
  );
}
