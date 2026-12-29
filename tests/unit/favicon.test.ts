// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { showSiteLogoInTab } from '../../apps/web/src/shell/favicon';

/** Browser-Tab: Logo der Hauptdomain statt CMX-Wolke (Regel 120, 29.12.2026) */
const created: { src: string; onload?: () => void }[] = [];
const href = () => document.querySelector('link[rel="icon"]')!.getAttribute('href');

beforeEach(() => {
  created.length = 0;
  vi.stubGlobal(
    'Image',
    class {
      src = '';
      onload?: () => void;
      constructor() {
        created.push(this);
      }
    },
  );
  // die echte Seite, damit ein umbenanntes Symbol dort auffällt
  document.head.innerHTML = /<link rel="icon"[^>]*>/.exec(readFileSync('apps/web/index.html', 'utf8'))![0];
});
afterEach(() => vi.unstubAllGlobals());

describe('Symbol im Browser-Tab', () => {
  it('zeigt das Logo der Hauptdomain, sobald es geladen ist; vorher und ohne Fund die CMX-Wolke', () => {
    showSiteLogoInTab('http');
    expect(created[0]!.src).toBe('/api/v1/site-logo?small=1');
    expect(href()).toBe('/favicon.svg');
    created[0]!.onload!();
    expect(href()).toBe('/api/v1/site-logo?small=1');
    expect(document.querySelector('link[rel="icon"]')!.hasAttribute('type')).toBe(false);
  });

  it('ohne Server (Vorschau) bleibt die CMX-Wolke', () => {
    showSiteLogoInTab('mock');
    expect(created).toHaveLength(0);
    expect(href()).toBe('/favicon.svg');
  });
});
