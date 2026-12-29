/**
 * PDF „Alarmregeln CMX One“ aus dem Regelkatalog (packages/contracts/src/alert-rules.ts). Der Inhalt hängt nur vom
 * Katalog ab; alertRulesHash() ändert sich genau dann, wenn sich die Regeln ändern (→ neue Version im Modul Dateien).
 */
import { ALERT_PRINCIPLES, ALERT_RULES, ALERT_RULES_CHANGELOG, ALARM_SOURCES, PATCHMON_SECURITY_DAYS, PATCHMON_STALE_HOURS, WAZUH_DISCONNECTED_MINUTES, type AlertRule } from '@cmx/contracts';
import { createHash } from 'node:crypto';
import { PdfDoc, wrap, type Rgb } from './simple-pdf';

const GENERATOR = 1;
const NAVY: Rgb = [0.06, 0.12, 0.25];
const ACCENT: Rgb = [0.18, 0.55, 0.95];
const MUTED: Rgb = [0.42, 0.45, 0.52];
const LINE: Rgb = [0.85, 0.87, 0.9];
const ZEBRA: Rgb = [0.965, 0.97, 0.98];
const SEV: Record<AlertRule['severity'], Rgb> = { critical: [0.86, 0.2, 0.22], warning: [0.95, 0.6, 0.1], info: [0.45, 0.5, 0.58] };
const PRIO: Record<string, string> = { urgent: 'dringend', high: 'hoch', normal: 'normal', low: 'niedrig' };

export const ALERT_RULES_FILE_NAME = 'Alarmregeln CMX One.pdf';

export function alertRulesHash(): Buffer {
  const input = { GENERATOR, ALERT_RULES, ALERT_PRINCIPLES, ALERT_RULES_CHANGELOG, WAZUH_DISCONNECTED_MINUTES, PATCHMON_SECURITY_DAYS, PATCHMON_STALE_HOURS };
  return createHash('sha256').update(JSON.stringify(input), 'utf8').digest();
}

const dmy = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

export function buildAlertRulesPdf(now: Date, installation = ''): Buffer {
  const doc = new PdfDoc('Alarmregeln CMX One');
  const M = 48;
  const W = doc.width - 2 * M;
  const BOTTOM = doc.height - 60;
  let y = 0;

  const newPage = (first = false) => {
    doc.addPage();
    if (first) {
      doc.rect(0, 0, doc.width, 150, NAVY);
      doc.rect(0, 150, doc.width, 4, ACCENT);
      doc.text(M, 62, 'CMX ONE', { size: 10, bold: true, color: ACCENT });
      doc.text(M, 98, 'Alarmregeln', { size: 30, bold: true, color: [1, 1, 1] });
      doc.text(M, 124, 'Welche Ereignisse Tickets, E-Mails und SMS auslösen', { size: 12, color: [0.8, 0.85, 0.95] });
      y = 186;
    } else {
      doc.rect(0, 0, doc.width, 6, NAVY);
      y = 48;
    }
  };
  const need = (h: number) => {
    if (y + h > BOTTOM) newPage();
  };
  const heading = (t: string) => {
    need(40);
    y += 10;
    doc.text(M, y, t, { size: 14, bold: true, color: NAVY });
    y += 8;
    doc.line(M, y, M + 40, y, ACCENT, 2);
    y += 18;
  };
  const para = (t: string, o: { size?: number; color?: Rgb; indent?: number; bullet?: boolean } = {}) => {
    const size = o.size ?? 10;
    const ind = o.indent ?? 0;
    const lines = wrap(t, W - ind - (o.bullet ? 12 : 0), size);
    need(lines.length * size * 1.45);
    lines.forEach((l, i) => {
      if (o.bullet && i === 0) doc.text(M + ind, y, '•', { size, color: ACCENT, bold: true });
      doc.text(M + ind + (o.bullet ? 12 : 0), y, l, { size, color: o.color });
      y += size * 1.45;
    });
  };

  newPage(true);
  const stand = ALERT_RULES_CHANGELOG[0]?.date ?? now.toISOString().slice(0, 10);
  para(`Stand der Regeln: ${dmy(stand)}  ·  Erzeugt: ${dmy(now.toISOString().slice(0, 10))}${installation ? `  ·  Installation: ${installation}` : ''}  ·  Prüfsumme ${alertRulesHash().toString('hex').slice(0, 12)}`, { size: 8.5, color: MUTED });
  y += 6;
  para('Dieses Dokument erzeugt CMX One selbst aus seinem Regelkatalog. Ändern sich die Regeln, legt CMX beim nächsten Start eine neue Version dieser Datei an; frühere Fassungen bleiben in den Dateiversionen erhalten.', { size: 10 });

  heading('Grundsätze');
  for (const p of ALERT_PRINCIPLES) para(p, { bullet: true });

  heading('Regeln');
  const cols = [
    { t: 'Nr.', w: 30 },
    { t: 'Regel und Auslöser', w: W - 30 - 62 - 62 - 44 - 34 },
    { t: 'Quelle', w: 62 },
    { t: 'Ticket', w: 62 },
    { t: 'E-Mail', w: 44 },
    { t: 'SMS', w: 34 },
  ];
  const tableHead = () => {
    doc.rect(M, y - 12, W, 20, NAVY);
    let x = M;
    for (const c of cols) {
      doc.text(x + 6, y + 2, c.t, { size: 8.5, bold: true, color: [1, 1, 1] });
      x += c.w;
    }
    y += 16;
  };
  need(80);
  tableHead();
  ALERT_RULES.forEach((r, i) => {
    const titleLines = wrap(r.title, cols[1]!.w - 12, 9.5, true);
    const trigLines = wrap(r.trigger, cols[1]!.w - 12, 8.5);
    const techLines = wrap(r.technical, cols[1]!.w - 12, 7.5);
    const h = titleLines.length * 13 + trigLines.length * 11.5 + techLines.length * 10 + 14;
    if (y + h > BOTTOM) {
      newPage();
      tableHead();
    }
    if (i % 2 === 0) doc.rect(M, y - 8, W, h, ZEBRA);
    doc.rect(M, y - 8, 3, h, SEV[r.severity]);
    let x = M;
    doc.text(x + 8, y + 4, r.id, { size: 9.5, bold: true, color: NAVY });
    x += cols[0]!.w;
    let yy = y + 4;
    for (const l of titleLines) (doc.text(x + 6, yy, l, { size: 9.5, bold: true }), (yy += 13));
    for (const l of trigLines) (doc.text(x + 6, yy, l, { size: 8.5 }), (yy += 11.5));
    for (const l of techLines) (doc.text(x + 6, yy, l, { size: 7.5, color: MUTED }), (yy += 10));
    x += cols[1]!.w;
    doc.text(x + 6, y + 4, ALARM_SOURCES[r.source], { size: 8.5 });
    x += cols[2]!.w;
    doc.text(x + 6, y + 4, r.priority ? PRIO[r.priority]! : 'kein Ticket', { size: 8.5, bold: !!r.priority, color: r.priority === 'urgent' ? SEV.critical : undefined });
    doc.text(x + 6, y + 15, r.priority ? `je ${r.groupedBy}` : '', { size: 7, color: MUTED });
    x += cols[3]!.w;
    doc.text(x + 6, y + 4, r.channels.includes('email') ? 'ja' : '–', { size: 8.5, color: r.channels.includes('email') ? NAVY : MUTED, bold: r.channels.includes('email') });
    x += cols[4]!.w;
    doc.text(x + 6, y + 4, r.channels.includes('sms') ? 'ja' : '–', { size: 8.5, color: r.channels.includes('sms') ? SEV.critical : MUTED, bold: r.channels.includes('sms') });
    if (r.autoResolves) doc.text(M + cols[0]!.w + 6, y + h - 10, r.closesTicket ? 'Ticket schliesst sich von selbst, sobald behoben' : 'erledigt sich von selbst („Entstört“), sobald behoben', { size: 7, color: [0.1, 0.55, 0.35] });
    y += h;
    doc.line(M, y - 8, M + W, y - 8, LINE);
  });
  y += 4;
  para('Farbstreifen links: rot = dringend, orange = Warnung, grau = Hinweis.', { size: 7.5, color: MUTED });

  heading('Schwellen');
  para(`Wazuh 5: CMX holt Meldungen der Stufen „kritisch“ (dringend) und „hoch“ jede Minute ab; ein Server ohne Verbindung meldet sich nach ${WAZUH_DISCONNECTED_MINUTES} Minuten.`, { bullet: true });
  para(`PatchMon wird stündlich abgefragt: Sicherheitsupdates gelten nach ${PATCHMON_SECURITY_DAYS} Tagen als überfällig, ein Agent nach ${PATCHMON_STALE_HOURS} Stunden ohne Meldung als ausgefallen.`, { bullet: true });
  para('Empfänger von E-Mail und SMS: CMX One → Einstellungen → SMS und Alarmierung.', { bullet: true });

  heading('Regeln ändern');
  para('Regeln werden nie direkt in Wazuh oder PatchMon geändert, sondern im Regelkatalog von CMX One (packages/contracts/src/alert-rules.ts) – am einfachsten gemeinsam mit Claude. Der Katalog steuert Wazuh, PatchMon, Tickets und Benachrichtigungen; Tests stellen sicher, dass alle Teile übereinstimmen. Nach dem nächsten Release und Update erzeugt CMX automatisch eine neue Version dieses PDFs.');
  para('Direkt in Wazuh angelegte Regeln wirken zwar, erscheinen aber nicht in diesem Dokument und gehen bei einer Neuinstallation verloren.', { color: MUTED, size: 9 });

  heading('Änderungsprotokoll');
  for (const c of ALERT_RULES_CHANGELOG) para(`${dmy(c.date)}  ${c.text}`, { bullet: true, size: 9.5 });

  const n = doc.pageCount;
  for (let p = 0; p < n; p++) {
    doc.text(M, doc.height - 28, 'CMX One  ·  Alarmregeln', { size: 7.5, color: MUTED }, p);
    doc.text(doc.width - M - 50, doc.height - 28, `Seite ${p + 1} von ${n}`, { size: 7.5, color: MUTED }, p);
  }
  return doc.build(now);
}
