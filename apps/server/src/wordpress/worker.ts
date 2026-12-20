/**
 * Zeitplan der WordPress-Wartung (20.12.2026): alle 5 Minuten fällige Zustände (alle 6 h je Instanz), Malware-Prüfung
 * (täglich) und Monatsberichte (am 1. für den Vormonat). Dazu der Stand der Website-Sicherungen je Hosting-Server
 * (stündlich, alle Instanzarten).
 */
import type { ServerConfig } from '../config';
import type { Db } from '../db/pool';
import { wordpressTick } from './care';
import { reportTick } from './report';
import { siteBackupTick } from '../site-backups/watch';

export function startWordPressWorker(db: Db, config: ServerConfig, log: (m: string) => void): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const loop = async () => {
    for (const [name, run] of [
      ['Zustand', () => wordpressTick(db, config, log)],
      ['Bericht', () => reportTick(db, config, new Date(), log)],
      ['Sicherungen', () => siteBackupTick(db, config, log)],
    ] as const) {
      if (stopped) break;
      await run().catch((e) => log(`[wp] ${name}: ${(e as Error).message}`));
    }
    if (!stopped) timer = setTimeout(() => void loop(), 5 * 60_000);
  };
  // erst nach dem Start (Migrationen, Termix-Abgleich) beginnen
  timer = setTimeout(() => void loop(), 60_000);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
