/** Hauptdomain einer Installation: one.example.ch → example.ch; ohne Unterdomain, lokal und bei IP-Adressen null */
export function mainDomain(hostname: string): string | null {
  const parts = hostname.split('.');
  return parts.length >= 3 && !/^\d*$/.test(parts.at(-1)!) && !hostname.includes(':') ? parts.slice(1).join('.') : null;
}
