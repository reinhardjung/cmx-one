import type { Id, RecordMeta } from './common';
import type { Note } from './domain';

/** Netzwerkdokumentation aus cmx-netscan (Reiny 20.12.2026): Ergebnis des Uploads am Kontakt */
export interface NetscanDocResult {
  /** PDF in Dateien → „Netzwerkdokumentationen“, beim Upload am Kontakt diesem zugeordnet */
  fileId: string;
  /** Dateiname, z. B. „Netzwerkdokumentation Familie Muster 2026-12-18.pdf“ */
  name: string;
  devices: number;
  findings: number;
}

export interface NetscanScan {
  id: string;
  scannedAt: string;
  router: string;
  devices: number;
  findings: number;
  uploadedAt: string;
  uploadedBy: string;
  /** null, wenn in Dateien gelöscht */
  reportFile: { id: string; name: string } | null;
  dataFile: { id: string; name: string } | null;
}
export interface NetscanNetwork {
  id: string;
  name: string;
  contactId: string | null;
  cidr: string;
  /** neueste zuerst */
  scans: NetscanScan[];
}
/**
 * Netzscan (28.12.2026, Reiny, Regel 150): Kontakt und Artikel wählen, Link per E-Mail oder SMS schicken, der Kunde startet
 * damit das Skript, das Ergebnis lädt sich selbst hoch. Den Status setzt nur CMX One.
 */
export type NetscanState = 'new' | 'running' | 'done' | 'failed' | 'expired';
export const NETSCAN_STATE_TEXT: Record<NetscanState, string> = { new: 'Neu', running: 'Läuft', done: 'Abgeschlossen', failed: 'Fehlerhaft', expired: 'Abgelaufen' };

export interface Netscan extends RecordMeta {
  contactId: Id | null;
  /** «Wird verrechnet mit»: Variante oder Artikel mit Stückliste; ohne Auswahl entsteht keine Rechnung */
  articleId: Id | null;
  variantId: Id | null;
  /** Rechnung erstellen und verschicken, sobald der Bericht fertig ist */
  autoInvoice: boolean;
  responsibleUserId: Id | null;
  notes?: Note[];
  /** nur lesend */
  state: NetscanState;
  finishedAt: string | null;
  customer: string;
}
export type NetscanInput = Pick<Netscan, 'contactId' | 'articleId' | 'variantId' | 'autoInvoice' | 'responsibleUserId' | 'notes'>;

/** Adresse oder Handynummer des Kunden; `name` = Ansprechpartner, '' = vom Kontakt selbst */
export interface NetscanTarget {
  value: string;
  name: string;
}
export interface NetscanTargets {
  emails: NetscanTarget[];
  mobiles: NetscanTarget[];
  /** Beim Kontakt steht eine E-Mail-Adresse, an die eine Rechnung gehen kann */
  invoice: boolean;
}
export type NetscanVia = 'email' | 'sms' | 'copy';
export interface NetscanEvent {
  id: Id;
  at: string;
  text: string;
  /** verschickter oder kopierter Link */
  link: string;
}
/** Laufender Stand eines gespeicherten Netzscans, getrennt vom Datensatz, damit Nachladen keine Eingaben überschreibt */
export interface NetscanStatus {
  state: NetscanState;
  finishedAt: string | null;
  /** bis das Skript gestartet wurde */
  url: string | null;
  /** solange sich ein neuer Link erzeugen und ein Ergebnis von Hand hochladen lässt */
  open: boolean;
  /** neueste zuerst */
  log: NetscanEvent[];
  report: { id: Id; name: string } | null;
  receipt: { id: Id; number: string } | null;
  ticket: { id: Id; number: string } | null;
}

export interface NetscanOverview {
  /** zuletzt gescanntes zuerst */
  networks: NetscanNetwork[];
  /** Berichte aus der Zeit vor der Liste „Netze“: ohne Netzadresse */
  older: NetscanReport[];
}

/** PDF in Dateien → „Netzwerkdokumentationen“ */
export interface NetscanReport {
  id: string;
  name: string;
  createdAt: string;
}

/** Fassung von deploy/netscan/cmx-netscan.sh (macOS und Linux); gibt es nur über den Link eines Netzscans (Regel 150) */
export const NETSCAN_VERSION = '3.4';
/** Der Link gilt, bis das Skript gestartet wird, höchstens so lange */
export const NETSCAN_LINK_HOURS = 24;
/** Frist zum Hochladen ab dem Start des Skripts (Reiny 28.12.2026) */
export const NETSCAN_UPLOAD_MINUTES = 60;
/** So lange sieht der Kunde sein Ergebnis über den Link auf der Rechnung; danach gibt es keinen neuen (Reiny 28.12.2026) */
export const NETSCAN_RESULT_DAYS = 14;

/** Zeile, die der Kunde ins Terminal einsetzt: So startet das Skript ohne Sperre von macOS für geladene Dateien */
export const netscanCommand = (url: string) => `bash -c "$(curl -fsSL ${url}/start)"`;

export const netscanSmsText = (url: string) => `Link für den Netzwerk-Scan: ${url} Bitte auf einem Mac oder Linux-Rechner im Netzwerk öffnen. Gilt ${NETSCAN_LINK_HOURS} Stunden.`;
export const netscanMail = (url: string, from: string) => ({
  subject: 'Link für den Netzwerk-Scan',
  text: `Guten Tag\n\nHier ist der Link für den Netzwerk-Scan:\n${url}\n\nBitte auf einem Mac oder Linux-Rechner öffnen, der im Netzwerk angemeldet ist, das geprüft werden soll. Die Seite zeigt Schritt für Schritt, wie es geht. Das Ergebnis kommt danach von selbst zu uns.\n\nDer Link gilt ${NETSCAN_LINK_HOURS} Stunden und für einen Scan.\n\nFreundliche Grüsse\n${from}`,
});

const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Skript der Seite (Kopier-Symbol); der Server erlaubt in der CSP genau dessen Prüfsumme */
export const NETSCAN_PAGE_JS = `(function(){var b=document.getElementById('k'),z=document.getElementById('z');b.onclick=function(){function ok(){b.className='c on';b.title='Kopiert';b.setAttribute('aria-label','Kopiert');setTimeout(function(){b.className='c';b.title='Kopieren';b.setAttribute('aria-label','Kopieren')},2500)}function hand(){var r=document.createRange();r.selectNodeContents(z);var s=getSelection();s.removeAllRanges();s.addRange(r);if(document.execCommand('copy'))ok()}if(navigator.clipboard)navigator.clipboard.writeText(z.textContent).then(ok,hand);else hand()}})()`;
const CSS = `:root{color-scheme:light;--bg:#eef1f5;--card:#fff;--text:#15191f;--sub:#5b6573;--line:#e4e8ee;--tile:#f0f3f7;--btn:#15191f;--ink:#fff}
@media(prefers-color-scheme:dark){:root{color-scheme:dark;--bg:#0e1116;--card:#191e26;--text:#f1f4f8;--sub:#a3adba;--line:#2b323d;--tile:#252c37;--btn:#f1f4f8;--ink:#15191f}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:var(--bg);color:var(--text);font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-text-size-adjust:100%}
main{max-width:620px;margin:0 auto;padding:24px 16px 40px}.card{background:var(--card);border-radius:24px;padding:26px 24px;box-shadow:0 8px 30px rgba(15,23,42,.1)}
h1{font-size:25px;line-height:1.2;margin:0 0 6px}p{margin:0 0 12px}.sub{color:var(--sub);font-size:15px}ol{margin:20px 0;padding:0;list-style:none;counter-reset:s}
ol>li{counter-increment:s;position:relative;padding:0 0 18px 44px}ol>li:before{content:counter(s);position:absolute;left:0;top:-1px;width:28px;height:28px;border-radius:50%;background:var(--tile);display:grid;place-items:center;font-weight:700;font-size:15px}
b{font-weight:650}code{display:block;background:var(--tile);border-radius:12px;padding:12px 14px;margin:0;font:13px/1.5 ui-monospace,Menlo,Consolas,monospace;overflow-wrap:anywhere}
.z{position:relative;margin:8px 0}.z code{padding-right:58px;min-height:52px}.c{position:absolute;right:4px;top:4px;width:44px;height:44px;display:grid;place-items:center;border:0;border-radius:10px;background:var(--tile);color:var(--sub);cursor:pointer;opacity:0;transition:opacity .15s}.z:hover .c,.c:focus-visible,.c.on{opacity:1}.c:hover{color:var(--text)}@media(hover:none){.c{opacity:1}}.c svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}.c .j,.c.on .n{display:none}.c.on .j{display:block}
.b{display:inline-flex;align-items:center;min-height:46px;padding:0 22px;border:0;text-decoration:none;border-radius:13px;background:var(--btn);color:var(--ink);font:inherit;font-weight:650;cursor:pointer}.c:focus-visible,.b:focus-visible{outline:3px solid var(--sub);outline-offset:2px}
small{display:block;color:var(--sub);font-size:14px}`;
const page = (title: string, body: string) =>
  `<!doctype html><html lang="de-CH"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow,noarchive"><title>${html(title)}</title><style>${CSS}</style></head><body><main><div class="card">${body}</div></main></body></html>`;

/** Öffentliche Seite zum Link: nennt nur die eigene Firma, nie den Kunden */
export const netscanPageHtml = (url: string, company: string): string =>
  page(
    'Netzwerk-Scan',
    `${company ? `<p class="sub">${html(company)}</p>` : ''}<h1>Netzwerk-Scan starten</h1><p class="sub">Auf einem Mac oder Linux-Rechner im Netzwerk, das geprüft werden soll.</p>
<ol><li><b>Diese Zeile kopieren</b><div class="z"><code id="z">${html(netscanCommand(url))}</code><button type="button" id="k" class="c" title="Kopieren" aria-label="Kopieren"><svg class="n" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/></svg><svg class="j" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg></button></div></li>
<li><b>Das Programm «Terminal» öffnen</b><small>Mac: Befehlstaste und Leertaste drücken, «Terminal» tippen, Eingabetaste drücken.</small></li>
<li><b>Die Zeile einsetzen und die Eingabetaste drücken</b><small>Mac: Befehlstaste und V. Linux: Ctrl, Umschalt und V. Fragt der Mac wegen des Einsetzens nach, bitte bestätigen.</small></li>
<li><b>Das Kennwort dieses Rechners eingeben</b><small>Beim Tippen erscheint nichts, das ist normal. Danach die Frage nach der Erlaubnis mit «j» beantworten.</small></li></ol>
<p>Der Rest läuft von selbst und dauert meist 10 bis 20 Minuten. Lass das Fenster offen und den Rechner eingeschaltet. Das Ergebnis wird am Schluss automatisch verschickt.</p>
<p class="sub">Der Scan sucht die Geräte im Netzwerk und prüft sie auf bekannte Lücken. Er verändert nichts an ihnen. Alte Drucker oder Kameras können dabei hängen bleiben und brauchen dann einen Neustart. Fehlende Prüfprogramme werden auf diesem Rechner installiert, das kann beim ersten Mal einige Minuten länger dauern.</p><script>${NETSCAN_PAGE_JS}</script>`,
  );
export const netscanGoneHtml = (): string => page('Link nicht mehr gültig', '<h1>Dieser Link gilt nicht mehr</h1><p class="sub">Er wurde schon benutzt oder ist abgelaufen. Bitte einen neuen Link verlangen.</p>');

/** Seite mit dem Ergebnis für den Kunden; der Link steht auf der Rechnung */
export const netscanResultHtml = (url: string, company: string, until: string): string =>
  page(
    'Ergebnis Netzwerk-Scan',
    `${company ? `<p class="sub">${html(company)}</p>` : ''}<h1>Dein Netzwerk-Scan ist fertig</h1><p>Der Bericht zeigt die Geräte in deinem Netzwerk und was wir dir empfehlen.</p><p><a class="b" href="${html(url)}/pdf">PDF herunterladen</a></p><p class="sub">Bitte speichere das PDF bei dir. Der Link gilt bis ${html(until)}, danach ist das Ergebnis hier nicht mehr abrufbar.</p>`,
  );
export const netscanResultGoneHtml = (): string => page('Link nicht mehr gültig', '<h1>Dieser Link gilt nicht mehr</h1><p class="sub">Das Ergebnis war nur für begrenzte Zeit abrufbar. Für einen neuen Scan melde dich bitte bei uns.</p>');
