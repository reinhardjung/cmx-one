import { assistantText, cleanLight, clipLight, displayTileIssues, EMPTY_TILE, isLightHtml, joinLight, lightEmpty, lightFromHtml, lightFromPlain, lightLines, lightMailHtml, lightPreview, lightToHtml, lightToPlain, linkUrls, normalizeDisplayOptions, unlinkUrls } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

/** Bild im Editor: Wert → HTML → Wert */
const roundtrip = (v: string) => lightFromHtml(lightToHtml(v));

describe('Einfacher Editor: Werte (Regel 102)', () => {
  it('reiner Text übersteht den Editor Zeichen für Zeichen', () => {
    for (const t of [
      'Eine Zeile',
      'Zeile 1\nZeile 2\n\nAbsatz\n\n\nmit zwei Leerzeilen',
      'ssh root@<server-ip> && echo "a < b > c" & exit',
      '<b>kein HTML, so getippt</b>',
      '  eingerückt\n\tTabulator\n    vier Leerzeichen',
      '&amp; und &nbsp; wörtlich',
      '\nleere erste Zeile',
      'Leerzeile am Ende\n',
      'geschütztes\u00a0Leerzeichen',
      '— Alex <alex@example.com>',
      '<p>sieht wie HTML aus',
    ])
      expect(lightToPlain(roundtrip(lightFromPlain(t)))).toBe(t);
    // ohne Formatierung bleibt es beim reinen Text
    expect(roundtrip('a\n\nb & <c>')).toBe('a\n\nb & <c>');
    expect(cleanLight('Hallo <script>x</script>')).toBe('Hallo <script>x</script>');
    expect(lightToHtml('Hallo <script>x</script>')).toBe('<p>Hallo &lt;script&gt;x&lt;/script&gt;</p>');
  });
  it('speichert HTML nur mit Formatierung und immer bereinigt', () => {
    expect(lightFromHtml('<div>a</div><div><br></div><div>b</div>')).toBe('a\n\nb');
    expect(lightFromHtml('a &amp; b')).toBe('a & b');
    expect(lightFromHtml('a <b>b</b>')).toBe('<p>a <strong>b</strong></p>');
    expect(lightFromHtml('<ul>\n  <li>eins</li>\n  <li>zwei</li>\n</ul>\n')).toBe('<ul><li>eins</li><li>zwei</li></ul>');
    expect(lightFromHtml('<li>lose</li>')).toBe('lose');
    expect(lightFromHtml('<b style="font-weight:normal"><p>a</p><p><i>b</i></p></b>')).toBe('<p>a</p><p><em>b</em></p>');
    const bad = lightFromHtml('<p onclick="x()"><b>A</b><script>alert(1)</script><img src=x onerror=alert(1)><a href="javascript:alert(1)">k</a></p>');
    expect(bad).toBe('<p><strong>A</strong><a>k</a></p>');
    expect(cleanLight('<p>x</p><img src=x onerror=alert(1)><iframe src=//e></iframe>')).toBe('x');
    for (const h of ['<p>a <strong>b</strong></p>', '<p>x</p><ul><li>a<ul><li>b</li></ul></li></ul>', '<strong>a<br>b</strong>', 'x<blockquote>q</blockquote>y']) {
      const v = lightFromHtml(h);
      expect(isLightHtml(v)).toBe(true);
      expect(cleanLight(v)).toBe(v);
      expect(roundtrip(v)).toBe(v);
    }
  });
  it('lesbarer Text mit Listen, Nummern und Link-Adressen', () => {
    const v = '<p>Hallo <strong>Welt</strong></p><p><br></p><ul><li>a</li><li>b</li></ul><ol><li>x</li><li>y</li></ol><p><a href="https://cmx.ch/a?b=1&amp;c=2">Seite</a> &amp; <a href="https://cmx.ch">https://cmx.ch</a></p>';
    expect(lightToPlain(v)).toBe('Hallo Welt\n\n• a\n• b\n1. x\n2. y\nSeite (https://cmx.ch/a?b=1&c=2) & https://cmx.ch');
    expect(lightPreview(v)).toBe('Hallo Welt • a • b 1. x 2. y Seite & https://cmx.ch');
    expect(lightPreview('a\nb')).toBe('a\nb');
    expect(lightEmpty('<p><br></p>')).toBe(true);
    expect(lightEmpty('  \n')).toBe(true);
    expect(lightEmpty(v)).toBe(false);
  });
  it('zusammensetzen, kürzen, fremder Text', () => {
    expect(joinLight(['a', 'b'], 1)).toBe('a\n\nb');
    expect(lightToPlain(joinLight(['Vorher <x>', '<p><strong>fett</strong></p>', 'nachher'], 1))).toBe('Vorher <x>\n\nfett\n\nnachher');
    const evil = lightFromPlain('<p><strong>Mail</strong></p>');
    expect(lightToPlain(evil)).toBe('<p><strong>Mail</strong></p>');
    const long = `<p><strong>${'x'.repeat(50)}</strong></p>`;
    expect(clipLight(long, 20)).toBe('x'.repeat(20));
    expect(clipLight(long, 200)).toBe(long);
  });
  it('Adressen im Text werden in der Anzeige zu Links, der Wert bleibt reiner Text', () => {
    const urls = (t: string) => [...linkUrls(lightToHtml(t)).matchAll(/<a data-auto href="([^"]*)"/g)].map((m) => m[1]);
    const t = 'Ereignis öffnen: https://secure.blumio.ch\nVorfall: https://a.ch/#/x?module=m&y=1. (https://b.ch/w_(z)) <https://c.ch> "https://d.ch", ftp://e.ch https://u:p@f.ch';
    expect(urls(t)).toEqual(['https://secure.blumio.ch', 'https://a.ch/#/x?module=m&amp;y=1', 'https://b.ch/w_(z)', 'https://c.ch', 'https://d.ch']);
    expect(lightFromHtml(unlinkUrls(linkUrls(lightToHtml(t))))).toBe(t);
    // eigene Links und Code bleiben, wie sie sind
    const own = lightToHtml('<p><a href="https://x.ch">https://x.ch</a> <code>https://y.ch</code></p>');
    expect(linkUrls(own)).toBe(own);
    expect(unlinkUrls(own)).toBe(own);
  });
  it('E-Mail nur mit HTML-Teil, wenn formatiert', () => {
    expect(lightMailHtml('nur Text')).toBeNull();
    expect(lightMailHtml('<p>a <strong>b</strong></p>')).toContain('<p style="margin:0">a <strong>b</strong></p>');
  });
  it('Druckzeilen', () => {
    expect(lightLines('<p>a <strong>b</strong></p><p><br></p><ol><li>x</li><li><em>y</em></li></ol><blockquote>q<br>r</blockquote>')).toEqual([
      { indent: 0, marker: '', runs: [{ text: 'a ', bold: false, italic: false }, { text: 'b', bold: true, italic: false }] },
      { indent: 0, marker: '', runs: [] },
      { indent: 1, marker: '1.', runs: [{ text: 'x', bold: false, italic: false }] },
      { indent: 1, marker: '2.', runs: [{ text: 'y', bold: false, italic: true }] },
      { indent: 1, marker: '', runs: [{ text: 'q', bold: false, italic: false }] },
      { indent: 1, marker: '', runs: [{ text: 'r', bold: false, italic: false }] },
    ]);
  });
});

/** Regel 102, Ausweitung 27.12.2026: Kacheltext, Empfangszeile und KI-Nachricht */
describe('Grenzen zählen den lesbaren Text', () => {
  const bold = (n: number) => `<p><strong>${'a'.repeat(n)}</strong></p>`;
  it('Kacheltext, Zeile am Empfang und Nachricht an die KI', () => {
    const tile = (text: string) => displayTileIssues({ ...EMPTY_TILE, name: 'T', source: 'general', metric: 'text', type: 'text', text }).filter((i) => i.field === 'text');
    expect(tile(bold(400))).toEqual([]);
    expect(tile(bold(401))).toHaveLength(1);
    expect(tile('<p><br></p>')).toHaveLength(1);
    expect(normalizeDisplayOptions({ line: '<p>Bitte <strong onclick="x()">läuten</strong></p><script>x</script>' }).line).toBe('<p>Bitte <strong>läuten</strong></p>');
    expect(normalizeDisplayOptions({ line: ' 1. Stock\n<b>so getippt</b> ' }).line).toBe('1. Stock\n<b>so getippt</b>');
    expect(assistantText(bold(4000))).toBe(bold(4000));
    expect(assistantText(bold(4001))).toBeNull();
    expect(assistantText('<p><br></p>')).toBeNull();
    expect(assistantText(' Hallo\nWelt ')).toBe('Hallo\nWelt');
  });
});
