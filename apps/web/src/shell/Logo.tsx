import { useState } from 'react';
import { ADAPTER_KIND } from '../adapters';
import { logoTone } from './logo-tone';

/** Hat die Hauptdomain kein Logo (oder lädt es nicht), bleibt es für diese Seite beim CMX-Logo. */
let siteLogoMissing = false;

/**
 * Logo der Installation (Regel 120): das Logo der Website der Hauptdomain (one.example.ch → example.ch), vom Server
 * geholt und unter /api/v1/site-logo ausgeliefert; ohne Fund das CMX-One-Logo (Wolke mit Unendlich-Schleife,
 * public/cmx-logo.png). `size` = Breite in px; `wide` lässt breiten Schriftzügen mehr Platz (Anmeldeseite).
 */
export function CmxLogo({ size = 40, wide = false }: { size?: number; wide?: boolean }) {
  const [cmx, setCmx] = useState(ADAPTER_KIND === 'mock' || siteLogoMissing);
  const [tone, setTone] = useState<'dark' | 'light' | null>(null);
  const height = Math.round((size * 176) / 248);
  if (cmx) return <img src={`${import.meta.env.BASE_URL}cmx-logo.png`} width={size} height={height} alt="CMX One" className="select-none" draggable={false} />;
  return (
    <img
      src={`/api/v1/site-logo${wide ? '' : '?small=1'}`}
      alt=""
      className="cmx-site-logo select-none"
      style={wide ? { height: size, maxWidth: '100%' } : { width: size, height: Math.round(size * 0.8) }}
      data-tone={tone ?? undefined}
      data-testid="site-logo"
      draggable={false}
      onLoad={(e) => setTone(logoTone(e.currentTarget))}
      onError={() => {
        siteLogoMissing = true;
        setCmx(true);
      }}
    />
  );
}
