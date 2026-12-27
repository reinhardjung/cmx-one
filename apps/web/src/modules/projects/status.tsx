import { GRANT_RANK, type GrantLevel, type StatusLookupType, type Priority, type ProjectStatus, type RecordMeta, type TaskStatus, type TicketStatus } from '@cmx/contracts';
import { StatusChip, SwitchField, type Tone } from '@cmx/core';
import { useApp } from '../../app/context';
import { stripMeta } from '../shared/useEditor';
import { InlineChoice } from '../shared/InlineChoice';

/** Freigabe je Eintrag als Zahl; ohne Angabe (neuer Eintrag) voller Zugriff */
export const rankOf = (l: GrantLevel | undefined) => (l ? GRANT_RANK[l] : 4);

export const PROJECT_STATUS: Record<ProjectStatus, { label: string; tone: Tone }> = {
  planned: { label: 'Geplant', tone: 'neutral' },
  in_progress: { label: 'In Arbeit', tone: 'accent' },
  on_hold: { label: 'Pausiert', tone: 'warning' },
  done: { label: 'Abgeschlossen', tone: 'success' },
};
export const TASK_STATUS: Record<TaskStatus, { label: string; tone: Tone }> = {
  open: { label: 'Offen', tone: 'accent' },
  in_progress: { label: 'In Arbeit', tone: 'warning' },
  done: { label: 'Abgeschlossen', tone: 'success' },
};
export const PRIORITY: Record<Priority, string> = { low: 'Niedrig', normal: 'Normal', high: 'Hoch', urgent: 'Dringend' };
export const TICKET_STATUS: Record<TicketStatus, { label: string; tone: Tone }> = {
  open: { label: 'Offen', tone: 'accent' },
  in_progress: { label: 'In Bearbeitung', tone: 'warning' },
  waiting: { label: 'Wartet', tone: 'neutral' },
  closed: { label: 'Abgeschlossen', tone: 'success' },
};

/* ======================================================================= Konfigurierbare Status (Altversion) */
export const STATUS_CATEGORY_TONE: Record<StatusLookupType, Record<string, { label: string; tone: Tone }>> = { 'project.status': PROJECT_STATUS, 'project.taskStatus': TASK_STATUS, 'project.ticketStatus': TICKET_STATUS };
type WorkflowStatus = { id: string; label: string; category: string; active: boolean; sortOrder: number };
/**
 * Status aus der Nachschlagetabelle: Bezeichnung/Reihenfolge konfigurierbar, Farbe aus der Grundbedeutung.
 * Ohne konfigurierte Werte (z. B. älterer lokaler Stand) gelten die Grundbedeutungen.
 */
export function useWorkflow(type: StatusLookupType) {
  const { lookups } = useApp();
  const tones = STATUS_CATEGORY_TONE[type];
  const real: WorkflowStatus[] = lookups
    .filter((l) => l.type === type && l.category)
    .map((l) => ({ id: l.id, label: l.label, category: l.category!, active: l.active, sortOrder: l.sortOrder }))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'de-CH'));
  const configured = real.length > 0;
  const all: WorkflowStatus[] = configured ? real : Object.entries(tones).map(([k, v], i) => ({ id: k, label: v.label, category: k, active: true, sortOrder: i }));
  const active = all.filter((x) => x.active);
  const find = (r: { status: string; statusId?: string | null }) => all.find((x) => x.id === r.statusId) ?? all.find((x) => x.category === r.status);
  return {
    configured,
    active,
    of: (r: { status: string; statusId?: string | null }) => {
      const x = find(r);
      return { id: x?.id ?? r.status, label: x?.label ?? tones[r.status]?.label ?? r.status, tone: tones[r.status]?.tone ?? ('neutral' as Tone) };
    },
    options: (current?: string | null) => [...active, ...all.filter((x) => !x.active && x.id === current)].map((x) => ({ value: x.id, label: x.active ? x.label : `${x.label} (inaktiv)` })),
    /** Auswahl → Felder für den Datensatz (Grundbedeutung folgt) */
    pick: (id: string | null | undefined) => {
      const x = all.find((y) => y.id === id) ?? all.find((y) => y.category === id);
      return x ? { status: x.category, statusId: configured ? x.id : null } : null;
    },
    // erster Status je Grundbedeutung behält den Testschlüssel der Grundbedeutung (stabile Tests/Links)
    columns: active.map((x) => ({ key: x.id, label: x.label, tone: tones[x.category]?.tone ?? ('neutral' as Tone), testKey: all.find((y) => y.category === x.category)?.id === x.id ? x.category : x.id })),
    filter: (id: string): Record<string, string> => (configured ? { statusId: id } : { status: all.find((x) => x.id === id)?.label ?? id }),
  };
}
export function TicketStatusText({ t }: { t: { status: string; statusId?: string | null } }) {
  return <>{useWorkflow('project.ticketStatus').of(t).label}</>;
}
export function StatusBadge({ type, r }: { type: StatusLookupType; r: { status: string; statusId?: string | null } }) {
  const s = useWorkflow(type).of(r);
  return <StatusChip tone={s.tone}>{s.label}</StatusChip>;
}

/** Status und Priorität direkt in der Liste ändern (Projekte, Aufgaben, Tickets – 15.12.2026) */
type InlineSvc = { save(c: { id: string; expectedVersion: number; data: never }): Promise<unknown> };
export function InlineStatus<T extends RecordMeta & { status: string; statusId?: string | null; progress?: number; title?: string; name?: string; subject?: string }>({ type, r, svc, write, onSaved }: { type: StatusLookupType; r: T; svc: InlineSvc; write: boolean; onSaved: () => void }) {
  const wf = useWorkflow(type);
  const cur = wf.of(r);
  return (
    <InlineChoice
      display={<StatusChip tone={cur.tone}>{cur.label}</StatusChip>}
      label={`Status von „${r.title ?? r.name ?? r.subject ?? ''}“`}
      current={cur.id}
      options={wf.options(cur.id)}
      write={write}
      testId="status-menu"
      onPick={async (id) => {
        const next = wf.pick(id)!;
        const data = stripMeta(r) as unknown as Record<string, unknown>;
        await svc.save({ id: r.id, expectedVersion: r.version, data: { ...data, ...next, ...(r.progress !== undefined ? { progress: next.status === 'done' ? 100 : r.progress } : {}) } as never });
        onSaved();
      }}
    />
  );
}
export function InlinePriority<T extends RecordMeta & { priority?: Priority; title?: string; name?: string; subject?: string }>({ r, svc, write, onSaved }: { r: T; svc: InlineSvc; write: boolean; onSaved: () => void }) {
  const p = r.priority ?? 'normal';
  return (
    <InlineChoice
      display={<StatusChip tone={PRIORITY_TONE[p]}>{PRIORITY[p]}</StatusChip>}
      label={`Priorität von „${r.title ?? r.name ?? r.subject ?? ''}“`}
      current={p}
      options={(Object.keys(PRIORITY) as Priority[]).map((x) => ({ value: x, label: PRIORITY[x] }))}
      write={write}
      testId="priority-menu"
      onPick={async (v) => {
        const data = stripMeta(r) as unknown as Record<string, unknown>;
        await svc.save({ id: r.id, expectedVersion: r.version, data: { ...data, priority: v } as never });
        onSaved();
      }}
    />
  );
}

/* ======================================================================= Gemeinsam: „Nur meine“ */

/** „Nur meine“ als Schalter in der Werkzeugleiste (Designentscheid 30.11.2026, ersetzt die Filterzeile). */
export function OnlyMine({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <span data-testid="filter-only-mine">
      <SwitchField label="Nur meine" checked={value} onChange={onChange} />
    </span>
  );
}

export const saveStatus = async <T extends RecordMeta & { status: string; progress: number }>(svc: { save(c: { id: string; expectedVersion: number; data: never }): Promise<unknown> }, r: T, next: { status: string; statusId: string | null }) => {
  const data = stripMeta(r) as unknown as Record<string, unknown>;
  await svc.save({ id: r.id, expectedVersion: r.version, data: { ...data, ...next, progress: next.status === 'done' ? 100 : r.progress } as never });
};

/* ======================================================================= Projekte */

export function Initials({ name }: { name: string }) {
  const ini = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
  return (
    <span className="size-6 rounded-full bg-[var(--cmx-icon-tile)] text-[var(--accent)] text-[11px] font-semibold grid place-items-center" title={name} aria-label={name}>
      {ini || '–'}
    </span>
  );
}

export const PRIORITY_TONE: Record<Priority, Tone> = { low: 'success', normal: 'neutral', high: 'warning', urgent: 'danger' };
