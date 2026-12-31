/**
 * Alarmregeln von CMX One – die EINE Quelle (Entscheid 13.12.2026).
 *
 * Aus diesem Katalog entstehen:
 * - das PDF „Alarmregeln CMX One“ im Modul Dateien (Support → „Handbücher“), bei jeder Änderung als neue Version
 * - die Schwellen der Wazuh-Abfrage (deploy/services/wazuh/alarms.py, Wazuh 5 hat keine Integrationen mehr) und der
 *   PatchMon-Abfrage (deploy/services/patchmon/alarms.py)
 * - die Ticket-Priorität und die Kanäle (E-Mail, SMS) im Alarm-Eingang von CMX
 * Tests (tests/unit/alert-rules.test.ts) prüfen, dass Wazuh- und PatchMon-Abfrage und Katalog übereinstimmen.
 * Regeln nie nur in Wazuh oder PatchMon ändern: immer hier, dann Release – das PDF folgt von selbst.
 */
import type { AlarmSeverity } from './alerts';
import { BACKUP_VERIFY_STALE_DAYS } from './backup';

export type AlarmChannel = 'email' | 'sms';
export type TicketPriority = 'low' | 'normal' | 'high' | 'urgent';

export interface AlertRule {
  /** stabile Kennung, z. B. W1 (Wazuh) oder P1 (PatchMon) */
  id: string;
  source: 'wazuh' | 'patchmon' | 'uptime-kuma' | 'beszel' | 'system';
  title: string;
  /** wann die Regel greift, in Worten */
  trigger: string;
  /** technische Umsetzung (Wazuh-Regel-IDs, Felder, Schwellen) */
  technical: string;
  severity: AlarmSeverity;
  /** null = kein Ticket (nur in der Quelle sichtbar) */
  priority: TicketPriority | null;
  channels: AlarmChannel[];
  /** ein Ticket je … (Gruppierung wiederholter Meldungen) */
  groupedBy: string;
  /** erledigt sich das Ticket von selbst („Entstört“-Kommentar), sobald der Zustand behoben ist? */
  autoResolves: boolean;
  /** schliesst sich auch das Ticket von selbst? (sonst schliesst es ein Mensch) */
  closesTicket?: boolean;
}

/** Wazuh 5: sicherheitskritische Dateien (Dateiüberwachung, W2); Pfade mit / am Ende gelten für den ganzen Ordner */
export const WAZUH_CRITICAL_FILES = ['/etc/ssh/', '/etc/sudoers', '/etc/passwd', '/etc/shadow'] as const;
/** Wazuh 5: Agent gilt nach so vielen Minuten ohne Verbindung als ausgefallen (W4) */
export const WAZUH_DISCONNECTED_MINUTES = 10;
/** PatchMon: Sicherheitsupdates gelten nach so vielen Tagen als überfällig */
export const PATCHMON_SECURITY_DAYS = 7;
/** PatchMon: Agent gilt nach so vielen Stunden ohne Meldung als ausgefallen */
export const PATCHMON_STALE_HOURS = 24;
/** Beszel: Auslastung in Prozent, ab der ein Alarm entsteht, und Dauer in Minuten (deploy/services/beszel/setup.sh) */
export const BESZEL_LOAD_PERCENT = 90;
export const BESZEL_LOAD_MINUTES = 10;
/** Website-Sicherungen auf Hosting-Servern (S3): jüngste tägliche Sicherung älter als so viele Stunden → Ticket; ab der zweiten Grenze rot */
export const SITE_BACKUP_STALE_HOURS = 26;
export const SITE_BACKUP_CRITICAL_HOURS = 50;

/** Sicherheitsstatus (S4): Zwei stündliche Abfragen hintereinander gescheitert = der erste Fehler liegt mindestens so lange zurück */
export const HOST_CHECK_FAILED_MINUTES = 45;

/** So lange darf der jüngste Stand einer Website im Speicher zurückliegen (Regel 186) */
export const SITE_STORE_STALE_HOURS = 50;
/** Sicherung ausserhalb des Servers (S7): letzte gelungene Sicherung älter als so viele Stunden → Ticket */
export const BACKUP_STALE_HOURS = 36;
/** S10: So lange darf das VPN getrennt sein, bis ein Ticket kommt (ein Neustart von NetBird braucht einige Minuten) */
export const VPN_DOWN_MINUTES = 15;

export const ALERT_RULES: readonly AlertRule[] = [
  {
    id: 'W1',
    source: 'wazuh',
    title: 'Schwerer Sicherheitsvorfall',
    trigger: 'Rootkit- oder Malware-Fund, erfolgreiche Anmeldung nach vielen Fehlversuchen und alle anderen Wazuh-Meldungen der Stufe „kritisch“.',
    technical: 'Wazuh-Meldungen (wazuh-findings-v5) mit wazuh.rule.level critical; Abfrage jede Minute (alarms.py)',
    severity: 'critical',
    priority: 'urgent',
    channels: ['email', 'sms'],
    groupedBy: 'Regel und Server',
    autoResolves: false,
  },
  {
    id: 'W2',
    source: 'wazuh',
    title: 'Änderung an sicherheitskritischer Datei',
    trigger: 'Eine Datei unter /etc/ssh, /etc/sudoers, /etc/passwd oder /etc/shadow wurde geändert, angelegt oder gelöscht.',
    technical: `Dateiüberwachung (wazuh-events-v5, event.dataset wazuh.fim) für ${WAZUH_CRITICAL_FILES.join(', ')}`,
    severity: 'critical',
    priority: 'urgent',
    channels: ['email', 'sms'],
    groupedBy: 'Regel und Server',
    autoResolves: false,
  },
  {
    id: 'W3',
    source: 'wazuh',
    title: 'Angriffe und Kontoänderungen',
    trigger: 'Brute-Force auf SSH (viele Fehlversuche), neuer Benutzer auf einem Server und andere Wazuh-Meldungen der Stufe „hoch“.',
    technical: 'Wazuh-Meldungen mit wazuh.rule.level high; neue Benutzer aus dem Inventar (wazuh-states-inventory-users)',
    severity: 'warning',
    priority: 'high',
    channels: ['email'],
    groupedBy: 'Regel und Server',
    autoResolves: false,
  },
  {
    id: 'W4',
    source: 'wazuh',
    title: 'Server meldet sich nicht',
    trigger: `Der Wazuh-Agent eines Servers ist seit mehr als ${WAZUH_DISCONNECTED_MINUTES} Minuten getrennt.`,
    technical: `Wazuh-API /agents: Status disconnected oder letzte Meldung älter als ${WAZUH_DISCONNECTED_MINUTES} Minuten; ein Vorfall je Ausfall`,
    severity: 'warning',
    priority: 'high',
    channels: ['email'],
    groupedBy: 'Server',
    autoResolves: false,
  },
  {
    id: 'W5',
    source: 'wazuh',
    title: 'Sicherheitslücken auf einem Server',
    trigger:
      'Auf einem Server ist mindestens eine Sicherheitslücke der Stufe „kritisch“ oder „hoch“ bekannt, auch wenn es noch kein Update gibt. Ein Ticket enthält alle Lücken des Servers und wird nachgeführt. Kommen Lücken dazu oder erscheint ein Update, gibt es höchstens einmal am Tag eine weitere E-Mail.',
    technical: 'Bestand in wazuh-states-vulnerabilities mit vulnerability.severity Critical oder High, alle 10 Minuten; die gleichen Lücken als Wazuh-Meldung (Datensatz wazuh.vd) zählen nicht bei W1 und W3',
    severity: 'warning',
    priority: 'high',
    channels: ['email'],
    groupedBy: 'Server',
    autoResolves: true,
    closesTicket: true,
  },
  {
    id: 'W7',
    source: 'wazuh',
    title: 'Neue kritische Sicherheitslücke',
    trigger: 'Auf einem Server ist eine Sicherheitslücke der Stufe „kritisch“ dazugekommen. Sie steht im gemeinsamen Ticket des Servers (W5) und wird zusätzlich sofort per SMS gemeldet, jede Lücke nur einmal, mehrere zusammen in einer SMS.',
    technical: 'Wie W5, mit vulnerability.severity Critical; schon gemeldete CVE-Nummern je Server merkt sich alarms.py',
    severity: 'critical',
    priority: 'urgent',
    channels: ['email', 'sms'],
    groupedBy: 'Server (Ticket von W5)',
    autoResolves: true,
    closesTicket: true,
  },
  {
    id: 'W6',
    source: 'wazuh',
    title: 'Übrige Wazuh-Meldungen',
    trigger: 'Alle Meldungen der Stufen „mittel“, „niedrig“ und „Info“.',
    technical: 'wazuh.rule.level medium, low, informational: nicht an CMX gesendet, nur im Wazuh-Dashboard',
    severity: 'info',
    priority: null,
    channels: [],
    groupedBy: '–',
    autoResolves: false,
  },
  {
    id: 'P1',
    source: 'patchmon',
    title: 'Sicherheitsupdates überfällig',
    trigger: `Auf einem Server sind Sicherheitsupdates seit mehr als ${PATCHMON_SECURITY_DAYS} Tagen offen.`,
    technical: `Stündliche Abfrage der Hosts; erster Fund je Server gespeichert, Alarm nach ${PATCHMON_SECURITY_DAYS} Tagen`,
    severity: 'info',
    priority: 'normal',
    channels: ['email'],
    groupedBy: 'Server',
    autoResolves: true,
  },
  {
    id: 'P2',
    source: 'patchmon',
    title: 'Neustart nötig',
    trigger: 'Ein Server braucht einen Neustart, z. B. nach einem Kernel-Update.',
    technical: 'Stündliche Abfrage der Hosts (Neustart-Kennzeichen)',
    severity: 'info',
    priority: 'low',
    channels: [],
    groupedBy: 'Server',
    autoResolves: true,
  },
  {
    id: 'P3',
    source: 'patchmon',
    title: 'PatchMon-Agent meldet sich nicht',
    trigger: `Ein Server hat seit mehr als ${PATCHMON_STALE_HOURS} Stunden keine Daten an PatchMon geliefert.`,
    technical: `Stündliche Abfrage der Hosts (letzte Meldung älter als ${PATCHMON_STALE_HOURS} Std.)`,
    severity: 'warning',
    priority: 'high',
    channels: ['email'],
    groupedBy: 'Server',
    autoResolves: true,
  },
  {
    id: 'K1',
    source: 'uptime-kuma',
    title: 'Dienst oder Website nicht erreichbar',
    trigger: 'Ein Monitor in Uptimes meldet einen Ausfall (Website, Dienst, Server).',
    technical: 'Webhook „CMX One Alarme“ für alle Monitore (Standard), nach einer Wiederholung (60 s); „Entstört“, sobald der Monitor wieder erreichbar ist',
    severity: 'critical',
    priority: 'urgent',
    channels: ['email', 'sms'],
    groupedBy: 'Monitor',
    autoResolves: true,
  },
  {
    id: 'B1',
    source: 'beszel',
    title: 'Server meldet sich nicht',
    trigger: 'Ein Server liefert Beszel keine Daten mehr (Agent oder Server ausgefallen).',
    technical: 'Beszel-Alarm „Status“ je System, Webhook an CMX',
    severity: 'warning',
    priority: 'high',
    channels: ['email'],
    groupedBy: 'Server',
    autoResolves: false,
  },
  {
    id: 'B2',
    source: 'beszel',
    title: 'Prozessor dauerhaft ausgelastet',
    trigger: `CPU über ${BESZEL_LOAD_PERCENT} % während mehr als ${BESZEL_LOAD_MINUTES} Minuten.`,
    technical: `Beszel-Alarm „CPU“ (Schwelle ${BESZEL_LOAD_PERCENT}, Dauer ${BESZEL_LOAD_MINUTES} Min.) je System`,
    severity: 'warning',
    priority: 'high',
    channels: ['email'],
    groupedBy: 'Server',
    autoResolves: false,
  },
  {
    id: 'B3',
    source: 'beszel',
    title: 'Arbeitsspeicher knapp',
    trigger: `Arbeitsspeicher über ${BESZEL_LOAD_PERCENT} % während mehr als ${BESZEL_LOAD_MINUTES} Minuten.`,
    technical: `Beszel-Alarm „Memory“ (Schwelle ${BESZEL_LOAD_PERCENT}, Dauer ${BESZEL_LOAD_MINUTES} Min.) je System`,
    severity: 'warning',
    priority: 'high',
    channels: ['email'],
    groupedBy: 'Server',
    autoResolves: false,
  },
  {
    id: 'B4',
    source: 'beszel',
    title: 'Festplatte fast voll',
    trigger: `Festplatte über ${BESZEL_LOAD_PERCENT} % belegt.`,
    technical: `Beszel-Alarm „Disk“ (Schwelle ${BESZEL_LOAD_PERCENT}) je System`,
    severity: 'warning',
    priority: 'high',
    channels: ['email'],
    groupedBy: 'Server',
    autoResolves: false,
  },
  {
    id: 'S1',
    source: 'system',
    title: 'Schutz auf einem Server fehlt oder läuft nicht',
    trigger:
      'Stündlicher Sicherheitsstatus: CrowdSec, Firewall, Wazuh-Agent, Caddy oder die Web-Firewall läuft nicht, SSH erlaubt Passwort oder root, Leserechte fehlen. Eigener CMX-Server: sobald es auftritt; andere Server: wenn es neu auftritt; fehlt dort schon länger eine Firewall oder CrowdSec, einmal ein Ticket. In der Sicherheits-Kachel gibt es dazu einen Knopf zum Reparieren.',
    technical: 'CMX liest den Status jede Stunde über den CMX-Zugang (Serverauftrag „Sicherheitsstatus abrufen“); ein Vorfall je Server und Punkt',
    severity: 'warning',
    priority: 'high',
    channels: ['email'],
    groupedBy: 'Server und Punkt',
    autoResolves: true,
  },
  {
    id: 'S2',
    source: 'system',
    title: 'Neustart nötig (eigener CMX-Server)',
    trigger: 'Der eigene CMX-Server braucht nach Updates einen Neustart.',
    technical: 'Stündlicher Sicherheitsstatus (Neustart-Kennzeichen); Knopf „Server neu starten“ in der Sicherheits-Kachel',
    severity: 'info',
    priority: 'low',
    channels: [],
    groupedBy: 'Server',
    autoResolves: true,
  },
  {
    id: 'S3',
    source: 'system',
    title: 'Website-Sicherung fehlt oder ist fehlgeschlagen',
    trigger: `Auf einem Hosting-Server ist die jüngste tägliche Sicherung einer Website älter als ${SITE_BACKUP_STALE_HOURS} Stunden, es gibt noch keine oder der letzte Lauf ist fehlgeschlagen. Dazu, sobald unter System → Backup ein Speicher verbunden ist: Der jüngste Stand im Speicher ist älter als ${SITE_STORE_STALE_HOURS} Stunden oder das erste Ablegen scheiterte dreimal.`,
    technical: 'CMX liest den Stand jede Stunde über den CMX-Zugang (cmx-backup --status auf dem Hosting-Server); ein Vorfall je Website',
    severity: 'warning',
    priority: 'high',
    channels: ['email'],
    groupedBy: 'Website',
    autoResolves: true,
  },
  {
    id: 'S4',
    source: 'system',
    title: 'CMX One kann einen Server nicht abfragen',
    trigger: 'Der stündliche Sicherheitsstatus eines Servers ist zweimal hintereinander gescheitert. Während eines Neustarts aus CMX One zählt das nicht. Antwortet der SSH-Zugang von CMX One (Termix) gar nicht, gibt es ein einziges Ticket für alle Server.',
    technical: `Serverauftrag „Sicherheitsstatus abrufen“ gescheitert, erster Fehler vor mindestens ${HOST_CHECK_FAILED_MINUTES} Minuten`,
    severity: 'warning',
    priority: 'high',
    channels: ['email'],
    groupedBy: 'Server',
    autoResolves: true,
    closesTicket: true,
  },
  {
    id: 'S5',
    source: 'system',
    title: 'Web-Firewall: Fehlalarm prüfen oder bereit zum Blockieren',
    trigger:
      'CMX One liest jede Stunde, was die Web-Firewall der Websites aufgeschrieben hat. Im Modus „Automatisch“ stellt sie sich in drei Stufen selbst schärfer: eindeutige Angriffe nach 3 Tagen, wahrscheinliche und danach alle verdächtigen nach je 14 Tagen ohne Fehlalarm. Ticket, wenn echte Besucher abgewiesen würden, wenn eine gespeicherte Einstellung nicht angewendet ist oder das Protokoll nicht lesbar ist. Wurde „Erkennungsmodus“ von Hand gewählt, kommt nach 14 Tagen ohne Fehlalarm ein Ticket, dass die Website jetzt blockieren kann.',
    technical: 'Protokoll von Coraza je Website, nur Anfragen über dem Anomalielimit (Regel 949110) oder ab 5 Punkten darunter (Regel 9900002). Stufen: Limit 15, 10, 5. Echter Besucher: kam von einer Seite der Website, kein Scanner, angemeldet oder mindestens zwei verschiedene Besucher.',
    severity: 'info',
    priority: 'normal',
    channels: ['email'],
    groupedBy: 'Server',
    autoResolves: true,
    closesTicket: true,
  },
  {
    id: 'S6',
    source: 'system',
    title: 'Web-Firewall weist wahrscheinlich echte Besucher ab',
    trigger: 'Auf einer Website mit eingeschaltetem Blockieren wurden Anfragen abgewiesen, die nach echten Besuchern aussehen. Im Modus „Automatisch“ stellt CMX One die Web-Firewall dort sofort selbst zurück.',
    technical: 'wie S5, nur tatsächlich abgewiesene Anfragen seit dem Umstellen',
    severity: 'warning',
    priority: 'high',
    channels: ['email'],
    groupedBy: 'Server',
    autoResolves: true,
    closesTicket: true,
  },
  {
    id: 'S7',
    source: 'system',
    title: 'Keine aktuelle oder brauchbare Sicherung ausserhalb des Servers',
    trigger: `Es ist kein Speicher ausserhalb des Servers verbunden, die letzte Sicherung ist gescheitert oder älter als ${BACKUP_STALE_HOURS} Stunden. Dazu: Die wöchentliche Probe des Zurückspielens ist gescheitert oder fehlt seit mehr als ${BACKUP_VERIFY_STALE_DAYS} Tagen.`,
    technical: 'Einstellungen und Aufträge unter System → Backup',
    severity: 'warning',
    priority: 'high',
    channels: ['email'],
    groupedBy: 'Installation',
    autoResolves: true,
    closesTicket: true,
  },
  {
    id: 'S8',
    source: 'system',
    title: 'Instanzschlüssel sicher aufbewahrt?',
    trigger: 'Einmal je Installation. CMX One kann nicht prüfen, ob der Schlüssel im Passwort-Manager liegt; wer das Ticket schliesst, bestätigt es.',
    technical: 'einmaliges Ticket, Vermerk in auto_entry',
    severity: 'info',
    priority: 'high',
    channels: ['email'],
    groupedBy: 'Installation',
    autoResolves: false,
  },
  {
    id: 'S9',
    source: 'system',
    title: 'Nötige Ports sind zu oder unbekannte offen',
    trigger:
      'CMX-Server und Hosting-Server: Fehlt in der Firewall des Servers ein nötiger Port, öffnet CMX One ihn selbst und schreibt eine Notiz an den Server. Ticket, wenn ein Port trotzdem zweimal hintereinander von aussen nicht erreichbar ist (meist die Firewall beim Anbieter), wenn eine eigene Regel ihn sperrt oder wenn ein unbekanntes Programm aus dem Internet erreichbar ist. Ein neuer unbekannter Port wird nach 24 Stunden ohne Antwort geschlossen, ausser auf Servern, die CMX One nicht eingerichtet hat. Der eigene Zugang und nötige Ports werden nie geschlossen.',
    technical: 'Skript cmx-ports (CMX-Server alle 15 Minuten, Hosting-Server jede Stunde). Von aussen: Hosting-Server ab dem CMX-Server (80, 443), CMX-Server ab dem ältesten Hosting-Server (TCP der eingeschalteten Dienste ohne 25 und Meetings); UDP ist nicht prüfbar.',
    severity: 'warning',
    priority: 'high',
    channels: ['email'],
    groupedBy: 'Server',
    autoResolves: true,
    closesTicket: true,
  },
  {
    id: 'S10',
    source: 'system',
    title: 'Das VPN (NetBird) ist ausgefallen',
    trigger: `CMX One ist seit mehr als ${VPN_DOWN_MINUTES} Minuten nicht mit dem VPN verbunden. Vorher und danach versucht der Server alle 10 Minuten selbst, NetBird neu zu starten. Terminal, Verwaltung der Dienste und SSH bleiben zu.`,
    technical: 'update/vpn.json vom Server (cmx-vpn-lock.timer, alle 5 Minuten)',
    severity: 'critical',
    priority: 'high',
    channels: ['email'],
    groupedBy: 'Installation',
    autoResolves: true,
    closesTicket: true,
  },
];

/** Grundsätze, die für alle Quellen gelten (auch Uptime Kuma, Beszel) */
export const ALERT_PRINCIPLES: readonly string[] = [
  'Jeder aktive Vorfall erzeugt genau ein Support-Ticket „[System] …“. Wiederholte Meldungen desselben Vorfalls kommen als interner Kommentar dazu (höchstens alle 15 Minuten).',
  'E-Mail und SMS gehen je Vorfall und Zustand höchstens einmal an die Alarmempfänger aus Einstellungen → SMS und Alarmierung.',
  'SMS nur bei dringenden Vorfällen; alles andere nur per E-Mail.',
  'Wird ein Ticket abgeschlossen oder gelöscht und tritt der Vorfall erneut auf, entsteht ein neues Ticket.',
  'Startet CMX One einen Hosting-Server neu, warten Ausfallmeldungen seiner Websites (Uptimes, Beszel): Sie kommen nur, wenn die Website 5 Minuten nach dem Neustart noch weg ist oder der Server sich 15 Minuten lang nicht zurückmeldet.',
  'Zustände, die sich beheben lassen (PatchMon, Erreichbarkeit), erhalten einen Kommentar „Entstört“; das Ticket schliesst ein Mensch. Ausnahmen: Tickets zu Sicherheitslücken (W5, W7), gescheiterten Abfragen (S4), der Web-Firewall (S5, S6), der Sicherung (S7), den Ports (S9) und dem VPN (S10) schliessen sich selbst.',
  'Überwachte Linux-PCs von Kunden (Regel 189) melden sparsamer als Server: je PC höchstens ein kritisches und ein normales Ticket (W1 bis W3), fehlende Updates (W5) als ein Ticket je Kunde und erst, wenn ein Update seit sieben Tagen fehlt. Ein ausgeschalteter PC meldet nichts. Das Ticket gehört dem Kunden.',
  'Tickets aus Wazuh sagen auf Deutsch, was los ist und was zu tun ist. Die Rohdaten von Wazuh stehen eingeklappt am Schluss.',
];

/** Änderungsprotokoll der Regeln (neueste zuerst) – wird ins PDF übernommen */
export const ALERT_RULES_CHANGELOG: readonly { date: string; text: string }[] = [
  { date: '2026-12-31', text: 'Website-Sicherungen (S3): auch wenn eine Website nicht mehr in den Speicher ausserhalb des Servers gelangt.' },
  { date: '2026-12-31', text: 'Neu: Linux-PCs von Kunden (W1, W2, W3, W5), gebündelt je PC bzw. je Kunde.' },
  { date: '2026-12-31', text: 'Sicherung (S7): auch wenn die wöchentliche Probe des Zurückspielens scheitert oder ausbleibt.' },
  { date: '2026-12-31', text: 'Neu: Ausfall des VPN (S10). Das Ticket schliesst sich selbst, sobald die Verbindung wieder steht.' },
  { date: '2026-12-31', text: 'Neu: Web-Firewall bereit zum Blockieren oder wahrscheinlicher Fehlalarm (S5), Web-Firewall weist wahrscheinlich echte Besucher ab (S6), Sicherung ausserhalb des Servers (S7), Instanzschlüssel sicher aufbewahrt (S8), nötige Ports zu oder unbekannte offen, neue unbekannte schliesst CMX One nach 24 Stunden ohne Antwort (S9). Die Web-Firewall stellt sich im Modus „Automatisch“ selbst schärfer und bei abgewiesenen Besuchern zurück. S1: Fehlt auf einem anderen Server schon länger eine Firewall oder CrowdSec, kommt einmal ein Ticket (nur E-Mail).' },
  { date: '2026-12-29', text: 'Sicherheitslücken (W5): ein Ticket je Server mit allen Lücken, auch ohne verfügbares Update; es schliesst sich selbst. Dieselben Lücken melden sich nicht mehr zusätzlich über W1 und W3; neue kritische Lücken melden sich weiterhin per SMS (W7). Neu S4: Ticket, wenn CMX One einen Server zweimal hintereinander nicht abfragen kann. Texte der Wazuh-Tickets auf Deutsch.' },
  { date: '2026-12-22', text: 'Neustart eines Hosting-Servers aus CMX One: Ausfallmeldungen seiner Websites warten bis 5 Minuten nach dem Neustart und kommen nur, wenn der Ausfall bleibt.' },
  { date: '2026-12-20', text: `Website-Sicherungen auf den Hosting-Servern (S3): Ticket, wenn die jüngste Sicherung einer Website älter als ${SITE_BACKUP_STALE_HOURS} Stunden ist, fehlt oder fehlgeschlagen ist.` },
  { date: '2026-12-20', text: 'Wazuh 5: CMX holt die Meldungen jede Minute selbst ab (keine Integration mehr). Stufen heissen jetzt kritisch/hoch/mittel/niedrig/Info statt Zahlen; W1 = kritisch, W3 = hoch. Neue Benutzer aus dem Inventar, getrennte Agenten über die Wazuh-API.' },
  { date: '2026-12-17', text: 'Eigene Prüfung von CMX (S1, S2): stündlicher Sicherheitsstatus der Server, Ticket wenn ein Schutz fehlt oder nicht läuft; Firewall aus und Caddy aus sind dringend (auch SMS).' },
  { date: '2026-12-15', text: 'Uptimes (K1) und Beszel (B1-B4) melden an CMX: Ticket je ausgefallenem Monitor bzw. Server-Auslastung.' },
  { date: '2026-12-13', text: 'Erste Fassung: Wazuh an CMX angeschlossen (W1-W6), PatchMon-Abfrage (P1-P3), SMS nur bei dringenden Vorfällen.' },
];

/** Kanäle und Priorität eines Ereignisses ohne ausdrückliche Angabe: SMS nur bei dringend */
export const defaultChannels = (s: AlarmSeverity): AlarmChannel[] => (s === 'critical' ? ['email', 'sms'] : ['email']);
