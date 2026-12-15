import type { ListQuery, ListResult, RecordMeta, ResourceService } from '@cmx/contracts';

/**
 * Bereits geladene, kleine persönliche Bestände (Tresor, Videokonferenzen) als Listendienst für die gemeinsame
 * Listenseite: Filter (UND/ODER), Suche, Sortierung und Seiten im Browser.
 */
export function localListService<T extends RecordMeta>(o: {
  rows: () => T[];
  /** Text eines Filter-/Sortierschlüssels */
  text: (r: T, key: string) => string;
  /** durchsuchter Text */
  search: (r: T) => string;
  /** Sortierwert (Zahlen werden numerisch verglichen) */
  sortValue?: (r: T, key: string) => string | number;
  remove: (id: string, version?: number) => Promise<void>;
  /** optional: Archivieren / Duplizieren (z. B. Meetings, 15.12.2026); sonst „nicht verfügbar“ */
  setArchived?: (id: string, archived: boolean) => Promise<T>;
  duplicate?: (id: string) => Promise<T>;
  what?: string;
}): ResourceService<T, never> {
  const unsupported = () => Promise.reject(new Error(`Für ${o.what ?? 'diese Einträge'} nicht verfügbar.`));
  const norm = (v: string) => v.toLocaleLowerCase('de-CH');
  return {
    async list(q: ListQuery): Promise<ListResult<T>> {
      const match = (r: T, k: string, v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? o.text(r, k).startsWith(v) : norm(o.text(r, k)).includes(norm(v)));
      const filters = Object.entries(q.filters ?? {}).filter(([, v]) => v);
      const or = new Set(q.orFilters ?? []);
      const and = filters.filter(([k]) => !or.has(k));
      const any = filters.filter(([k]) => or.has(k));
      // Bestand wie bei den Serverlisten: Standard aktiv, sonst nur archivierte bzw. alle
      const stock = (r: T) => {
        const archived = !!(r as { archived?: boolean }).archived;
        return q.archivedOnly ? archived : q.includeArchived ? true : !archived;
      };
      let items = o.rows().filter((r) => stock(r) && and.every(([k, v]) => match(r, k, v)) && (!any.length || any.some(([k, v]) => match(r, k, v))) && (!q.search || norm(o.search(r)).includes(norm(q.search))));
      if (q.sort) {
        const { field, direction } = q.sort;
        const val = (r: T) => (o.sortValue ? o.sortValue(r, field) : o.text(r, field));
        items = [...items].sort((a, b) => {
          const x = val(a);
          const y = val(b);
          const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'de-CH', { numeric: true });
          return direction === 'desc' ? -c : c;
        });
      }
      const start = (q.page - 1) * q.pageSize;
      return { items: items.slice(start, start + q.pageSize), total: items.length, page: q.page, pageSize: q.pageSize };
    },
    async get(id) {
      const r = o.rows().find((x) => x.id === id);
      if (!r) throw new Error('Eintrag nicht gefunden.');
      return r;
    },
    save: unsupported,
    remove: o.remove,
    restore: unsupported,
    setArchived: o.setArchived ?? unsupported,
    duplicate: o.duplicate ?? unsupported,
  };
}
