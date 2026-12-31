/**
 * Löschsperre im S3-Speicher (Regel 183). Gegen echten Object Lock ist es am 31.12.2026 an einem Ceph-Speicher abgenommen; hier
 * laufen dieselben Funktionen gegen einen kleinen Ersatz, der die Fälle «kann keine Sperre» und «lässt trotzdem löschen» spielt.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { sitesPrefix } from '@cmx/contracts';
import { ensureBucket, ensureCleanup, hiddenObject, proveLock, type S3Target } from '../../apps/server/src/backup/s3';

const servers: Server[] = [];
afterEach(() => void servers.splice(0).forEach((s) => s.close()));

/** lock: Anbieter kann Object Lock; honest: hält sich beim Löschen auch daran */
async function store(o: { lock?: boolean; honest?: boolean; exists?: boolean; locked?: boolean; rules?: string } = {}) {
  const { lock = true, honest = true } = o;
  const st = { exists: !!o.exists, locked: !!o.locked, rules: o.rules ?? '', objects: new Map<string, { hidden: boolean }>(), calls: [] as string[] };
  const server = createServer((req, res) => {
    const u = new URL(req.url!, 'http://x');
    const key = u.pathname.split('/').slice(2).join('/');
    const q = u.searchParams;
    let body = '';
    req.on('data', (d) => (body += d)).on('end', () => {
      st.calls.push(`${req.method} ${key || [...q.keys()].join('&')}`);
      const send = (status: number, xml = '', h: Record<string, string> = {}) => res.writeHead(status, h).end(xml);
      const err = (status: number, code: string) => send(status, `<Error><Code>${code}</Code></Error>`);
      if (!key) {
        if (req.method === 'PUT' && !u.search) return (st.exists = true), (st.locked = lock && req.headers['x-amz-bucket-object-lock-enabled'] === 'true'), send(200);
        if (!st.exists) return err(404, 'NoSuchBucket');
        if (q.has('object-lock')) return req.method === 'PUT' ? err(409, 'InvalidBucketState') : st.locked ? send(200, '<ObjectLockEnabled>Enabled</ObjectLockEnabled>') : err(404, 'ObjectLockConfigurationNotFoundError');
        if (q.has('lifecycle')) return req.method === 'PUT' ? ((st.rules = body), send(200)) : st.rules ? send(200, st.rules) : err(404, 'NoSuchLifecycleConfiguration');
        if (q.has('versions')) return send(200, [...st.objects.keys()].filter((k) => k.startsWith(q.get('prefix')!)).map((k) => `<Version><Key>${k}</Key></Version>`).join(''));
        return send(200);
      }
      if (req.method === 'PUT') return st.objects.set(key, { hidden: false }), send(200, '', { 'x-amz-version-id': 'v1' });
      if (req.method === 'DELETE' && q.has('versionId')) return honest ? err(403, 'AccessDenied') : (st.objects.delete(key), send(204));
      if (req.method === 'DELETE') return (st.objects.get(key)!.hidden = true), send(204);
      return st.objects.has(key) ? send(200) : err(404, 'NoSuchVersion');
    });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const t: S3Target = { endpoint: `127.0.0.1:${(server.address() as AddressInfo).port}`, region: 'eu', bucket: 'cmx-backup', accessKeyId: 'a', secretKey: 'b', insecure: true };
  return { st, t };
}

describe('Löschsperre im Speicher', () => {
  it('legt den Bucket mit Löschsperre an und lässt einen vorhandenen in Ruhe', async () => {
    const { st, t } = await store();
    expect(await ensureBucket(t, true)).toEqual({ created: true });
    expect(st.locked).toBe(true);
    st.calls.length = 0;
    expect(await ensureBucket(t, true)).toEqual({ created: false });
    expect(st.calls.filter((c) => c.startsWith('PUT'))).toEqual([]);
  });
  it('kann der Speicher keine Sperre, gibt es eine klare Meldung statt einer Sicherung, die nur geschützt aussieht', async () => {
    await expect(ensureBucket((await store({ lock: false })).t, true)).rejects.toThrow('unterstützt keine Löschsperre');
    await expect(ensureBucket((await store({ exists: true })).t, true)).rejects.toThrow('Trage einen neuen Bucket-Namen ein');
    expect(await ensureBucket((await store({ lock: false })).t, false)).toEqual({ created: true });
  });
  it('gilt nur als wirksam, wenn der Speicher das Löschen wirklich verweigert', async () => {
    const good = await store({ exists: true, locked: true });
    await expect(proveLock(good.t, 'one/')).resolves.toBeUndefined();
    expect([...good.st.objects.keys()][0]).toMatch(/^one\/cmx-loeschprobe\//);
    await expect(proveLock((await store({ exists: true, locked: true, honest: false })).t, '')).rejects.toThrow('schützt die Sicherungen nicht');
  });
  it('Aufräumregel: einmal gesetzt, fremde Regeln bleiben', async () => {
    const { st, t } = await store({ exists: true });
    expect(await ensureCleanup(t, ['one/', 'sites/'])).toBe(true);
    // je Ordner eine Regel: CMX One und Websites (Regel 186)
    for (const x of ['one/', 'sites/']) expect(st.rules).toContain(`<Prefix>${x}</Prefix>`);
    expect(['cmx-one/', 'one.example.ch/cmx-one/', ''].map(sitesPrefix)).toEqual(['sites/', 'one.example.ch/sites/', 'websites/']);
    expect(await ensureCleanup(t, ['one/', 'sites/'])).toBe(true);
    const other = await store({ exists: true, rules: '<Rule><ID>eigene</ID></Rule>' });
    expect(await ensureCleanup(other.t, [''])).toBe(false);
    expect(other.st.rules).toBe('<Rule><ID>eigene</ID></Rule>');
  });
  it('erkennt gelöschte, aber noch vorhandene Sicherungen', async () => {
    const { st, t } = await store({ exists: true });
    expect(await hiddenObject(t, 'one/kopia.repository')).toBe(false);
    st.objects.set('one/kopia.repository', { hidden: true });
    expect(await hiddenObject(t, 'one/kopia.repository')).toBe(true);
  });
});
