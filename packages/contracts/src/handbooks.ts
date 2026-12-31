/** Kachel „Handbücher“ auf dem Dashboard im Bereich System (31.12.2026, Regel 185); der Ordner folgt aus Regel 180 */
import type { Id, IsoDateTime } from './common';
import type { FileArea } from './domain';

export interface Handbook {
  id: Id;
  /** Dateiname ohne Endung */
  title: string;
  /** Adresse zum Lesen in einem neuen Tab */
  url: string;
  /** wann die angemeldete Person das Handbuch zuletzt geöffnet hat; null = noch nie */
  viewedAt: IsoDateTime | null;
}
export interface HandbookOverview {
  /** null = Ordner gelöscht oder noch nicht angelegt */
  folder: { id: Id; area: FileArea } | null;
  /** zuletzt angesehene zuerst, danach die übrigen nach Name */
  items: Handbook[];
}
/** So viele Handbücher zeigt die Kachel ohne Suche */
export const HANDBOOK_TILE_MAX = 6;

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('de-CH');
/** Suche nach Name: jedes Wort muss vorkommen, Umlaute und Gross-/Kleinschreibung sind egal */
export function findHandbooks(items: Handbook[], text: string): Handbook[] {
  const words = plain(text).split(/\s+/).filter(Boolean);
  return words.length ? items.filter((h) => words.every((w) => plain(h.title).includes(w))) : items.slice(0, HANDBOOK_TILE_MAX);
}
