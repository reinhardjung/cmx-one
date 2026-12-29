import { ADAPTER_KIND } from '../adapters';

/**
 * Symbol im Browser-Tab von CMX One: dasselbe Logo wie oben links (Regel 120). Erst wenn es geladen ist, ersetzt es die
 * CMX-Wolke aus index.html; ohne Logo der Hauptdomain bleibt die Wolke.
 */
export function showSiteLogoInTab(kind: 'mock' | 'http' = ADAPTER_KIND): void {
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (kind === 'mock' || !link) return;
  const img = new Image();
  img.onload = () => {
    link.removeAttribute('type'); // das Logo kann SVG, PNG, JPEG … sein
    link.href = img.src;
  };
  img.src = '/api/v1/site-logo?small=1';
}
