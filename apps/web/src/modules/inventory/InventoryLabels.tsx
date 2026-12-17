import { contactListName, inventoryQrUrl, qrMatrix } from '@cmx/contracts';
import { Button, Dialog, Printer } from '@cmx/core';
import { useMemo } from 'react';
import { useContactOptions } from '../shared/fields';

/** Ein QR-Etikett: Code (INV-00012 / DV-26-0008), Bezeichnung, kleine Zusatzzeile. */
export interface InventoryLabel {
  code: string;
  name: string;
  detail?: string;
}

/** QR-Code als SVG (eigener Kodierer aus den QR-Rechnungen, keine Fremdbibliothek). */
export function QrSvg({ text, size = 96, title }: { text: string; size?: number; title?: string }) {
  const { path, n } = useMemo(() => {
    const m = qrMatrix(text);
    const q = 4; // Ruhezone
    let d = '';
    m.forEach((row, y) => row.forEach((dark, x) => (dark ? (d += `M${x + q} ${y + q}h1v1h-1z`) : undefined)));
    return { path: d, n: m.length + q * 2 };
  }, [text]);
  return (
    <svg viewBox={`0 0 ${n} ${n}`} width={size} height={size} role="img" aria-label={title ?? `QR-Code ${text}`} shapeRendering="crispEdges" className="block bg-white">
      <rect width={n} height={n} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}

/** Adresse, die im QR-Code steht: öffnet die Scan-Seite dieser Installation mit dem Code. */
export const labelUrl = (code: string) => inventoryQrUrl(window.location.origin, code);

/**
 * Etikettenbogen zum Drucken (Drucken / als PDF sichern): je Etikett QR-Code, Code, Bezeichnung und Firmenname.
 * Etikett 70 × 32 mm, drei je Zeile – passt auf gängige A4-Etikettenbogen und Etikettendrucker.
 */
export function LabelSheet({ labels, open, onClose }: { labels: InventoryLabel[]; open: boolean; onClose: () => void }) {
  const own = useContactOptions((c) => c.isOwnCompany)[0]?.contact;
  const owner = own ? contactListName(own) : '';
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={labels.length === 1 ? 'QR-Etikett' : `${labels.length} QR-Etiketten`}
      size="lg"
      testId="inventory-labels"
      footer={
        <>
          <Button onPress={onClose}>Schliessen</Button>
          <Button variant="primary" icon={Printer} onPress={() => window.print()} data-testid="inventory-labels-print">
            Drucken / als PDF sichern
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-[var(--muted)]">Scannen mit der Handykamera öffnet das Gerät direkt in CMX; im Scanner landet es im Korb.</p>
      <div className="cmx-print bg-white text-black grid gap-[3mm] [grid-template-columns:repeat(auto-fill,70mm)] p-[4mm] rounded-lg border border-[var(--border)]">
        {labels.map((l) => (
          <div
            key={l.code}
            className="flex items-center gap-[2.5mm] border border-dashed border-slate-300 rounded-[2mm] p-[2mm] h-[32mm] w-[70mm] overflow-hidden [break-inside:avoid]"
            data-testid="inventory-label"
          >
            <div className="w-[26mm] h-[26mm] shrink-0">
              <QrSvg text={labelUrl(l.code)} size={98} />
            </div>
            <div className="min-w-0 leading-tight font-[Arial,sans-serif]">
              <div className="text-[13px] font-bold tracking-wide">{l.code}</div>
              <div className="text-[10px] mt-[1mm] line-clamp-2">{l.name}</div>
              {l.detail ? <div className="text-[8px] text-slate-600 mt-[0.5mm] truncate">{l.detail}</div> : null}
              {owner ? <div className="text-[8px] text-slate-500 mt-[1mm] truncate">Eigentum {owner}</div> : null}
            </div>
          </div>
        ))}
      </div>
    </Dialog>
  );
}
