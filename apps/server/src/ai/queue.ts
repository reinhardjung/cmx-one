/**
 * Gemeinsame Warteschlange der lokalen KI: installationsweit genau eine Inferenz zugleich (Auswertungen 1.14 und
 * KI-Assistent teilen sich das Modell). Aufträge laufen nacheinander im Hintergrund.
 * Menschen gehen vor (Regel 117): Aufträge des KI-Mitarbeiters (`addBackground`) laufen nur, wenn sonst niemand wartet, und
 * werden abgebrochen, sobald jemand die KI braucht. Der Mitarbeiter holt sie danach selbst nach.
 */
interface Job {
  run: (signal: AbortSignal) => Promise<void>;
  onError?: (e: unknown) => void;
}
const human: Job[] = [];
const background: Job[] = [];
let current: { background: boolean; abort: AbortController; done: Promise<void> } | null = null;

function pump(): void {
  if (current) return;
  const isBackground = !human.length;
  const job = human.shift() ?? background.shift();
  if (!job) return;
  const abort = new AbortController();
  const me = { background: isBackground, abort, done: Promise.resolve() };
  current = me;
  me.done = Promise.resolve()
    .then(() => job.run(abort.signal))
    .catch((e) => job.onError?.(e))
    .catch(() => undefined)
    .then(() => {
      current = null;
      pump();
    });
}

export const aiQueue = {
  /** Anzahl wartender und laufender Aufträge von Menschen */
  size: () => human.length + (current && !current.background ? 1 : 0),
  /** alle Aufträge, auch die des KI-Mitarbeiters */
  total: () => human.length + background.length + (current ? 1 : 0),
  add(job: () => Promise<void>, onError?: (e: unknown) => void): void {
    human.push({ run: job, onError });
    if (current?.background) current.abort.abort();
    pump();
  },
  addBackground(job: (signal: AbortSignal) => Promise<void>, onError?: (e: unknown) => void): void {
    background.push({ run: job, onError });
    pump();
  },
  /** nur Tests: warten, bis alle Aufträge (auch nachgeschobene) erledigt sind */
  async idle(): Promise<void> {
    for (let i = 0; i < 200 && current; i++) await current.done;
  },
};
