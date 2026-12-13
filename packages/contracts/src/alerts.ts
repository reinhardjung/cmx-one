/**
 * 8.5 Alarmierung wie Altversion (portal/alerts_app.py, alert_service.py, Projects docs/MONITORING.md):
 * Systemereignisse aus Monitoring-Quellen werden zu Support-Tickets „[System]“ (ein Ticket je aktivem Vorfall),
 * die Alarmempfänger erhalten E-Mail und/oder SMS. Kein automatischer Neuversand bei unklarer Annahme.
 */
import type { Id, IsoDateTime } from './common';

import { defaultChannels, WAZUH_CMX_RULES, WAZUH_CRITICAL_LEVEL, WAZUH_MIN_LEVEL, type AlarmChannel, type TicketPriority } from './alert-rules';

export type AlarmSource = 'system' | 'uptime-kuma' | 'beszel' | 'wazuh' | 'crowdsec' | 'kopia' | 'cmx-guard' | 'patchmon';
export const ALARM_SOURCES: Record<AlarmSource, string> = {
  system: 'System (eigene Prüfungen)',
  'uptime-kuma': 'Uptime Kuma',
  beszel: 'Beszel',
  wazuh: 'Wazuh',
  crowdsec: 'CrowdSec',
  kopia: 'Kopia',
  'cmx-guard': 'CMX Guard',
  patchmon: 'PatchMon',
};
export const isAlarmSource = (s: string): s is AlarmSource => s in ALARM_SOURCES;

export type AlarmState = 'firing' | 'resolved';
export type AlarmSeverity = 'info' | 'warning' | 'critical';

/** Kanonisches Ereignis wie Altversion */
export interface AlarmEvent {
  eventId: string;
  incidentKey: string;
  resource: string;
  summary: string;
  message: string;
  state: AlarmState;
  /** UTC-Unixsekunden */
  occurredAt: number;
  sequence: number;
  severity: AlarmSeverity;
  /** Ticket-Priorität (ohne Angabe aus der Schwere) */
  priority: TicketPriority;
  /** Benachrichtigung (ohne Angabe: SMS nur bei dringend, sonst E-Mail; leer = keine) */
  channels: AlarmChannel[];
}

export interface AlarmSettings {
  /** Alarmempfänger E-Mail (leer = kein E-Mail-Alarm) */
  email: string;
  /** Alarmempfänger SMS (internationales Format, leer = keine SMS) */
  phone: string;
  /** E-Mail-Alarme laufen über das persönliche SMTP-Konto dieser Person (zuletzt gespeichert von) */
  mailSenderName: string | null;
  version: number;
}
export interface AlarmSettingsInput {
  email: string;
  phone: string;
  expectedVersion: number;
}

export interface AlarmKey {
  id: Id;
  label: string;
  /** Quelle, für die der Schlüssel gilt */
  source: AlarmSource;
  createdAt: IsoDateTime;
  lastUsedAt: IsoDateTime | null;
}

export type AlarmDeliveryState = 'accepted' | 'failed' | 'unknown' | 'not_configured';
export const ALARM_DELIVERY_TEXT: Record<AlarmDeliveryState, string> = {
  accepted: 'Übergeben',
  failed: 'Fehlgeschlagen',
  unknown: 'Annahme unklar – kein automatischer Neuversand',
  not_configured: 'Nicht eingerichtet',
};

export interface AlarmIncident {
  id: Id;
  source: AlarmSource;
  incidentKey: string;
  summary: string;
  state: AlarmState;
  severity: AlarmSeverity;
  ticketId: Id | null;
  ticketNumber: string | null;
  lastEventAt: IsoDateTime;
  events: number;
  deliveries: { at: IsoDateTime; kind: 'firing' | 'resolved'; channel: 'email' | 'sms'; recipient: string; state: AlarmDeliveryState; error: string | null }[];
}

export class AlarmPayloadError extends Error {}

const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max) : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Stabiler, kurzer Schlüssel aus beliebigem Text (FNV-1a 64 Bit, hex) – ohne Kryptografie, nur zur Gruppierung */
export function stableKey(s: string): string {
  let h = 0xcbf29ce484222325n;
  for (const b of new TextEncoder().encode(s)) h = BigInt.asUintN(64, (h ^ BigInt(b)) * 0x100000001b3n);
  return h.toString(16).padStart(16, '0');
}

/**
 * Quellenformat → kanonisches Ereignis wie Altversion: kanonisches JSON (alle Quellen), echter Uptime-Kuma-Webhook
 * (monitor/heartbeat), Beszel-Shoutrrr-JSON (title/message, ohne ausdrücklichen Zustand keine Entstörung),
 * Wazuh-Alert (id/rule/agent), CrowdSec-Alert (id/uuid/scenario). `now` in Unixsekunden.
 */
export function normalizeAlarm(source: AlarmSource, p: unknown, now: number): AlarmEvent {
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw new AlarmPayloadError('Ungültiges Alarmereignis.');
  const o = p as Record<string, unknown>;
  const severity = (v: unknown): AlarmSeverity => (v === 'critical' || v === 'warning' || v === 'info' ? v : 'warning');
  // kanonisch
  if (o.schema === 1) {
    const state = o.state;
    if (state !== 'firing' && state !== 'resolved') throw new AlarmPayloadError('state muss firing oder resolved sein.');
    const eventId = str(o.event_id, 200);
    const incidentKey = str(o.incident_key, 200) || str(o.resource, 200);
    const summary = str(o.summary, 200);
    if (!eventId || !incidentKey || !summary) throw new AlarmPayloadError('event_id, incident_key und summary sind erforderlich.');
    const occurred = num(o.occurred_at);
    const sev = severity(o.severity);
    const prio = o.priority === 'low' || o.priority === 'normal' || o.priority === 'high' || o.priority === 'urgent' ? o.priority : alarmPriority(sev);
    const channels = Array.isArray(o.channels) ? (['email', 'sms'] as const).filter((c) => (o.channels as unknown[]).includes(c)) : defaultChannels(sev);
    return { eventId, incidentKey, resource: str(o.resource, 200), summary, message: str(o.message, 5000), state, occurredAt: occurred ?? now, sequence: num(o.sequence) ?? 0, severity: sev, priority: prio, channels };
  }
  if (source === 'uptime-kuma' && o.monitor && typeof o.monitor === 'object') {
    const m = o.monitor as Record<string, unknown>;
    const hb = (o.heartbeat && typeof o.heartbeat === 'object' ? o.heartbeat : {}) as Record<string, unknown>;
    const id = String(m.id ?? '').slice(0, 50);
    if (!id) throw new AlarmPayloadError('Uptime Kuma: Monitor-ID fehlt.');
    const name = str(m.name, 150) || `Monitor ${id}`;
    const up = hb.status === 1;
    const time = typeof hb.time === 'string' ? Math.floor(Date.parse(`${hb.time.replace(' ', 'T')}Z`) / 1000) : NaN;
    const occurredAt = Number.isFinite(time) ? time : now;
    return {
      eventId: `kuma:${id}:${String(hb.time ?? occurredAt)}:${up ? 1 : 0}`,
      incidentKey: `monitor:${id}`,
      resource: str(m.url, 200) || name,
      summary: up ? `${name} ist wieder erreichbar` : `${name} ist nicht erreichbar`,
      message: str(hb.msg, 2000) || str(o.msg, 2000),
      state: up ? 'resolved' : 'firing',
      occurredAt,
      sequence: 0,
      severity: 'critical',
      priority: 'urgent',
      channels: defaultChannels('critical'),
    };
  }
  if (source === 'beszel' && typeof o.title === 'string') {
    const title = str(o.title, 200);
    return { eventId: `beszel:${stableKey(`${title}|${str(o.message, 5000)}|${now}`)}`, incidentKey: `beszel:${stableKey(title)}`, resource: title, summary: title, message: str(o.message, 5000), state: 'firing', occurredAt: now, sequence: 0, severity: 'warning', priority: 'high', channels: defaultChannels('warning') };
  }
  if (source === 'wazuh' && o.id !== undefined && o.rule && typeof o.rule === 'object') {
    // Alarmregeln W1-W5 (alert-rules.ts): ein Vorfall je Regel und Server, Schwachstellen je Server und Tag,
    // Agent getrennt je Server – sonst würde jede einzelne Meldung (z. B. bei Brute-Force) ein eigenes Ticket öffnen
    const rule = o.rule as Record<string, unknown>;
    const agent = (o.agent && typeof o.agent === 'object' ? o.agent : {}) as Record<string, unknown>;
    const level = num(rule.level) ?? 0;
    const ruleId = str(rule.id, 20) || '0';
    const agentName = str(agent.name, 150) || 'unbekannt';
    const groups = Array.isArray(rule.groups) ? rule.groups.map(String) : [];
    const id = String(o.id).slice(0, 100);
    const sev: AlarmSeverity = level >= WAZUH_CRITICAL_LEVEL ? 'critical' : level >= WAZUH_MIN_LEVEL ? 'warning' : 'info';
    const day = new Date(now * 1000).toISOString().slice(0, 10);
    const vuln = groups.includes('vulnerability-detector');
    const incidentKey = vuln ? `vuln:${agentName}:${day}` : ruleId === String(WAZUH_CMX_RULES.agentDisconnected) ? `agent:${agentName}` : `rule:${ruleId}:${agentName}`;
    const description = str(rule.description, 180) || 'Wazuh-Alarm';
    return {
      eventId: `wazuh:${id}`,
      incidentKey,
      resource: agentName,
      summary: vuln ? `Schwachstellen auf ${agentName}` : `${description} (${agentName})`.slice(0, 200),
      message: [vuln ? description : '', str(o.full_log, 4500), `Wazuh-Regel ${ruleId}, Stufe ${level}`].filter(Boolean).join('\n\n'),
      state: 'firing',
      occurredAt: now,
      sequence: 0,
      severity: sev,
      priority: alarmPriority(sev),
      channels: defaultChannels(sev),
    };
  }
  if (source === 'crowdsec' && (o.uuid !== undefined || o.id !== undefined)) {
    const id = String(o.uuid ?? o.id).slice(0, 100);
    const src = (o.source && typeof o.source === 'object' ? o.source : {}) as Record<string, unknown>;
    const scenario = str(o.scenario, 150) || 'CrowdSec-Entscheidung';
    return { eventId: `crowdsec:${id}`, incidentKey: `alert:${id}`, resource: str(src.ip, 100), summary: `${scenario}${src.ip ? ` (${str(src.ip, 100)})` : ''}`, message: str(o.message, 5000), state: 'firing', occurredAt: now, sequence: 0, severity: 'warning', priority: 'high', channels: defaultChannels('warning') };
  }
  throw new AlarmPayloadError('Unbekanntes Format für diese Quelle (kanonisches Ereignis mit "schema": 1 verwenden).');
}

/** Ticketpriorität aus der Schwere */
export const alarmPriority = (s: AlarmSeverity) => (s === 'critical' ? 'urgent' : s === 'warning' ? 'high' : 'normal');
