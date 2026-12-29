import { ActionMenu, Archive, ConfirmDialog, Copy, IconButton, notify, Trash2 } from '@cmx/core';
import { useState, type ReactNode } from 'react';
import { errorMessage } from '../../app/hooks';

/** Datensatz, auf den sich die Standard-Aktionen beziehen (gespeichert) */
type Rec = { id: string; version?: number; archived?: boolean };

/**
 * Aktionsleiste im Editor-Kopf (Regel 69, 17.12.2026) – für alle Module gleich wie bei Kontakten:
 * zuerst die Modul-Aktionen (`actions`), dann Duplizieren, ggf. `afterDuplicate` (z. B. Zusammenführen),
 * Archivieren/Aus Archiv holen, In Papierkorb und ganz rechts Download/Export (`exports`).
 * Danach folgen im `EditorHeader` Abbrechen und Speichern. Nur Symbole, kein Text.
 */
export function EditorActions({
  record,
  noun,
  readOnly,
  canDelete,
  dirty,
  actions,
  afterDuplicate,
  exports,
  onDuplicate,
  duplicateAs,
  onArchive,
  onRemove,
  onRemoveFailed,
  onDuplicated,
  onDone,
  archiveHint,
  permanent,
  testIdPrefix,
}: {
  /** gespeicherter Datensatz; ohne (neu) sind die Standard-Aktionen gesperrt */
  record: Rec | null | undefined;
  /** Bezeichnung für Tooltips und Rückfragen, z. B. „Server“ */
  noun: string;
  readOnly: boolean;
  canDelete: boolean;
  dirty: boolean;
  actions?: ReactNode;
  afterDuplicate?: ReactNode;
  exports?: ReactNode;
  /** fehlt → kein Duplizieren-Symbol */
  onDuplicate?: (id: string) => Promise<{ id: string }>;
  /** weitere Arten zu duplizieren (Belege, Regel 165): Das Symbol öffnet dann ein Menü, zuoberst «Duplizieren» */
  duplicateAs?: { label: string; run: (id: string) => Promise<{ id: string }> }[];
  /** fehlt → kein Archiv-Symbol */
  onArchive?: (id: string, archived: boolean) => Promise<unknown>;
  onRemove: (id: string, version?: number) => Promise<unknown>;
  /** eigene Reaktion auf eine Ablehnung (z. B. zur Fundstelle führen); liefert die Fehler zurück, die wie üblich gemeldet werden */
  onRemoveFailed?: (errors: unknown[]) => unknown[];
  /** Duplikat öffnen */
  onDuplicated: (id: string) => void;
  /** nach Archivieren und Papierkorb (zurück zur Liste) */
  onDone: () => void;
  archiveHint?: string;
  /** endgültig entfernen statt Papierkorb (z. B. Bildschirm abmelden): Symbol-Text, Rückfrage, Meldung */
  permanent?: { label: string; question: string; message: string; done: string };
  testIdPrefix?: string;
}) {
  const [askArchive, setAskArchive] = useState(false);
  const [askRemove, setAskRemove] = useState(false);
  const archived = !!record?.archived;
  const tid = (k: string) => (testIdPrefix ? `${testIdPrefix}-${k}` : `editor-${k}`);
  const run = async (fn: () => Promise<unknown>, ok: string, fail: string, onFailed?: (errors: unknown[]) => unknown[]) => {
    try {
      await fn();
      notify.success(ok);
      return true;
    } catch (e) {
      if (!onFailed || onFailed([e]).length) notify.error(fail, errorMessage(e));
      return false;
    }
  };
  const canDuplicate = !!record && !readOnly && !dirty;
  const duplicate = async (fn: (id: string) => Promise<{ id: string }>) => {
    try {
      const c = await fn(record!.id);
      notify.success('Duplikat angelegt');
      onDuplicated(c.id);
    } catch (e) {
      notify.error('Nicht dupliziert', errorMessage(e));
    }
  };
  return (
    <>
      {actions}
      {onDuplicate && duplicateAs?.length && canDuplicate ? (
        <ActionMenu
          label="Duplizieren"
          align="start"
          trigger={
            <span title="Duplizieren" className="grid size-full place-items-center">
              <Copy size={18} aria-hidden />
            </span>
          }
          triggerClassName="inline-flex size-10 md:size-9 items-center justify-center rounded-full hover:bg-[var(--default)] aria-expanded:bg-[var(--default)] cursor-pointer"
          testId={tid('duplicate')}
          actions={[{ label: 'Duplizieren', run: onDuplicate }, ...duplicateAs].map((x) => ({ key: x.label, label: x.label, icon: Copy, onAction: () => void duplicate(x.run) }))}
        />
      ) : onDuplicate ? (
        <IconButton icon={Copy} label="Duplizieren" isDisabled={!canDuplicate} onPress={() => void duplicate(onDuplicate)} data-testid={tid('duplicate')} />
      ) : null}
      {afterDuplicate}
      {onArchive ? (
        <IconButton icon={Archive} label={archived ? 'Aus Archiv holen' : 'Archivieren'} isDisabled={!record || readOnly || dirty} onPress={() => setAskArchive(true)} data-testid={tid('archive')} />
      ) : null}
      {canDelete ? (
        <IconButton
          icon={Trash2}
          label={permanent ? permanent.label : `${noun} in den Papierkorb`}
          isDisabled={!record || dirty}
          onPress={async () => {
            if (permanent) return setAskRemove(true);
            if (await run(() => onRemove(record!.id, record!.version), 'In den Papierkorb verschoben', 'Nicht verschoben', onRemoveFailed)) onDone();
          }}
          data-testid={tid('trash')}
        />
      ) : null}
      {exports}
      {permanent ? (
        <ConfirmDialog
          open={askRemove}
          title={permanent.question}
          message={permanent.message}
          onClose={() => setAskRemove(false)}
          onConfirm={async () => {
            setAskRemove(false);
            if (await run(() => onRemove(record!.id, record!.version), permanent.done, 'Nicht ausgeführt')) onDone();
          }}
        />
      ) : null}
      {onArchive ? (
        <ConfirmDialog
          open={askArchive}
          title={archived ? 'Aus Archiv holen?' : `${noun} archivieren?`}
          message={archiveHint ?? 'Archivierte Einträge erscheinen nicht mehr in der Standardliste (Spaltenfilter „Bestand“).'}
          onClose={() => setAskArchive(false)}
          onConfirm={async () => {
            setAskArchive(false);
            if (await run(() => onArchive(record!.id, !archived), archived ? 'Aus Archiv geholt' : 'Archiviert', 'Nicht geändert')) onDone();
          }}
        />
      ) : null}
    </>
  );
}
