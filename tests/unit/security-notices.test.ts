import { describe, expect, it } from 'vitest';
import { noticeDate, parseNotices } from '../../apps/server/src/notices/parse';

/** Aktuelle Warnungen des BACS (Regel 126, 24.12.2026) */
const PAGE = 'https://www.bacs.admin.ch/de/aktuelle-vorfaelle';
const entry = (date: string, title: string, href: string) => `<li><img src="/x.jpg"><p>${date}</p><h3><span>${title}</span></h3><p>Am 3. Mai 2026 geschah etwas.</p><a class="x>y" href="${href}">Mehr über «${title}»</a></li>`;

describe('Meldungen des BACS lesen', () => {
  it('Datum in beiden Schreibweisen, nur gültige Tage', () => {
    expect(noticeDate('18. November 2026')).toBe('2026-11-18');
    expect(noticeDate('1. März 2026')).toBe('2026-03-01');
    expect(noticeDate('8.12.2026')).toBe('2026-12-08');
    expect(['31. Februar 2026', '3. Foo 2026', 'Am 3. Mai 2026', '18. November'].map(noticeDate)).toEqual([null, null, null, null]);
  });

  it('Datum, Überschrift, dann Link; Navigation, fremde Links und Skripte zählen nicht', () => {
    const html = `<nav><h2>Menü</h2><a href="/de/kontakt-bacs">Kontakt</a></nav><script>"<h3>Falsch</h3>"</script><ul>
      ${entry('18. November 2026', 'Schwachstelle in A &amp; B', 'https://www.bacs.admin.ch/de/warnung-a-de')}
      ${entry('17.11.2026', 'Zweite&nbsp;Meldung', '/de/warnung-b-de?x=1#y')}
      ${entry('16. November 2026', 'Fremd', 'https://evil.example/de/warnung-c')}
      ${entry('15. November 2026', 'Skript', 'javascript:alert(1)')}</ul><h2>Newsletter</h2><a href="/de/newsletter-de">Abo</a>`;
    expect(parseNotices(html, PAGE)).toEqual([
      { url: 'https://www.bacs.admin.ch/de/warnung-a-de', title: 'Schwachstelle in A & B', publishedOn: '2026-11-18' },
      { url: 'https://www.bacs.admin.ch/de/warnung-b-de', title: 'Zweite Meldung', publishedOn: '2026-11-17' },
    ]);
  });

  it('ganze Karte verlinkt: Titel und Adresse bleiben beieinander', () => {
    const card = (d: string, t: string, u: string) => `<a href="${u}"><time>${d}</time><h3>${t}</h3></a>`;
    expect(parseNotices(card('2. Mai 2026', 'Eins', '/de/eins') + card('1. Mai 2026', 'Zwei', '/de/zwei'), PAGE).map((x) => [x.title, x.url.split('/').pop()])).toEqual([['Eins', 'eins'], ['Zwei', 'zwei']]);
  });

  it('umgebaute Seite: keine Meldungen statt falscher', () => {
    expect(parseNotices('<h3>Titel</h3><p>18. November 2026</p><a href="/de/etwas">Mehr</a>', PAGE)).toEqual([]);
    expect(parseNotices('<div id="app"></div>', PAGE)).toEqual([]);
  });
});
