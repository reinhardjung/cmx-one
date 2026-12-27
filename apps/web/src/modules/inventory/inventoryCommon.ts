import { INVENTORY_PART_STATUSES, type HandoverKind, type InventoryDevice, type InventoryHandoverInput, type InventoryItem, type InventoryPartStatus } from '@cmx/contracts';
import { todayIso, type Tone } from '@cmx/core';
import { useCallback, useState } from 'react';
import { useUserName } from '../../app/context';
import { href, useRoute } from '../../app/router';
import { useContactOptions } from '../shared/fields';
import { itemUrl, type InventoryLabel } from './InventoryLabels';

export const PART_STATUS: Record<InventoryPartStatus, { label: string; tone: Tone }> = {
  stock: { label: 'Lager', tone: 'neutral' },
  lent: { label: 'Verliehen', tone: 'accent' },
  sold: { label: 'Verkauft', tone: 'success' },
  repair: { label: 'In Reparatur', tone: 'warning' },
  defective: { label: 'Defekt', tone: 'warning' },
  lost: { label: 'Verloren', tone: 'danger' },
  stolen: { label: 'Gestohlen', tone: 'danger' },
  wiped: { label: 'Daten gelöscht', tone: 'neutral' },
  disposed: { label: 'Entsorgt', tone: 'neutral' },
};
export const PART_STATUS_OPTIONS = INVENTORY_PART_STATUSES.map((value) => ({ value, ...PART_STATUS[value] }));
export const KIND_TONE: Record<HandoverKind, Tone> = { issue: 'accent', sale: 'success', return: 'neutral' };

export const useMod = () => useRoute().params.get('module') ?? 'inventory';
export type RegisterNew = (fn: (() => void) | null) => void;
export function useRegisterNew() {
  const [addFn, setAddFn] = useState<(() => void) | null>(null);
  const registerNew = useCallback((fn: (() => void) | null) => setAddFn(() => fn), []);
  return { addFn, registerNew };
}

/** Etiketten für Geräte und Sets */
export const itemLabel = (i: InventoryItem, lookupLabel?: (id: string | null) => string): InventoryLabel => ({
  code: i.inventoryNumber,
  name: i.name,
  url: itemUrl(i),
  ...(i.articleId ? { serial: i.serialNumber } : {}),
  detail: [lookupLabel?.(i.manufacturerId), i.model, i.serialNumber ? `SN ${i.serialNumber}` : ''].filter(Boolean).join(' · '),
});
export const setLabel = (d: InventoryDevice): InventoryLabel => ({ code: d.setNumber, name: d.name, detail: `Set · ${d.componentIds.length} Geräte` });

/** Wer hat das Gerät: Kunde und/oder Mitarbeiter */
export function useHolder() {
  const contacts = useContactOptions();
  const userName = useUserName();
  return useCallback(
    (i: Pick<InventoryItem, 'contactId' | 'assignedToUserId'>) =>
      [i.contactId ? (contacts.find((c) => c.value === i.contactId)?.label ?? '') : '', i.assignedToUserId ? userName(i.assignedToUserId) : ''].filter(Boolean).join(' · '),
    [contacts, userName],
  );
}

/** G21: Garantiehinweis – abgelaufen bzw. läuft in den nächsten 60 Tagen ab. */
export function warrantyState(until: string | null, today = todayIso()): 'expired' | 'soon' | null {
  if (!until) return null;
  if (until < today) return 'expired';
  const soon = new Date(`${today}T00:00:00Z`);
  soon.setUTCDate(soon.getUTCDate() + 60);
  return until <= soon.toISOString().slice(0, 10) ? 'soon' : null;
}

/** Korb des Scanners im Browser (geleert, sobald eine Übergabe aus dem Korb gespeichert ist) */
export const SCAN_BASKET_KEY = 'cmx-inventory-scan';

/**
 * Neue Übergabe mit Vorgaben öffnen (aus Scanner oder Geräte-Editor). `back` ist die Seite, zu der Zurück,
 * Abbrechen und das Schliessen des Protokolls führen; `fromScan` leert nach dem Speichern den Korb.
 */
export function handoverHref(preset: Partial<InventoryHandoverInput>, opts: { back?: string; fromScan?: boolean } = {}): string {
  const q: Record<string, string> = {};
  if (preset.kind) q.kind = preset.kind;
  if (preset.itemIds?.length) q.items = preset.itemIds.join(',');
  if (preset.deviceId) q.set = preset.deviceId;
  if (preset.contactId) q.contact = preset.contactId;
  if (opts.back) q.back = opts.back;
  if (opts.fromScan) q.scan = '1';
  return href('inventory-handovers/new', 'inventory', q);
}
