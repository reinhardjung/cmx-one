import { createSelfSignedCertificate, pdfSignatureParts, PdfDocument, signPdf, PdfSignError, toPem, type SignCrypto } from '@cmx/contracts';
import { createHash, generateKeyPairSync, sign as nodeSign, verify, X509Certificate } from 'node:crypto';
import { describe, expect, it } from 'vitest';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const crypto: SignCrypto = {
  sha256: async (d) => new Uint8Array(createHash('sha256').update(d).digest()),
  sign: async (d) => new Uint8Array(nodeSign('sha256', d, privateKey)),
};
const spki = new Uint8Array(publicKey.export({ type: 'spki', format: 'der' }));

describe('PDF-Signatur mit eigenem Zertifikat (Altversion 3.4)', () => {
  it('erzeugt ein gültiges selbstsigniertes X.509-Zertifikat', async () => {
    const der = await createSelfSignedCertificate({ subject: { commonName: 'Muster Treuhand AG', organization: 'Muster Treuhand AG', country: 'CH' }, spki, serial: Uint8Array.from([0x8a, 1, 2, 3, 4, 5, 6, 7]), notBefore: new Date('2026-12-01T00:00:00Z'), notAfter: new Date('2031-12-01T00:00:00Z'), crypto });
    const cert = new X509Certificate(Buffer.from(der));
    expect(cert.subject).toContain('CN=Muster Treuhand AG');
    expect(cert.subject).toContain('C=CH');
    expect(cert.issuer).toBe(cert.subject);
    expect(cert.verify(publicKey)).toBe(true);
    expect(cert.keyUsage ?? []).toEqual(expect.arrayContaining(['1.3.6.1.4.1.311.10.3.12']));
    expect(new Date(cert.validTo).getUTCFullYear()).toBe(2031);
    expect(toPem(der)).toMatch(/^-----BEGIN CERTIFICATE-----\n[A-Za-z0-9+/=\n]+-----END CERTIFICATE-----\n$/);
  });

  it('signiert die PDF als inkrementelles Update; Hash und RSA-Signatur sind prüfbar', async () => {
    const der = await createSelfSignedCertificate({ subject: { commonName: 'CMX Test' }, spki, serial: Uint8Array.of(1), notBefore: new Date('2026-01-01Z'), notAfter: new Date('2030-01-01Z'), crypto });
    const doc = new PdfDocument({ title: 'Rechnung' });
    doc.addPage().text(50, 50, 'Rechnung RE-2026-0001');
    const plain = doc.toBytes();
    const signed = await signPdf(plain, { certificate: der, crypto, signingTime: new Date('2026-12-01T10:00:00Z'), reason: 'Beleg', signer: 'CMX Test' });
    // Original unverändert vorne, Update dahinter
    expect(Buffer.from(signed.subarray(0, plain.length)).equals(Buffer.from(plain))).toBe(true);
    const text = Buffer.from(signed).toString('latin1');
    expect(text).toContain('/SubFilter /adbe.pkcs7.detached');
    expect(text).toContain('/AcroForm << /Fields [');
    expect(text).toMatch(/\/Prev \d+ >>\nstartxref\n\d+\n%%EOF\n$/);
    const parts = pdfSignatureParts(signed)!;
    expect(parts.byteRange[0]).toBe(0);
    expect(parts.byteRange[2]! + parts.byteRange[3]!).toBe(signed.length);
    // CMS zerlegen: signierte Attribute, messageDigest, Signatur
    const cms = Buffer.from(parts.cms);
    const digest = createHash('sha256').update(parts.signed).digest();
    expect(cms.includes(digest)).toBe(true);
    const attrsStart = cms.indexOf(Buffer.from([0xa0])) ; // erstes [0] = SignedData-Hülle
    expect(attrsStart).toBeGreaterThan(0);
    // signierte Attribute suchen: [0] IMPLICIT SET direkt nach digestAlgorithm im SignerInfo
    const sigAlgo = Buffer.from([0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00]);
    const rsaAt = cms.lastIndexOf(sigAlgo);
    const signature = cms.subarray(rsaAt + sigAlgo.length + 4); // 04 82 01 00 + 256 Byte
    expect(signature.length).toBe(256);
    const shaAlgo = Buffer.from([0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05, 0x00]);
    const attrsAt = cms.lastIndexOf(shaAlgo, rsaAt) + shaAlgo.length;
    const signedAttrs = Buffer.from(cms.subarray(attrsAt, rsaAt));
    signedAttrs[0] = 0x31; // für die Prüfung als SET kodiert
    expect(verify('sha256', signedAttrs, publicKey, signature)).toBe(true);
    // Manipulation des Inhalts wird erkannt (Hash passt nicht mehr)
    const tampered = new Uint8Array(signed);
    tampered[100] = tampered[100]! ^ 1;
    expect(createHash('sha256').update(pdfSignatureParts(tampered)!.signed).digest().equals(digest)).toBe(false);
    await expect(signPdf(signed, { certificate: der, crypto })).rejects.toBeInstanceOf(PdfSignError);
  });
});
