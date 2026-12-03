import { writeZip } from '@cmx/contracts';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { processNextText } from '../../apps/server/src/documents/worker';
import { imageSize, zipReader } from '../../apps/server/src/documents/extract';
import { Client, startServer } from './helpers';

/** 6.4 DMS/OCR wie Altversion: Texterkennung mit Ersatzwerkzeugen (tests/server/fake-ocr), Volltextsuche, Grenzen. */
const FAKE = resolve('tests/server/fake-ocr');
const enc = new TextEncoder();
const zip = async (files: Record<string, string>) => Buffer.from(await writeZip(Object.entries(files).map(([name, s]) => ({ name, data: enc.encode(s) }))));
const png = (w: number, h: number, text: string) => {
  const b = Buffer.alloc(33);
  b.writeUInt32BE(0x89504e47, 0);
  b.writeUInt32BE(0x0d0a1a0a, 4);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return Buffer.concat([b, Buffer.from(`\nOCRTEXT=${text}\n`)]);
};
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

async function setup(binDir = FAKE) {
  const s = await startServer({ ocr: { binDir, languages: 'deu+eng', timeoutSeconds: 30 } });
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  const drain = async () => {
    while (await processNextText(s.db, s.config));
  };
  return { s, c, api, drain };
}

describe('6.4 Texterkennung und Volltextsuche', () => {
  it('Text, HTML und Office (docx/xlsx/odt/pptx): vorhandener Text übernommen, Volltextsuche mit Ausschnitt', async () => {
    const { api, drain } = await setup();
    const docx = await zip({
      '[Content_Types].xml': '<Types/>',
      'word/document.xml':
        '<w:document xmlns:w="x"><w:body><w:p><w:pPr/><w:r><w:t>Mietvertrag Werkstatt</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Kündigungsfrist </w:t></w:r><w:r><w:t>drei Monate &amp; Kaution</w:t></w:r></w:p></w:body></w:document>',
    });
    const xlsx = await zip({
      'xl/sharedStrings.xml': '<sst><si><t>Budgetposten</t></si><si><r><t>Server</t></r><r><t>miete</t></r></si></sst>',
      'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row><c t="s"><v>0</v></c><c><v>1200</v></c></row><row><c t="s"><v>1</v></c><c t="inlineStr"><is><t>Zürich</t></is></c></row></sheetData></worksheet>',
    });
    const odt = await zip({ 'content.xml': '<office:document-content xmlns:text="t"><text:h>Protokoll</text:h><text:p>Sitzung<text:s/>Vorstand</text:p></office:document-content>' });
    const pptx = await zip({ 'ppt/slides/slide2.xml': '<p:sld><a:p><a:r><a:t>Folie zwei</a:t></a:r></a:p></p:sld>', 'ppt/slides/slide1.xml': '<p:sld><a:p><a:r><a:t>Folie eins</a:t></a:r></a:p></p:sld>' });
    const files = [
      await api.files.upload(new File(['Notiz zur Wärmepumpe, Seriennummer WP-4711'], 'notiz.txt', { type: 'text/plain' }), {}),
      await api.files.upload(new File(['<html><style>.x{}</style><p>Offerte &uuml;ber Glasfaser</p><script>alert(1)</script></html>'], 'seite.html', { type: 'text/html' }), {}),
      await api.files.upload(new File([docx], 'Vertrag.docx', { type: DOCX }), { area: 'office' }),
      await api.files.upload(new File([xlsx], 'Budget.xlsx', { type: 'application/octet-stream' }), {}),
      await api.files.upload(new File([odt], 'Protokoll.odt', { type: 'application/vnd.oasis.opendocument.text' }), {}),
      await api.files.upload(new File([pptx], 'Folien.pptx', { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }), {}),
      await api.files.upload(new File(['binär'], 'daten.bin', { type: 'application/octet-stream' }), {}),
    ];
    expect((await api.files.processing(files[0]!.id)).status).toBe('queued');
    await drain();
    const st = await Promise.all(files.map((f) => api.files.processing(f.id)));
    expect(st.map((x) => x.status)).toEqual(['not_needed', 'not_needed', 'not_needed', 'not_needed', 'not_needed', 'not_needed', 'unsupported']);
    expect(st[0]!.chars).toBeGreaterThan(20);
    const hits = async (q: string) => (await api.files.list({ page: 1, pageSize: 50, search: q })).items.map((f) => f.name);
    expect(await hits('WP-4711')).toEqual(['notiz.txt']);
    expect(await hits('Glasfaser')).toEqual(['seite.html']);
    expect(await hits('alert')).toEqual([]);
    expect(await hits('drei Monate & Kaution')).toEqual(['Vertrag.docx']);
    expect(await hits('Servermiete')).toEqual(['Budget.xlsx']);
    expect(await hits('Zürich')).toEqual(['Budget.xlsx']);
    expect(await hits('Sitzung Vorstand')).toEqual(['Protokoll.odt']);
    expect(await hits('Folie eins\nFolie zwei')).toEqual(['Folien.pptx']); // Folien in Reihenfolge
    expect(await hits('Folie zwei')).toEqual(['Folien.pptx']);
    // globale Suche: Treffer im Text mit Ausschnitt
    const g = await api.search('Kündigungsfrist');
    expect(g.find((h) => h.title === 'Vertrag.docx')?.subtitle).toMatch(/^Datei · .*Kündigungsfrist drei Monate & Kaution/);
  });

  it('PDF: vorhandener Text, fehlende Seiten per OCR, „Texterkennung erzwingen“, Grenzen und Fehler', async () => {
    const { api, drain } = await setup();
    const up = (name: string, body: string) => api.files.upload(new File([body], name, { type: 'application/pdf' }), { area: 'dms' });
    const full = await up('voll.pdf', '%PDF-1.4\n%FAKE-PAGES:2\n%FAKE-TEXT1:Rechnung Nr. 42\n%FAKE-TEXT2:Zahlbar in 30 Tagen\n%FAKE-OCR1:OCR eins\n%FAKE-OCR2:OCR zwei\n');
    const scan = await up('scan.pdf', '%PDF-1.4\n%FAKE-PAGES:2\n%FAKE-TEXT1:Deckblatt\n%FAKE-OCR2:Gescannte Quittung Bäckerei Meier\n');
    const locked = await up('geschützt.pdf', '%PDF-1.4\n%FAKE-PAGES:1\n%FAKE-ENCRYPTED\n');
    const huge = await up('riesig.pdf', '%PDF-1.4\n%FAKE-PAGES:101\n');
    const broken = await up('kaputt.pdf', 'kein pdf');
    await drain();
    expect(await api.files.processing(full.id)).toMatchObject({ status: 'not_needed', error: null });
    expect(await api.files.processing(scan.id)).toMatchObject({ status: 'done' });
    expect((await api.files.list({ page: 1, pageSize: 20, search: 'Bäckerei Meier' })).items.map((f) => f.name)).toEqual(['scan.pdf']);
    expect((await api.files.list({ page: 1, pageSize: 20, search: 'Deckblatt' })).items.map((f) => f.name)).toEqual(['scan.pdf']);
    expect(await api.files.processing(locked.id)).toMatchObject({ status: 'failed', error: 'PDF ist verschlüsselt oder überschreitet die Seitengrenze' });
    expect((await api.files.processing(huge.id)).status).toBe('failed');
    expect(await api.files.processing(broken.id)).toMatchObject({ status: 'failed', error: 'Dokument konnte nicht sicher verarbeitet werden' });
    // erzwingen: alle Seiten per OCR
    expect((await api.files.reprocess(full.id, true)).status).toBe('queued');
    await drain();
    expect(await api.files.processing(full.id)).toMatchObject({ status: 'done' });
    expect((await api.files.list({ page: 1, pageSize: 20, search: 'OCR zwei' })).items.map((f) => f.name)).toEqual(['voll.pdf']);
    expect((await api.files.list({ page: 1, pageSize: 20, search: 'Rechnung Nr. 42' })).items).toEqual([]);
    expect((await api.audit('file', full.id)).map((h) => h.summary)).toContain('Texterkennung erzwungen');
  });

  it('Bilder per OCR, Bildgrösse begrenzt; neue Version plant neu ein, alter Text wird nicht mehr gefunden', async () => {
    const { api, drain } = await setup();
    const img = await api.files.upload(new File([png(800, 600, 'Quittung Tankstelle 84.50')], 'beleg.png', { type: 'image/png' }), {});
    const bomb = await api.files.upload(new File([png(100_000, 100_000, 'nie')], 'bombe.png', { type: 'image/png' }), {});
    await drain();
    expect(await api.files.processing(img.id)).toMatchObject({ status: 'done', revision: 1 });
    expect(await api.files.processing(bomb.id)).toMatchObject({ status: 'failed', error: 'Bildgrösse überschreitet die Verarbeitungsgrenze' });
    const hits = async (q: string) => (await api.files.list({ page: 1, pageSize: 20, search: q })).items.map((f) => f.name);
    expect(await hits('Tankstelle')).toEqual(['beleg.png']);
    const v2 = await api.files.replaceContent(img.id, new File([png(800, 600, 'Quittung Parkhaus 12.00')], 'x.png', { type: 'image/png' }), img.version);
    expect(await api.files.processing(img.id)).toMatchObject({ status: 'queued', revision: 2 });
    expect(await hits('Tankstelle')).toEqual([]);
    await drain();
    expect(await hits('Parkhaus')).toEqual(['beleg.png']);
    expect(v2.revision).toBe(2);
  });

  it('ohne installierte Werkzeuge: PDF/Bilder „nicht unterstützt“ mit Hinweis, Text- und Office-Dateien weiter durchsuchbar', async () => {
    const { api, drain } = await setup(await mkdtemp(join(tmpdir(), 'cmx-no-ocr-')));
    const p = await api.files.upload(new File(['%PDF-1.4\n%FAKE-PAGES:1\n'], 'a.pdf', { type: 'application/pdf' }), {});
    await api.files.upload(new File(['Stichwort Hagelschaden'], 'b.txt', { type: 'text/plain' }), {});
    await drain();
    expect(await api.files.processing(p.id)).toMatchObject({ status: 'unsupported', error: 'Texterkennung (OCR) ist auf diesem Server nicht installiert.' });
    expect((await api.files.list({ page: 1, pageSize: 20, search: 'Hagelschaden' })).items.map((f) => f.name)).toEqual(['b.txt']);
  });

  it('unsichere Office-Archive und XML mit DTD werden abgelehnt; Rechte', async () => {
    const { s, api, drain } = await setup();
    const traversal = await api.files.upload(new File([await zip({ '../evil.xml': 'x', 'word/document.xml': '<w:p><w:t>x</w:t></w:p>' })], 'a.docx', { type: DOCX }), {});
    const xxe = await api.files.upload(new File([await zip({ 'word/document.xml': '<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><w:p><w:t>&e;</w:t></w:p>' })], 'b.docx', { type: DOCX }), {});
    await drain();
    expect(await api.files.processing(traversal.id)).toMatchObject({ status: 'failed', error: 'Unsicheres Office-Archiv' });
    expect(await api.files.processing(xxe.id)).toMatchObject({ status: 'failed', error: 'Ungültiger Dokumentinhalt' });
    // Zip-Bombe: angegebene entpackte Grösse über der Grenze
    const big = Buffer.from(await zip({ 'word/document.xml': 'x' }));
    const cd = big.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    big.writeUInt32LE(200 * 1024 * 1024, cd + 24);
    expect(() => zipReader(big)).toThrow('Unsicheres Office-Archiv');
    expect(imageSize(png(3, 4, ''))).toEqual({ w: 3, h: 4 });
    const ro = new Client(s.url);
    await ro.login('readonly');
    await expect(ro.api().files.reprocess(xxe.id)).rejects.toMatchObject({ code: 'forbidden' });
    expect((await ro.api().files.processing(xxe.id)).status).toBe('failed');
  });

  it('DMS-Angaben: Dokumenttyp, Korrespondent, Dokumentdatum, Beschreibung speichern und durchsuchen', async () => {
    const { api } = await setup();
    const f = await api.files.upload(new File(['x'], 'brief.pdf', { type: 'application/pdf' }), { area: 'dms' });
    const { id, version, createdAt, updatedAt, createdBy, updatedBy, deletedAt, archived, ...rest } = f;
    void [createdAt, updatedAt, createdBy, updatedBy, deletedAt, archived];
    const saved = await api.files.save({ id, expectedVersion: version, data: { ...rest, documentTypeId: 'tmp:typ', correspondent: 'Steueramt Zürich', documentDate: '2026-11-30', description: 'Veranlagung 2025' }, pendingLookups: [{ tempId: 'tmp:typ', type: 'file.documentType', label: 'Steuern' }] });
    expect(saved).toMatchObject({ correspondent: 'Steueramt Zürich', documentDate: '2026-11-30', description: 'Veranlagung 2025' });
    expect(saved.documentTypeId).toMatch(/^[0-9a-f-]{36}$/);
    expect((await api.files.list({ page: 1, pageSize: 20, search: 'Steueramt' })).items.map((x) => x.id)).toEqual([id]);
    expect((await api.files.list({ page: 1, pageSize: 20, search: 'Veranlagung' })).items.map((x) => x.id)).toEqual([id]);
    await expect(api.files.save({ id, expectedVersion: saved.version, data: { ...rest, correspondent: 'x'.repeat(256) }, pendingLookups: [] })).rejects.toMatchObject({ code: 'validation' });
  });
});
