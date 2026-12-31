/**
 * Sicherung und neuer Server (Regel 183): Es laufen die echten Abschnitte aus deploy/ und install.sh. Der ganze Ablauf auf zwei
 * frischen Servern ist von Hand abgenommen (31.12.2026).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const DEPLOY = resolve(__dirname, '../../deploy');
const read = (p: string) => readFileSync(join(DEPLOY, p), 'utf8');
const exp = read('services/export.sh');
const install = read('../install.sh');
const fn = (src: string, name: string) => src.match(new RegExp(`^${name}\\(\\) \\{[\\s\\S]*?\\n\\}\\n`, 'm'))![0];
const sh = (script: string, cwd = mkdtempSync(join(tmpdir(), 'cmx-wieder-'))) => {
  const r = spawnSync('bash', ['-c', `set -uo pipefail\n${script}`], { encoding: 'utf8', cwd });
  return { cwd, code: r.status, out: r.stdout + r.stderr };
};

describe('Jedes Volume ist gesichert', () => {
  // Bewusst nicht gesichert: baut sich neu auf, ist riesig oder nur ein Zwischenspeicher
  const ohne = new Set(['backup_state', 'websites', 'ollama', 'pocketid_cache', 'caddy_data', 'caddy_config', 'caddy_logs', 'clamav_db', 'beszel_socket', 'beszel_agent_data', 'fleet_redis', 'patchmon_redis', 'gitrunner_data', 'gitrunner_docker', 'whisper_models', 'frigate_media',
    'wazuh5_logs', 'wazuh5_var_multigroups', 'wazuh5_data', 'wazuh5_indexer_data', 'wazuh5_dashboard_config', 'wazuh5_dashboard_custom']);
  // Datenbank-Volumes: als Abzug statt als Dateien; Kern: Datenbank, Dateien, Pocket ID und RustDesk über cmx.sh und Kopia
  const abzug: Record<string, string> = { patchmon_db: 'patchmon.dump', fleet_db: 'fleet.sql.gz', umami_db: 'umami.dump', listmonk_db: 'listmonk.dump' };
  const kern = new Set(['db', 'storage', 'pocketid', 'rustdesk_data']);
  const files = [...readdirSync(DEPLOY).filter((f) => /^compose.*\.yaml$/.test(f)), ...readdirSync(join(DEPLOY, 'services'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => `services/${d.name}/compose.yaml`)];
  const volumes = files.flatMap((f) => {
    try {
      return [...(read(f).match(/^volumes:\n((?:[ #].*\n?)*)/m)?.[1] ?? '').matchAll(/^ {2}(\w+):/gm)].map((m) => m[1]!);
    } catch {
      return [];
    }
  });
  it.each([...new Set(volumes)].filter((v) => !ohne.has(v) && !kern.has(v)))('%s: Export und Wiederherstellen', (v) => {
    const [out, back] = [exp.slice(0, exp.indexOf('restore_all()')), exp.slice(exp.indexOf('restore_all()'))];
    if (abzug[v]) return expect([out.includes(abzug[v]!), back.includes(abzug[v]!)]).toEqual([true, true]);
    expect(out).toMatch(new RegExp(`_tar ${v} `));
    expect(back).toContain(`vol_in ${v} `);
  });
  it('Zusatzdienst mit Daten bleibt nach dem Ausschalten seines Pakets in der Sicherung', () => {
    const kept = exp.match(/for f in (patchmon\.dump [\s\S]*?); do/)![1]!;
    for (const f of new Set([...exp.slice(0, exp.indexOf('restore_all()')).matchAll(/\b([a-z0-9-]+\.(?:tgz|dump|sql\.gz))\b/g)].map((m) => m[1]!)))
      if (!/^(secrets|zugang)/.test(f)) expect(kept, f).toContain(f);
  });
});

describe('Zurückspielen mit einem kaputten Zusatzdienst', () => {
  it('nennt die fehlende Datenbank und spielt die übrigen zurück', () => {
    const r = sh(`P=x; mkdir d; for f in patchmon.dump umami.dump; do echo a > d/$f; done; (cd d; sha256sum * > SHA256SUMS)
docker() { if [[ "$1" == ps ]]; then echo x-umami-db-1; fi; }
${exp.match(/^running\(\).*\n/m)![0]}${fn(exp, 'restore_all')}restore_all d`);
    expect(r.code).toBe(0);
    expect(r.out).toContain('✓ umami');
    expect(r.out).toContain('✗ Datenbank nicht zurückgespielt: patchmon.');
  });
});

describe('Sicherungsdienst sieht den täglichen Export', () => {
  it('bindet den Ordner über backups/services ein: Der Export ersetzt ihn jede Nacht', () => {
    const y = read('compose.kopia.yaml');
    expect(y).toContain('./backups:/data/backups:ro');
    expect(y).toContain('CMX_BACKUP_SERVICES_DIR: /data/backups/services');
    expect(y).not.toMatch(/\.\/backups\/services:/);
  });
});

describe('install.sh: aus einer Sicherung wiederherstellen', () => {
  const KEY = Buffer.alloc(32, 9).toString('base64');
  const encrypt = exp.match(/tar -C \. --exclude=secrets\/instance_key [\s\S]*?zugang\.tgz\.enc"/)![0];
  const setup = () => {
    const d = mkdtempSync(join(tmpdir(), 'cmx-wieder-'));
    mkdirSync(join(d, 'alt/secrets'), { recursive: true });
    mkdirSync(join(d, 'w'));
    writeFileSync(join(d, 'alt/.env'), 'CMX_BASE_DOMAIN=beispiel.ch\nCMX_PUBLIC_HOST=one.beispiel.ch\nCMX_PUBLIC_IP=192.0.2.1\nCMX_VERSION=1.0.83\nCMX_NOTZUGANG_IPS="192.0.2.9"\n');
    for (const [f, v] of [['instance_key', KEY], ['db_password', 'pw'], ['oidc_client_secret', 'alt']] as const) writeFileSync(join(d, 'alt/secrets', f), `${v}\n`);
    expect(sh(`cd alt; TMP=../w; ${encrypt}; mv ../w/zugang.tgz.enc ../w/zugang.enc`, d).code).toBe(0);
    return d;
  };
  it('öffnet die Zugangsdaten nur mit dem richtigen Instanzschlüssel', () => {
    const d = setup();
    const open = (k: string) => sh(`W=$PWD/w; w_instanz='${k}'; ${fn(install, 'w_oeffnen')}\nif w_oeffnen; then ls w/zugang/secrets; else echo falsch; fi`, d).out.trim();
    expect(open(Buffer.alloc(32, 1).toString('base64'))).toBe('falsch');
    expect(open(KEY).split('\n')).toEqual(['db_password', 'oidc_client_secret']);
  });
  it('setzt Zugänge und Einstellungen ein, aber nicht die Adresse und den Notzugang des alten Servers', () => {
    const d = setup();
    const r = sh(`W=$PWD/w; w_instanz='${KEY}'; version=1.0.83; notzugang=198.51.100.7; mkdir neu; WIEDER_OFFEN=$PWD/neu/.wiederherstellung
${fn(install, 'w_oeffnen')}${install.match(/^env_line\(\).*\n/m)![0]}${fn(install, 'set_env')}${fn(install, 'w_einsetzen')}w_oeffnen; cd neu; w_einsetzen; cat .env secrets/instance_key; [[ -e .wiederherstellung ]] && echo offen`, d);
    expect(r.out).toContain('CMX_NOTZUGANG_IPS="198.51.100.7"');
    expect(r.out).not.toContain('CMX_PUBLIC_IP');
    expect(r.out).toContain(`${KEY}\noffen`);
  });
  it('neuer Server: Beitritt zum gemeinsamen VPN und feste Sperre gelten nicht weiter, sonst käme niemand mehr ans Terminal', () => {
    const d = setup();
    writeFileSync(join(d, 'alt/.env'), 'CMX_VPN_SERVER=https://netz.beispiel.ch\nCMX_VPN_FEST=1\nCMX_VPN_SPERRE=an\n');
    writeFileSync(join(d, 'alt/secrets/netbird_gemeinsam_key'), 'x');
    expect(sh(`cd alt; TMP=../w; ${encrypt}; mv ../w/zugang.tgz.enc ../w/zugang.enc`, d).code).toBe(0);
    const r = sh(`W=$PWD/w; w_instanz='${KEY}'; version=1.0.83; notzugang=; mkdir neu; WIEDER_OFFEN=$PWD/neu/.w
${fn(install, 'w_oeffnen')}${install.match(/^env_line\(\).*\n/m)![0]}${fn(install, 'set_env')}${fn(install, 'w_einsetzen')}w_oeffnen; cd neu; w_einsetzen; cat .env; ls secrets; echo "vpn $w_vpn"`, d);
    expect(r.out).toBe('CMX_VPN_SERVER=\nCMX_VPN_FEST=0\nCMX_VPN_SPERRE=auto\nCMX_VERSION=1.0.83\nCMX_NOTZUGANG_IPS=""\ndb_password\ninstance_key\noidc_client_secret\nvpn https://netz.beispiel.ch\n');
  });
  it('bringt eine Sicherungsdatei in denselben Aufbau wie einen Stand aus dem Speicher', () => {
    const d = mkdtempSync(join(tmpdir(), 'cmx-wieder-'));
    const r = sh(`mkdir -p q/storage q/services w; echo dump > q/db.dump; echo a > q/storage/a; echo p > q/p; (cd q; tar -cf storage.tar storage; tar -cf pocketid.tar p; rm -r storage p; tar -czf ../s.tar.gz .)
W=$PWD/w; wieder=datei; w_datei=$PWD/s.tar.gz; ${fn(install, 'w_holen')}w_holen && cat w/daten/database/cmx.dump w/daten/storage/a w/daten/pocket-id/p; ls w/daten`, d);
    expect(r.out).toBe('dump\na\np\ndatabase\npocket-id\nservices\nstorage\n');
  });
  it('findet vollständige Stände, neuster zuerst, und holt die Zugangsdaten über den Ordner statt über den Snapshot', () => {
    const snap = (run: string, day: number, source: string) => ({ id: `${source}-${run}`, startTime: `2026-12-${day}T02:30:00Z`, rootEntry: { obj: `k${source}${run}`, summ: { size: 2 ** 20 } }, tags: { 'tag:cmx-run': run, 'tag:cmx-source': source } });
    const list = [...['database', 'storage', 'services'].flatMap((x) => [snap('a', 29, x), snap('b', 30, x)]), snap('c', 31, 'database')];
    const r = sh(`W=$PWD; w_tz=Europe/Zurich; w_kopia() { cat <<'J'\n${JSON.stringify(list)}\nJ\n}
${fn(install, 'w_staende')}${install.match(/^w_id\(\).*\n/m)![0]}w_staende; cut -d'|' -f1-3 staende; w_lauf=b; w_id zugang; w_id services`);
    expect(r.out).toBe('b|30.12.2026 03:30|3\na|29.12.2026 03:30|3\nkservicesb\nservices-b\n');
  });
  it('findet das Präfix auch ohne Schrägstrich, wie es ältere Installationen haben', () => {
    const r = sh(`W=$PWD; w_endpoint=s3.beispiel.ch; w_bucket=one.beispiel.ch; w_kopia() { echo "$*" | grep -o -- '--prefix=[^ ]*' >&2; echo 'repository not initialized'; [[ "$*" == *--prefix=alt || "$*" != *--prefix* ]]; } 
${fn(install, 'w_verbinden')}for w_prefix in alt -; do w_verbinden && echo "ja $w_prefix"; done`);
    expect(r.out).toBe('ja alt\nja -\n');
  });
  it('lädt dieselbe geprüfte Kopia-Version wie der Sicherungsdienst', () => {
    const [v, sha] = [read('Dockerfile').match(/KOPIA_VERSION=(\S+)/)![1], read('Dockerfile').match(/KOPIA_SHA256_AMD64=(\S+)/)![1]];
    expect(install).toContain(`W_KOPIA=${v}; W_KOPIA_SHA=${sha}`);
  });
});
