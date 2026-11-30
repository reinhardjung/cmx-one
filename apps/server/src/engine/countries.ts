import { selectedCountries, type CountryModule } from '@cmx/contracts';
import type { Queryable } from '../db/pool';

/** Länderauswahl je Fachbereich (Altversion); leere Auswahl → Anfangsauswahl. */
export async function loadModuleCountries(qx: Queryable): Promise<Record<CountryModule, string[]>> {
  const out: Record<CountryModule, string[]> = { contacts: [], articles: [], receipts: [] };
  for (const r of (await qx.query('SELECT module, code FROM module_country ORDER BY module, sort_order, code')).rows) out[r.module as CountryModule].push(r.code);
  for (const m of Object.keys(out) as CountryModule[]) out[m] = selectedCountries(out, m);
  return out;
}
