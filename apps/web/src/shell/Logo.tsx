/** CMX-One-Logo (Wolke mit Unendlich-Schleife, Standardlogo aus CMX One, public/cmx-logo.png). `size` = Breite in px. */
export function CmxLogo({ size = 40 }: { size?: number }) {
  return <img src={`${import.meta.env.BASE_URL}cmx-logo.png`} width={size} height={Math.round((size * 176) / 248)} alt="CMX One" className="select-none" draggable={false} />;
}
