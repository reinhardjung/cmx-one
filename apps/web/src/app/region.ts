import { regionCurrency, regionNumber, setRegion } from '@cmx/contracts';
import { setNumberFormat } from '@cmx/core';

/** Land der Installation in der Oberfläche übernehmen (Regel 140): Zahlenformat, Währung und Zeitzone */
export function applyRegion(country: string, timeZone: string): void {
  setRegion(country, timeZone);
  setNumberFormat({ format: regionNumber, currency: regionCurrency() });
}
