import { directParts, marginPercent, partAmount, partsSum, partTotal, positionTotal, round2, swissNumber, withPartQuantity, type ReceiptPosition } from '@cmx/contracts';
import { Checkbox, ChevronDown, ChevronRight, NumberField, StatusChip } from '@cmx/core';
import { useState } from 'react';
import { useLookupLabel } from '../../app/context';
import { AMOUNT, PartsHead, PartsTable } from '../shared/PartsTable';

const COLS = 'minmax(0,1fr) 108px 72px 92px 96px 96px';

/** Stückliste einer Belegposition (Regel 147): zugeklappt, Mengen nur für diesen Beleg änderbar, Preise nur intern */
export function PositionParts({ position: p, index, ro, errors, onChange }: { position: ReceiptPosition; index: number; ro: boolean; errors: Record<string, string | undefined>; onChange: (patch: Partial<ReceiptPosition>) => void }) {
  const lookupLabel = useLookupLabel();
  const [opened, setOpened] = useState(false);
  // Unterteile rechnen mit, stehen aber nur auf der Materialliste
  const parts = directParts(p.parts);
  // ein Fehler in den Teilen soll nicht hinter der zugeklappten Liste verschwinden
  const open = opened || Object.keys(errors).some((k) => errors[k] && k.startsWith(`positions.${index}.parts.`));
  const pieces = p.quantity ?? 0;
  const one = partsSum(parts);
  const cost = round2(one.cost * pieces);
  // ohne einen einzigen EK wäre die Marge immer 100 %
  const margin = parts.some((x) => x.cost != null) ? marginPercent(cost, positionTotal(p)) : null;
  const amount = (v: number | null) => (v == null ? '' : swissNumber(round2(v * pieces)));
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div className="mt-3 border-t border-[var(--separator)] pt-3" data-testid="position-parts">
      <button type="button" className="flex items-center gap-2 text-sm font-medium hover:text-[var(--accent)]" aria-expanded={open} onClick={() => setOpened(!open)} data-testid="position-parts-toggle">
        <Chevron size={16} aria-hidden />
        Stückliste · {parts.length} {parts.length === 1 ? 'Teil' : 'Teile'}
        {p.showParts ? null : <StatusChip tone="neutral">nur intern</StatusChip>}
      </button>
      {open ? (
        <div className="mt-3">
          <PartsTable testId="position-parts-table">
            <PartsHead cols={COLS} labels={['Artikel', 'Menge je Stück', 'Einheit', `Total für ${swissNumber(pieces, 0)}`, 'EK', 'VK']} />
            <div className="space-y-2">
              {parts.map((x) => (
                <div key={x.id} className="grid gap-3 items-center text-sm" style={{ gridTemplateColumns: COLS }} data-testid="position-part">
                  <span className="truncate" title={x.title}>
                    {x.title}
                    {x.baseQuantity != null && x.quantity !== x.baseQuantity ? <span className="text-[var(--muted)]"> (Artikel: {swissNumber(x.baseQuantity, 0)})</span> : null}
                  </span>
                  <NumberField aria-label={`Position ${index + 1} ${x.title}: Menge je Stück`} value={x.quantity} onChange={(v) => onChange(withPartQuantity(p, x.id, v))} error={errors[`positions.${index}.parts.${p.parts!.indexOf(x)}.quantity`]} disabled={ro} data-testid="position-part-quantity" />
                  <span className="truncate">{lookupLabel(x.unitId)}</span>
                  <span className={`${AMOUNT} font-semibold`}>{swissNumber(partTotal(p, x), 0)}</span>
                  <span className={AMOUNT}>{amount(partAmount(x, 'cost'))}</span>
                  <span className={AMOUNT}>{amount(partAmount(x, 'salesPrice'))}</span>
                </div>
              ))}
            </div>
            <div className="grid gap-3 mt-3 pt-3 border-t border-[var(--separator)] text-sm font-semibold" style={{ gridTemplateColumns: COLS }} data-testid="position-parts-sum">
              <span>Summe</span>
              <span />
              <span />
              <span className="text-right font-normal text-[var(--muted)] whitespace-nowrap">{margin == null ? '' : `Marge ${margin.toFixed(1)} %`}</span>
              <span className={AMOUNT}>{swissNumber(cost)}</span>
              <span className={AMOUNT}>{amount(one.salesPrice)}</span>
            </div>
          </PartsTable>
          <div className="mt-3">
            <Checkbox label="Teile auf dem Beleg aufführen (ohne Preise)" checked={!!p.showParts} onChange={(showParts) => onChange({ showParts })} isDisabled={ro} data-testid="position-show-parts" />
          </div>
        </div>
      ) : null}
    </div>
  );
}
