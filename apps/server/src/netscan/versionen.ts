/**
 * NetScan: installierte Versionen mit der amtlichen Liste bekannter Lücken vergleichen (Reiny 27.12.2026, Regel 124).
 * Quelle ist die NVD-Schnittstelle (services.nvd.nist.gov). Dorthin gehen nur Hersteller und Produkt, nie Version,
 * Adressen oder Kundendaten: CMX holt alle Einträge eines Produkts und vergleicht die Version selbst.
 */
import type { Geraet } from './doku';

export interface Luecke {
  id: string;
  /** CVSS 0–10 */
  wert: number;
  /** laut CISA bereits für Angriffe benutzt */
  ausgenutzt: boolean;
}
export interface VersionsTreffer {
  ip: string;
  produkt: string;
  version: string;
  /** schwerste zuerst, nur ab Schweregrad hoch oder bereits ausgenutzt */
  luecken: Luecke[];
}
export interface Versionsvergleich {
  /** verglichene Versionen */
  geprueft: number;
  /** Versionen, zu denen keine Antwort kam */
  offen: number;
  treffer: VersionsTreffer[];
}

const NVD = 'https://services.nvd.nist.gov/rest/json/cves/2.0';
const PRODUKTE: { muster: RegExp; name: string; cpe: string[] }[] = [
  { muster: /^samba smbd/i, name: 'Samba', cpe: ['a:samba:samba'] },
  { muster: /^dropbear sshd/i, name: 'Dropbear SSH', cpe: ['a:dropbear_ssh_project:dropbear_ssh'] },
  { muster: /^openssh$/i, name: 'OpenSSH', cpe: ['a:openbsd:openssh'] },
  { muster: /^lighttpd$/i, name: 'lighttpd', cpe: ['a:lighttpd:lighttpd'] },
  { muster: /^nginx$/i, name: 'nginx', cpe: ['a:f5:nginx', 'a:nginx:nginx'] },
  { muster: /^apache httpd$/i, name: 'Apache', cpe: ['a:apache:http_server'] },
  { muster: /^microsoft iis httpd$/i, name: 'Microsoft IIS', cpe: ['a:microsoft:internet_information_services'] },
  { muster: /^goahead webserver$/i, name: 'GoAhead', cpe: ['a:embedthis:goahead'] },
  { muster: /^mini_httpd$/i, name: 'mini_httpd', cpe: ['a:acme:mini_httpd'] },
  { muster: /^boa httpd$/i, name: 'Boa', cpe: ['a:boa:boa'] },
  { muster: /^allegro rompager$/i, name: 'RomPager', cpe: ['a:allegrosoft:rompager'] },
  { muster: /^dnsmasq$/i, name: 'dnsmasq', cpe: ['a:thekelleys:dnsmasq'] },
  { muster: /^miniupnp/i, name: 'MiniUPnP', cpe: ['a:miniupnp_project:miniupnpd'] },
  { muster: /^vsftpd$/i, name: 'vsftpd', cpe: ['a:vsftpd_project:vsftpd', 'a:beasts:vsftpd'] },
  { muster: /^proftpd$/i, name: 'ProFTPD', cpe: ['a:proftpd:proftpd'] },
  { muster: /^cups$/i, name: 'CUPS', cpe: ['a:openprinting:cups', 'a:apple:cups'] },
  { muster: /^exim smtpd$/i, name: 'Exim', cpe: ['a:exim:exim'] },
  { muster: /^mikrotik routeros/i, name: 'RouterOS', cpe: ['o:mikrotik:routeros'] },
];
const FIRMWARE: Record<string, string[]> = {
  DSM: ['o:synology:diskstation_manager'],
  QTS: ['o:qnap:qts'],
  'FRITZ!OS': ['o:avm:fritz\\!os', 'o:avm:fritz\\!_os'],
};

type Software = { ip: string; produkt: string; version: string; cpe: string[] };

/** Versionen, die sich vergleichen lassen. Kennt ein Gerät seine Firmware, zählt nur sie: Der Hersteller pflegt die Teile darin selbst. */
export function software(geraete: Geraet[], firmware: Record<string, { produkt?: string; version?: string } | undefined> = {}): Software[] {
  const out: Software[] = [];
  for (const g of geraete) {
    const dienste = g.dienste ?? [];
    const upnp = [...dienste.map((d) => d.skripte?.['upnp-info'] ?? ''), g.details?.['upnp-info'] ?? ''].join('\n');
    const dsm = /synology/i.test(`${g.hersteller ?? ''} ${upnp}`) ? /\b([67]\.\d(?:\.\d)?-\d{5})\b/.exec(upnp)?.[1] : undefined;
    const fw = firmware[g.ip] ?? (dsm ? { produkt: 'DSM', version: dsm } : undefined);
    if (fw && typeof fw.version === 'string' && FIRMWARE[String(fw.produkt)]) {
      out.push({ ip: g.ip, produkt: String(fw.produkt), version: fw.version, cpe: FIRMWARE[String(fw.produkt)]! });
      continue;
    }
    // Linux-Verteilungen schliessen Lücken, ohne die Versionsnummer zu ändern: dort wäre der Vergleich falsch
    if (dienste.some((d) => /ubuntu|debian|raspbian|\+deb|fedora|centos|red ?hat|\bel\d/i.test(`${d.version ?? ''} ${(d as { info?: string }).info ?? ''}`))) continue;
    const samba = /Samba (\d+\.\d+\.\d+)/.exec(g.details?.['smb-os-discovery'] ?? '')?.[1];
    for (const d of dienste) {
      const p = PRODUKTE.find((x) => x.muster.test(d.produkt ?? ''));
      const version = p?.name === 'Samba' && samba ? samba : String(d.version ?? '').trim();
      if (!p || !/^\d+(\.\d+)+\S*$/.test(version) || out.some((s) => s.ip === g.ip && s.produkt === p.name && s.version === version)) continue;
      out.push({ ip: g.ip, produkt: p.name, version, cpe: p.cpe });
    }
  }
  return out;
}

/** „7.1.1-42962“ → [[7,1,1],[42962]]; Zusätze wie „p1“ zählen nicht */
const teile = (v: string): [number[], number | null] => {
  const m = /^v?(\d+(?:\.\d+)*)(?:-(\d+))?/.exec(v);
  return m ? [m[1]!.split('.').map(Number), m[2] ? Number(m[2]) : null] : [[], null];
};
export function vergleiche(a: string, b: string): number {
  const [x, xb] = teile(a);
  const [y, yb] = teile(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return xb !== null && yb !== null ? xb - yb : 0;
}

type Treffer = { vulnerable?: boolean; criteria?: string; versionStartIncluding?: string; versionStartExcluding?: string; versionEndIncluding?: string; versionEndExcluding?: string };
type Metrik = { cvssData?: { baseScore?: number; attackVector?: string; accessVector?: string } };
export type NvdEintrag = {
  id?: string;
  vulnStatus?: string;
  cveTags?: { tags?: string[] }[];
  cisaExploitAdd?: string;
  metrics?: Record<string, Metrik[]>;
  configurations?: { operator?: string; nodes?: { negate?: boolean; cpeMatch?: Treffer[] }[] }[];
};

const felder = (cpe: string) => cpe.split(/(?<!\\):/);
function betrifft(m: Treffer, cpe: string[], version: string): boolean {
  if (!m.vulnerable || !m.criteria) return false;
  const f = felder(m.criteria);
  if (!cpe.includes(f.slice(2, 5).join(':'))) return false;
  const v = (f[5] ?? '*').replace(/\\/g, '');
  if (v !== '*') return /^\d/.test(v) && vergleiche(version, v) === 0;
  const { versionStartIncluding: ab, versionStartExcluding: nach, versionEndIncluding: bis, versionEndExcluding: vor } = m;
  // ohne obere Grenze steht der Eintrag für «irgendeine Version» und sagt über diese nichts aus
  if (!bis && !vor) return false;
  return (!ab || vergleiche(version, ab) >= 0) && (!nach || vergleiche(version, nach) > 0) && (!bis || vergleiche(version, bis) <= 0) && (!vor || vergleiche(version, vor) < 0);
}

/** Lücken dieser Version, die über das Netz ausnutzbar und mindestens hoch eingestuft oder schon ausgenutzt sind */
export function lueckenFuer(eintraege: NvdEintrag[], cpe: string[], version: string): Luecke[] {
  const out: Luecke[] = [];
  for (const c of eintraege) {
    if (!c.id || c.vulnStatus === 'Rejected' || c.cveTags?.some((t) => t.tags?.includes('disputed'))) continue;
    const trifft = (c.configurations ?? []).some((k) => {
      const nodes = k.nodes ?? [];
      if (!nodes.some((n) => !n.negate && n.cpeMatch?.some((m) => betrifft(m, cpe, version)))) return false;
      // «nur zusammen mit …»: bei Firmware ist das die Hardware, bei Software ein bestimmtes System, das hier nicht feststeht
      return k.operator !== 'AND' || nodes.length < 2 || cpe[0]!.startsWith('o:');
    });
    if (!trifft) continue;
    const m = ['cvssMetricV31', 'cvssMetricV30', 'cvssMetricV40', 'cvssMetricV2'].map((k) => c.metrics?.[k]?.[0]?.cvssData).find((d) => d?.baseScore !== undefined);
    if (['LOCAL', 'PHYSICAL'].includes(m?.attackVector ?? m?.accessVector ?? '')) continue;
    const wert = m?.baseScore ?? 0;
    const ausgenutzt = !!c.cisaExploitAdd;
    if (wert >= 7 || ausgenutzt) out.push({ id: c.id, wert, ausgenutzt });
  }
  return out.sort((a, b) => Number(b.ausgenutzt) - Number(a.ausgenutzt) || b.wert - a.wert || b.id.localeCompare(a.id));
}

/** Testersatz und Einstellungen: `lade` holt alle Einträge eines Produkts */
export const versionenHooks: { lade?: (cpe: string) => Promise<NvdEintrag[]> } = {};
const TAG = 24 * 3600_000;
const gemerkt = new Map<string, { zeit: number; daten: NvdEintrag[] }>();
const abfragen: number[] = [];

async function lade(cpe: string, ende: number): Promise<NvdEintrag[]> {
  if (versionenHooks.lade) return versionenHooks.lade(cpe);
  const alt = gemerkt.get(cpe);
  if (alt && Date.now() - alt.zeit < TAG) return alt.daten;
  // ohne Schlüssel erlaubt die NVD 5 Abfragen in 30 Sekunden
  const frei = abfragen.length < 5 ? 0 : abfragen.at(-5)! + 31_000 - Date.now();
  if (Date.now() + Math.max(0, frei) > ende) throw new Error('Zeit abgelaufen');
  if (frei > 0) await new Promise((r) => setTimeout(r, frei));
  abfragen.push(Date.now());
  if (abfragen.length > 5) abfragen.shift();
  const res = await fetch(`${NVD}?noRejected&resultsPerPage=2000&virtualMatchString=${encodeURIComponent(`cpe:2.3:${cpe}`)}`, { redirect: 'error', signal: AbortSignal.timeout(40_000) });
  if (!res.ok) throw new Error(`NVD antwortet mit ${res.status}`);
  const j = (await res.json()) as { vulnerabilities?: { cve?: NvdEintrag }[] };
  if (!Array.isArray(j.vulnerabilities)) throw new Error('NVD: unerwartete Antwort');
  // nur behalten, was der Vergleich braucht
  const daten = j.vulnerabilities.flatMap(({ cve: c }) => (c ? [{ id: c.id, vulnStatus: c.vulnStatus, cveTags: c.cveTags, cisaExploitAdd: c.cisaExploitAdd, metrics: c.metrics, configurations: c.configurations }] : []));
  gemerkt.set(cpe, { zeit: Date.now(), daten });
  return daten;
}

/** Alle erkannten Versionen vergleichen; höchstens rund zwei Minuten, danach bleibt der Rest als «offen» stehen */
export async function vergleicheVersionen(geraete: Geraet[], firmware?: Record<string, { produkt?: string; version?: string } | undefined>): Promise<Versionsvergleich> {
  const liste = software(geraete, firmware);
  const ende = Date.now() + 90_000;
  const daten = new Map<string, NvdEintrag[] | null>();
  for (const cpe of new Set(liste.flatMap((s) => s.cpe))) {
    daten.set(
      cpe,
      await lade(cpe, ende).catch((e: Error) => {
        console.error(`[netscan] Lücken-Datenbank, ${cpe}: ${e.message}`);
        return null;
      }),
    );
  }
  const treffer: VersionsTreffer[] = [];
  let offen = 0;
  for (const s of liste) {
    if (s.cpe.some((c) => !daten.get(c))) offen++;
    const luecken = [...new Map(lueckenFuer(s.cpe.flatMap((c) => daten.get(c) ?? []), s.cpe, s.version).map((l) => [l.id, l])).values()];
    if (luecken.length) treffer.push({ ip: s.ip, produkt: s.produkt, version: s.version, luecken });
  }
  return { geprueft: liste.length - offen, offen, treffer };
}
