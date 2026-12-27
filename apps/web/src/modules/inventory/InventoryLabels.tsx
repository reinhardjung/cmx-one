import { contactListName, devicePageUrl, inventoryQrUrl, type InventoryItem } from '@cmx/contracts';
import { useContactOptions } from '../shared/fields';
import { StickerDialog, type Sticker } from '../shared/QrStickers';

export { QrSvg } from '../shared/QrSvg';

/** Ein QR-Etikett: Code (INV-00012 / DV-26-0008), Bezeichnung, kleine Zusatzzeile. */
export interface InventoryLabel {
  code: string;
  name: string;
  detail?: string;
  /** Adresse im QR-Code; ohne Angabe die Scan-Seite */
  url?: string;
  /** Gerät mit Artikel (Regel 148): Etikett für den Kunden mit „Anleitung und Hilfe“ und Seriennummer */
  serial?: string;
}

/** Adresse, die im QR-Code steht: öffnet die Scan-Seite dieser Installation mit dem Code. */
export const labelUrl = (code: string) => inventoryQrUrl(window.location.origin, code);
/** Geräte: angemeldet der Scanner, sonst die Kundenseite des zugeordneten Artikels (Regel 148) */
export const itemUrl = (i: Pick<InventoryItem, 'inventoryNumber' | 'pageKey'>) => (i.pageKey ? devicePageUrl(window.location.origin, { inventoryNumber: i.inventoryNumber, pageKey: i.pageKey }) : labelUrl(i.inventoryNumber));

/** Etiketten drucken (Drucken / als PDF sichern): 70 × 32 mm auf A4 oder auf einem Etikettendrucker */
export function LabelSheet({ labels, open, onClose }: { labels: InventoryLabel[]; open: boolean; onClose: () => void }) {
  const own = useContactOptions((c) => c.isOwnCompany)[0]?.contact;
  const owner = own ? contactListName(own) : '';
  const stickers = labels.map((l): Sticker => {
    const base = { key: l.code, url: l.url ?? labelUrl(l.code) };
    return l.serial !== undefined
      ? { ...base, name: l.name, lines: [l.code, l.serial ? `SN ${l.serial}` : '', owner] }
      : { ...base, name: l.code, text: l.name, lines: [l.detail ?? '', owner ? `Eigentum ${owner}` : ''] };
  });
  return (
    <StickerDialog
      open={open}
      onClose={onClose}
      stickers={stickers}
      title={labels.length === 1 ? 'QR-Etikett' : `${labels.length} QR-Etiketten`}
      noun="Etikett"
      formats={['inv70', 'brother62', 'brother100', 'dymo89', 'a4']}
      remember="cmx-sticker-inventory"
      note={<p className="text-sm text-[var(--muted)]">Scannen mit der Handykamera öffnet das Gerät direkt in CMX; im Scanner landet es im Korb.{labels.some((l) => l.serial !== undefined) ? ' Ohne Anmeldung erscheint die Kundenseite des Artikels, wenn sie dort eingeschaltet ist.' : ''}</p>}
      testId="inventory-labels"
      labelTestId="inventory-label"
    />
  );
}
