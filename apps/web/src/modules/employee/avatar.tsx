import type { EmployeeAvatar, EmployeeInfo } from '@cmx/contracts';
import type { LucideIcon } from '@cmx/core';
import { useEffect, useId, useState } from 'react';
import { useApp } from '../../app/context';

/** Bilder des KI-Mitarbeiters (Regel 117): Wolke aus dem CMX-Logo, gezeichnete Person, Roboter */
function Cloud({ size, id }: { size: number; id: string }) {
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden className="block">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#5cc3ff" />
          <stop offset="1" stopColor="#1f6fe0" />
        </linearGradient>
      </defs>
      <path d="M27 82a21 21 0 0 1-3-41.8A28 28 0 0 1 77 36a23.5 23.5 0 0 1-2 46Z" fill={`url(#${id})`} />
      <ellipse cx="40" cy="55" rx="5" ry="7" fill="#fff" />
      <ellipse cx="62" cy="55" rx="5" ry="7" fill="#fff" />
      <path d="M43 68q8 7 16 0" stroke="#fff" strokeWidth="4" strokeLinecap="round" fill="none" />
    </svg>
  );
}
function Person({ size, id }: { size: number; id: string }) {
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden className="block">
      <defs>
        <clipPath id={id}>
          <circle cx="50" cy="50" r="48" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${id})`}>
        <rect width="100" height="100" fill="#d8ecff" />
        <path d="M24 78V44a26 26 0 0 1 52 0v34Z" fill="#5a3825" />
        <path d="M14 104c0-20 16-27 36-27s36 7 36 27Z" fill="#00a888" />
        <rect x="42" y="62" width="16" height="20" rx="8" fill="#eab792" />
        <ellipse cx="50" cy="49" rx="18" ry="21" fill="#f5c9a6" />
        <path d="M31 47c2-17 14-22 24-20 9 2 14 9 14 20-10-1-19-5-24-11-3 6-8 9-14 11Z" fill="#6d4630" />
        <circle cx="43" cy="51" r="2.6" fill="#2b2b38" />
        <circle cx="57" cy="51" r="2.6" fill="#2b2b38" />
        <path d="M43 60q7 6 14 0" stroke="#b3543f" strokeWidth="2.6" strokeLinecap="round" fill="none" />
      </g>
    </svg>
  );
}
function Robot({ size }: { size: number }) {
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden className="block">
      <path d="M50 24V12" stroke="#7a8aa8" strokeWidth="5" strokeLinecap="round" />
      <circle cx="50" cy="11" r="6" fill="#f2a600" />
      <rect x="8" y="46" width="10" height="20" rx="5" fill="#7a8aa8" />
      <rect x="82" y="46" width="10" height="20" rx="5" fill="#7a8aa8" />
      <rect x="16" y="24" width="68" height="62" rx="20" fill="#dfe7f5" />
      <rect x="25" y="36" width="50" height="34" rx="14" fill="#1d2b4d" />
      <circle cx="40" cy="51" r="5" fill="#5ce0c0" />
      <circle cx="60" cy="51" r="5" fill="#5ce0c0" />
      <path d="M43 61q7 5 14 0" stroke="#5ce0c0" strokeWidth="3.5" strokeLinecap="round" fill="none" />
    </svg>
  );
}
export function EmployeeImage({ avatar, size = 20 }: { avatar: EmployeeAvatar; size?: number }) {
  // SVG-Bezüge brauchen je Bild eine eigene id ohne Sonderzeichen
  const id = `ki${useId().replace(/[^A-Za-z0-9]/g, '')}`;
  return avatar === 'person' ? <Person size={size} id={id} /> : avatar === 'robot' ? <Robot size={size} /> : <Cloud size={size} id={id} />;
}
const icon = (avatar: EmployeeAvatar) => (({ size }: { size?: number | string }) => <EmployeeImage avatar={avatar} size={Number(size ?? 20) + 6} />) as unknown as LucideIcon;
/** Bild als Symbol einer Kachel oder Karte */
export const EMPLOYEE_ICON: Record<EmployeeAvatar, LucideIcon> = { cloud: icon('cloud'), person: icon('person'), robot: icon('robot') };

/* Name und Bild stehen auf mehreren Kacheln: einmal laden, nach dem Speichern der Einstellungen überall erneuern */
let cache: { api: unknown; info: Promise<EmployeeInfo> } | null = null;
const listeners = new Set<() => void>();
export function employeeChanged() {
  cache = null;
  for (const l of listeners) l();
}
export function useEmployee(): EmployeeInfo | null {
  const { api } = useApp();
  const [info, setInfo] = useState<EmployeeInfo | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => {
      if (cache?.api !== api) cache = { api, info: api.employee.info() };
      cache!.info.then(
        (i) => alive && setInfo(i),
        () => {
          cache = null;
        },
      );
    };
    load();
    listeners.add(load);
    return () => {
      alive = false;
      listeners.delete(load);
    };
  }, [api]);
  return info;
}
