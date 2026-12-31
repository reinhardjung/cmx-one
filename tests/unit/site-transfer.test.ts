/**
 * Website exportieren und importieren (Regel 134): Export-Datei (Verschlüsselung, Beschädigung), Aufträge des
 * Termix-Plugins und die Schranken von cmx-instance. Der ganze Weg steht in tests/server/site-transfer.test.ts.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error – reines JavaScript-Modul des Termix-Plugins ohne Typen
import { jobScript, jobStdin, validateJob, validatePoll } from '../../deploy/termix-plugin/backend.mjs';
import { fileKey, readEntry, readManifest, readSalt, readSiteFile, SITE_FORMAT, SiteFileWriter, verifySiteFile, type SiteManifest } from '../../apps/server/src/websites/transfer-file';

const PW = 'ein langes Kennwort';
const MB = 1024 * 1024;
const dir = mkdtempSync(join(tmpdir(), 'cmxsite-'));
let n = 0;
const bytes = (size: number) => Buffer.from(Uint8Array.from({ length: size }, (_, i) => (i * 31 + (i >> 8)) & 255));
async function file(entries: [string, Buffer][], x: Partial<SiteManifest> = {}) {
  const path = join(dir, `f${++n}`);
  const w = await SiteFileWriter.create(path, PW);
  await w.manifest({ format: SITE_FORMAT, createdAt: '', kind: 'astro', name: 'Kunde', domain: 'kunde.ch', domains: ['kunde.ch'], stage: null, forms: null, credentials: [], sha256: null, entries: entries.map(([name, d]) => ({ name, size: d.length })), ...x });
  // in ungeraden Stücken wie aus einem Datenstrom
  for (const [, d] of entries) for (let i = 0; i < d.length; i += 700_001) await w.write(d.subarray(i, i + 700_001));
  const size = await w.end();
  return { path, size, key: await fileKey(PW, await readSalt(path)) };
}
const bad = { code: 'validation', fieldErrors: [{ field: 'password' }] };

describe('Export-Datei', () => {
  it('Inhalte kommen Byte für Byte zurück, auch leere, sehr grosse und solche genau auf der Blockgrenze', async () => {
    const entries: [string, Buffer][] = [['repo/leer', Buffer.alloc(0)], ['repo/a', bytes(3 * MB + 17)], ['repo/grenze', bytes(MB)], ['repo/ä ö.txt', Buffer.from('Grüezi')], ['repo/ende', Buffer.alloc(0)]];
    const f = await file(entries);
    expect(readFileSync(f.path).length).toBe(f.size);
    const got = new Map<string, Buffer[]>();
    const done: string[] = [];
    for await (const x of readSiteFile(f.path, f.key)) {
      if ('manifest' in x) continue;
      got.set(x.entry, [...(got.get(x.entry) ?? []), Buffer.from(x.data)]);
      if (x.done) done.push(x.entry);
    }
    expect(done).toEqual(entries.map(([e]) => e));
    for (const [e, d] of entries) expect(Buffer.concat(got.get(e)!).equals(d)).toBe(true);
    const one: Buffer[] = [];
    for await (const d of readEntry(f.path, f.key, 'repo/a')) one.push(Buffer.from(d));
    expect(Buffer.concat(one).equals(entries[1]![1])).toBe(true);
    expect((await readManifest(f.path, f.key)).domain).toBe('kunde.ch');
  });
  it('falsches Kennwort, abgeschnitten, verlängert, vertauscht oder verändert: immer abgelehnt', async () => {
    const f = await file([['repo/a', bytes(3 * MB)]]);
    const raw = readFileSync(f.path);
    await expect(verifySiteFile(f.path, await fileKey('anderes Kennwort', await readSalt(f.path)))).rejects.toMatchObject(bad);
    const head = 31;
    const block = MB + 16;
    const change = async (b: Buffer) => {
      const p = join(dir, `x${++n}`);
      writeFileSync(p, b);
      await expect(verifySiteFile(p, f.key)).rejects.toMatchObject(bad);
    };
    await change(raw.subarray(0, raw.length - 1));
    await change(raw.subarray(0, head + block));
    await change(raw.subarray(0, head));
    await change(Buffer.concat([raw, Buffer.from('x')]));
    await change(Buffer.concat([raw.subarray(0, head), raw.subarray(head + block, head + 2 * block), raw.subarray(head, head + block), raw.subarray(head + 2 * block)]));
    const flip = Buffer.from(raw);
    flip[head + 100]! ^= 1;
    await change(flip);
  });
  it('fremde Datei und neuere Fassung mit klarem Hinweis', async () => {
    const p = join(dir, 'zip');
    writeFileSync(p, Buffer.from('PK\x03\x04 irgendetwas anderes, lang genug für den Kopf'));
    await expect(readSalt(p)).rejects.toMatchObject({ fieldErrors: [{ field: 'file' }] });
    const neu = await file([], { format: 2 as 1 });
    await expect(verifySiteFile(neu.path, neu.key)).rejects.toMatchObject({ message: expect.stringContaining('zuerst CMX One aktualisieren') });
    const wp = await file([], { kind: 'wordpress' });
    await expect(verifySiteFile(wp.path, wp.key)).rejects.toMatchObject(bad);
  });
});

const TOKEN = 'a1'.repeat(24);
const OUT = { TRANSFER_URL: 'https://one.example.ch/api/v1/websites/hooks/transfer', TRANSFER_TOKEN: TOKEN };
const IN = { ...OUT, TRANSFER_SHA256: 'ab'.repeat(32), TRANSFER_SIZE: '2500000' };
const base = { installation: 'one.example.ch', host_id: 1, fingerprint: 'SHA256:' + 'A'.repeat(43) };

describe('Aufträge des Termix-Plugins', () => {
  const exp = { ...base, action: 'export', type: 'wordpress', domain: 'kunde.ch', transfer: OUT };
  const imp = { ...base, action: 'create', type: 'wordpress', domain: 'kunde.ch', stage: 'kunde-ch.example.ch', setup: { TITLE_B64: 'S3VuZGU=', ADMIN_EMAIL: 'info@kunde.ch', ADMIN_USER: 'cmx-1a2b3c4d', ADMIN_PASSWORD: 'x'.repeat(32), PUBLIC: '0' }, transfer: IN };
  it('Export und Import: Einmal-Schlüssel nur über die Standardeingabe, nie im Befehl', () => {
    for (const j of [exp, imp]) {
      const s = jobScript(validateJob(j)) as string;
      expect(spawnSync('bash', ['-n'], { input: s }).status).toBe(0);
      expect(s).not.toContain(TOKEN);
      expect(jobStdin(j)).toContain(`TRANSFER_TOKEN=${TOKEN}\n`);
    }
    expect(jobScript(validateJob(exp))).toMatch(/cmx-instance export wordpress \S*kunde\.ch\S* \S+\.in/);
    expect(jobScript(validateJob(imp))).toMatch(/ --setup \S+\.in --import \S+\.in/);
    expect(() => validatePoll({ ...base, job: 'export-kunde_ch', offset: 0 })).not.toThrow();
  });
  it('Tagessicherung holen und Stand zurückspielen (Regel 186)', () => {
    const send = { ...base, action: 'send', domain: 'kunde.ch', stamp: '20261231031700', transfer: OUT };
    const back = { ...base, action: 'restore', domain: 'kunde.ch', transfer: IN };
    for (const j of [send, back]) {
      const s = jobScript(validateJob(j)) as string;
      expect(spawnSync('bash', ['-n'], { input: s }).status).toBe(0);
      expect(s).not.toContain(TOKEN);
      expect(jobStdin(j)).toContain(`TRANSFER_TOKEN=${TOKEN}\n`);
    }
    for (const job of ['send-kunde_ch', 'restore-kunde_ch']) expect(() => validatePoll({ ...base, job, offset: 0 })).not.toThrow();
    for (const x of [{ ...send, stamp: undefined }, { ...send, stamp: '../../etc' }, { ...send, transfer: IN }, { ...send, domain: 'a;id' }, { ...back, stamp: '20261231031700' }, { ...back, transfer: OUT }, { ...back, transfer: undefined }]) expect(() => validateJob(x)).toThrow();
  });
  it('alles Unerwartete wird abgelehnt', () => {
    for (const x of [
      { ...exp, type: 'astro' },
      { ...exp, transfer: undefined },
      { ...exp, transfer: IN },
      { ...exp, transfer: { ...OUT, TRANSFER_URL: 'http://one.example.ch/api/v1/websites/hooks/transfer' } },
      { ...exp, transfer: { ...OUT, TRANSFER_URL: 'https://one.example.ch/anderes' } },
      { ...exp, transfer: { ...OUT, TRANSFER_TOKEN: 'x\nY=1' } },
      { ...exp, domain: 'kunde.ch;id' },
      { ...imp, transfer: OUT },
      { ...imp, setup: undefined },
      { ...imp, stage: undefined },
      { ...imp, transfer: { ...IN, TRANSFER_SIZE: '0' } },
      { ...imp, transfer: { ...IN, MEHR: '1' } },
      { ...base, action: 'remove', domain: 'kunde.ch', confirm: true, transfer: OUT },
    ])
      expect(() => validateJob(x)).toThrow();
  });
});

describe('cmx-instance: Schranken beim Importieren', () => {
  const root = mkdtempSync(join(tmpdir(), 'cmx-imp-'));
  const R = join(root, 'cmx');
  const P = join(root, 'path');
  for (const d of [join(R, 'bin'), join(R, 'db'), join(R, 'proxy/sites'), join(R, 'wordpress'), join(R, 'astro'), P]) mkdirSync(d, { recursive: true });
  const put = (f: string, c: string) => (writeFileSync(f, c), chmodSync(f, 0o755));
  put(join(P, 'docker'), `#!/bin/sh\necho "$*" >>${root}/docker\nexit 1\n`);
  put(join(P, 'id'), '#!/bin/sh\necho 0\n');
  put(join(P, 'chown'), '#!/bin/sh\nexit 0\n');
  put(join(P, 'sleep'), '#!/bin/sh\nexit 0\n');
  put(join(R, 'bin/cmx-instance'), readFileSync('deploy/hosting/cmx-instance', 'utf8').replaceAll('/srv/cmx', R));
  const env = (x: Record<string, string>) => {
    const f = join(root, `env-${++n}`);
    writeFileSync(f, Object.entries(x).map(([k, v]) => `${k}=${v}\n`).join(''));
    return f;
  };
  const run = (...a: string[]) => {
    const r = spawnSync('bash', [join(R, 'bin/cmx-instance'), ...a], { encoding: 'utf8', env: { ...process.env, PATH: `${P}:${process.env.PATH}`, CMX_SERVER_IPV4: '203.0.113.1' } });
    return { out: r.stdout + r.stderr, result: JSON.parse(r.stdout.trim().split('\n').at(-1) ?? '{}') as { ok: boolean; error?: string } };
  };
  const create = (transfer: Record<string, string> | null, ...x: string[]) => run('create', 'wordpress', 'kunde.ch', '--skip-dns', '--stage', 'kunde-ch.test.ch', '--setup', env({ PUBLIC: '0' }), ...(transfer ? ['--import', env(transfer)] : []), ...x);
  const mark = (t: string) => {
    mkdirSync(join(R, 'wordpress/kunde.ch/html'), { recursive: true });
    writeFileSync(join(R, 'wordpress/kunde.ch/html/index.php'), 'bestehend');
    writeFileSync(join(R, 'wordpress/kunde.ch/.env'), 'WORDPRESS_DB_NAME=wp_kunde_ch\n');
    writeFileSync(join(R, 'wordpress/kunde.ch/.import'), t);
  };
  it('ohne gültige Angaben, ohne Temp-Domain oder für Astro geschieht nichts', () => {
    for (const t of [OUT, { ...IN, TRANSFER_URL: 'http://one.example.ch/api/v1/websites/hooks/transfer' }, { ...IN, TRANSFER_TOKEN: 'kurz' }]) expect(create(t).result.ok).toBe(false);
    expect(run('create', 'wordpress', 'kunde.ch', '--skip-dns', '--import', env(IN)).result.error).toBe('Import nur für WordPress mit Temp-Domain.');
    expect(run('create', 'astro', 'kunde.ch', '--skip-dns', '--stage', 'kunde-ch.test.ch', '--import', env(IN)).result.ok).toBe(false);
    expect(run('export', 'wordpress', 'fehlt.ch', env(OUT)).result.error).toContain('fehlt');
    expect(existsSync(join(R, 'wordpress/kunde.ch'))).toBe(false);
  });
  it('eine vorhandene Website wird nie überschrieben, ein abgebrochener Import nie als fertig übernommen', () => {
    mark(`fertig ${'cd'.repeat(32)}\n`);
    expect(create(IN).result.error).toBe('kunde.ch gibt es auf diesem Server schon, nichts importiert.');
    mark(`laeuft ${'ab'.repeat(32)}\n`);
    expect(create(null).result.error).toContain('ist nicht fertig');
    expect(readFileSync(join(R, 'wordpress/kunde.ch/html/index.php'), 'utf8')).toBe('bestehend');
  });
  it('früherer Stand: Astro wird als neue Fassung aktiv; Beschädigtes oder Links ändern nichts (Regel 186)', () => {
    const site = join(R, 'astro/seite.ch');
    mkdirSync(join(site, 'releases/alt'), { recursive: true });
    writeFileSync(join(site, 'releases/alt/index.html'), 'heute');
    symlinkSync('releases/alt', join(site, 'current'));
    writeFileSync(join(site, '.live'), '');
    const now = () => readFileSync(join(site, 'current/index.html'), 'utf8');
    const pack = (link: boolean) => {
      const src = mkdtempSync(join(root, 'p-'));
      mkdirSync(join(src, 'current'));
      writeFileSync(join(src, 'current/index.html'), 'früher');
      if (link) symlinkSync('index.html', join(src, 'current/link'));
      spawnSync('tar', ['--zstd', '-cf', join(root, 'paket'), '-C', src, 'current']);
      const b = readFileSync(join(root, 'paket'));
      return { ...IN, TRANSFER_SHA256: createHash('sha256').update(b).digest('hex'), TRANSFER_SIZE: String(b.length) };
    };
    put(join(P, 'curl'), `#!/bin/bash\ncat >/dev/null\nwhile [ $# -gt 0 ]; do [ "$1" = -o ] && cp ${root}/paket "$2"; shift; done\n`);
    expect(run('restore', 'seite.ch', env(OUT)).result.error).toBe('Prüfsumme der Sicherung fehlt.');
    expect(run('restore', 'fehlt.ch', env(IN)).result.error).toContain('fehlt');
    expect(run('restore', 'seite.ch', env({ ...pack(false), TRANSFER_SHA256: 'ab'.repeat(32) })).result.error).toContain('nichts geändert');
    expect(run('restore', 'seite.ch', env(pack(true))).result.error).toContain('Links');
    expect(now()).toBe('heute');
    expect(run('restore', 'seite.ch', env(pack(false))).result).toMatchObject({ ok: true, type: 'astro', target: 'current' });
    expect(now()).toBe('früher');
    expect(readFileSync(join(site, 'releases/alt/index.html'), 'utf8')).toBe('heute');
    expect(run('send', 'seite.ch', '20261231031700', env(OUT)).result.error).toContain('gibt es auf dem Server nicht mehr');
    expect(run('send', 'seite.ch', '../../etc', env(OUT)).result.error).toBe('Ungültiger Stand.');
  });
});
