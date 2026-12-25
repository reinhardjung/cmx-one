import { filingYear, type Receipt, type ReceiptInput } from '@cmx/contracts';
import { AlertTriangle, FolderOpen, Info, SectionCard, SelectField } from '@cmx/core';

/** Regel 133: Was beim Übernehmen aus dem Postfach aufgefallen ist, solange der Beleg ein Entwurf ist */
export function IntakeHints({ receipt }: { receipt: Receipt | null | undefined }) {
  const hints = receipt?.status === 'draft' ? (receipt.intake?.hints ?? []) : [];
  if (!hints.length) return null;
  return (
    <ul className="space-y-1.5 mb-4 text-sm" data-testid="intake-hints">
      {hints.map((h, i) => {
        const Icon = h.tone === 'warn' ? AlertTriangle : Info;
        return (
          <li key={i} className="flex gap-2" role={h.tone === 'warn' ? 'alert' : undefined}>
            <Icon size={16} className={`mt-0.5 shrink-0 ${h.tone === 'warn' ? 'text-[var(--warning)]' : 'text-[var(--muted)]'}`} aria-hidden />
            <span className="min-w-0 break-words">{h.text}</span>
          </li>
        );
      })}
    </ul>
  );
}

const AUTO = 'auto';
/** Ordner der PDFs in den Dateien und das Jahr, zu dem der Beleg gehört */
export function ReceiptFiling({ draft, path, onChange, disabled, error }: { draft: ReceiptInput; path: string; onChange: (year: number | null) => void; disabled?: boolean; error?: string }) {
  const auto = filingYear({ ...draft, filingYear: null });
  const years = [...new Set([auto - 1, auto, auto + 1, ...(draft.filingYear ? [draft.filingYear] : [])])].sort();
  return (
    <SectionCard title="Ablage" icon={FolderOpen}>
      <p className="text-sm mb-3 break-words" data-testid="filing-path">
        {path}
      </p>
      <SelectField
        label="Gehört zum Jahr"
        value={draft.filingYear ? String(draft.filingYear) : AUTO}
        onChange={(v) => onChange(v && v !== AUTO ? Number(v) : null)}
        options={[{ value: AUTO, label: `Automatisch (${auto})` }, ...years.map((y) => ({ value: String(y), label: String(y) }))]}
        allowEmpty={false}
        isDisabled={disabled}
        error={error}
        data-testid="field-filing-year"
      />
    </SectionCard>
  );
}
