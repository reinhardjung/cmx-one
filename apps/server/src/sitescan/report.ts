/**
 * Bericht zu SiteScan (Regel 160), A4 quer im Look der Netzwerkdokumentation: Seite 1 die vier Fragen und die wichtigsten
 * Verbesserungen, Seite 2 die Werte wie bei Google PageSpeed Insights, Seite 3 Grundlagen für Google, Besucherzählung und Hinweise.
 */
import {
  regionTimeZone, sitescanGrade, sitescanMetricGrade, sitescanMetricText, sitescanPagespeedUrl, sitescanScore, SITESCAN_CATEGORIES, SITESCAN_DEVICES, SITESCAN_GRADE_TEXT, SITESCAN_MAX_SCORE, SITESCAN_METHOD, SITESCAN_METRICS, SITESCAN_POINTS, SITESCAN_QUESTIONS,
  type SitescanGrade, type SitescanPrevious, type SitescanResult,
} from '@cmx/contracts';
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
/** Farben wie bei Google; das Wort steht immer daneben. `text` ist auf Weiss gut lesbar. */
const COLOR: Record<SitescanGrade, { ring: string; text: string }> = { good: { ring: '#0CCE6B', text: '#077A3E' }, medium: { ring: '#FFA400', text: '#A14E00' }, poor: { ring: '#FF4E42', text: '#C5221F' }, none: { ring: '#C3CEDD', text: '#55657E' } };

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
.geraete .box+.box{margin-top:0}
.geraete{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:16px}
.ringe{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:10px;text-align:center}
.ring svg{display:block;margin:0 auto;width:78px;height:78px}
.ring text{font-family:'Space Grotesk',Inter,sans-serif;font-size:26px;font-weight:700;text-anchor:middle}
.ring b{display:block;margin-top:6px;font-size:12.5px;line-height:17px;font-weight:600}
.ring span,.note{font-size:11.5px;line-height:15px;font-weight:600}
.erkl{display:grid;grid-template-columns:repeat(4,1fr);gap:16px;margin:14px 2px 0;font-size:11.5px;line-height:15px;color:#55657E}.erkl b{display:block;color:#0F172A;font-weight:600}
.mess{width:100%;border-collapse:collapse;font-size:12.5px;line-height:17px}.mess th{padding:0 0 4px;font-size:11.5px;font-weight:600;color:#55657E;text-align:left}.mess td{padding:6px 0;border-top:1px solid #E7EDF6}.mess td:first-child{font-weight:600;width:200px}.mess td:nth-child(2){color:#55657E}
.mess th:nth-child(n+3),.mess td:nth-child(n+3){width:150px}.mess td:nth-child(n+3) b{display:inline-block;min-width:58px}
.methode a{color:#1D4ED8;font-weight:600}.methode{margin:12px 2px 0;font-size:11.5px;line-height:16px;color:#55657E}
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
  const total = 3;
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
  const phone = r.measures.phone.scores;
  const n = (s: number | null) => (s === null ? '–' : String(s));
  const compare = v
    ? `<div class="seitenbox hell"><h3>Vorher und nachher</h3><table class="vgl"><tr><th></th><th>${date(v.scannedAt)}</th><th>${date(x.scannedAt)}</th></tr><tr><td>Vier Fragen</td><td>${v.score}</td><td>${score}</td></tr><tr><td>Leistung am Handy</td><td>${n(v.performance)}</td><td>${n(phone.performance)}</td></tr><tr><td>SEO am Handy</td><td>${n(v.seo)}</td><td>${n(phone.seo)}</td></tr></table></div>`
    : `<div class="seitenbox hell"><h3>So ist es gemeint</h3>Geprüft wird, was Besucher am Handy sehen. Jedes Ja gibt einen Punkt, höchstens ${SITESCAN_MAX_SCORE}. Die Werte wie bei Google stehen auf Seite 2 und zählen nicht zu den Punkten.</div>`;
  const first = page(
    1,
    `<div class="kopf"><div><div class="kicker">Website-Check</div><h1>${e(x.address)}</h1><div class="sub">${x.customer ? `${e(x.customer)} · ` : ''}Geprüft am ${date(x.scannedAt)}</div></div>
<div class="stats"><div class="stat hi"><b>${score} von ${SITESCAN_MAX_SCORE}</b><span>Vier Fragen</span></div><div class="stat"><b>${n(phone.performance)}</b><span>Leistung am Handy</span></div><div class="stat"><b>${n(phone.seo)}</b><span>SEO am Handy</span></div></div></div>
<div class="zwei"><div class="fragen">${SITESCAN_QUESTIONS.map(question).join('')}</div><div><div class="seitenbox"><h3>${r.improvements.length === 1 ? 'Wichtigste Verbesserung' : 'Wichtigste Verbesserungen'}</h3>${r.improvements.length ? `<ol>${r.improvements.map((t) => `<li>${e(t)}</li>`).join('')}</ol>` : 'Im Moment ist nichts Wichtiges offen.'}</div>${compare}</div></div>`,
  );

  const ring = (label: string, s: number | null) => {
    const g = sitescanGrade(s);
    const len = 2 * Math.PI * 35;
    return `<div class="ring"><svg viewBox="0 0 80 80"><circle cx="40" cy="40" r="35" fill="none" stroke="#E2E8F2" stroke-width="7"/>${s ? `<circle cx="40" cy="40" r="35" fill="none" stroke="${COLOR[g].ring}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${((len * s) / 100).toFixed(1)} ${len.toFixed(1)}" transform="rotate(-90 40 40)"/>` : ''}<text x="40" y="49" fill="${COLOR[g].text}">${n(s)}</text></svg><b>${e(label)}</b><span style="color:${COLOR[g].text}">${SITESCAN_GRADE_TEXT[g]}</span></div>`;
  };
  const seo = r.findings.filter((f) => f.area === 'seo');
  const hints = r.findings.filter((f) => f.area === 'hint').slice(0, 7);
  const second = page(
    2,
    `<div class="kopf"><div><h1 class="klein">Werte wie bei Google</h1></div><div class="kopf-r" style="margin-top:14px">0 bis 100: ab 90 gut, 50 bis 89 mittel, darunter schwach</div></div>
<div class="geraete">${SITESCAN_DEVICES.map((d) => `<div class="box"><h2>${d.label}</h2><div class="ringe">${SITESCAN_CATEGORIES.map((c) => ring(c.label, r.measures[d.key].scores[c.key])).join('')}</div></div>`).join('')}</div>
<div class="erkl">${SITESCAN_CATEGORIES.map((c) => `<div><b>${c.label}</b>${c.text}</div>`).join('')}</div>
<div class="box" style="margin-top:14px"><h2>Was hinter der Leistung steckt</h2><table class="mess"><tr><th>Messwert</th><th>Was er zeigt</th>${SITESCAN_DEVICES.map((d) => `<th>${d.label}</th>`).join('')}</tr>${SITESCAN_METRICS.map((m) => `<tr><td>${m.label}</td><td>${m.text}</td>${SITESCAN_DEVICES.map((d) => {
      const x = r.measures[d.key].metrics[m.key];
      const g = sitescanMetricGrade(m.key, d.key, x);
      return `<td><b>${sitescanMetricText(m.key, x)}</b><span class="note" style="color:${COLOR[g].text}">${SITESCAN_GRADE_TEXT[g]}</span></td>`;
    }).join('')}</tr>`).join('')}</table></div>
<p class="methode">${SITESCAN_METHOD} Selbst nachmessen: <a href="${e(sitescanPagespeedUrl(r.url))}">${e(cut(x.address, 60))} bei Google PageSpeed Insights öffnen</a></p>`,
  );
  const third = page(
    3,
    `<div class="kopf"><div><h1 class="klein">Google, Besucher und Umsetzung</h1></div></div>
<div class="unten"><div class="box"><h2>Grundlagen für Google</h2>${seo.map((f) => `<div class="punkt">${yesNo(f.ok)}<div><b>${e(f.title)}</b><span>${e(f.detail)}</span></div></div>`).join('')}</div>
<div><div class="box"><h2>Besucherzählung</h2><p>${r.trackers.length ? `Gefunden: <b>${e(r.trackers.join(', '))}</b>.` : 'Es wurde keine Besucherzählung erkannt. Ohne Zählung ist nicht sichtbar, wie viele Leute kommen und was sie suchen.'}</p></div>
<div class="box"><h2>Hinweise für die Umsetzung</h2>${hints.length ? `<ul>${hints.map((f) => `<li>${e(cut(f.title, 110))}${f.detail ? ` (${e(cut(f.detail, 60))})` : ''}</li>`).join('')}</ul>` : '<p>Keine weiteren Hinweise.</p>'}</div></div></div>`,
  );
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Website-Check ${e(x.address)}</title><style>${fontface()}${CSS}${OWN}</style></head><body>${first}${second}${third}</body></html>`;
}
