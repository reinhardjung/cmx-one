/**
 * Online-Shop direkt in CMX One (Reiny 20.12.2026). Das Schaufenster läuft unter shop.<Domain> auf dem CMX-Server.
 *
 * - Verkauft werden nur Artikel: jede Variante mit „Online-Shop“ eines aktiven Artikels (nicht ausgelaufen).
 * - Firmenkunden (B2B): Preise ohne MWST; die MWST steht in der Kasse und auf der Rechnung.
 * - Bestellen erst nach Registrierung mit Bestätigung per E-Mail; danach Anmeldung per E-Mail-Link (ohne Passwort).
 * - Bestellung = Rechnung, die CMX automatisch versendet; bezahlt wird per Rechnung (QR) oder Payrexx.
 * - Versand je Artikel (Versandart + Kosten); je Versandart zahlt der Kunde einmal, und zwar die höchsten Kosten.
 */
import type { RegionInfo } from './region';
import type { Id, IsoDate } from './common';

export type ShopPayment = 'invoice' | 'payrexx';
export const SHOP_PAYMENT_TEXT: Record<ShopPayment, string> = { invoice: 'Rechnung', payrexx: 'Online bezahlen (Payrexx)' };

/** Höchstmengen je Bestellung */
export const SHOP_MAX_LINES = 50;
export const SHOP_MAX_QTY = 9999;
/** Einmal-Links per E-Mail */
export const SHOP_TOKEN_MINUTES = 30;
/** Anmeldung im Shop bleibt 30 Tage bestehen */
export const SHOP_SESSION_DAYS = 30;

/* ------------------------------------------------------------------------------- Schaufenster */
export interface ShopVariant {
  id: Id;
  name: string;
  number: string;
  size: string;
  color: string;
  unit: string;
  /** Preis ohne MWST */
  price: number;
  available: boolean;
  limited: boolean;
}
export interface ShopArticle {
  id: Id;
  title: string;
  /** bereinigter formatierter Text (wie in CMX) */
  description: string;
  categories: string[];
  hasImage: boolean;
  currency: string;
  vatPercent: number;
  digital: boolean;
  shippingMethod: string | null;
  shippingCost: number | null;
  variants: ShopVariant[];
}
export interface ShopCustomer {
  email: string;
  company: string;
  firstName: string;
  lastName: string;
  street: string;
  zip: string;
  city: string;
  country: string;
}
export interface ShopInfo {
  enabled: boolean;
  /** Name der eigenen Firma (Belegaussteller) */
  name: string;
  hasLogo: boolean;
  currency: string;
  region: RegionInfo;
  payments: ShopPayment[];
  customer: ShopCustomer | null;
}

/* ------------------------------------------------------------------------------- Kasse */
export interface ShopCartItem {
  variantId: Id;
  quantity: number;
}
export interface ShopQuoteLine {
  articleId: Id;
  variantId: Id;
  title: string;
  quantity: number;
  unitPrice: number;
  total: number;
  vatPercent: number;
}
export interface ShopShippingGroup {
  method: string;
  cost: number;
}
export interface ShopQuote {
  currency: string;
  lines: ShopQuoteLine[];
  shipping: ShopShippingGroup[];
  /** Summe ohne MWST (Artikel + Versand) */
  net: number;
  vat: number;
  total: number;
  /** nicht mehr bestellbare Positionen (Variante weg, nicht im Shop, ausverkauft) */
  unavailable: Id[];
}
export interface ShopOrderInput {
  items: ShopCartItem[];
  payment: ShopPayment;
  note: string;
  /** Anfrageschlüssel (doppeltes Absenden = eine Bestellung) */
  requestId: string;
}
export interface ShopOrderResult {
  orderId: Id;
  number: string;
  total: number;
  currency: string;
  payment: ShopPayment;
  /** nur bei Payrexx: Zahlungsseite */
  payUrl: string | null;
  /** E-Mail mit der Rechnung ist unterwegs */
  sent: boolean;
}
export interface ShopOrderSummary {
  id: Id;
  number: string;
  date: IsoDate;
  total: number;
  currency: string;
  payment: ShopPayment;
  paid: boolean;
  payUrl: string | null;
}

export interface ShopRegisterInput {
  email: string;
  company: string;
  firstName: string;
  lastName: string;
  phone: string;
  street: string;
  zip: string;
  city: string;
  country: string;
  vatNumber: string;
}

/* ------------------------------------------------------------------------------- Einstellungen (CMX) */
/** Payrexx-Zugang für Shop und Rechnungen (Einstellungen → Belege, 22.12.2026) */
export interface PayrexxSettings {
  /** Instanz aus der Druckvorlage */
  instance: string;
  /** API-Schlüssel hinterlegt (wird nie zurückgegeben) */
  configured: boolean;
  /** ID des Look-&-Feel-Profils für die Zahlungsseite, leer = Standard von Payrexx */
  lookAndFeel: string;
  /** Adresse, die in Payrexx als Webhook eingetragen wird */
  webhookUrl: string;
  version: number;
}
/** Link „Jetzt online bezahlen“ einer Rechnung: api = mit API-Zugang (automatisch verbucht), sonst VPOS wie Altversion */
export interface PayrexxLinkInfo {
  /** Adresse des Kundenportals für den Briefkopf (Regel 152); fehlt, wenn nicht eingerichtet */
  portalUrl?: string | null;
  api: boolean;
  url: string | null;
}
export interface ShopSettings {
  enabled: boolean;
  /** Adresse des Schaufensters (aus der Installation, nur lesend) */
  url: string;
  /** Benutzer, mit dessen Versandeinstellungen Rechnungen und Bestätigungen versendet werden */
  senderUserId: Id | null;
  paymentDays: number;
  /** Payrexx-API-Schlüssel hinterlegt (wird nie zurückgegeben) */
  payrexxConfigured: boolean;
  /** Payrexx-Instanz aus Einstellungen → Belege (Druckvorlage) */
  payrexxInstance: string;
  /** Webhook-Adresse, die in Payrexx eingetragen wird */
  payrexxWebhookUrl: string;
  version: number;
}
export interface ShopSettingsInput {
  enabled: boolean;
  senderUserId: Id | null;
  paymentDays: number;
  /** undefined = unverändert, '' = entfernen */
  payrexxSecret?: string;
  version: number;
}

/* ------------------------------------------------------------------------------- Regeln */
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Versandkosten (Reiny 20.12.2026: mehrere Artikel nicht doppelt bezahlen): Artikel ohne Versand (digital oder ohne
 * Versandart) kosten nichts. Die übrigen werden nach Versandart gruppiert; je Versandart gilt einmal der höchste Betrag
 * der Artikel in dieser Gruppe – unabhängig von der Menge.
 */
export function shippingGroups(items: { shippingMethod: string | null; shippingCost: number | null; digital: boolean }[]): ShopShippingGroup[] {
  const by = new Map<string, number>();
  for (const i of items) {
    if (i.digital || !i.shippingMethod) continue;
    const cost = Math.max(0, i.shippingCost ?? 0);
    by.set(i.shippingMethod, Math.max(by.get(i.shippingMethod) ?? 0, cost));
  }
  return [...by.entries()].map(([method, cost]) => ({ method, cost: round2(cost) }));
}

export const SHOP_EMAIL_RE = /^[^\s@<>()",;:\\]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const CTRL = /[\u0000-\u001f\u007f]/;

/** Prüfung der Registrierung (Schaufenster und Server) */
export function shopRegisterIssues(b: unknown): { field: string; message: string }[] {
  const out: { field: string; message: string }[] = [];
  if (!b || typeof b !== 'object') return [{ field: '', message: 'Angaben fehlen.' }];
  const o = b as Record<string, unknown>;
  const need = (f: keyof ShopRegisterInput, label: string, max: number, required = true) => {
    const v = o[f];
    if (typeof v !== 'string') return void out.push({ field: f, message: `${label} fehlt.` });
    if (required && !v.trim()) out.push({ field: f, message: `${label} fehlt.` });
    else if (v.length > max || CTRL.test(v)) out.push({ field: f, message: `${label} ist ungültig.` });
  };
  need('email', 'E-Mail', 254);
  if (typeof o.email === 'string' && o.email.trim() && !SHOP_EMAIL_RE.test(o.email.trim())) out.push({ field: 'email', message: 'E-Mail-Adresse ist ungültig.' });
  need('company', 'Firma', 200);
  need('firstName', 'Vorname', 100);
  need('lastName', 'Nachname', 100);
  need('phone', 'Telefon', 50, false);
  need('street', 'Strasse', 200);
  need('zip', 'PLZ', 20);
  need('city', 'Ort', 100);
  need('vatNumber', 'UID/MWST-Nummer', 40, false);
  if (typeof o.country !== 'string' || !/^[A-Z]{2}$/.test(o.country)) out.push({ field: 'country', message: 'Land fehlt.' });
  return out;
}

/** Prüfung des Warenkorbs (Form; Preise und Verfügbarkeit prüft der Server) */
export function shopCartIssues(items: unknown): string | null {
  if (!Array.isArray(items) || !items.length) return 'Der Warenkorb ist leer.';
  if (items.length > SHOP_MAX_LINES) return `Höchstens ${SHOP_MAX_LINES} Positionen je Bestellung.`;
  for (const i of items) {
    if (!i || typeof i !== 'object') return 'Ungültige Position.';
    const { variantId, quantity } = i as Record<string, unknown>;
    if (typeof variantId !== 'string' || !/^[0-9a-f-]{36}$/i.test(variantId)) return 'Ungültige Position.';
    if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1 || quantity > SHOP_MAX_QTY) return `Menge 1 bis ${SHOP_MAX_QTY}.`;
  }
  return null;
}
