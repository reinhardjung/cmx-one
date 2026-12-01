import { plainTextToHtml, richTextToPlain, safeLink, sanitizeRichText } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

describe('Rich-Text-Beschreibung (Altversion RichText)', () => {
  it('lässt die Erlaubnisliste stehen und vereinheitlicht b/i/div', () => {
    expect(sanitizeRichText('<p>Hallo <b>fett</b> <i>kursiv</i></p><ul><li>eins</li><li>zwei</li></ul>')).toBe('<p>Hallo <strong>fett</strong> <em>kursiv</em></p><ul><li>eins</li><li>zwei</li></ul>');
    expect(sanitizeRichText('<div>Zeile<br/>zwei</div>')).toBe('<p>Zeile<br>zwei</p>');
    expect(sanitizeRichText('<blockquote>Zitat</blockquote><pre><code>x = 1</code></pre>')).toBe('<blockquote>Zitat</blockquote><pre><code>x = 1</code></pre>');
  });
  it('entfernt Skripte, Stile, Ereignis-Attribute, Bilder und unsichere Links', () => {
    const bad = sanitizeRichText('<p onclick="x()" style="color:red">A<script>alert(1)</script><img src=x onerror=alert(1)><style>p{}</style><iframe src="//e"></iframe>B</p>');
    expect(bad).toBe('<p>AB</p>');
    expect(sanitizeRichText('<a href="javascript:alert(1)">x</a>')).toBe('<a>x</a>');
    expect(sanitizeRichText('<a href="https://user:pw@example.com">x</a>')).toBe('<a>x</a>');
    expect(sanitizeRichText('<a href="https://example.com/?a=1&amp;b=2" class="k">x</a>')).toBe('<a href="https://example.com/?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">x</a>');
    expect(sanitizeRichText('<svg><script>x</script><p>in svg</p></svg><p>ok</p>')).toBe('<p>ok</p>');
    expect(sanitizeRichText('<p>"><scr<script>ipt>alert(1)</script></p>')).not.toMatch(/<script/i);
    expect(sanitizeRichText('<!-- <script>x</script> --><p>t</p>')).toBe('<p>t</p>');
    expect(safeLink('http://cmx.local/a')).toBe(true);
    expect(safeLink('ftp://x')).toBe(false);
  });
  it('schliesst offene Elemente, ignoriert verwaiste Endtags, maskiert Text', () => {
    expect(sanitizeRichText('<p><strong>offen')).toBe('<p><strong>offen</strong></p>');
    expect(sanitizeRichText('</em><p>a < b & c</p>')).toBe('<p>a &lt; b &amp; c</p>');
    expect(sanitizeRichText('<p>&nbsp;&amp;</p>')).toBe('<p>&nbsp;&amp;</p>');
    expect(sanitizeRichText('<p><foo>bar</foo></p>')).toBe('<p>bar</p>');
    expect(sanitizeRichText('<p>a<ul><li>b</li></ul></p>')).toBe('<p>a</p><ul><li>b</li></ul>');
    expect(sanitizeRichText('<ul><li><p>x</p><ul><li>y</li></ul></li></ul>')).toBe('<ul><li><p>x</p><ul><li>y</li></ul></li></ul>');
  });
  it('übernimmt Klartext als Absätze und liefert lesbaren Text zurück', () => {
    expect(plainTextToHtml('Zeile 1\nZeile 2\n\nAbsatz & <mehr>')).toBe('<p>Zeile 1<br>Zeile 2</p><p>Absatz &amp; &lt;mehr&gt;</p>');
    expect(sanitizeRichText('nur Text')).toBe('<p>nur Text</p>');
    expect(richTextToPlain('<p>Hallo <strong>Welt</strong></p><ul><li>a</li><li>b</li></ul><p>x &amp; y</p>')).toBe('Hallo Welt\n• a\n• b\n\nx & y');
    expect(richTextToPlain('alter Klartext')).toBe('alter Klartext');
  });
});
