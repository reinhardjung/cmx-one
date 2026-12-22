/**
 * Leistungen abrechnen (Reiny 22.12.2026): offene verrechenbare Zeit, offene Artikel und Festpreise aus Projekten,
 * Aufgaben und Tickets werden zu Belegpositionen. Die Position trägt ihre Quelle (timeEntryId, workItemId,
 * fixedProjectId); daran erkennt der Server beim Speichern des Belegs, was verrechnet bzw. wieder offen ist.
 * Diese Datei enthält die Regeln, die Backend und Vorschau-Adapter gemeinsam verwenden.
 */
import type { FieldError, Id, IsoDate, RecordMeta } from './common';
import type { Project, Receipt, ReceiptPosition } from './domain';
import { isLightHtml, joinLight } from './light-text';
import { round2 } from './rules';
import { formatDmy, timePosition, type TimeEntry, type TimeTarget } from './work';

/* ------------------------------------------------------------------ Artikel an Aufgabe, Ticket oder Projekt */

/** Verbrauchter Artikel (z. B. Ersatzteil, Anfahrt) mit genau einem Bezug; Preis in der Belegwährung. */
export interface WorkItem extends RecordMeta {
  date: IsoDate;
  articleId: Id | null;
  variantId: Id | null;
  title: string;
  quantity: number;
  unitId: Id | null;
  /** null = noch offen (für die Verrechnung erforderlich) */
  unitPrice: number | null;
  note: string;
  taskId: Id | null;
  ticketId: Id | null;
  projectId: Id | null;
  /** Verrechnet in diesem Beleg (nur lesend) */
  receiptId: Id | null;
  /** Nur lesend: Bezeichnung des Bezugs, Projekt (auch über Aufgabe/Ticket) und Kontakt für die Verrechnung */
  targetTitle?: string;
  effectiveProjectId?: Id | null;
  contactId?: Id | null;
}
export type WorkItemInput = Pick<WorkItem, 'date' | 'articleId' | 'variantId' | 'title' | 'quantity' | 'unitId' | 'unitPrice' | 'note' | 'taskId' | 'ticketId' | 'projectId'>;

export function workItemIssues(x: WorkItemInput): FieldError[] {
  const e: FieldError[] = [];
  if ([x.taskId, x.ticketId, x.projectId].filter(Boolean).length !== 1) e.push({ field: 'target', message: 'Genau eine Aufgabe, ein Ticket oder ein Projekt wählen.' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(x.date ?? '')) e.push({ field: 'date', message: 'Datum ist erforderlich.' });
  if (!x.title?.trim()) e.push({ field: 'title', message: 'Bezeichnung ist erforderlich.' });
  else if (x.title.length > 300) e.push({ field: 'title', message: 'Bezeichnung zu lang (höchstens 300 Zeichen).' });
  if (!(Number.isFinite(x.quantity) && x.quantity > 0 && x.quantity <= 1_000_000)) e.push({ field: 'quantity', message: 'Menge muss grösser als 0 sein.' });
  if (x.unitPrice !== null && !(Number.isFinite(x.unitPrice) && x.unitPrice >= 0 && x.unitPrice <= 100_000_000)) e.push({ field: 'unitPrice', message: 'Preis darf nicht negativ sein.' });
  if ((x.note ?? '').length > 2000) e.push({ field: 'note', message: 'Notiz zu lang.' });
  return e;
}

/* ------------------------------------------------------------------ Festpreis */

export type ProjectBillingMode = 'effort' | 'fixed';
export const PROJECT_BILLING_TEXT: Record<ProjectBillingMode, string> = { effort: 'Nach Aufwand', fixed: 'Festpreis' };

export function projectBillingIssues(p: Pick<Project, 'billingMode' | 'fixedPrice'>): FieldError[] {
  if (p.fixedPrice != null && !(Number.isFinite(p.fixedPrice) && p.fixedPrice >= 0 && p.fixedPrice <= 100_000_000)) return [{ field: 'fixedPrice', message: 'Festpreis darf nicht negativ sein.' }];
  return [];
}

/** Vom Festpreis verrechneter Betrag einer Position: vor Rabatt, damit ein Rabatt keinen offenen Rest hinterlässt. */
export const fixedShare = (p: Pick<ReceiptPosition, 'quantity' | 'unitPrice'>): number => round2((p.quantity ?? 0) * (p.unitPrice ?? 0));
export const fixedShareOf = (positions: ReceiptPosition[], projectId: Id): number => round2(positions.filter((p) => p.fixedProjectId === projectId).reduce((s, p) => s + fixedShare(p), 0));

const chf = (n: number) => n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, '’');
/** Notiz der Position: Festpreis ganz, Teilrechnung oder Schlussrechnung */
export function fixedNote(price: number, billed: number, amount: number): string {
  if (billed + amount < price - 0.004) return `Teilrechnung, vereinbarter Festpreis ${chf(price)}`;
  return billed > 0.004 ? `Schlussrechnung, vereinbarter Festpreis ${chf(price)}, bereits verrechnet ${chf(billed)}` : 'Vereinbarter Festpreis';
}

/* ------------------------------------------------------------------ Verrechnet oder offen */

/**
 * Nur Rechnungen und Quittungen im Verkauf verrechnen. Auf Offerten, Auftragsbestätigungen und Lieferscheinen bleiben
 * die Leistungen offen; storniert oder im Papierkorb gibt der Beleg sie wieder frei.
 */
export const billsServices = (r: Pick<Receipt, 'area' | 'type' | 'status' | 'deletedAt'>): boolean => r.area === 'sales' && (r.type === 'invoice' || r.type === 'receipt') && r.status !== 'cancelled' && !r.deletedAt;

/** Kopie einer Position ohne Quelle (Duplikat, wiederkehrende Rechnung): sie verrechnet die Leistung nicht nochmals. */
export const withoutSource = (p: ReceiptPosition): ReceiptPosition => ({ ...p, timeEntryId: null, workItemId: null, fixedProjectId: null });

export interface ClaimState {
  what: 'Arbeitszeit' | 'Artikel';
  deleted: boolean;
  /** Nummer des anderen Belegs, der die Leistung schon verrechnet */
  billedIn: string | null;
  billable: boolean;
  running: boolean;
  /** Zeit in einem Projekt zum Festpreis */
  covered: boolean;
  /** mögliche Rechnungsempfänger; leer = kein Kontakt hinterlegt */
  contactIds: Id[];
}
/** Grund, warum eine Position ihre Leistung nicht verrechnen darf; null = in Ordnung. */
export function claimIssue(s: ClaimState | undefined, receiptContactId: Id | null): string | null {
  if (!s) return 'Die Leistung gibt es nicht mehr oder die Freigabe dafür fehlt.';
  if (s.deleted) return `${s.what} liegt im Papierkorb.`;
  if (s.billedIn !== null) return `${s.what} ist bereits verrechnet${s.billedIn ? ` (${s.billedIn})` : ''}.`;
  if (s.running) return 'Der Timer läuft noch – zuerst stoppen.';
  if (!s.billable) return 'Diese Arbeitszeit ist nicht als verrechenbar markiert.';
  if (s.covered) return 'Das Projekt hat einen Festpreis, die Arbeitszeit dient nur zur Kontrolle.';
  if (receiptContactId && s.contactIds.length && !s.contactIds.includes(receiptContactId)) return `${s.what} gehört zu einem anderen Kontakt als der Beleg.`;
  return null;
}

/* ------------------------------------------------------------------ Offene Leistungen */

export type ServiceKind = 'time' | 'item' | 'fixed';
export interface OpenService {
  /** eindeutig in der Liste, z. B. „time:<id>“ */
  key: string;
  kind: ServiceKind;
  id: Id;
  date: IsoDate | null;
  userId: Id | null;
  minutes: number | null;
  projectId: Id | null;
  projectName: string;
  /** Aufgabe, Ticket oder Projekt, an dem die Leistung erfasst ist */
  target: { kind: 'project' | 'task' | 'ticket'; id: Id; title: string };
  /** null = Satz, Preis oder Festpreis fehlt; nicht verrechenbar, bis er ergänzt ist */
  amount: number | null;
  /** nur Festpreis: vereinbart und bereits verrechnet */
  fixed: { price: number; billed: number } | null;
  /** Artikel in einem Projekt zum Festpreis: kommt nur auf Wunsch zusätzlich auf die Rechnung */
  extra: boolean;
  position: Omit<ReceiptPosition, 'id'>;
}
export interface OpenServices {
  services: OpenService[];
  /** Arbeitszeit in Projekten zum Festpreis (nur zur Kontrolle, wird nicht verrechnet) */
  coveredMinutes: number;
  /** Rechnungsempfänger von Aufgabe, Ticket oder Projekt; null = keiner hinterlegt */
  contactId: Id | null;
}
/** Leistungen eines Bezugs oder eines Kunden; receiptId: bereits auf diesem Beleg Verrechnetes gilt als offen. */
export type OpenServicesQuery = TimeTarget | { contactId: Id; receiptId?: Id | null; withoutContact?: boolean };
/** amount nur bei Festpreis: Teilbetrag, sonst der offene Rest */
export interface ServicePick {
  key: string;
  amount?: number | null;
}

export interface ServiceProject {
  id: Id;
  name: string;
  billingMode: ProjectBillingMode;
  fixedPrice: number | null;
  /** auf anderen Belegen bereits verrechneter Teil des Festpreises */
  billed: number;
}

const targetOf = (x: Pick<TimeEntry, 'taskId' | 'ticketId' | 'projectId' | 'targetTitle'>): OpenService['target'] => ({
  kind: x.taskId ? 'task' : x.ticketId ? 'ticket' : 'project',
  id: (x.taskId ?? x.ticketId ?? x.projectId)!,
  title: x.targetTitle ?? '',
});

/** Offene Leistungen in der Reihenfolge Projekt (Festpreis, direkt Erfasstes), Aufgaben, Tickets; darin nach Datum. */
export function openServices(o: {
  entries: TimeEntry[];
  items: WorkItem[];
  /** alle Projekte, auf die sich Einträge beziehen */
  projects: ServiceProject[];
  /** Projekte, deren Festpreis zur Auswahl steht */
  fixedProjectIds: Id[];
  vatPercent: number;
  articleVat: (articleId: Id) => number | null | undefined;
  userName: (id: Id | null) => string;
}): OpenService[] {
  const project = new Map(o.projects.map((p) => [p.id, p]));
  const base = (projectId: Id | null | undefined) => ({ projectId: projectId ?? null, projectName: (projectId && project.get(projectId)?.name) || '' });
  const out: OpenService[] = [];
  for (const id of o.fixedProjectIds) {
    const p = project.get(id);
    if (!p || p.billingMode !== 'fixed') continue;
    const rest = p.fixedPrice === null ? null : round2(p.fixedPrice - p.billed);
    if (rest !== null && rest <= 0) continue;
    out.push({
      key: `fixed:${p.id}`, kind: 'fixed', id: p.id, date: null, userId: null, minutes: null, ...base(p.id), target: { kind: 'project', id: p.id, title: p.name },
      amount: rest, fixed: p.fixedPrice === null ? null : { price: p.fixedPrice, billed: p.billed }, extra: false,
      position: { kind: 'article', title: p.name.slice(0, 300), articleId: null, variantId: null, serverId: null, quantity: 1, unitPrice: rest, discountPercent: null, vatPercent: o.vatPercent, note: rest === null ? '' : fixedNote(p.fixedPrice!, p.billed, rest), fixedProjectId: p.id },
    });
  }
  for (const x of o.entries) {
    const position = timePosition(x, o);
    out.push({ key: `time:${x.id}`, kind: 'time', id: x.id, date: x.date, userId: x.userId, minutes: x.minutes, ...base(x.effectiveProjectId), target: targetOf(x), amount: x.rate === null ? null : fixedShare(position), fixed: null, extra: false, position });
  }
  for (const x of o.items) {
    const meta = [formatDmy(x.date), x.targetTitle].filter(Boolean).join(' · ');
    const position = {
      kind: 'article' as const, title: x.title.trim(), articleId: x.articleId, variantId: x.variantId, serverId: null, quantity: x.quantity, unitPrice: x.unitPrice, discountPercent: null, unitId: x.unitId,
      vatPercent: (x.articleId ? o.articleVat(x.articleId) : null) ?? o.vatPercent,
      note: x.note.trim() ? (isLightHtml(x.note) ? joinLight([meta, x.note]) : `${meta}\n${x.note}`) : meta,
      workItemId: x.id,
    };
    out.push({ key: `item:${x.id}`, kind: 'item', id: x.id, date: x.date, userId: x.createdBy, minutes: null, ...base(x.effectiveProjectId), target: targetOf(x), amount: x.unitPrice === null ? null : fixedShare(position), fixed: null, extra: !!x.effectiveProjectId && project.get(x.effectiveProjectId)?.billingMode === 'fixed', position });
  }
  const rank = { project: 0, task: 1, ticket: 2 };
  const cmp = (a: string, b: string) => a.localeCompare(b, 'de-CH', { numeric: true });
  return out.sort(
    (a, b) =>
      Number(!a.projectId) - Number(!b.projectId) || cmp(a.projectName, b.projectName) || cmp(a.projectId ?? '', b.projectId ?? '') || Number(a.kind !== 'fixed') - Number(b.kind !== 'fixed') || rank[a.target.kind] - rank[b.target.kind] || cmp(a.target.title, b.target.title) || cmp(a.target.id, b.target.id) || (a.date ?? '').localeCompare(b.date ?? '') || a.key.localeCompare(b.key),
  );
}

/** Ausgewählte Leistungen als Positionen; beim Festpreis mit dem gewünschten Teilbetrag. */
export function servicePositions(services: OpenService[], picks: ServicePick[], newId: () => Id): ReceiptPosition[] {
  const by = new Map(picks.map((p) => [p.key, p]));
  return services
    .filter((s) => by.has(s.key) && s.amount !== null)
    .map((s) => {
      const amount = s.kind === 'fixed' ? round2(by.get(s.key)!.amount ?? s.amount!) : null;
      return { ...s.position, id: newId(), ...(amount !== null && s.fixed ? { unitPrice: amount, note: fixedNote(s.fixed.price, s.fixed.billed, amount) } : {}) };
    });
}

/** Gründe, warum die Auswahl nicht verrechnet werden kann (leer = in Ordnung). */
export function servicePickIssues(services: OpenService[], picks: ServicePick[]): string[] {
  if (!picks.length) return ['Keine Leistung gewählt.'];
  const by = new Map(services.map((s) => [s.key, s]));
  const out = new Set<string>();
  for (const p of picks) {
    const s = by.get(p.key);
    if (!s) out.add('Eine gewählte Leistung ist nicht mehr offen. Bitte neu laden.');
    else if (s.amount === null) out.add(s.kind === 'time' ? 'Bei mindestens einem Zeiteintrag fehlt der Satz.' : s.kind === 'item' ? 'Bei mindestens einem Artikel fehlt der Preis.' : 'Beim Projekt fehlt der Festpreis.');
    else if (s.kind === 'fixed' && p.amount != null && !(Number.isFinite(p.amount) && round2(p.amount) > 0 && round2(p.amount) <= s.amount + 0.004)) out.add(`Vom Festpreis sind noch ${chf(s.amount)} offen.`);
  }
  return [...out];
}

/** Was neben den Positionen eines ungespeicherten Belegs noch wählbar ist: Übernommenes entfällt, beim Festpreis bleibt der Rest. */
export function remainingServices(services: OpenService[], positions: ReceiptPosition[]): OpenService[] {
  const used = new Set(positions.flatMap((p) => [p.timeEntryId, p.workItemId]).filter(Boolean));
  return services.flatMap((s) => {
    if (s.kind !== 'fixed') return used.has(s.id) ? [] : [s];
    const here = fixedShareOf(positions, s.id);
    if (!s.fixed || !here) return [s];
    const billed = round2(s.fixed.billed + here);
    const rest = round2(s.fixed.price - billed);
    return rest > 0 ? [{ ...s, amount: rest, fixed: { ...s.fixed, billed }, position: { ...s.position, unitPrice: rest, note: fixedNote(s.fixed.price, billed, rest) } }] : [];
  });
}
