/** CMX-One-Wortbildmarke als Wolkensymbol (eigene Zeichnung, keine fremde Marke). */
export function CmxLogo({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size * 0.8} viewBox="0 0 64 52" role="img" aria-label="CMX One">
      <defs>
        <linearGradient id="cmx-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#38bdf8" />
          <stop offset="1" stopColor="#2563eb" />
        </linearGradient>
      </defs>
      <path fill="none" stroke="url(#cmx-g)" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" d="M18 46h28a12 12 0 0 0 1.5-23.9A16 16 0 0 0 17 19.5 13.3 13.3 0 0 0 18 46z" />
      <circle cx="26" cy="35" r="7.5" fill="none" stroke="url(#cmx-g)" strokeWidth="4.5" />
      <circle cx="39" cy="35" r="7.5" fill="none" stroke="url(#cmx-g)" strokeWidth="4.5" />
    </svg>
  );
}
