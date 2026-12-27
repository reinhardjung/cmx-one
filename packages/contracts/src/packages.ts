/**
 * Pakete von CMX One (Regel 136, Reiny 27.12.2026): Der Kern ist immer dabei, dazu wählt man Pakete – im Installer oder
 * später unter System → Pakete. Dieselbe Liste steht in install.sh (läuft allein) und deploy/services/pakete.sh;
 * tests/unit/pakete.test.ts vergleicht sie. Mindestwerte gelten je Paket mit Kern (Schätzung, nicht gemessen).
 */
export type PackageKey = 'business' | 'mail' | 'shop' | 'web' | 'team' | 'display' | 'guard';
/** Lokale KI: qwen2.5:7b bzw. qwen2.5:1.5b */
export type AiSize = 'gross' | 'klein';

export interface PackageDef {
  key: PackageKey;
  label: string;
  text: string;
  /** GB Arbeitsspeicher je Grösse der KI */
  ram: Record<AiSize, number>;
  cpu: number;
  /** GB freier Speicherplatz */
  disk: number;
}
const p = (key: PackageKey, label: string, text: string, gross: number, klein: number, cpu: number, disk: number): PackageDef => ({ key, label, text, ram: { gross, klein }, cpu, disk });
export const PACKAGES: PackageDef[] = [
  p('business', 'Business', 'Artikel, Belege, Verträge, Zahlungen', 12, 8, 4, 60),
  p('mail', 'Mail', 'Eigener Mailserver mit Webmail', 16, 12, 4, 100),
  p('shop', 'Shop', 'Online-Shop für deine Kunden', 12, 8, 4, 60),
  p('web', 'Web', 'Websites, Newsletter', 12, 8, 4, 60),
  p('team', 'Team', 'Projekte, Meetings, Fernwartung', 16, 12, 4, 100),
  p('display', 'Display', 'Bildschirme, Kameras', 16, 12, 4, 100),
  p('guard', 'Guard', 'Überwachung, Alarme, Scans', 24, 16, 6, 200),
];
export const PACKAGE_KEYS = PACKAGES.map((x) => x.key);
/** Der Kern allein */
export const CORE_NEED = { ram: { gross: 12, klein: 8 } as Record<AiSize, number>, cpu: 4, disk: 60 };

/** CMX_PACKAGES → gewählte Pakete; null = alles (leer, nicht gesetzt oder alle gewählt) */
export function parsePackages(value: string | null | undefined): PackageKey[] | null {
  const w = (value ?? '').split(/[\s,]+/).filter(Boolean);
  if (!w.length || w.includes('alles')) return null;
  const list = withRequired(PACKAGE_KEYS.filter((k) => w.includes(k)));
  return list.length === PACKAGE_KEYS.length ? null : list;
}
/** Der Shop verkauft Artikel und schreibt Belege: Business gehört dazu */
export const withRequired = (list: PackageKey[]): PackageKey[] => PACKAGE_KEYS.filter((k) => list.includes(k) || (k === 'business' && list.includes('shop')));

/** Gehört etwas zur Installation? `need`: eines dieser Pakete genügt; ohne Angabe Teil des Kerns */
export const inPackages = (need: PackageKey[] | undefined, packages: PackageKey[] | null | undefined): boolean => !need || !packages || need.some((k) => packages.includes(k));

/** Tickets gibt es mit Team oder Guard */
export const TICKET_PACKAGES: PackageKey[] = ['team', 'guard'];

/** Bedarf einer Auswahl: Der höchste Wert gilt; `by` ist das Paket, das am meisten Arbeitsspeicher braucht */
export function packageNeed(list: PackageKey[], ai: AiSize): { ram: number; cpu: number; disk: number; by: string; diskBy: string } {
  const need = { ram: CORE_NEED.ram[ai], cpu: CORE_NEED.cpu, disk: CORE_NEED.disk, by: 'Kern', diskBy: 'Kern' };
  for (const x of PACKAGES) {
    if (!list.includes(x.key)) continue;
    if (x.ram[ai] > need.ram || need.by === 'Kern') (need.ram = x.ram[ai]), (need.by = x.label);
    if (x.disk > need.disk) (need.disk = x.disk), (need.diskBy = x.label);
    need.cpu = Math.max(need.cpu, x.cpu);
  }
  return need;
}
/** Anbieter runden: Ein Server «mit 16 GB» meldet etwas weniger (gleich wie install.sh) */
export const ramFits = (memMb: number, needGb: number) => memMb >= needGb * 1000 - 1000;
