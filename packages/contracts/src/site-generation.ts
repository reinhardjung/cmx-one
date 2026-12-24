/**
 * Website mit Claude generieren (Reiny 23.12.2026), gleich für Astro und WordPress: Beschreibung an der Instanz, Lauf mit
 * Live-Schritten, Ergebnis immer zuerst auf der Temp-Domain (Stage), live erst mit „Auf Live übernehmen“.
 */
import type { FieldError, Id, IsoDateTime } from './common';
import type { HostingStep } from './hosting';
import { lightEmpty } from './light-text';

export const BRIEF_MAX = 10_000;
export const BRIEF_IMAGES_MAX = 10;
export const BRIEF_IMAGE_BYTES = 5 * 1024 * 1024;
export const BRIEF_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const BRIEF_LANGUAGE = 'Deutsch (Schweiz)';

export interface SiteBriefImage {
  id: Id;
  name: string;
  mime: string;
  size: number;
  /** kurze Bildbeschreibung (was ist zu sehen) */
  alt: string;
}
export interface SiteBriefText {
  /** worum es geht, für wen, was die Seite erreichen soll (Pflicht) */
  description: string;
  pages: string;
  style: string;
  language: string;
  contact: string;
}
export interface SiteBrief extends SiteBriefText {
  images: SiteBriefImage[];
  /** 0 = noch nie gespeichert */
  version: number;
}
export interface SiteBriefInput extends SiteBriefText {
  images: { id: Id; alt: string }[];
  expectedVersion: number;
}

export function siteBriefIssues(i: SiteBriefText & { images: { id: Id; alt: string }[] }): FieldError[] {
  const e: FieldError[] = [];
  if (lightEmpty(i.description)) e.push({ field: 'description', message: 'Beschreibung angeben.' });
  if (i.description.length > BRIEF_MAX) e.push({ field: 'description', message: 'Höchstens 10 000 Zeichen.' });
  for (const f of ['pages', 'style', 'contact'] as const) if (i[f].length > 2000) e.push({ field: f, message: 'Höchstens 2000 Zeichen.' });
  if (!i.language.trim() || i.language.length > 100) e.push({ field: 'language', message: 'Sprache angeben.' });
  if (i.images.length > BRIEF_IMAGES_MAX) e.push({ field: 'images', message: `Höchstens ${BRIEF_IMAGES_MAX} Bilder.` });
  if (i.images.some((x) => x.alt.length > 300)) e.push({ field: 'images', message: 'Bildbeschreibung mit höchstens 300 Zeichen.' });
  return e;
}

export type SiteGenerationState = 'running' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted';
export const SITE_GENERATION_STATE_TEXT: Record<SiteGenerationState, string> = {
  running: 'Läuft',
  succeeded: 'Fertig',
  failed: 'Fehlgeschlagen',
  cancelled: 'Abgebrochen',
  interrupted: 'Unterbrochen',
};
export interface SiteGeneration {
  id: Id;
  state: SiteGenerationState;
  /** Nummer der gespeicherten Fassung; null = es wurde nichts gespeichert */
  versionNo: number | null;
  model: string;
  /** tatsächlich verwendetes Modell (weicht nur ab, wenn Claude ausgewichen ist) */
  servedModel: string;
  changeRequest: string;
  costUsd: number;
  commit: string | null;
  summary: string;
  /** offene Platzhalter „[Bitte ergänzen: …]“ */
  placeholders: string[];
  error: string | null;
  actorName: string;
  startedAt: IsoDateTime;
  finishedAt: IsoDateTime | null;
  steps: HostingStep[];
}

/** erster fehlender Punkt neben dem Knopf; where: passende Stelle zum Anklicken */
export interface SiteGenerationBlocker {
  text: string;
  where: 'server' | 'hosting' | 'settings' | 'repo' | 'brief' | null;
}
export interface SiteGenerationInfo {
  kind: 'astro' | 'wordpress';
  blocker: SiteGenerationBlocker | null;
  model: string;
  runLimitUsd: number;
  monthLimitUsd: number;
  monthUsedUsd: number;
  stageDomain: string | null;
  /** neueste zuerst, höchstens 20 */
  runs: SiteGeneration[];
}
/** Angaben für den Bestätigungsdialog */
export interface SiteGenerationPreview {
  /** Commits im Repo seit der letzten generierten Fassung, die nicht von CMX stammen */
  manualCommits: number;
}
export const CHANGE_REQUEST_MAX = 4000;
export interface SiteGenerationStart {
  /** „Was soll anders werden?“ */
  changeRequest: string;
  /** nur WordPress: auch Seiten ersetzen, die in WP-Admin geändert wurden */
  overwritePages?: boolean;
}
