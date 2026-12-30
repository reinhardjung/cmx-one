import { IconButton, SelectField, X } from '@cmx/core';
import { RecordLabel } from './RecordLabel';

/** Mehrfachauswahl als Chips mit „hinzufügen“-Auswahl */
export function PeoplePicker({ label, values, options, onChange, disabled, testId, empty = 'Noch niemand.', error, action }: { label: string; empty?: string; error?: string; values: string[]; options: { value: string; label: string }[]; onChange: (v: string[]) => void; disabled?: boolean; testId: string; action?: { label: string; onAction: (query: string) => void } }) {
  const name = (id: string) => options.find((o) => o.value === id)?.label ?? 'Nicht verfügbar';
  return (
    <div data-testid={testId}>
      <p className="text-sm font-medium mb-1.5">
        <RecordLabel kind="contact" id={null}>{label}</RecordLabel>
      </p>
      {values.length ? (
        <ul className="flex flex-wrap gap-1.5 mb-2">
          {values.map((id) => (
            <li key={id} className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-secondary)] pl-2.5 pr-1 py-0.5 text-sm" data-testid={`${testId}-chip`}>
              {name(id)}
              {!disabled ? <IconButton icon={X} size="sm" label={`${name(id)} entfernen`} onPress={() => onChange(values.filter((x) => x !== id))} tooltip={false} /> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-[var(--muted)] mb-2">{empty}</p>
      )}
      {!disabled ? <SelectField aria-label={`${label} hinzufügen`} placeholder="Hinzufügen …" value={null} onChange={(v) => v && onChange([...values, v])} options={options.filter((o) => !values.includes(o.value))} error={error} action={action} data-testid={`${testId}-add`} /> : null}
      {disabled && error ? <p className="mt-1 text-xs text-[var(--danger)]" role="alert">{error}</p> : null}
    </div>
  );
}
