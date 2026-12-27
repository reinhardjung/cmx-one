/**
 * Newsletter über Listmonk (16.12.2026, Regel 60). Aufgabenteilung:
 * - CMX führt die Kontakte (Name, E-Mail, Organisation) und ordnet sie am Kontakt Listen zu.
 * - Listmonk führt Listen, Einwilligung (Double-Opt-in), Abmeldungen, Bounces, Kampagnen und Versand.
 * Abmeldung und Sperre in Listmonk haben Vorrang: CMX meldet nie erneut an.
 */

export type NewsletterSubscriptionStatus = 'unconfirmed' | 'confirmed' | 'unsubscribed';
export type NewsletterSubscriberStatus = 'enabled' | 'disabled' | 'blocklisted';

export const NEWSLETTER_SUBSCRIPTION_TEXT: Record<NewsletterSubscriptionStatus, string> = {
  unconfirmed: 'Bestätigung offen',
  confirmed: 'Angemeldet',
  unsubscribed: 'Abgemeldet',
};

export interface NewsletterList {
  id: number;
  name: string;
  /** double = Bestätigungsmail (Double-Opt-in) */
  optin: 'single' | 'double';
  type: 'public' | 'private';
  subscriberCount: number;
}

export interface NewsletterCampaign {
  id: number;
  name: string;
  /** draft, scheduled, running, paused, cancelled, finished */
  status: string;
  sent: number;
  views: number;
  clicks: number;
  /** Versandbeginn bzw. geplanter Versand */
  at: string | null;
}

export interface NewsletterConfig {
  configured: boolean;
  simulated: boolean;
  /** Adresse der Listmonk-Oberfläche ('' = keine) */
  url: string;
}

/** Seite in der Verwaltung von Listmonk (v6); ohne Adresse '' = kein Link */
export const listmonkLink = (base: string, path: string) => (base ? `${base.replace(/\/$/, '')}/admin/${path}` : '');

export interface NewsletterOverview extends NewsletterConfig {
  /** false = es ist kein Konto bei Amazon SES gewählt, der Versand ist aus; null = unbekannt */
  sending: boolean | null;
  lists: NewsletterList[];
  campaigns: NewsletterCampaign[];
  subscribers: number;
  /** Personen: von mindestens einer Liste abgemeldet bzw. gesperrt */
  unsubscribed: number;
  blocklisted: number;
}

/** Verlauf eines Abonnenten: geöffnet, geklickt (Adresse in detail), Bounce (Art in detail) */
export interface NewsletterHistoryItem {
  kind: 'view' | 'click' | 'bounce';
  campaign: string;
  at: string;
  detail: string;
}

/** Stand eines Kontakts in Listmonk (über die Standard-E-Mail des Kontakts) */
export interface NewsletterContact extends NewsletterConfig {
  email: string | null;
  /** null = (noch) kein Abonnent */
  status: NewsletterSubscriberStatus | null;
  lists: { id: number; name: string; status: NewsletterSubscriptionStatus }[];
  /** alle Listen zur Auswahl */
  available: NewsletterList[];
  /** Kampagnenverlauf (neueste zuerst) */
  history: NewsletterHistoryItem[];
}

export interface NewsletterContactInput {
  listIds: number[];
}
