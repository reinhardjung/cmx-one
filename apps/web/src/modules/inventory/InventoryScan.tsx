import { isLightHtml, joinLight, lightEmpty, inventoryCodeFromScan, type HandoverKind, type InventoryDevice, type InventoryHandoverInput, type InventoryItem, type InventoryPartStatus } from '@cmx/contracts';
import {
  ArrowLeftRight,
  Button,
  Camera,
  Dialog,
  HandCoins,
  Layers,
  notify,
  PageHeader,
  QrCode,
  ScanLine,
  SectionCard,
  SelectField,
  StatusChip,
  TextField,
  todayIso,
  Trash2,
  Undo2,
  X,
} from '@cmx/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp, useCan, useLookupLabel } from '../../app/context';
import { errorMessage } from '../../app/hooks';
import { href, navigate, useRoute } from '../../app/router';
import { listAll } from '../projects/boards';
import { handoverHref, itemLabel, SCAN_BASKET_KEY, PART_STATUS, PART_STATUS_OPTIONS, setLabel, useHolder } from './inventoryCommon';
import { LabelSheet, type InventoryLabel } from './InventoryLabels';
import { newNoteEntry } from '../shared/NotesCard';
import { LightTextField } from '../shared/RichTextField';

/**
 * Scanner (17.12.2026): QR-Etiketten mit der Handykamera, einem USB-/Bluetooth-Scanner oder von Hand erfassen.
 * Alles Gescannte sammelt sich im Korb (bleibt im Browser erhalten, auch wenn der QR-Code CMX mit der normalen
 * Kamera-App jedes Mal neu öffnet). Danach alle zusammen ausgeben, verkaufen, zurücknehmen oder einen Status setzen.
 */
const BASKET_KEY = SCAN_BASKET_KEY;
const readBasket = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(BASKET_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};
const writeBasket = (codes: string[]) => {
  try {
    localStorage.setItem(BASKET_KEY, JSON.stringify(codes));
  } catch {
    /* privater Modus: Korb nur im Speicher */
  }
};

type Hit = { kind: 'item'; code: string; item: InventoryItem } | { kind: 'set'; code: string; set: InventoryDevice; items: InventoryItem[] } | { kind: 'unknown'; code: string };

interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}

export function InventoryScanPage() {
  const { api } = useApp();
  const can = useCan();
  const route = useRoute();
  const lookupLabel = useLookupLabel();
  const holder = useHolder();
  const ro = !can('inventory.write');
  const [codes, setCodes] = useState<string[]>(readBasket);
  const [items, setItems] = useState<InventoryItem[] | null>(null);
  const [sets, setSets] = useState<InventoryDevice[]>([]);
  const [k, setK] = useState(0);
  const [input, setInput] = useState('');
  // Übergabe aus dem Korb: eigene Seite (Regel 33), danach zurück zum Scanner mit leerem Korb
  const setHandover = ({ kind }: { kind: HandoverKind }) => navigate(handoverHref(preset(kind), { back: 'inventory-scan', fromScan: true }));
  const [statusOpen, setStatusOpen] = useState(false);
  const [labels, setLabels] = useState<InventoryLabel[] | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    listAll(api.inventory, {}).then(setItems, (e) => (notify.error('Geräte konnten nicht geladen werden', errorMessage(e)), setItems([])));
    listAll(api.devices, {}).then(setSets, () => undefined);
  }, [api, k]);
  useEffect(() => writeBasket(codes), [codes]);

  // Korb auch ausserhalb des Renderns lesbar (Meldung „schon im Korb“ nur einmal, nicht im Zustands-Updater)
  const codesRef = useRef(codes);
  codesRef.current = codes;
  const add = useCallback((raw: string) => {
    const code = inventoryCodeFromScan(raw);
    if (!code) return;
    if (codesRef.current.some((x) => x.toLowerCase() === code.toLowerCase())) return void notify.info(`${code} ist schon im Korb`);
    codesRef.current = [...codesRef.current, code];
    setCodes(codesRef.current);
  }, []);

  // QR-Code mit der Kamera-App gescannt: #/inventory-scan?code=INV-00012 → in den Korb, Adresse aufräumen
  const routeCode = route.params.get('code');
  useEffect(() => {
    if (!routeCode) return;
    add(routeCode);
    navigate(href('inventory-scan', 'inventory'), { replace: true });
  }, [routeCode, add]);

  const hits: Hit[] = useMemo(
    () =>
      codes.map((code) => {
        const lc = code.toLowerCase();
        const set = sets.find((s) => s.setNumber.toLowerCase() === lc);
        if (set) return { kind: 'set', code, set, items: (items ?? []).filter((i) => i.deviceId === set.id) };
        const item = (items ?? []).find((i) => i.inventoryNumber.toLowerCase() === lc) ?? (items ?? []).find((i) => i.serialNumber && i.serialNumber.toLowerCase() === lc);
        return item ? { kind: 'item', code, item } : { kind: 'unknown', code };
      }),
    [codes, items, sets],
  );
  const basketItems = useMemo(() => {
    const m = new Map<string, InventoryItem>();
    for (const h of hits) {
      if (h.kind === 'item') m.set(h.item.id, h.item);
      if (h.kind === 'set') h.items.forEach((i) => m.set(i.id, i));
    }
    return [...m.values()];
  }, [hits]);
  const onlySet =
    hits.filter((h) => h.kind === 'set').length === 1 && hits.every((h) => h.kind !== 'item' || h.item.deviceId === (hits.find((x) => x.kind === 'set') as { set: InventoryDevice }).set.id);
  const theSet = hits.find((h): h is Extract<Hit, { kind: 'set' }> => h.kind === 'set');
  const out = basketItems.length > 0 && basketItems.every((i) => i.partStatus === 'lent' || i.partStatus === 'sold');
  const commonContact = new Set(basketItems.map((i) => i.contactId)).size === 1 ? (basketItems[0]?.contactId ?? null) : null;
  const preset = (kind: HandoverKind): Partial<InventoryHandoverInput> => ({
    kind,
    itemIds: basketItems.map((i) => i.id),
    deviceId: onlySet && theSet ? theSet.set.id : null,
    contactId: kind === 'return' ? commonContact : null,
    userId: null,
    actualDate: todayIso(),
  });
  const done = () => {
    setCodes([]);
    setK((x) => x + 1);
  };
  const labelsOfBasket = () => hits.flatMap((h): InventoryLabel[] => (h.kind === 'item' ? [itemLabel(h.item, lookupLabel)] : h.kind === 'set' ? [setLabel(h.set)] : []));

  return (
    <div data-testid="page-inventory-scan">
      <PageHeader title="Scanner" subtitle="QR-Etiketten scannen, sammeln und alle zusammen ausgeben, verkaufen oder zurücknehmen." icon={ScanLine} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px] items-start">
        <div className="space-y-4 min-w-0">
          <SectionCard title="Erfassen" icon={ScanLine}>
            <form
              className="flex gap-2 items-end"
              onSubmit={(e) => {
                e.preventDefault();
                if (input.trim()) add(input);
                setInput('');
                inputRef.current?.focus();
              }}
            >
              <div className="min-w-0 flex-1">
                <TextField
                  label="Code, Inventarnummer oder Seriennummer"
                  value={input}
                  onChange={setInput}
                  placeholder="Mit dem Scanner hier hinein scannen oder tippen und Enter"
                  autoFocus
                  ref={inputRef}
                  data-testid="scan-input"
                />
              </div>
              <Button type="submit" variant="primary" data-testid="scan-add">
                Hinzufügen
              </Button>
            </form>
            <CameraScanner onCode={add} />
          </SectionCard>

          <div data-testid="scan-basket">
            <SectionCard
              title={`Korb · ${basketItems.length} ${basketItems.length === 1 ? 'Gerät' : 'Geräte'}`}
              icon={Layers}
              actions={
                codes.length ? (
                  <Button size="sm" variant="ghost" icon={Trash2} onPress={() => setCodes([])} data-testid="scan-clear">
                    Leeren
                  </Button>
                ) : null
              }
            >
              {!codes.length ? (
                <p className="text-sm text-[var(--muted)] py-2">Noch nichts gescannt.</p>
              ) : !items ? (
                <p className="text-sm text-[var(--muted)] py-2">Wird geladen …</p>
              ) : (
                <ul className="-mx-1">
                  {hits.map((h, n) => (
                    <li key={h.code} className={`flex items-center gap-3 px-1 py-1.5 text-sm ${n < hits.length - 1 ? 'border-b border-[var(--separator)]' : ''}`} data-testid="scan-row">
                      {h.kind === 'item' ? (
                        <>
                          <a className="flex-1 min-w-0 hover:text-[var(--accent)]" href={href(`inventory/${h.item.id}`, 'inventory')}>
                            <div className="font-semibold truncate">{h.item.name}</div>
                            <div className="text-xs text-[var(--muted)] truncate">
                              {[h.item.inventoryNumber, h.item.serialNumber && `SN ${h.item.serialNumber}`, holder(h.item)].filter(Boolean).join(' · ')}
                            </div>
                          </a>
                          <StatusChip tone={PART_STATUS[h.item.partStatus].tone}>{PART_STATUS[h.item.partStatus].label}</StatusChip>
                        </>
                      ) : h.kind === 'set' ? (
                        <>
                          <a className="flex-1 min-w-0 hover:text-[var(--accent)]" href={href(`inventory-sets/${h.set.id}`, 'inventory')}>
                            <div className="font-semibold truncate">{h.set.name}</div>
                            <div className="text-xs text-[var(--muted)] truncate">
                              {h.set.setNumber} · Set mit {h.items.length} {h.items.length === 1 ? 'Gerät' : 'Geräten'}
                            </div>
                          </a>
                          <StatusChip tone="accent">Set</StatusChip>
                        </>
                      ) : (
                        <div className="flex-1 min-w-0">
                          <div className="font-semibold truncate">{h.code}</div>
                          <div className="text-xs text-[var(--danger)]">Unbekannter Code – kein Gerät und kein Set gefunden.</div>
                        </div>
                      )}
                      <button
                        type="button"
                        className="rounded-md p-1 hover:bg-[var(--hover)]"
                        aria-label={`${h.code} aus dem Korb entfernen`}
                        onClick={() => setCodes((c) => c.filter((x) => x !== h.code))}
                      >
                        <X size={14} aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
          </div>
        </div>

        <SectionCard title="Mit dem Korb" icon={ArrowLeftRight}>
          <div className="space-y-2" data-testid="scan-actions">
            <Button className="w-full justify-start" icon={ArrowLeftRight} isDisabled={ro || !basketItems.length} onPress={() => setHandover({ kind: 'issue' })} data-testid="scan-issue">
              Ausgeben (verleihen)
            </Button>
            <Button className="w-full justify-start" icon={HandCoins} isDisabled={ro || !basketItems.length} onPress={() => setHandover({ kind: 'sale' })} data-testid="scan-sale">
              Verkaufen
            </Button>
            <Button
              className="w-full justify-start"
              icon={Undo2}
              isDisabled={ro || !basketItems.length}
              variant={out ? 'primary' : undefined}
              onPress={() => setHandover({ kind: 'return' })}
              data-testid="scan-return"
            >
              Zurücknehmen
            </Button>
            <Button className="w-full justify-start" icon={ScanLine} isDisabled={ro || !basketItems.length} onPress={() => setStatusOpen(true)} data-testid="scan-status">
              Status setzen …
            </Button>
            <Button className="w-full justify-start" icon={QrCode} isDisabled={!hits.some((h) => h.kind !== 'unknown')} onPress={() => setLabels(labelsOfBasket())} data-testid="scan-labels">
              Etiketten drucken
            </Button>
            <p className="text-xs text-[var(--muted)] pt-2">Sets bringen alle ihre Geräte mit. Nach dem Speichern wird der Korb geleert.</p>
          </div>
        </SectionCard>
      </div>

      <StatusDialog open={statusOpen} items={basketItems} onClose={() => setStatusOpen(false)} onDone={() => (setStatusOpen(false), done())} />
      <LabelSheet open={!!labels} labels={labels ?? []} onClose={() => setLabels(null)} />
    </div>
  );
}

/** Status für alle Geräte im Korb setzen (z. B. defekt, Daten gelöscht, entsorgt); optional mit Notiz. */
function StatusDialog({ open, items, onClose, onDone }: { open: boolean; items: InventoryItem[]; onClose: () => void; onDone: () => void }) {
  const { api } = useApp();
  const [status, setStatus] = useState<InventoryPartStatus>('defective');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setNote('');
  }, [open]);
  const clears = status === 'stock' || status === 'lost' || status === 'stolen' || status === 'disposed' || status === 'wiped';
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Status für ${items.length} ${items.length === 1 ? 'Gerät' : 'Geräte'} setzen`}
      testId="scan-status-dialog"
      footer={
        <>
          <Button onPress={onClose}>Abbrechen</Button>
          <Button
            variant="primary"
            isDisabled={busy}
            data-testid="scan-status-save"
            onPress={async () => {
              setBusy(true);
              let ok = 0;
              const failed: string[] = [];
              for (const it of items) {
                try {
                  const cur = await api.inventory.get(it.id);
                  const { id, version, inventoryNumber: _n, ...rest } = cur;
                  const head = `Status: ${PART_STATUS[status].label}`;
                  // formatierte Notiz beginnt auf eigener Zeile, reiner Text wie bisher dahinter
                  const stamp = lightEmpty(note) ? head : isLightHtml(note) ? joinLight([head, note]) : `${head} – ${note.trim()}`;
                  await api.inventory.save({
                    id,
                    expectedVersion: version,
                    data: { ...rest, partStatus: status, ...(clears ? { contactId: null, assignedToUserId: null } : {}), notes: [{ ...newNoteEntry(), text: stamp }, ...(rest.notes ?? [])] } as never,
                  });
                  ok++;
                } catch (e) {
                  failed.push(`${it.inventoryNumber}: ${errorMessage(e)}`);
                }
              }
              setBusy(false);
              if (failed.length) notify.error(`${failed.length} nicht geändert`, failed.join('\n'));
              if (ok) notify.success(`${ok} ${ok === 1 ? 'Gerät' : 'Geräte'}: ${PART_STATUS[status].label}`);
              if (!failed.length) onDone();
            }}
          >
            Setzen
          </Button>
        </>
      }
    >
      <SelectField label="Neuer Status" value={status} onChange={(v) => v && setStatus(v)} allowEmpty={false} options={PART_STATUS_OPTIONS} data-testid="scan-status-select" />
      <LightTextField label="Notiz (wird beim Gerät mit Datum festgehalten)" className="mt-3" rows={2} value={note} onChange={setNote} placeholder="z. B. Festplatte sicher gelöscht mit …" />
      {clears ? <p className="mt-2 text-xs text-[var(--muted)]">Kunde und Mitarbeiter werden bei diesem Status geleert.</p> : null}
    </Dialog>
  );
}

/**
 * Kamera im Browser: nutzt die eingebaute Barcode-Erkennung (Chrome, Edge, Android). Wo es sie nicht gibt (Safari auf
 * iPhone/Mac), einfach die normale Kamera-App nehmen: der QR-Code öffnet diese Seite und legt das Gerät in den Korb.
 */
function CameraScanner({ onCode }: { onCode: (code: string) => void }) {
  const supported = typeof window !== 'undefined' && 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;
  const [on, setOn] = useState(false);
  const [err, setErr] = useState('');
  const video = useRef<HTMLVideoElement | null>(null);
  const last = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  useEffect(() => {
    if (!on) return;
    let stream: MediaStream | null = null;
    let timer = 0;
    let alive = true;
    const Det = (window as unknown as { BarcodeDetector: new (o: { formats: string[] }) => BarcodeDetectorLike }).BarcodeDetector;
    const det = new Det({ formats: ['qr_code', 'code_128', 'code_39', 'ean_13', 'data_matrix'] });
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then(async (s) => {
        if (!alive) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        if (video.current) {
          video.current.srcObject = s;
          await video.current.play().catch(() => undefined);
        }
        const tick = async () => {
          if (!alive || !video.current) return;
          try {
            const found = await det.detect(video.current);
            const raw = found[0]?.rawValue;
            const now = Date.now();
            if (raw && (raw !== last.current.code || now - last.current.at > 2500)) {
              last.current = { code: raw, at: now };
              onCode(raw);
              navigator.vibrate?.(60);
            }
          } catch {
            /* einzelnes Bild nicht lesbar */
          }
          timer = window.setTimeout(tick, 250);
        };
        void tick();
      })
      .catch((e) => (setErr(e instanceof Error && e.name === 'NotAllowedError' ? 'Zugriff auf die Kamera wurde nicht erlaubt.' : 'Kamera nicht verfügbar.'), setOn(false)));
    return () => {
      alive = false;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [on, onCode]);
  if (!supported)
    return (
      <p className="mt-3 text-xs text-[var(--muted)]" data-testid="scan-camera-hint">
        Mit dem Handy: QR-Code einfach mit der Kamera-App scannen – CMX öffnet sich und legt das Gerät hier in den Korb. USB- und Bluetooth-Scanner tippen direkt ins Feld.
      </p>
    );
  return (
    <div className="mt-3">
      <Button size="sm" icon={Camera} onPress={() => (setErr(''), setOn((x) => !x))} data-testid="scan-camera">
        {on ? 'Kamera aus' : 'Mit Kamera scannen'}
      </Button>
      {err ? <p className="mt-2 text-xs text-[var(--danger)]">{err}</p> : null}
      {on ? <video ref={video} className="mt-3 w-full max-w-md rounded-lg bg-black aspect-video object-cover" muted playsInline aria-label="Kamerabild" /> : null}
    </div>
  );
}
