import type { PartGroup, ReceiptInput } from '../domain';
import { materialRows } from '../parts';
import { swissNumber } from '../rules';
import { buildReceiptPdf, type ReceiptPdfContext } from './receipt-build';
import type { ReceiptPdfData, ReceiptPdfRow } from './receipt-pdf';

const GROUPS: [PartGroup, string][] = [
  ['material', 'Material'],
  ['work', 'Arbeitszeit'],
  ['service', 'Dienstleistungen'],
];

/** Materialliste zu einem Beleg (Regel 147): im Layout des Belegs, ohne Preise und Zahlteil, nur zum Ausdrucken. */
export function buildMaterialListPdf(r: ReceiptInput, ctx: ReceiptPdfContext): { data: ReceiptPdfData; missingIssuer: boolean; fileName: string } {
  const { data, missingIssuer } = buildReceiptPdf(r, ctx);
  const all = materialRows(r.positions, (id) => ctx.articles.find((a) => a.id === id));
  const row = (x: Partial<ReceiptPdfRow> & Pick<ReceiptPdfRow, 'kind' | 'label'>): ReceiptPdfRow => ({ pos: null, sku: '', details: [], quantity: '', unit: '', unitPrice: '', discount: '', total: '', ...x });
  let pos = 0;
  const rows = GROUPS.flatMap(([group, label]) => {
    const items = all.filter((x) => x.group === group);
    return items.length ? [row({ kind: 'section', label }), ...items.map((x) => row({ kind: 'item', pos: ++pos, sku: x.number, label: x.title, quantity: swissNumber(x.quantity, 0), unit: ctx.lookupLabel(x.unitId) }))] : [];
  });
  return {
    missingIssuer,
    fileName: `Materialliste-${r.number || 'Entwurf'}.pdf`.replace(/\s+/g, '-'),
    data: {
      ...data,
      title: `Materialliste${r.number ? ` zu ${r.number}` : ''}`,
      meta: data.meta.slice(0, r.receiptDate ? 1 : 0),
      introText: '',
      prices: false,
      rows,
      totals: null,
      payments: null,
      bankLines: null,
      notes: { mwst: '', paymentTerms: '', footer: '', terms: '' },
      payment: null,
      onlinePayment: null,
    },
  };
}
