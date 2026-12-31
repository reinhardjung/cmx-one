import { leaveGuard } from '../../app/router';
import { useLiveErrors } from '../../app/live-errors';
import { isApiError, type PendingLookup, type RecordMeta, type ResourceService } from '@cmx/contracts';
import { notify, stopOnInvalidDate, type PendingValue } from '@cmx/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { notifySaveError } from '../../app/save-errors';
import { errorMessage, useUnsavedGuard, type LoadStatus } from '../../app/hooks';

const META_KEYS = ['id', 'version', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'deletedAt', 'archived'] as const;

export function stripMeta<T extends RecordMeta>(r: T): Omit<T, keyof RecordMeta> {
  const c = { ...r } as Record<string, unknown>;
  for (const k of META_KEYS) delete c[k];
  return c as Omit<T, keyof RecordMeta>;
}

/**
 * Gemeinsame Editorlogik: Laden, Entwurf, „ungespeichert“-Schutz, vorgemerkte Nachschlagewerte (R13),
 * Speichern mit optimistischer Sperre, Feld- und Konfliktfehler.
 */
export function useEditor<T extends RecordMeta, I>(
  svc: Pick<ResourceService<T, I>, 'get' | 'save'>,
  id: string | 'new',
  empty: () => I,
  /** Anderer Speicherweg für bestehende Datensätze (z. B. nur interne Notizen mit der Freigabe „Kommentieren“); null = üblich */
  saveOther?: (record: T, draft: I, pendingLookups: PendingLookup[]) => Promise<T> | null,
) {
  const { refreshLookups } = useApp();
  const isNew = id === 'new';
  const [record, setRecord] = useState<T | null>(null);
  const [draft, setDraft] = useState<I>(empty);
  const [initial, setInitial] = useState<string>('');
  const [status, setStatus] = useState<LoadStatus>(isNew ? 'ready' : 'loading');
  const [loadError, setLoadError] = useState('');
  const [pending, setPending] = useState<PendingValue[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveErrors, setFieldErrors] = useState<Record<string, string>>({});
  // Regel 172: Die rote Meldung verschwindet, sobald ihr Feld geändert wird
  const fieldErrors = useLiveErrors(saveErrors, draft);
  const [conflict, setConflict] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    if (isNew) {
      const e = empty();
      setDraft(e);
      setInitial(JSON.stringify(e));
      setRecord(null);
      setStatus('ready');
      return;
    }
    setStatus('loading');
    svc.get(id).then(
      (r) => {
        if (!alive) return;
        const d = stripMeta(r) as unknown as I;
        setRecord(r);
        setDraft(d);
        setInitial(JSON.stringify(d));
        setStatus('ready');
      },
      (e) => {
        if (!alive) return;
        setLoadError(errorMessage(e));
        setStatus(isApiError(e) && e.code === 'forbidden' ? 'forbidden' : 'error');
      },
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, tick]);

  // vor dem ersten Laden gibt es noch keinen Ausgangsstand, also auch nichts Ungespeichertes (sonst fragt „Zurück“ grundlos nach)
  const dirty = useMemo(() => initial !== '' && (JSON.stringify(draft) !== initial || pending.length > 0), [draft, initial, pending]);
  // „Speichern und verlassen“: speichert über saveRef (save ist erst weiter unten definiert)
  const saveRef = useRef<() => Promise<unknown>>(async () => null);
  const running = useRef<Promise<T | null> | null>(null);
  useUnsavedGuard(dirty, () => saveRef.current());

  const update = useCallback((patch: Partial<I> | ((d: I) => I)) => {
    setDraft((d) => (typeof patch === 'function' ? (patch as (d: I) => I)(d) : { ...d, ...patch }));
  }, []);

  const saveNow = useCallback(
    async (override?: I): Promise<T | null> => {
      if (stopOnInvalidDate()) return null;
      setSaving(true);
      setFieldErrors({});
      try {
        const data = override ?? draft;
        const pendingLookups = pending.map((p) => ({ tempId: p.tempId, type: p.type, label: p.label }));
        const saved = await ((record && saveOther?.(record, data, pendingLookups)) || svc.save({ id: record?.id, expectedVersion: record?.version, data, pendingLookups }));
        const d = stripMeta(saved) as unknown as I;
        if (pending.length) await refreshLookups();
        setRecord(saved);
        setDraft(d);
        setInitial(JSON.stringify(d));
        setPending([]);
        setConflict(false);
        leaveGuard.markSaved();
        notify.success('Gespeichert');
        return saved;
      } catch (e) {
        if (isApiError(e)) {
          if (e.code === 'conflict') setConflict(true);
          if (e.fieldErrors.length) setFieldErrors(Object.fromEntries(e.fieldErrors.map((f) => [f.field, f.message])));
        }
        notifySaveError(e);
        return null;
      } finally {
        setSaving(false);
      }
    },
    [svc, record, draft, pending, refreshLookups, saveOther],
  );
  const save = useCallback(
    (override?: I): Promise<T | null> => {
      const job = saveNow(override).finally(() => {
        if (running.current === job) running.current = null;
      });
      running.current = job;
      return job;
    },
    [saveNow],
  );
  // Läuft das Speichern noch, darauf warten: ein zweites Mal gäbe einen doppelten neuen Datensatz oder einen falschen Konflikt
  saveRef.current = () => running.current ?? save();

  /** Nachgeladene Vorgaben für neue Datensätze (z. B. Standardbank): ändern Entwurf und Ausgangsstand, gelten also nicht als ungespeicherte Änderung. */
  const applyDefaults = useCallback(
    (patch: Partial<I>) => {
      if (!isNew) return;
      setDraft((d) => {
        const next = { ...d, ...patch };
        setInitial((init) => (init === JSON.stringify(d) ? JSON.stringify(next) : init));
        return next;
      });
    },
    [isNew],
  );

  const reset = useCallback(() => {
    setDraft(JSON.parse(initial) as I);
    setPending([]);
    setFieldErrors({});
  }, [initial]);

  return {
    isNew,
    record,
    draft,
    update,
    setDraft,
    status,
    loadError,
    reload: () => setTick((t) => t + 1),
    pending,
    setPending,
    save,
    saving,
    dirty,
    fieldErrors,
    conflict,
    reset,
    applyDefaults,
  };
}
