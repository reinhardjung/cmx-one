import type { AuditEntry, Receipt, ReceiptOnline } from '@cmx/contracts';
import { useFormat } from '@cmx/core';
import { useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { CopyField } from '../shared/CopyField';

/**
 * Entscheid 14.12.2026: nur Aufrufe ausserhalb der App (Versand an den Kunden), keine internen Bearbeitungen; Datum und
 * Uhrzeit auf einer Zeile, daneben nur die Belegnummer (Details als Tooltip). Seit Regel 151 dazu der Link „Rechnung
 * online ansehen“ (auch bei Offerten) und wann ihn jemand geöffnet hat, gespeichert sind davon nur Datum und Uhrzeit.
 */
export function ReceiptViews({ receipt, history, reloadKey }: { receipt: Receipt | null; history: AuditEntry[]; reloadKey: number }) {
  const { api } = useApp();
  const fmt = useFormat();
  const [online, setOnline] = useState<ReceiptOnline | null>(null);
  const id = receipt?.id;
  const quote = receipt?.type === 'quote';
  useEffect(() => {
    if (!id) return;
    let live = true;
    api.deliveries.online(id).then(
      (o) => live && setOnline(o),
      () => live && setOnline(null),
    );
    return () => {
      live = false;
    };
  }, [api, id, receipt?.version, reloadKey]);
  const rows = [
    ...history.filter((h) => h.action === 'export' || h.action === 'access').map((h) => ({ key: h.id, at: h.at, text: receipt?.number ?? '', title: h.summary })),
    ...(online?.views ?? []).map((at, i) => ({ key: `v${i}`, at, text: 'online angesehen', title: `${quote ? 'Offerte' : 'Rechnung'} über den Link angesehen` })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <div className="space-y-3">
      {online ? <CopyField value={online.url} label={`Link zur ${quote ? 'Offerte' : 'Rechnung'} kopieren`} testId="receipt-online-url" /> : null}
      {rows.length === 0 ? (
        <p className="text-sm text-[var(--muted)]">Noch nicht versendet.</p>
      ) : (
        <ul className="space-y-1.5 text-sm" data-testid="receipt-history">
          {rows.slice(0, 30).map((h) => (
            <li key={h.key} className="flex justify-between gap-3" title={h.title}>
              <time className="text-[var(--muted)] tabular-nums whitespace-nowrap">{fmt.dateTime(h.at).replace(',', '')}</time>
              <span className="truncate text-right tabular-nums">{h.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
