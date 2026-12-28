/**
 * Bericht zu SiteScan (Regel 160), A4 quer im Look der Netzwerkdokumentation: Seite 1 die vier Fragen und die wichtigsten
 * Verbesserungen, Seite 2 Tempo, Google und Besucherzählung. Der Bericht nennt keine Werkzeuge (Regel 123).
 */
import { regionTimeZone, sitescanGrade, sitescanScore, SITESCAN_MAX_SCORE, SITESCAN_POINTS, SITESCAN_QUESTIONS, type SitescanPrevious, type SitescanResult } from '@cmx/contracts';
import { CSS, FIRMA, fontface } from '../netscan/doku';

export interface SitescanReport {
  /** eigene Firma; leer = Vorgabe */
  company: string;
  customer: string;
  address: string;
  scannedAt: Date;
  previous: SitescanPrevious | null;
  result: SitescanResult;
}

const e = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const date = (d: Date | string) => new Date(d).toLocaleDateString('de-CH', { timeZone: regionTimeZone(), day: '2-digit', month: '2-digit', year: 'numeric' });
const GRADE = { good: 'gut', medium: 'mittel', poor: 'schwach', none: 'nicht messbar' } as const;

const OWN = `
.sub{overflow:hidden;text-overflow:ellipsis;max-width:640px}
h1{max-width:680px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.stat{min-width:104px}
.zwei{display:grid;grid-template-columns:1fr 300px;gap:16px;margin-top:18px}
.fragen{display:grid;grid-template-columns:1fr 1fr;gap:14px;align-content:start}
.frage{background:#fff;border:1px solid #D6DFEC;border-top:4px solid #2563EB;border-radius:14px;padding:12px 16px;height:258px;overflow:hidden}
.frage .kopfz{display:flex;justify-content:space-between;align-items:baseline;gap:8px}
.frage h2{margin:0;font-family:'Space Grotesk',Inter,sans-serif;font-size:19px;line-height:24px}
.frage .z{font-family:'Space Grotesk',Inter,sans-serif;font-size:15px;font-weight:700;color:#1D4ED8;white-space:nowrap}
.frage .q{margin:0 0 8px;font-size:12px;line-height:16px;color:#55657E}
.punkt{display:flex;gap:10px;padding:8px 0;border-top:1px solid #E7EDF6}
.jn{flex:none;width:46px;height:22px;border-radius:999px;font-size:11.5px;font-weight:600;line-height:20px;text-align:center;border:1.5px solid #1D4ED8}
.jn.ja{background:#1D4ED8;color:#fff}.jn.nein{background:#fff;color:#0F172A;border-color:#55657E}
.punkt b{display:block;font-size:12.5px;line-height:17px;font-weight:600}
.punkt span{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;font-size:11.5px;line-height:16px;color:#55657E;overflow-wrap:anywhere}
.seitenbox ol{padding-left:20px;font-size:13px;line-height:19px}.seitenbox li{margin-bottom:8px;overflow-wrap:anywhere}
.vgl{width:100%;border-collapse:collapse;font-size:12px}.vgl td,.vgl th{padding:3px 0;text-align:right;font-weight:400}.vgl td:first-child,.vgl th:first-child{text-align:left}.vgl th{color:#55657E}.vgl td:last-child{font-weight:700;color:#0F172A}
.werte{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-top:16px}
.wert{background:#fff;border:1px solid #D6DFEC;border-radius:14px;padding:12px 16px}
.wert .n{font-family:'Space Grotesk',Inter,sans-serif;font-size:30px;line-height:36px;font-weight:700}
.wert .n small{font-size:13px;font-weight:500;color:#55657E;margin-left:6px}
.wert h3{margin:0;font-size:13px;line-height:18px;font-weight:600}
.wert p{margin:4px 0 0;font-size:11.5px;line-height:15px;color:#55657E}
.balken{height:6px;border-radius:3px;background:#E2E8F2;margin:6px 0 0;overflow:hidden}.balken i{display:block;height:6px;background:#2563EB}
.unten{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:16px}
.box{background:#fff;border:1px solid #D6DFEC;border-top:4px solid #2563EB;border-radius:14px;padding:12px 16px}
.box h2{margin:0 0 4px;font-family:'Space Grotesk',Inter,sans-serif;font-size:17px;line-height:22px}
.box .punkt{padding:6px 0}.box .punkt span{-webkit-line-clamp:1}
.box+.box{margin-top:14px}
.box p{margin:0;font-size:12px;line-height:17px;color:#334155}
.box ul{margin:0;padding-left:18px;font-size:12px;line-height:17px;color:#334155}.box li{margin-bottom:3px;overflow-wrap:anywhere}
`;

const yesNo = (ok: boolean | null) => (ok === null ? '' : `<div class="jn ${ok ? 'ja' : 'nein'}">${ok ? 'Ja' : 'Nein'}</div>`);

export function sitescanReportHtml(x: SitescanReport): string {
  const { result: r } = x;
  const answers = Object.fromEntries(r.points.map((p) => [p.key, p.answer]));
  const score = sitescanScore(answers);
  const total = 2;
  const page = (nr: number, body: string) =>
    `<section class="seite"><div class="streifen"></div>${body}<div class="fuss"><span><b>${e(x.company || FIRMA)}</b> · Website-Check ${e(cut(x.address, 60))}</span><span>Seite ${nr} von ${total}</span></div></section>`;

  const question = (q: (typeof SITESCAN_QUESTIONS)[number], i: number) => {
    const list = SITESCAN_POINTS.filter((p) => p.question === q.key);
    const rows = list.map((p) => {
      const yes = answers[p.key] === true;
      // die Textstelle nur zeigen, wenn sie die bestätigte Antwort belegt
      const s = r.points.find((y) => y.key === p.key);
      const why = yes ? (s?.suggested && s.quote ? (p.key === 'order' ? s.quote : `«${cut(s.quote, 150)}»`) : p.hint) : p.improve;
      return `<div class="punkt">${yesNo(yes)}<div><b>${e(p.label)}</b><span>${e(why)}</span></div></div>`;
    });
    return `<div class="frage"><div class="kopfz"><h2>${i + 1}. ${e(q.title)}</h2><div class="z">${list.filter((p) => answers[p.key] === true).length} von ${list.length}</div></div><p class="q">${e(q.text)}</p>${rows.join('')}</div>`;
  };
  const v = x.previous;
  const n = (s: number | null) => (s === null ? '–' : String(s));
  const compare = v
    ? `<div class="seitenbox hell"><h3>Vorher und nachher</h3><table class="vgl"><tr><th></th><th>${date(v.scannedAt)}</th><th>${date(x.scannedAt)}</th></tr><tr><td>Vier Fragen</td><td>${v.score}</td><td>${score}</td></tr><tr><td>Tempo am Handy</td><td>${n(v.speed)}</td><td>${n(r.scores.speed)}</td></tr><tr><td>Google</td><td>${n(v.seo)}</td><td>${n(r.scores.seo)}</td></tr></table></div>`
    : `<div class="seitenbox hell"><h3>So ist es gemeint</h3>Geprüft wird, was Besucher am Handy sehen. Jedes Ja gibt einen Punkt, höchstens ${SITESCAN_MAX_SCORE}. Tempo und Google stehen auf Seite 2 und zählen nicht zu den Punkten.</div>`;
  const first = page(
    1,
    `<div class="kopf"><div><div class="kicker">Website-Check</div><h1>${e(x.address)}</h1><div class="sub">${x.customer ? `${e(x.customer)} · ` : ''}Geprüft am ${date(x.scannedAt)}</div></div>
<div class="stats"><div class="stat hi"><b>${score} von ${SITESCAN_MAX_SCORE}</b><span>Vier Fragen</span></div><div class="stat"><b>${n(r.scores.speed)}</b><span>Tempo am Handy</span></div><div class="stat"><b>${n(r.scores.seo)}</b><span>Google</span></div></div></div>
<div class="zwei"><div class="fragen">${SITESCAN_QUESTIONS.map(question).join('')}</div><div><div class="seitenbox"><h3>${r.improvements.length === 1 ? 'Wichtigste Verbesserung' : 'Wichtigste Verbesserungen'}</h3>${r.improvements.length ? `<ol>${r.improvements.map((t) => `<li>${e(t)}</li>`).join('')}</ol>` : 'Im Moment ist nichts Wichtiges offen.'}</div>${compare}</div></div>`,
  );

  const value = (title: string, s: number | null, text: string) =>
    `<div class="wert"><h3>${title}</h3><div class="n">${n(s)}<small>${GRADE[sitescanGrade(s)]}</small></div><div class="balken"><i style="width:${s ?? 0}%"></i></div><p>${text}</p></div>`;
  const seo = r.findings.filter((f) => f.area === 'seo');
  const hints = r.findings.filter((f) => f.area === 'hint').slice(0, 7);
  const load = r.loadSeconds === null ? 'Wie schnell die Seite unterwegs erscheint.' : `Der Hauptinhalt erscheint unterwegs nach ${r.loadSeconds.toLocaleString('de-CH')} Sekunden.`;
  const second = page(
    2,
    `<div class="kopf"><div><h1 class="klein">Tempo, Technik und Google</h1></div><div class="kopf-r" style="margin-top:14px">0 bis 100, ab 90 gut, unter 50 schwach</div></div>
<div class="werte">${value('Tempo am Handy', r.scores.speed, load)}${value('Google', r.scores.seo, 'Ob Suchmaschinen die Seite lesen und verstehen.')}${value('Lesbarkeit', r.scores.accessibility, 'Kontraste, Schriftgrösse und Bedienung für alle.')}${value('Technik', r.scores.technique, 'Sicherheit und saubere Umsetzung.')}</div>
<div class="unten"><div class="box"><h2>Grundlagen für Google</h2>${seo.map((f) => `<div class="punkt">${yesNo(f.ok)}<div><b>${e(f.title)}</b><span>${e(f.detail)}</span></div></div>`).join('')}</div>
<div><div class="box"><h2>Besucherzählung</h2><p>${r.trackers.length ? `Gefunden: <b>${e(r.trackers.join(', '))}</b>.` : 'Es wurde keine Besucherzählung erkannt. Ohne Zählung ist nicht sichtbar, wie viele Leute kommen und was sie suchen.'}</p></div>
<div class="box"><h2>Hinweise für die Umsetzung</h2>${hints.length ? `<ul>${hints.map((f) => `<li>${e(cut(f.title, 110))}${f.detail ? ` (${e(cut(f.detail, 60))})` : ''}</li>`).join('')}</ul>` : '<p>Keine weiteren Hinweise.</p>'}</div></div></div>`,
  );
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Website-Check ${e(x.address)}</title><style>${fontface()}${CSS}${OWN}</style></head><body>${first}${second}</body></html>`;
}
