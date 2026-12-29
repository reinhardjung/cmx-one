import { regionCurrency, regionNumber, setRegion, zoneParts } from '@cmx/contracts';
import { setNumberFormat, setZoneClock } from '@cmx/core';

/** Land der Installation in der Oberfläche übernehmen (Regel 140): Zahlenformat, Währung und Zeitzone */
export function applyRegion(country: string, timeZone: string): void {
  setRegion(country, timeZone);
  setZoneClock(zoneParts);
  setNumberFormat({ format: regionNumber, currency: regionCurrency() });
}
