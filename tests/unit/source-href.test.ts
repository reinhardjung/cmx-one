import { describe, expect, it } from 'vitest';
import { sourceHref } from '../../apps/web/src/modules/articles/source-href';

describe('Bezugsquelle /URL', () => {
  it('nimmt http(s)-Adressen unverändert', () => {
    expect(sourceHref('https://shop.example.ch/artikel/1')).toBe('https://shop.example.ch/artikel/1');
  });
  it('ergänzt https:// bei Domain ohne Schema', () => {
    expect(sourceHref(' www.digitec.ch/de/s1 ')).toBe('https://www.digitec.ch/de/s1');
  });
  it('kein Link bei Text, leer oder anderem Schema', () => {
    expect(sourceHref('Grosshändler Zürich')).toBeNull();
    expect(sourceHref('')).toBeNull();
    expect(sourceHref(undefined)).toBeNull();
    expect(sourceHref('javascript:alert(1)')).toBeNull();
  });
});
