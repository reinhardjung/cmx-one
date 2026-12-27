import { qrMatrix } from '@cmx/contracts';
import { useMemo } from 'react';

/** QR-Code als SVG (eigener Kodierer aus den QR-Rechnungen, keine Fremdbibliothek). */
export function QrSvg({ text, size = 96, title }: { text: string; size?: number | string; title?: string }) {
  const { path, n } = useMemo(() => {
    const m = qrMatrix(text);
    const q = 4; // Ruhezone
    let d = '';
    m.forEach((row, y) => row.forEach((dark, x) => (dark ? (d += `M${x + q} ${y + q}h1v1h-1z`) : undefined)));
    return { path: d, n: m.length + q * 2 };
  }, [text]);
  return (
    <svg viewBox={`0 0 ${n} ${n}`} {...(typeof size === 'number' ? { width: size, height: size } : { style: { width: size, height: size } })} role="img" aria-label={title ?? `QR-Code ${text}`} shapeRendering="crispEdges" className="block bg-white">
      <rect width={n} height={n} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
