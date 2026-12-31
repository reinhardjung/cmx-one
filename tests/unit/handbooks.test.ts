import { expect, it } from 'vitest';
import { findHandbooks, type Handbook } from '@cmx/contracts';

const book = (title: string): Handbook => ({ id: title, title, url: '#', viewedAt: null });
const all = ['Web-Firewall, Ports und Sicherheits-Tickets', 'Übergabe an Partner', 'Eins', 'Zwei', 'Drei', 'Vier', 'Fünf'].map(book);
const find = (text: string) => findHandbooks(all, text).map((h) => h.title);

it('Suche nach Handbüchern: ohne Text die ersten sechs, sonst alle Treffer, Gross/Klein und Umlaute egal', () => {
  expect(find('  ')).toEqual(all.slice(0, 6).map((h) => h.title));
  expect(find('funf')).toEqual(['Fünf']);
  expect(find('ports FIREWALL')).toEqual(['Web-Firewall, Ports und Sicherheits-Tickets']);
  expect(find('ubergabe')).toEqual(['Übergabe an Partner']);
  expect(find('gibt es nicht')).toEqual([]);
});
