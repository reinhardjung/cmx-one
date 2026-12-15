import { ActionMenu, ChevronDown, notify } from '@cmx/core';
import type { ReactNode } from 'react';
import { errorMessage } from '../../app/hooks';

/**
 * Wert direkt in der Liste ändern (Entscheid 15.12.2026): Klick auf den Status-, Prioritäts- oder Bestandswert öffnet
 * die Auswahl; der Zeilenklick (Editor öffnen) wird dabei nicht ausgelöst. Ohne Schreibrecht nur die Anzeige.
 */
export function InlineChoice({ display, label, options, current, onPick, write = true, testId }: { display: ReactNode; label: string; options: { value: string; label: string }[]; current: string; onPick: (value: string) => Promise<unknown>; write?: boolean; testId?: string }) {
  if (!write) return <>{display}</>;
  const run = async (v: string) => {
    try {
      await onPick(v);
      notify.success('Geändert', `${label}: ${options.find((o) => o.value === v)?.label ?? v}`);
    } catch (e) {
      notify.error('Nicht geändert', errorMessage(e));
    }
  };
  return (
    <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} className="inline-flex">
      <ActionMenu
        label={label}
        trigger={
          <span className="inline-flex items-center gap-1">
            {display}
            <ChevronDown size={14} className="text-[var(--muted)]" aria-hidden />
          </span>
        }
        triggerClassName="inline-flex items-center rounded-lg px-1 py-0.5 -mx-1 hover:bg-[var(--default)] cursor-pointer"
        testId={testId}
        actions={options.map((o) => ({ key: o.value, label: o.label, isDisabled: o.value === current, onAction: () => void run(o.value) }))}
      />
    </span>
  );
}
