import { ApiError, contactListName, createSelfSignedCertificate, PdfSignError, signPdf, toPem, type Contact, type SignCrypto, type SigningStatus } from '@cmx/contracts';
import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, randomUUID, sign as nodeSign, X509Certificate } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { open, seal } from '../auth/seal';
import { withTx, type Queryable } from '../db/pool';
import { loadRecords, requirePerm } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord } from '../engine/values';
import { contacts } from '../entities';
import { readJson, type Router } from '../http/http';

/** Altversion „PDF-Signatur (Zertifikat)“: eigenes Zertifikat je Instanz, privater Schlüssel nur verschlüsselt gespeichert. */
const MAX_PDF_BYTES = 20 * 1024 * 1024;
const VALID_YEARS = 5;
const aad = (id: string) => `signing_certificate:key:${id}`;

const keys = (actor: Actor) => {
  if (!actor.keys) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
  return actor.keys;
};

async function status(q: Queryable): Promise<SigningStatus> {
  const r = (await q.query('SELECT * FROM signing_certificate WHERE active')).rows[0];
  if (!r) return { certificate: null, enabled: false };
  return {
    enabled: r.enabled as boolean,
    certificate: {
      subject: r.subject as string,
      serial: r.serial as string,
      notBefore: new Date(r.not_before as string).toISOString(),
      notAfter: new Date(r.not_after as string).toISOString(),
      fingerprint: r.fingerprint as string,
      pem: toPem(new Uint8Array(r.cert_der as Buffer)),
      createdAt: new Date(r.created_at as string).toISOString(),
    },
  };
}

/**
 * Signiert ein PDF, wenn die Signatur eingeschaltet ist (wie der E-Mail-Versand im Browser); ausgeschaltet bzw. ohne
 * Zertifikat bleibt das PDF unverändert. Eingeschaltet, aber nicht möglich (abgelaufen, Schlüssel) → Fehler, kein Versand.
 * Für den Rechnungslauf der Abos (20.12.2026).
 */
export async function signIfEnabled(q: Queryable, ring: NonNullable<Actor['keys']> | null, pdf: Uint8Array, reason: string): Promise<Uint8Array> {
  const row = (await q.query('SELECT id, subject, cert_der, key_enc, enabled, not_after FROM signing_certificate WHERE active')).rows[0];
  if (!row || !row.enabled) return pdf;
  if (new Date(row.not_after as string) < new Date()) throw new Error('Das Signaturzertifikat ist abgelaufen');
  if (!ring) throw new Error('Instanzschlüssel fehlt');
  {
    const key = createPrivateKey({ key: open(ring.sharedKey(), row.key_enc as Buffer, aad(row.id as string)), format: 'der', type: 'pkcs8' });
    const crypto: SignCrypto = { sha256: async (d) => new Uint8Array(createHash('sha256').update(d).digest()), sign: async (d) => new Uint8Array(nodeSign('sha256', d, key)) };
    const cn = /CN=([^,\n]+)/.exec(row.subject as string)?.[1];
    return await signPdf(pdf, { certificate: new Uint8Array(row.cert_der as Buffer), crypto, reason: reason.slice(0, 200), signer: cn });
  }
}

/** Inhaber: eigene Firma (Belegaussteller) mit Land der Standardadresse, sonst „CMX One“. */
async function owner(q: Queryable, actor: Actor) {
  const id = (await q.query('SELECT id FROM contact WHERE is_own_company AND deleted_at IS NULL LIMIT 1')).rows[0]?.id as string | undefined;
  const c = id ? (await loadRecords<Contact>(q, contacts as never, [id], actor))[0] : undefined;
  const nameOf = c ? contactListName(c) : '';
  const country = c?.addresses.find((a) => a.isDefault)?.countryCode ?? c?.addresses[0]?.countryCode;
  return { commonName: nameOf || 'CMX One', organization: nameOf || undefined, country };
}

export function registerSigningRoutes(r: Router, { db }: AppDeps): void {
  r.get('/api/v1/signing', async (req) => {
    requirePerm(actorOf(req), 'receipts.read');
    return status(db);
  });

  /* Zertifikat erzeugen/erneuern: das bisherige bleibt zur Nachvollziehbarkeit gespeichert, wird aber inaktiv */
  r.post('/api/v1/signing/certificate', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const ring = keys(actor);
    return withTx(db, async (tx) => {
      const subject = await owner(tx, actor);
      const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 3072 });
      const crypto: SignCrypto = { sha256: async (d) => new Uint8Array(createHash('sha256').update(d).digest()), sign: async (d) => new Uint8Array(nodeSign('sha256', d, privateKey)) };
      const serial = randomBytes(16);
      serial[0] = serial[0]! & 0x7f;
      const notBefore = new Date(Date.now() - 60_000);
      const notAfter = new Date(notBefore);
      notAfter.setUTCFullYear(notAfter.getUTCFullYear() + VALID_YEARS);
      const der = Buffer.from(await createSelfSignedCertificate({ subject, spki: new Uint8Array(publicKey.export({ type: 'spki', format: 'der' })), serial, notBefore, notAfter, crypto }));
      const x = new X509Certificate(der);
      if (!x.verify(publicKey)) throw new ApiError('validation', 'Zertifikat konnte nicht erzeugt werden.');
      const id = randomUUID();
      const prev = (await tx.query('SELECT enabled FROM signing_certificate WHERE active')).rows[0];
      await tx.query('UPDATE signing_certificate SET active = false WHERE active');
      await tx.query(
        `INSERT INTO signing_certificate (id, created_by, subject, serial, not_before, not_after, fingerprint, cert_der, key_enc, enabled)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [id, actor.user.id, x.subject.replace(/\n/g, ', '), serial.toString('hex').toUpperCase(), notBefore, notAfter, x.fingerprint256, der, seal(ring.sharedKey(), privateKey.export({ type: 'pkcs8', format: 'der' }), aad(id)), prev ? prev.enabled : true],
      );
      await audit(tx, actor, 'settings', id, prev ? 'update' : 'create', `Signaturzertifikat ${prev ? 'erneuert' : 'erzeugt'} (${subject.commonName}, gültig bis ${notAfter.toISOString().slice(0, 10)})`);
      return status(tx);
    });
  });

  r.post('/api/v1/signing/enabled', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const b = await req.body();
    if (!isRecord(b) || typeof b.enabled !== 'boolean') throw new ApiError('validation', 'Ein/Aus erwartet.');
    return withTx(db, async (tx) => {
      const u = await tx.query('UPDATE signing_certificate SET enabled = $1 WHERE active', [b.enabled]);
      if (!u.rowCount) throw new ApiError('validation', 'Zuerst ein Signaturzertifikat erzeugen.');
      await audit(tx, actor, 'settings', actor.user.id, 'update', `PDF-Signatur ${b.enabled ? 'eingeschaltet' : 'ausgeschaltet'}`);
      return status(tx);
    });
  });

  r.post('/api/v1/signing/sign', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'receipts.write');
    const b = await readJson(req.raw, Math.ceil(MAX_PDF_BYTES * 1.4));
    if (!isRecord(b) || typeof b.pdf !== 'string' || typeof b.fileName !== 'string' || typeof b.reason !== 'string') throw new ApiError('validation', 'PDF fehlt.');
    const pdf = Buffer.from(b.pdf, 'base64');
    if (!pdf.length || pdf.length > MAX_PDF_BYTES || pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new ApiError('validation', 'Ungültige PDF-Datei.');
    const row = (await db.query('SELECT id, subject, cert_der, key_enc, enabled, not_after FROM signing_certificate WHERE active')).rows[0];
    if (!row) throw new ApiError('validation', 'Noch kein Signaturzertifikat – bitte in den Einstellungen erzeugen.');
    if (!row.enabled) throw new ApiError('validation', 'Die PDF-Signatur ist ausgeschaltet.');
    if (new Date(row.not_after as string) < new Date()) throw new ApiError('validation', 'Das Signaturzertifikat ist abgelaufen. Bitte erneuern.');
    const key = createPrivateKey({ key: open(keys(actor).sharedKey(), row.key_enc as Buffer, aad(row.id as string)), format: 'der', type: 'pkcs8' });
    const crypto: SignCrypto = { sha256: async (d) => new Uint8Array(createHash('sha256').update(d).digest()), sign: async (d) => new Uint8Array(nodeSign('sha256', d, key)) };
    let signed: Uint8Array;
    try {
      const cn = /CN=([^,\n]+)/.exec(row.subject as string)?.[1];
      signed = await signPdf(new Uint8Array(pdf), { certificate: new Uint8Array(row.cert_der as Buffer), crypto, reason: b.reason.slice(0, 200), signer: cn });
    } catch (e) {
      if (e instanceof PdfSignError) throw new ApiError('validation', e.message);
      throw e;
    }
    await audit(db, actor, 'settings', row.id as string, 'update', `PDF signiert: ${b.fileName.replace(/[\u0000-\u001f]/g, '').slice(0, 200)}`);
    return { pdf: Buffer.from(signed).toString('base64') };
  });
}
