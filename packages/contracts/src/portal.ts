/**
 * Kundenportal (28.12.2026, Reiny, Regel 152): portal.<Domain>, eine Adresse für alle Kunden, getrennt von CMX One und
 * Pocket ID. Zugang hat, wessen E-Mail-Adresse am Kontakt freigeschaltet ist (Kanal mit `portal`); angemeldet wird nur
 * mit einem Link per E-Mail. Die Seiten kommen fertig vom Server, ohne Oberfläche von CMX One.
 */
import { CARD_COLOR, inkOn } from './business-card';
import { contactChannels, type ChannelType, type CommunicationChannel, type Contact, type Receipt, type ReceiptType } from './domain';
import { receiptTotals, swissNumber } from './rules';

export const PORTAL_LINK_MINUTES = 30;
export const PORTAL_SESSION_DAYS = 30;
/** Belegarten im Portal; weitere (Offerte, Lieferschein …) hier ergänzen, jede bekommt ihren eigenen Abschnitt */
export const PORTAL_RECEIPT_TYPES: readonly ReceiptType[] = ['invoice'];
const SECTION: Record<ReceiptType, string> = { invoice: 'Rechnungen', quote: 'Offerten', order_confirmation: 'Auftragsbestätigungen', delivery_note: 'Lieferscheine', credit_note: 'Gutschriften', receipt: 'Quittungen' };

/** Freischalten geht nur bei einer ausgefüllten E-Mail-Adresse */
export const canPortal = (ch: { type: ChannelType; value: string }): boolean => ch.type === 'email' && !!ch.value.trim();
/** Vor dem Speichern: `portal` steht immer da und ist nur bei E-Mail-Adressen an */
export const normalizePortal = <T extends CommunicationChannel>(channels: T[]): T[] => channels.map((ch) => ({ ...ch, portal: ch.portal === true && canPortal(ch) }));
export const hasPortalAccess = (c: Pick<Contact, 'channels' | 'persons'>): boolean => contactChannels(c).some((ch) => ch.portal === true && canPortal(ch));

export interface PortalReceipt {
  id: string;
  type: ReceiptType;
  number: string;
  /** JJJJ-MM-TT */
  date: string;
  amount: string;
  status: 'open' | 'partial' | 'paid';
  /** noch offen, nur bei Teilzahlung */
  rest: string;
}
export function portalReceipt(r: Receipt): PortalReceipt {
  const t = receiptTotals(r);
  const paid = r.paymentStatus === 'paid' || t.open <= 0;
  const partial = !paid && t.open < t.gross;
  return { id: r.id, type: r.type, number: r.number, date: r.receiptDate, amount: `${r.currency} ${swissNumber(t.gross)}`, status: paid ? 'paid' : partial ? 'partial' : 'open', rest: partial ? `${r.currency} ${swissNumber(t.open)}` : '' };
}

/* ------------------------------------------------------------------------------------------ Seiten */
export interface PortalFrame {
  /** '' unter portal.<Domain>, sonst der Pfad der Schnittstelle */
  base: string;
  company: string;
  logo: boolean;
}
const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const dateText = (iso: string) => iso.slice(0, 10).split('-').reverse().join('.');

/** Der Link aus der Mail meldet beim Öffnen von selbst an. Einlösen ist ein POST: Vorschau und Virenscanner verbrauchen ihn nicht. */
export const PORTAL_SCRIPT = 'document.forms[0].submit()';

const CSS = `:root{color-scheme:light;--bg:#eef1f5;--card:#fff;--text:#15191f;--sub:#5b6573;--line:#e4e8ee;--tile:#f0f3f7;--brand:${CARD_COLOR};--ink:${inkOn(CARD_COLOR)};--bad:#b42318;--ok:#17663a;--okbg:#e2f5e9;--warn:#7a4b00;--warnbg:#fff1d6}
@media(prefers-color-scheme:dark){:root{color-scheme:dark;--bg:#0e1116;--card:#191e26;--text:#f1f4f8;--sub:#a3adba;--line:#2b323d;--tile:#252c37;--bad:#ff9b8f;--ok:#8fe0ae;--okbg:#17352a;--warn:#ffd48a;--warnbg:#3a2d12}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:var(--bg);color:var(--text);font:16px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-text-size-adjust:100%}
main{max-width:480px;margin:0 auto;padding:16px 16px 32px}main.wide{max-width:860px}
.card{background:var(--card);border-radius:24px;overflow:hidden;box-shadow:0 8px 30px rgba(15,23,42,.1)}
.band{background:var(--brand);color:var(--ink);font-weight:700;font-size:17px;padding:13px 20px;min-height:52px;display:flex;align-items:center;justify-content:space-between;gap:12px}
.logo{background:#fff;border-radius:10px;padding:6px 10px;display:flex}.logo img{max-height:30px;max-width:170px;display:block;object-fit:contain}
.band form{margin:0}.out{background:none;border:0;color:inherit;font:inherit;font-weight:600;font-size:15px;padding:10px 0 10px 10px;cursor:pointer}
.body{padding:22px 20px}
h1{font-size:25px;line-height:1.2;margin:0;letter-spacing:-.01em;overflow-wrap:anywhere}h2{font-size:17px;margin:22px 0 4px}
.sub{color:var(--sub);margin:5px 0 0;font-size:15px;overflow-wrap:anywhere}.sub a{color:inherit}
.btn{display:flex;align-items:center;justify-content:center;width:100%;margin:18px 0 4px;min-height:52px;border-radius:15px;background:var(--brand);color:var(--ink);font:inherit;font-weight:650;font-size:17px;text-decoration:none;border:0;cursor:pointer}
label{display:block;font-size:14px;font-weight:600;margin-top:18px}
input{display:block;width:100%;margin-top:5px;padding:13px;border-radius:12px;border:1px solid var(--line);background:var(--card);color:inherit;font:inherit}
.err{color:var(--bad);margin:14px 0 0}
ul{list-style:none;margin:0;padding:0}li+li{border-top:1px solid var(--line)}
.firm a{display:block;padding:15px 0;color:inherit;font-weight:600;text-decoration:none;overflow-wrap:anywhere}
.rec li{display:grid;grid-template-columns:96px minmax(0,1fr) 140px 150px auto;gap:2px 14px;align-items:center;padding:11px 0}
.no{font-weight:600;overflow-wrap:anywhere}.date{color:var(--sub)}.sum{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.chip{display:inline-block;border-radius:99px;padding:3px 10px;font-size:13px;font-weight:600;background:var(--warnbg);color:var(--warn)}.chip.paid{background:var(--okbg);color:var(--ok)}
.apt li{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:11px 0}.rest{display:block;color:var(--sub);font-size:13px;margin-top:2px}
.do{display:flex;gap:8px}.do a{padding:9px 13px;border-radius:11px;background:var(--tile);color:inherit;text-decoration:none;font-size:14px;font-weight:600}
@media(max-width:760px){.rec li{grid-template-columns:minmax(0,1fr) auto;padding:14px 0}.no{order:1}.sum{order:2;font-weight:600}.date{order:3}.st{order:4;text-align:right}.do{order:5;grid-column:1/-1;margin-top:8px}.do a{flex:1;text-align:center;padding:12px}}
.apt .do a{white-space:nowrap}
a:focus-visible,button:focus-visible,input:focus-visible{outline:3px solid var(--text);outline-offset:2px}`;

const page = (f: PortalFrame, title: string, body: string, o: { wide?: boolean; signedIn?: boolean; script?: boolean } = {}) =>
  `<!doctype html><html lang="de-CH"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow,noarchive"><meta name="format-detection" content="telephone=no"><title>${html([title, f.company].filter(Boolean).join(' · '))}</title><style>${CSS}</style></head><body><main${o.wide ? ' class="wide"' : ''}><div class="card"><div class="band">${
    f.logo ? `<span class="logo"><img src="${html(f.base)}/logo" alt="${html(f.company || 'Logo')}"></span>` : `<span>${html(f.company || 'Kundenportal')}</span>`
  }${o.signedIn ? `<form method="post" action="${html(f.base)}/abmelden"><button class="out" type="submit">Abmelden</button></form>` : ''}</div><div class="body">${body}</div></div></main>${o.script ? `<script>${PORTAL_SCRIPT}</script>` : ''}</body></html>`;

export const portalLoginHtml = (f: PortalFrame, o: { error?: string; email?: string } = {}): string =>
  page(
    f,
    'Kundenportal',
    `<h1>Kundenportal</h1><p class="sub">Gib deine E-Mail-Adresse ein. Du bekommst einen Link, mit dem du deine Rechnungen siehst.</p>${o.error ? `<p class="err" role="alert">${html(o.error)}</p>` : ''}<form method="post" action="${html(f.base)}/anmelden"><label>E-Mail<input name="email" type="email" autocomplete="email" inputmode="email" maxlength="254" value="${html(o.email ?? '')}" required></label><button class="btn" type="submit">Link anfordern</button></form>`,
  );
/** Immer dieselbe Antwort, ob es die Adresse gibt oder nicht */
export const portalSentHtml = (f: PortalFrame): string =>
  page(f, 'E-Mail unterwegs', `<h1>Schau in dein Postfach</h1><p class="sub">Ist deine Adresse bei uns freigeschaltet, bekommst du gleich eine E-Mail mit dem Link. Er gilt ${PORTAL_LINK_MINUTES} Minuten und nur einmal.</p><p class="sub">Nichts bekommen? Schau im Spam-Ordner nach oder melde dich bei uns.</p>`);
export const portalRedeemHtml = (f: PortalFrame, token: string): string =>
  page(f, 'Anmelden', `<h1>Kundenportal</h1><p class="sub">Du wirst angemeldet.</p><form method="post" action="${html(f.base)}/anmelden/${html(token)}"><button class="btn" type="submit">Anmelden</button></form>`, { script: true });
export const portalMessageHtml = (f: PortalFrame, title: string, text: string, back = 'Zum Kundenportal'): string =>
  page(f, title, `<h1>${html(title)}</h1><p class="sub">${html(text)}</p><a class="btn" href="${html(f.base)}/">${html(back)}</a>`);
export const portalFirmsHtml = (f: PortalFrame, firms: { id: string; name: string }[]): string =>
  page(f, 'Firma wählen', `<h1>Welche Firma?</h1><ul class="firm">${firms.map((x) => `<li><a href="${html(f.base)}/firma/${x.id}">${html(x.name)}</a></li>`).join('')}</ul>`, { signedIn: true });

const STATUS = { open: 'Offen', partial: 'Teilweise bezahlt', paid: 'Bezahlt' } as const;
const row = (f: PortalFrame, r: PortalReceipt) => {
  const url = `${html(f.base)}/rechnung/${r.id}`;
  return `<li><span class="date">${dateText(r.date)}</span><span class="no">${html(r.number)}</span><span class="sum">${html(r.amount)}</span><span class="st"><span class="chip ${r.status}">${STATUS[r.status]}</span>${r.rest ? `<span class="rest">offen ${html(r.rest)}</span>` : ''}</span><span class="do"><a href="${url}" target="_blank" rel="noopener" aria-label="${html(r.number)} ansehen">Ansehen</a><a href="${url}/pdf" aria-label="${html(r.number)} als PDF herunterladen">Download</a></span></li>`;
};
/** Termine (Regel 190): offene Terminwahl, kommende Termine und Dienstleistungen, die ohne Kauf buchbar sind */
export interface PortalBooking {
  title: string;
  /** „Dienstag, 05.01.2027, 14:00 bis 14:30 Uhr“; '' = noch zu wählen */
  when: string;
  url: string;
  action: 'Termin wählen' | 'Verschieben' | 'Ansehen' | 'Termin buchen';
}
const bookingRow = (b: PortalBooking) => `<li><span><span class="no">${html(b.title)}</span>${b.when ? `<span class="rest">${html(b.when)}</span>` : ''}</span><span class="do"><a href="${html(b.url)}" aria-label="${html(b.title)}: ${b.action}">${b.action}</a></span></li>`;
export function portalOverviewHtml(f: PortalFrame, o: { firm: string; more: boolean; receipts: PortalReceipt[]; bookings?: PortalBooking[] }): string {
  const one = PORTAL_RECEIPT_TYPES.length === 1;
  const sections = PORTAL_RECEIPT_TYPES.map((t) => {
    const list = o.receipts.filter((r) => r.type === t);
    if (!list.length) return one ? `<p class="sub">Noch keine ${SECTION[t]}.</p>` : '';
    return `${one ? '' : `<h2>${SECTION[t]}</h2>`}<ul class="rec">${list.map((r) => row(f, r)).join('')}</ul>`;
  }).join('');
  const title = one ? SECTION[PORTAL_RECEIPT_TYPES[0]!] : 'Belege';
  return page(f, title, `<h1>${title}</h1><p class="sub">${html(o.firm)}${o.more ? ` · <a href="${html(f.base)}/">Andere Firma</a>` : ''}</p>${sections}${o.bookings?.length ? `<h2>Termine</h2><ul class="apt">${o.bookings.map(bookingRow).join('')}</ul>` : ''}`, { wide: true, signedIn: true });
}

export const portalMail = (company: string, url: string): { subject: string; text: string } => ({
  subject: `Dein Link zum Kundenportal${company ? ` von ${company}` : ''}`,
  text: `Guten Tag\n\nMit diesem Link siehst du deine Rechnungen:\n\n${url}\n\nEr gilt ${PORTAL_LINK_MINUTES} Minuten und nur einmal. Hast du ihn nicht angefordert, kannst du diese E-Mail löschen.\n\nFreundliche Grüsse${company ? `\n${company}` : ''}`,
});
