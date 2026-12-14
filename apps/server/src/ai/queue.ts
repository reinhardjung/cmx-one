/**
 * Gemeinsame Warteschlange der lokalen KI: installationsweit genau eine Inferenz zugleich (Auswertungen 1.14 und
 * KI-Assistent teilen sich das Modell). Aufträge laufen nacheinander im Hintergrund.
 */
let chain: Promise<void> = Promise.resolve();
let queued = 0;

export const aiQueue = {
  /** Anzahl wartender und laufender Aufträge */
  size: () => queued,
  add(job: () => Promise<void>, onError?: (e: unknown) => void): void {
    queued++;
    chain = chain
      .then(job)
      .catch((e) => onError?.(e))
      .finally(() => {
        queued--;
      });
  },
  /** nur Tests: warten, bis alle Aufträge (auch nachgeschobene) erledigt sind */
  async idle(): Promise<void> {
    for (let i = 0; i < 50; i++) {
      const c = chain;
      await c;
      if (c === chain && queued === 0) return;
    }
  },
};
