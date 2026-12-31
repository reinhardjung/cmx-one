/**
 * Direkter S3-Zugriff des Sicherungsdienstes, nur für das, was Kopia nicht kann (Regel 183): Bucket mit Löschsperre
 * (Object Lock) anlegen bzw. einschalten, Aufräumregel für alte Versionen setzen und die Sperre wirklich prüfen – mit
 * einem Löschversuch. Signatur AWS4 wie jeder S3-Anbieter sie erwartet; Adressen immer im Pfad-Stil (Bucket im Pfad).
 */
import { createHash, createHmac, randomUUID } from 'node:crypto';

export interface S3Target {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretKey: string;
  /** nur lokale Abnahme ohne TLS */
  insecure?: boolean;
}
export interface S3Response {
  status: number;
  code: string;
  body: string;
  headers: Headers;
}
/** Fehler mit einem Text, der so in CMX One erscheinen darf */
export class S3Error extends Error {}

const sha256 = (d: string) => createHash('sha256').update(d).digest('hex');
const hmac = (k: Buffer | string, d: string) => createHmac('sha256', k).update(d).digest();
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const tag = (xml: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1] ?? '';

export async function s3Request(t: S3Target, method: string, o: { key?: string; query?: Record<string, string>; headers?: Record<string, string>; body?: string } = {}): Promise<S3Response> {
  const body = o.body ?? '';
  const region = t.region || 'us-east-1';
  const amzDate = new Date().toISOString().replace(/[-:]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const path = `/${enc(t.bucket)}${o.key ? `/${o.key.split('/').map(enc).join('/')}` : ''}`;
  const query = Object.entries(o.query ?? {})
    .map(([k, v]) => `${enc(k)}=${enc(v)}`)
    .sort()
    .join('&');
  const headers: Record<string, string> = { 'x-amz-content-sha256': sha256(body), 'x-amz-date': amzDate };
  if (body) headers['content-md5'] = createHash('md5').update(body).digest('base64');
  for (const [k, v] of Object.entries(o.headers ?? {})) headers[k.toLowerCase()] = v;
  const signed: Record<string, string> = { ...headers, host: t.endpoint };
  const names = Object.keys(signed).sort();
  const canonical = [method, path, query, ...names.map((n) => `${n}:${signed[n]}`), '', names.join(';'), headers['x-amz-content-sha256']].join('\n');
  const scope = `${day}/${region}/s3/aws4_request`;
  const key = hmac(hmac(hmac(hmac(`AWS4${t.secretKey}`, day), region), 's3'), 'aws4_request');
  const signature = createHmac('sha256', key).update(['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n')).digest('hex');
  let res: Response;
  try {
    res = await fetch(`${t.insecure ? 'http' : 'https'}://${t.endpoint}${path}${query ? `?${query}` : ''}`, {
      method,
      headers: { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${t.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}` },
      body: body || undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new S3Error(`Der Speicher ${t.endpoint} ist nicht erreichbar. Bitte den S3-Endpunkt prüfen.`);
  }
  const text = await res.text();
  return { status: res.status, code: tag(text, 'Code'), body: text, headers: res.headers };
}

const denied = (r: S3Response) => {
  if (r.code === 'InvalidAccessKeyId') return 'Der Speicher kennt diese Access Key ID nicht.';
  if (r.code === 'SignatureDoesNotMatch') return 'Der Secret Access Key passt nicht zur Access Key ID.';
  return null;
};
const fail = (what: string, r: S3Response) => new S3Error(denied(r) ?? `${what}: Der Speicher antwortet mit ${r.code || `HTTP ${r.status}`}.`);

/** Ist die Löschsperre am Bucket eingeschaltet? */
async function lockEnabled(t: S3Target): Promise<boolean> {
  const r = await s3Request(t, 'GET', { query: { 'object-lock': '' } });
  return r.status === 200 && tag(r.body, 'ObjectLockEnabled') === 'Enabled';
}

/**
 * Bucket bereitstellen: Fehlt er, wird er angelegt (mit Löschsperre, falls gewünscht). Ein vorhandener Bucket ohne Sperre
 * wird umgestellt, wenn der Anbieter das kann; sonst klare Meldung statt einer Sicherung, die nur geschützt aussieht.
 */
export async function ensureBucket(t: S3Target, lock: boolean): Promise<{ created: boolean }> {
  const probe = await s3Request(t, 'GET', { query: { 'max-keys': '1', 'list-type': '2' } });
  let created = false;
  if (probe.status === 404 && (probe.code === 'NoSuchBucket' || !probe.code)) {
    const headers: Record<string, string> = lock ? { 'x-amz-bucket-object-lock-enabled': 'true' } : {};
    const located = t.region && t.region !== 'us-east-1' ? `<CreateBucketConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><LocationConstraint>${t.region}</LocationConstraint></CreateBucketConfiguration>` : '';
    let r = await s3Request(t, 'PUT', { headers, body: located });
    // Manche Anbieter kennen ihre Region nur in der Anmeldung, nicht als Ort des Buckets
    if (located && r.status === 400) r = await s3Request(t, 'PUT', { headers });
    if (r.status === 409) throw new S3Error(`Den Bucket-Namen «${t.bucket}» hat beim Anbieter schon jemand anderes. Bitte einen anderen Namen wählen.`);
    if (r.status !== 200) throw fail('Bucket anlegen', r);
    created = true;
  } else if (probe.status !== 200) {
    const known = denied(probe);
    if (!known && probe.status === 403) throw new S3Error(`Kein Zugriff auf den Bucket «${t.bucket}». Entweder fehlt dem Schlüssel das Recht, oder der Name gehört jemand anderem.`);
    throw fail('Bucket öffnen', probe);
  }
  if (lock && !(await lockEnabled(t))) {
    await s3Request(t, 'PUT', { query: { versioning: '' }, body: '<VersioningConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Status>Enabled</Status></VersioningConfiguration>' });
    await s3Request(t, 'PUT', { query: { 'object-lock': '' }, body: '<ObjectLockConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><ObjectLockEnabled>Enabled</ObjectLockEnabled></ObjectLockConfiguration>' });
    if (!(await lockEnabled(t)))
      throw new S3Error(
        created
          ? 'Dieser Speicher-Anbieter unterstützt keine Löschsperre (Object Lock). Bitte einen anderen Anbieter wählen.'
          : `Der Bucket «${t.bucket}» hat keine Löschsperre (Object Lock), und sie lässt sich nachträglich nicht einschalten. Trage einen neuen Bucket-Namen ein, CMX One legt ihn dann richtig an.`,
      );
  }
  return { created };
}

/** Liegt unter diesem Namen noch eine alte, verdeckte Version (gelöscht, aber gesperrt)? */
export async function hiddenObject(t: S3Target, key: string): Promise<boolean> {
  const r = await s3Request(t, 'GET', { query: { versions: '', prefix: key, 'max-keys': '10' } });
  return r.status === 200 && /<Version>/.test(r.body);
}

const RULE = 'cmx-one-alte-versionen';
/**
 * Mit Löschsperre bleibt von allem, was Kopia löscht, eine verdeckte alte Version. Diese Regeln (eine je Ordner) entfernen sie
 * nach Ablauf der Sperre; gesperrte Versionen rührt kein Anbieter an. Eigene Regeln des Buckets bleiben unverändert.
 * false = nicht gesetzt.
 */
export async function ensureCleanup(t: S3Target, prefixes: string[]): Promise<boolean> {
  const cur = await s3Request(t, 'GET', { query: { lifecycle: '' } });
  const ids = cur.status === 200 ? [...cur.body.matchAll(/<ID>([^<]*)<\/ID>/g)].map((m) => m[1]!) : [];
  const rules = cur.status === 200 ? (cur.body.match(/<Rule>/g) ?? []).length : 0;
  // fremde Regeln im Bucket: nichts überschreiben
  if (rules && (ids.length !== rules || ids.some((x) => !x.startsWith(RULE)))) return ids.some((x) => x.startsWith(RULE));
  if (prefixes.every((p) => cur.status === 200 && cur.body.includes(`<Prefix>${p}</Prefix>`))) return true;
  const rule = (prefix: string, i: number) =>
    `<Rule><ID>${RULE}${i ? `-${i + 1}` : ''}</ID><Filter><Prefix>${prefix}</Prefix></Filter><Status>Enabled</Status><Expiration><ExpiredObjectDeleteMarker>true</ExpiredObjectDeleteMarker></Expiration><NoncurrentVersionExpiration><NoncurrentDays>1</NoncurrentDays></NoncurrentVersionExpiration><AbortIncompleteMultipartUpload><DaysAfterInitiation>3</DaysAfterInitiation></AbortIncompleteMultipartUpload></Rule>`;
  const r = await s3Request(t, 'PUT', { query: { lifecycle: '' }, body: `<LifecycleConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${prefixes.map(rule).join('')}</LifecycleConfiguration>` });
  return r.status === 200;
}

/**
 * Beweis statt Annahme: kleine Datei einen Tag sperren und mit den eigenen Zugangsdaten endgültig zu löschen versuchen.
 * Nur wenn der Speicher das ablehnt, gilt die Löschsperre als wirksam. Die Datei räumt sich danach selbst weg.
 */
export async function proveLock(t: S3Target, prefix: string): Promise<void> {
  const key = `${prefix}cmx-loeschprobe/${randomUUID()}`;
  const put = await s3Request(t, 'PUT', {
    key,
    body: 'Löschprobe von CMX One',
    headers: { 'x-amz-object-lock-mode': 'COMPLIANCE', 'x-amz-object-lock-retain-until-date': new Date(Date.now() + 86_400_000).toISOString() },
  });
  if (put.status !== 200) throw fail('Löschprobe', put);
  const version = put.headers.get('x-amz-version-id');
  if (!version) throw new S3Error('Löschprobe: Der Bucket behält keine alten Versionen, die Löschsperre wirkt darum nicht.');
  const del = await s3Request(t, 'DELETE', { key, query: { versionId: version } });
  const still = await s3Request(t, 'GET', { key, query: { versionId: version } });
  if (del.status < 400 || still.status !== 200) throw new S3Error('Löschprobe nicht bestanden: Eine gesperrte Datei liess sich löschen. Dieser Speicher schützt die Sicherungen nicht.');
  await s3Request(t, 'DELETE', { key }); // nur verdecken; die Aufräumregel entfernt sie nach Ablauf
}
