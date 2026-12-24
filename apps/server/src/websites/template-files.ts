/**
 * CI-Dateien der Website-Vorlagen. Bestehende Repos haben ältere Fassungen; CMX aktualisiert sie vor der Generierung,
 * aber nur, wenn die Datei unverändert aus einer früheren Vorlage stammt (SHA-256).
 */
import { createHash } from 'node:crypto';
import astroCi from '../../../../deploy/services/git/astro-starter/.forgejo/workflows/deploy.yml?raw';
import wordpressCi from '../../../../deploy/services/git/wordpress-starter/.forgejo/workflows/deploy.yml?raw';
import type { SiteKind } from './site-rules';

export const CI_PATH = '.forgejo/workflows/deploy.yml';
export const CI_CURRENT: Record<SiteKind, string> = { astro: astroCi, wordpress: wordpressCi };
/** frühere Fassungen der Vorlage; bei jeder Änderung der Datei die alte Prüfsumme hier ergänzen */
export const CI_OLD: Record<SiteKind, string[]> = {
  astro: [
    '8b9e94673eb19d74ad47e27579650879aac6c03494919be25320adcee5054feb',
    '81e3d91569af7afa5b9b3963a3c567284bd0b4daefdacfc66b02380ca17fc929',
    '33bb7c0de37bd18cb698b8a468bc9cadb79dd79de52dc96a4eb3f5f451ce0394',
  ],
  wordpress: [],
};
export function ciState(kind: SiteKind, content: string | null): 'current' | 'outdated' | 'custom' {
  if (content === CI_CURRENT[kind]) return 'current';
  return content !== null && CI_OLD[kind].includes(createHash('sha256').update(content).digest('hex')) ? 'outdated' : 'custom';
}
