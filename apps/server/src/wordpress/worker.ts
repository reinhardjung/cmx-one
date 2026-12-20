/**
 * Zeitplan der WordPress-Wartung (20.12.2026): alle 5 Minuten fällige Zustände (alle 6 h je Instanz), Malware-Prüfung
 * (täglich), Domain-Ablauf (täglich, WordPress und Astro) und Monatsberichte (am 1. für den Vormonat).
 */
import type { ServerConfig } from '../config';
import type { Db } from '../db/pool';
import { wordpressTick } from './care';
import { expiryTick } from './domain-expiry';
import { reportTick } from './report';

export function startWordPressWorker(db: Db, config: ServerConfig, log: (m: string) => void): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const loop = async () => {
    for (const [name, run] of [
      ['Zustand', () => wordpressTick(db, config, log)],
      ['Domain-Ablauf', () => expiryTick(db, config)],
      ['Bericht', () => reportTick(db, config, new Date(), log)],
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
