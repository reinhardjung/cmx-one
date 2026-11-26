import { LOOKUP_TYPES, type LookupType } from '@cmx/contracts';
import { Button, Check, Dialog, IconButton, notify, Pencil, SelectField, TextField, Trash2, X } from '@cmx/core';
import { useState } from 'react';
import { useApp, useCan } from '../app/context';
import { errorMessage } from '../app/hooks';

/** Verwaltung der Nachschlagewerte (R13). Nur verwaltbare Typen; feste System-/Workflowwerte sind nicht enthalten. */
export function LookupTablesDialog({ open, onClose, initialType }: { open: boolean; onClose: () => void; initialType?: LookupType }) {
  const { api, lookups, refreshLookups } = useApp();
  const can = useCan();
  const [type, setType] = useState<LookupType>(initialType ?? 'contact.category');
  const [label, setLabel] = useState('');
  const [editing, setEditing] = useState<{ id: string; label: string } | null>(null);
  const [error, setError] = useState('');
  const write = can('lookups.write');
  const del = can('lookups.delete');
  const values = lookups.filter((l) => l.type === type).sort((a, b) => a.label.localeCompare(b.label, 'de-CH'));
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setError('');
    try {
      await fn();
      await refreshLookups();
      notify.success(ok);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <Dialog open={open} onClose={onClose} title="Nachschlagetabellen" size="lg" testId="lookup-dialog" footer={<Button onPress={onClose}>Schliessen</Button>}>
      <SelectField
        label="Tabelle"
        value={type}
        required
        onChange={(v) => v && (setType(v), setEditing(null), setError(''))}
        options={(Object.keys(LOOKUP_TYPES) as LookupType[]).map((k) => ({ value: k, label: LOOKUP_TYPES[k] }))}
        data-testid="lookup-type"
      />
      {write ? (
        <form
          className="mt-4 flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (label.trim()) void run(() => api.lookups.create(type, label), `„${label.trim()}“ angelegt`).then(() => setLabel(''));
          }}
        >
          <TextField label="Neuer Wert" value={label} onChange={setLabel} className="flex-1" data-testid="lookup-new" />
          <Button type="submit" variant="primary" isDisabled={!label.trim()}>
            Anlegen
          </Button>
        </form>
      ) : (
        <p className="mt-3 text-sm text-[var(--muted)]">Du kannst Werte ansehen, aber nicht verändern.</p>
      )}
      {error ? (
        <p role="alert" className="mt-2 text-sm text-[var(--danger)]" data-testid="lookup-error">
          {error}
        </p>
      ) : null}
      <ul className="mt-4 divide-y divide-[var(--separator)] rounded-xl border border-[var(--border)]" data-testid="lookup-values">
        {values.map((v) => (
          <li key={v.id} className="flex items-center gap-2 px-3 py-2">
            {editing?.id === v.id ? (
              <>
                <input className="cmx-field h-9 min-h-9 flex-1" value={editing.label} onChange={(e) => setEditing({ ...editing, label: e.target.value })} aria-label="Neue Bezeichnung" autoFocus />
                <IconButton icon={Check} label="Übernehmen" size="sm" onPress={() => void run(() => api.lookups.rename(v.id, editing.label), 'Umbenannt').then(() => setEditing(null))} />
                <IconButton icon={X} label="Abbrechen" size="sm" onPress={() => setEditing(null)} />
              </>
            ) : (
              <>
                <span className="flex-1 text-sm">{v.label}</span>
                {write ? <IconButton icon={Pencil} label={`${v.label} umbenennen`} size="sm" onPress={() => setEditing({ id: v.id, label: v.label })} /> : null}
                {del ? <IconButton icon={Trash2} label={`${v.label} löschen`} size="sm" onPress={() => void run(() => api.lookups.remove(v.id), `„${v.label}“ gelöscht`)} /> : null}
              </>
            )}
          </li>
        ))}
        {values.length === 0 ? <li className="px-3 py-4 text-sm text-[var(--muted)]">Noch keine Werte.</li> : null}
      </ul>
    </Dialog>
  );
}
