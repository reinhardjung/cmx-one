import { htmlText, isOfficeFile, officeText, textFormat, textSnippet, writeZip } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';
import { MockDb } from '../../apps/web/src/adapters/mock/db';
import { createMockApi } from '../../apps/web/src/adapters/mock/mock-api';

/** 6.4 Texterkennung: gemeinsame Regeln (Server + Frontend Edition) wie Altversion TextExtractor. */
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const read = (files: Record<string, string>) => [Object.keys(files), (n: string) => files[n] ?? null] as const;

describe('Texterkennung – Regeln', () => {
  it('Formate wie Altversion; Office-Formate für „Lokal bearbeiten“', () => {
    expect(textFormat('a.pdf', 'application/pdf')).toBe('pdf');
    expect(textFormat('a.jpg', 'image/jpeg')).toBe('image');
    expect(textFormat('a.svg', 'image/svg+xml')).toBe('');
    expect(textFormat('a.csv', 'text/csv; charset=utf-8')).toBe('text');
    expect(textFormat('a.html', 'text/html')).toBe('html');
    expect(textFormat('a.docx', DOCX)).toBe('docx');
    expect(textFormat('a.xlsx', 'application/octet-stream')).toBe('xlsx');
    expect(textFormat('a.docx', 'video/mp4')).toBe('');
    expect(textFormat('a.doc', 'application/msword')).toBe('');
    expect(isOfficeFile('Budget.XLSX')).toBe(true);
    expect(isOfficeFile('Präsentation.key')).toBe(true);
    expect(isOfficeFile('Datei.docx.pdf', 'application/pdf')).toBe(false);
    expect(isOfficeFile('bild.png', 'image/png')).toBe(false);
  });

  it('Office-Text: Absätze, Tabulatoren, gemeinsame Zeichenfolgen; DTD wird abgelehnt', () => {
    expect(officeText('docx', ...read({ 'word/document.xml': '<w:p><w:r><w:t>A</w:t></w:r><w:r><w:tab/><w:t>B &lt;C&gt;</w:t></w:r></w:p><w:p><w:pPr/><w:t>Zeile 2</w:t></w:p>' }))).toBe('A\tB <C>\nZeile 2');
    expect(officeText('xlsx', ...read({ 'xl/sharedStrings.xml': '<si><t>Name</t></si>', 'xl/worksheets/sheet2.xml': '<row><c><v>2</v></c></row>', 'xl/worksheets/sheet10.xml': '<row><c><v>10</v></c></row>', 'xl/worksheets/sheet1.xml': '<row><c t="s"><v>0</v></c><c><v>5</v></c></row>' }))).toBe('Name\t5\n2\n10');
    expect(() => officeText('xlsx', ...read({ 'xl/worksheets/sheet1.xml': '<row><c t="s"><v>9</v></c></row>' }))).toThrow('Ungültiger Tabellenwert');
    expect(officeText('odt', ...read({ 'content.xml': '<text:h>Titel</text:h><text:p>a<text:s/>b<text:line-break/>c</text:p>' }))).toBe('Titel\na b\nc');
    expect(() => officeText('docx', ...read({ 'word/document.xml': '<!DOCTYPE x><w:p/>' }))).toThrow('Ungültiger Dokumentinhalt');
    expect(() => officeText('pptx', ...read({}))).toThrow('keinen Textbereich');
    expect(htmlText('<h1>Titel</h1><script>x()</script><p>A&amp;B&#x2013;C</p>')).toBe('Titel\nA&B–C');
    expect(textSnippet(`${'x '.repeat(100)}Treffer hier ${'y '.repeat(200)}`, 'treffer', 40)).toMatch(/^…x x .*Treffer hier y.*…$/);
  });
});

describe('Texterkennung – Frontend Edition', () => {
  it('Office-Datei: Text übernommen und per Volltext gefunden; PDF ohne Server nicht unterstützt', async () => {
    sessionStorage.clear();
    const db = new MockDb();
    db.setControls({ latency: 0 });
    const api = createMockApi(db);
    const docx = new Uint8Array(await writeZip([{ name: 'word/document.xml', data: new TextEncoder().encode('<w:p><w:t>Mietvertrag Lagerhalle</w:t></w:p>') }]));
    const f = await api.files.upload(new File([docx], 'Vertrag.docx', { type: DOCX }), { area: 'office' });
    const pdf = await api.files.upload(new File(['%PDF'], 'scan.pdf', { type: 'application/pdf' }), {});
    await new Promise((r) => setTimeout(r, 200));
    expect(await api.files.processing(f.id)).toMatchObject({ status: 'not_needed', chars: 22 });
    expect(await api.files.processing(pdf.id)).toMatchObject({ status: 'unsupported', error: 'Texterkennung (OCR) ist in der Frontend Edition nicht verfügbar.' });
    expect((await api.files.list({ page: 1, pageSize: 20, search: 'Lagerhalle' })).items.map((x) => x.name)).toEqual(['Vertrag.docx']);
    expect((await api.files.reprocess(f.id)).status).toBe('queued');
  });
});
