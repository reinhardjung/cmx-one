/**
 * 1.13 / G30 Videokonferenzen mit MiroTalk SFU. Reine Regeln ohne Abhängigkeiten – gemeinsam für Server, Mock und Oberfläche.
 * Die Konferenzadresse gehört der Installation (CMX_MEET_URL), nie Kontakt- oder Benutzerdaten.
 */
import type { FieldError, Id, IsoDateTime } from './common';
import type { Note } from './domain';
import { joinLight, lightToPlain } from './light-text';

export type MeetingState = 'planned' | 'running' | 'ended';
export const MEETING_STATE_TEXT: Record<MeetingState, string> = { planned: 'Geplant', running: 'Läuft', ended: 'Beendet' };
export const MEETING_TITLE_MAX = 200;
/** Notiz inkl. Transkript der Aufnahme (19.12.2026: von 10 000 auf 200 000 Zeichen erhöht) */
export const MEETING_NOTE_MAX = 200_000;
export const MEETING_CONTACTS_MAX = 50;

export interface MeetingInvite {
  email: string;
  name: string;
  state: 'sent' | 'failed';
  error: string | null;
  sentAt: IsoDateTime;
}

export interface Meeting {
  id: Id;
  version: number;
  title: string;
  state: MeetingState;
  /** geplanter Beginn (nur Information; der Raum ist jederzeit erreichbar) */
  plannedAt: IsoDateTime | null;
  startedAt: IsoDateTime | null;
  endedAt: IsoDateTime | null;
  durationMinutes: number | null;
  /** Kachel „Interne Notizen“ (Regel 106); das Transkript einer Aufnahme kommt als eigene Notiz dazu */
  notes: Note[];
  /** beteiligte Kontakte; beim Beenden erhält jeder die Tätigkeit „Videokonferenz“ */
  contactIds: Id[];
  /** Raumkennung (zufällig, nicht erratbar) */
  room: string;
  /** Link für Gäste ('' = MiroTalk nicht eingerichtet) */
  inviteUrl: string;
  invites: MeetingInvite[];
  ownerUserId: Id;
  /** abrechenbarer Artikel (Dienstleistung, z. B. „Beratung 60 Min.“) – solche Meetings erscheinen im Shop (14.12.2026) */
  articleId: Id | null;
  /** Beleg, mit dem das Meeting abgerechnet wurde (null = noch offen) */
  receiptId: Id | null;
  /** archiviert (Bestand „Archiviert“ wie alle Listen, 15.12.2026) */
  archived: boolean;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

export interface MeetingInput {
  title: string;
  plannedAt: IsoDateTime | null;
  contactIds: Id[];
  /** fehlt = unverändert */
  notes?: Note[];
  /** abrechenbarer Artikel (optional) */
  articleId?: Id | null;
  /** Nur beim Anlegen (16.12.2026): Raum dieses eigenen Meetings übernehmen – Neustart mit gleichem Gästelink */
  reuseRoomOf?: Id | null;
}

export interface MeetingInviteInput {
  /** Empfänger (E-Mail-Adressen); Name optional für die Anrede */
  recipients: { email: string; name: string }[];
  message: string;
}

export interface MeetingConfig {
  /** MiroTalk eingerichtet (CMX_MEET_URL) */
  configured: boolean;
  /** Ursprung der MiroTalk-Instanz, z. B. https://meet.example.ch */
  origin: string;
  /** Frontend Edition: Raum wird nur simuliert (kein Einbetten) */
  simulated: boolean;
}

/** Ursprung prüfen: nur https (http nur ausserhalb Produktion), ohne Pfad, Zugangsdaten, Abfrage oder Anker. */
export function meetOrigin(value: string | undefined, allowHttp = false): string {
  const v = (value ?? '').trim();
  if (!v || /[\s\\\u0000-\u001f\u007f]/u.test(v)) return '';
  try {
    const u = new URL(v);
    const okProto = u.protocol === 'https:' || (allowHttp && u.protocol === 'http:');
    return okProto && !u.username && !u.password && !u.search && !u.hash && u.pathname === '/' && (v === u.origin || v === `${u.origin}/`) ? u.origin : '';
  } catch {
    return '';
  }
}

export const MEETING_ROOM_RE = /^cmx-[a-f0-9]{32}$/;

/**
 * Direkter Beitritt (MiroTalk SFU /join): Gäste erhalten nur den Raum und wählen ihren Namen selbst;
 * CMX-Benutzer treten mit Namen, Kamera und Mikrofon bei – mit Token als Gastgeber (nur damit eröffnet MiroTalk den Raum).
 */
export function meetingJoinUrl(origin: string, room: string, who?: { name: string; token?: string }): string {
  if (!origin || !MEETING_ROOM_RE.test(room)) return '';
  const u = new URL('/join', origin);
  u.searchParams.set('room', room);
  if (who) {
    u.searchParams.set('roomPassword', '0');
    u.searchParams.set('name', Array.from(who.name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()).slice(0, 32).join('') || 'CMX');
    for (const [k, v] of [['audio', '1'], ['video', '1'], ['screen', '0'], ['chat', '0'], ['hide', '0'], ['notify', '0'], ['duration', 'unlimited']] as const) u.searchParams.set(k, v);
    if (who.token) u.searchParams.set('token', who.token);
  }
  return u.href;
}

/** iframe-Berechtigungen gemäss MiroTalk-Dokumentation */
export const MEETING_IFRAME_ALLOW = 'camera; microphone; speaker-selection; display-capture; fullscreen; clipboard-read; clipboard-write; web-share; autoplay; picture-in-picture; screen-wake-lock';

/** Dauer in Minuten (mindestens 1). */
export function meetingMinutes(startedAt: string, endedAt: string): number {
  const ms = new Date(endedAt).getTime() - new Date(startedAt).getTime();
  return Math.max(1, Math.round((Number.isFinite(ms) ? ms : 0) / 60_000));
}

const emailRe = /^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/u;

export function meetingInputIssues(m: MeetingInput): FieldError[] {
  const errs: FieldError[] = [];
  const t = (m.title ?? '').trim();
  if (!t) errs.push({ field: 'title', message: 'Titel ist erforderlich.' });
  else if (t.length > MEETING_TITLE_MAX) errs.push({ field: 'title', message: `Höchstens ${MEETING_TITLE_MAX} Zeichen.` });
  if (m.plannedAt !== null && Number.isNaN(new Date(m.plannedAt).getTime())) errs.push({ field: 'plannedAt', message: 'Ungültiger Zeitpunkt.' });
  if (!Array.isArray(m.contactIds) || m.contactIds.length > MEETING_CONTACTS_MAX) errs.push({ field: 'contactIds', message: `Höchstens ${MEETING_CONTACTS_MAX} Kontakte.` });
  else if (new Set(m.contactIds).size !== m.contactIds.length) errs.push({ field: 'contactIds', message: 'Ein Kontakt ist doppelt aufgeführt.' });
  (m.notes ?? []).forEach((n, i) => {
    if ((n.text ?? '').length > MEETING_NOTE_MAX) errs.push({ field: `notes.${i}.text`, message: 'Notiz ist zu lang.' });
  });
  return errs;
}

export function meetingInviteIssues(i: MeetingInviteInput): FieldError[] {
  const errs: FieldError[] = [];
  if (!Array.isArray(i.recipients) || !i.recipients.length) errs.push({ field: 'recipients', message: 'Mindestens eine E-Mail-Adresse angeben.' });
  else if (i.recipients.length > 20) errs.push({ field: 'recipients', message: 'Höchstens 20 Empfänger je Einladung.' });
  else
    i.recipients.forEach((r, n) => {
      if (!emailRe.test((r.email ?? '').trim()) || r.email.length > 254) errs.push({ field: `recipients.${n}`, message: `Ungültige E-Mail-Adresse „${r.email}“.` });
    });
  if (lightToPlain(i.message).length > 2000 || (i.message ?? '').length > 20000) errs.push({ field: 'message', message: 'Nachricht ist zu lang.' });
  return errs;
}

/** Text der Einladung (Klartext; formatiert nur, wenn die Nachricht es ist). `when` bereits formatiert oder ''. */
export function meetingInviteText(o: { title: string; when: string; url: string; message: string; sender: string; name: string }): { subject: string; body: string } {
  const greeting = o.name.trim() ? `Guten Tag ${o.name.trim()}` : 'Guten Tag';
  const lines = [
    `${greeting},`,
    '',
    `${o.sender} lädt Sie zur Videokonferenz „${o.title}“ ein.`,
    ...(o.when ? [`Zeitpunkt: ${o.when}`] : []),
    '',
    ...(o.message.trim() ? [o.message.trim(), ''] : []),
    'Teilnehmen über den Browser (keine Installation nötig):',
    o.url,
    '',
    'Freundliche Grüsse',
    o.sender,
  ];
  return { subject: `Einladung: ${o.title}`, body: joinLight(lines) };
}
