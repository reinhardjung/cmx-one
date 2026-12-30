import { ApiError, WEBSCAN_MAX_ENTRIES, webscanEntries, type FieldError } from '@cmx/contracts';
import { domainToASCII } from 'node:url';

/** Was gescannt wird, geprüft; `contactId` = Kunde, dessen Einverständnis gilt */
export interface WebscanOrder {
  contactId: string;
  targets: string[];
  domains: string[];
}

const TARGET = /^[0-9A-Za-z:][0-9A-Za-z.:-]*(\/\d{1,3})?$/;
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;
const targetsOf = (text: string) => webscanEntries(text);
const domainsOf = (text: string) => [...new Set(webscanEntries(text).map((d) => (/^[\p{L}\p{N}][\p{L}\p{N}.-]*$/u.test(d) ? domainToASCII(d) || d : d)))];

/** einheitliche Schreibweise für den Datensatz */
export const webscanTexts = (x: { targets: string; domains: string }) => ({ targets: targetsOf(x.targets).join(', '), domains: domainsOf(x.domains).join(', ') });

/** erstes Zeichen nie „-“: die Werte gehen als Argumente an das Skript */
export function webscanIssues(x: { targets: string; domains: string }): FieldError[] {
  const [targets, domains] = [targetsOf(x.targets), domainsOf(x.domains)];
  const bad = (list: string[], re: RegExp) => list.length > WEBSCAN_MAX_ENTRIES || list.some((v) => v.length > 253 || !re.test(v));
  if (bad(targets, TARGET)) return [{ field: 'targets', message: `Bitte höchstens ${WEBSCAN_MAX_ENTRIES} IP-Adressen oder Hostnamen angeben, z. B. 203.0.113.10.` }];
  if (bad(domains, DOMAIN)) return [{ field: 'domains', message: `Bitte höchstens ${WEBSCAN_MAX_ENTRIES} Domains ohne https:// angeben, z. B. muster.ch.` }];
  return targets.length || domains.length ? [] : [{ field: 'targets', message: 'Bitte eine IP-Adresse oder eine Domain angeben.' }];
}

export function webscanOrder(r: { contact_id: string | null; targets: string; domains: string }): WebscanOrder {
  if (!r.contact_id) throw new ApiError('validation', 'Bitte zuerst einen Kontakt wählen.', [{ field: 'contactId', message: 'Bitte einen Kontakt wählen.' }]);
  const e = webscanIssues(r);
  if (e.length) throw new ApiError('validation', e[0]!.message, e);
  return { contactId: r.contact_id, targets: targetsOf(r.targets), domains: domainsOf(r.domains) };
}
