import { contactListName, dueInvoices, openInvoices, receiptTotals, type Contact, type Receipt } from '@cmx/contracts';
import { OverviewStrip, StripColumn } from '../shared/ModuleOverview';
import { ContactLink } from '../shared/fields';
import { Button, Clock, ConfirmDialog, formatMoney, notify, Receipt as ReceiptIcon, todayIso, useFormat, Wallet, type LucideIcon } from '@cmx/core';
import { useEffect, useState, type ReactNode } from 'react';
import { useApp, useCan } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { href, navigate } from '../../app/router';
import { tileHere } from '../../app/tile-filters';
import { listAll } from '../projects/boards';

const TYPE_LABEL: Record<Receipt['type'], string> = {
  quote: 'Offerte',
  order_confirmation: 'Auftragsbestätigung',
  delivery_note: 'Lieferschein',
  invoice: 'Rechnung',
  credit_note: 'Gutschrift',
  receipt: 'Quittung',
};

/**
 * Altversion Belegübersicht: „Zuletzt bearbeitete Belege“ (sechs, ohne Archiv, nach letzter Änderung) und
 * „Offene Rechnungen“ (offen, teilweise bezahlt oder überfällig mit Restbetrag, ohne Storno; älteste Fälligkeit zuerst).
 */
export function receiptOverview(receipts: Receipt[]) {
  const live = receipts.filter((r) => !r.archived && !r.deletedAt);
  return {
    recent: [...live].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6),
    // offen = Zahlungsstatus nicht bezahlt, auch wenn noch nicht fällig; fällig = Fälligkeit heute oder früher (15.12.2026)
    unpaid: openInvoices(live).sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || a.number.localeCompare(b.number)).slice(0, 6),
    due: dueInvoices(live, todayIso()).sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || a.number.localeCompare(b.number)).slice(0, 6),
  };
}

/** Rechnung als bezahlt erfassen: Restbetrag als Zahlung von heute, Zahlungsstatus „Bezahlt“ (wie im Beleg). */
export function markPaidInput(r: Receipt) {
  const { id: _i, version: _v, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, ...data } = r;
  const open = receiptTotals(r).open;
  return { open, data: { ...data, partialPayments: [...r.partialPayments, { id: crypto.randomUUID(), date: todayIso(), amount: open, note: 'Als bezahlt erfasst' }], paymentStatus: 'paid' as const, paidOn: todayIso() } };
}

export const RECEIPT_DASHBOARD_TILES = [{ key: 'recent', label: 'Zuletzt bearbeitete Belege' }, { key: 'unpaid', label: 'Offene Rechnungen' }, { key: 'due', label: 'Fällige Rechnungen' }];
export function ReceiptDashboard({ reloadKey, reload, show = () => true, hide }: { reloadKey: unknown; reload: () => void; show?: (key: string) => boolean; hide?: (key: string) => void }) {
  const { api } = useApp();
  const can = useCan();
  const fmt = useFormat();
  const [data, setData] = useState<{ receipts: Receipt[]; contacts: Contact[] } | null>(null);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<Receipt | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setError('');
    Promise.all([listAll(api.receipts, {}), listAll(api.contacts, {})]).then(
      ([receipts, contacts]) => alive && setData({ receipts, contacts }),
      (e) => alive && setError(errorMessage(e)),
    );
    return () => {
      alive = false;
    };
  }, [api, reloadKey, tick]);
  const ov = data ? receiptOverview(data.receipts) : null;
  const cname = (id: string | null) => {
    const c = id ? data?.contacts.find((x) => x.id === id) : null;
    return c ? contactListName(c) : '';
  };
  const state = (loading: string, empty: string, n: number) =>
    error ? <Empty>Derzeit nicht verfügbar: {error}</Empty> : !ov ? <Empty>{loading}</Empty> : !n ? <Empty>{empty}</Empty> : null;
  const open = (r: Receipt) => navigate(href(`receipts/${r.id}`, 'business'));

  return (
    <OverviewStrip label="Beleg-Dashboard" testId="receipt-dashboard">
      {show('recent') ? (
      <Tile tileKey="recent" onHide={hide ? () => hide('recent') : undefined} title="Zuletzt bearbeitete Belege" icon={Clock} onOpen={tileHere('recent')} testId="dash-recent-receipts">
        {state('Belege werden geladen …', 'Noch keine Belege vorhanden.', ov?.recent.length ?? 0) ?? (
          <ul className="divide-y divide-[var(--separator)]">
            {ov!.recent.map((r) => (
              <li key={r.id} className="py-1.5 flex items-center gap-2 text-sm">
                <button type="button" data-entry="" className="font-medium truncate text-left hover:underline min-w-0" onClick={() => open(r)}>
                  {r.subject || r.number || 'Beleg'}
                </button>
                <span className="text-xs text-[var(--muted)] truncate">
                  {r.number || TYPE_LABEL[r.type]}
                  {cname(r.contactId) ? (
                    <>
                      {' · '}
                      <ContactLink id={r.contactId}>{cname(r.contactId)}</ContactLink>
                    </>
                  ) : null}
                </span>
                <span className="ml-auto tabular-nums shrink-0">{formatMoney(receiptTotals(r).gross, r.currency)}</span>
              </li>
            ))}
          </ul>
        )}
      </Tile>
      ) : null}
      {show('unpaid') ? (
      <Tile tileKey="unpaid" onHide={hide ? () => hide('unpaid') : undefined} title="Offene Rechnungen" icon={Wallet} hint="Auch noch nicht fällige · älteste Fälligkeit zuerst" onOpen={tileHere('open')} testId="dash-unpaid-receipts">
        {state('Rechnungen werden geladen …', 'Keine offenen Rechnungen.', ov?.unpaid.length ?? 0) ?? (
          <ul className="divide-y divide-[var(--separator)]">
            {ov!.unpaid.map((r) => (
              <li key={r.id} className="py-1.5 flex items-center gap-2 text-sm" data-testid="unpaid-receipt">
                <ReceiptIcon size={14} className="text-[var(--muted)] shrink-0" aria-hidden />
                <button type="button" data-entry="" className="font-medium truncate text-left hover:underline shrink-0 max-w-[45%]" onClick={() => open(r)}>
                  {r.number || r.subject}
                </button>
                <span className={`text-xs truncate ${r.paymentStatus === 'overdue' ? 'text-[var(--danger)]' : 'text-[var(--muted)]'}`}>
                  {cname(r.contactId) ? <ContactLink id={r.contactId}>{cname(r.contactId)}</ContactLink> : null}
                  {cname(r.contactId) && r.dueDate ? ' · ' : ''}
                  {r.dueDate ? `fällig ${fmt.date(r.dueDate)}` : ''}
                </span>
                <span className="ml-auto tabular-nums shrink-0">{formatMoney(receiptTotals(r).open, r.currency)}</span>
                {can('receipts.write') ? (
                  <Button size="sm" variant="ghost" onPress={() => setConfirm(r)} data-testid="dash-mark-paid">
                    Bezahlt
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Tile>
      ) : null}
      {show('due') ? (
      <Tile tileKey="due" onHide={hide ? () => hide('due') : undefined} title="Fällige Rechnungen" icon={Wallet} hint="Fälligkeit heute oder früher" onOpen={tileHere('payable')} testId="dash-due-receipts">
        {state('Rechnungen werden geladen …', 'Keine fälligen Rechnungen.', ov?.due.length ?? 0) ?? (
          <ul className="divide-y divide-[var(--separator)]">
            {ov!.due.map((r) => (
              <li key={r.id} className="py-1.5 flex items-center gap-2 text-sm" data-testid="due-receipt">
                <ReceiptIcon size={14} className="text-[var(--muted)] shrink-0" aria-hidden />
                <button type="button" data-entry="" className="font-medium truncate text-left hover:underline shrink-0 max-w-[45%]" onClick={() => open(r)}>
                  {r.number || r.subject}
                </button>
                <span className={`text-xs truncate ${r.paymentStatus === 'overdue' ? 'text-[var(--danger)]' : 'text-[var(--muted)]'}`}>
                  {cname(r.contactId) ? <ContactLink id={r.contactId}>{cname(r.contactId)}</ContactLink> : null}
                  {cname(r.contactId) && r.dueDate ? ' · ' : ''}
                  {r.dueDate ? `fällig ${fmt.date(r.dueDate)}` : ''}
                </span>
                <span className="ml-auto tabular-nums shrink-0">{formatMoney(receiptTotals(r).open, r.currency)}</span>
                {can('receipts.write') ? (
                  <Button size="sm" variant="ghost" onPress={() => setConfirm(r)} data-testid="dash-mark-paid">
                    Bezahlt
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Tile>
      ) : null}
      <ConfirmDialog
        open={!!confirm}
        title="Als bezahlt erfassen?"
        message={confirm ? `${confirm.number || confirm.subject}: Restbetrag ${formatMoney(receiptTotals(confirm).open, confirm.currency)} als Zahlung von heute buchen und die Rechnung als bezahlt markieren?` : ''}
        confirmLabel="Als bezahlt erfassen"
        onClose={() => setConfirm(null)}
        onConfirm={async () => {
          const r = confirm!;
          setConfirm(null);
          try {
            const fresh = await api.receipts.get(r.id);
            const { open: amount, data: input } = markPaidInput(fresh);
            await api.receipts.save({ id: fresh.id, expectedVersion: fresh.version, data: input });
            notify.success('Als bezahlt erfasst', `${formatMoney(amount, fresh.currency)} gebucht.`);
            setTick((t) => t + 1);
            reload();
          } catch (e) {
            notify.error('Nicht erfasst', errorMessage(e));
          }
        }}
      />
    </OverviewStrip>
  );
}

function Tile({ title, icon, hint, testId, onOpen, onHide, tileKey, children }: { title: string; icon?: LucideIcon; hint?: string; testId: string; onOpen?: () => void; onHide?: () => void; tileKey?: string; children: ReactNode }) {
  return (
    <StripColumn title={title} icon={icon} hint={hint} testId={testId} onOpen={onOpen} onHide={onHide} tileKey={tileKey}>
      {children}
    </StripColumn>
  );
}
const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-[var(--muted)] py-2">{children}</p>;
