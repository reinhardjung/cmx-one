import type { Id } from '../common';
import type { LookupType, LookupValue } from '../domain';
import type { SlaLevelTimes, SlaTime } from '../sla';

/**
 * Auswahlwerte in der Listen-ZIP (`lookups.csv`): Jede Installation vergibt eigene IDs für Kategorien, Einheiten,
 * Service-Levels usw. Damit eine Datei auch auf einem anderen CMX One passt, stehen die verwendeten Werte mit Namen dabei;
 * der Import ordnet sie über den Namen zu und legt nur fehlende an.
 */
export interface PortableLookup {
  id: Id;
  type: LookupType;
  label: string;
  category: string | null;
  description: string;
  parentId: Id | null;
  /** Nur Service-Levels: Reaktions- und Lösungszeiten */
  slaTimes: SlaTime[] | null;
}

/** Alle Auswahlwerte, auf die `data` verweist (samt Kategorie einer Unterkategorie). */
export function usedLookups(data: unknown, all: readonly PortableLookup[]): PortableLookup[] {
  const by = new Map(all.map((l) => [l.id, l]));
  const out = new Set<PortableLookup>();
  const add = (id: string | null) => {
    const l = id ? by.get(id) : undefined;
    if (!l || out.has(l)) return;
    add(l.parentId); // übergeordnete Kategorie zuerst
    out.add(l);
  };
  const walk = (v: unknown) => {
    if (typeof v === 'string') add(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(data);
  return [...out];
}

export function toPortableLookups(values: readonly LookupValue[], times: readonly SlaLevelTimes[]): PortableLookup[] {
  const by = new Map(times.map((t) => [t.levelId, t.times]));
  return values.map((l) => ({ id: l.id, type: l.type, label: l.label, category: l.category ?? null, description: l.description ?? '', parentId: l.parentId ?? null, slaTimes: by.get(l.id) ?? null }));
}
