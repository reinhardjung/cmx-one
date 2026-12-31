import { createHash } from 'node:crypto';
import { RawResponse } from '../http/http';

/** Kleine Seite im Fenster „Mit Passkey bestätigen“ (Regel 182). Schliesst sich nach der Bestätigung selbst. */
const SCRIPT = "if (window.name === 'cmx-passkey') window.close();";
const CSP = `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${createHash('sha256').update(SCRIPT).digest('base64')}'; base-uri 'none'; frame-ancestors 'none'`;
const STYLE =
  ':root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:15px/1.5 system-ui,sans-serif;background:light-dark(#f4f4f5,#18181b);color:light-dark(#18181b,#f4f4f5)}main{max-width:22rem;padding:1.5rem;text-align:center}h1{font-size:1.15rem;margin:0 0 .5rem}p{margin:0 0 1rem}a{color:inherit;font-weight:600}';

/** Nur feste Texte, nie Werte aus der Anfrage */
function page(status: number, title: string, text: string, done: boolean, cookies: string[]): RawResponse {
  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${STYLE}</style></head><body><main><h1>${title}</h1><p>${text}</p>${done ? `<script>${SCRIPT}</script>` : '<p><a href="/auth/step-up">Nochmals versuchen</a></p>'}</main></body></html>`;
  return new RawResponse(status, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': CSP, ...(cookies.length ? { 'Set-Cookie': cookies } : {}) }, html);
}

export const confirmedPage = (cookies: string[]) => page(200, 'Bestätigt', 'Es geht in CMX One weiter. Du kannst dieses Fenster schliessen.', true, cookies);
const FAILED = {
  cancelled: [200, 'Nicht bestätigt', 'Die Bestätigung wurde abgebrochen.'],
  invalid: [200, 'Nicht bestätigt', 'Der Passkey konnte nicht geprüft werden.'],
  other_user: [200, 'Nicht bestätigt', 'Bitte den Passkey des Kontos verwenden, mit dem du in CMX One angemeldet bist.'],
  session: [401, 'Nicht bestätigt', 'Du bist in CMX One nicht mehr angemeldet. Bitte dort neu anmelden.'],
  foreign: [403, 'Nicht bestätigt', 'Bitte die Bestätigung in CMX One öffnen.'],
  unavailable: [503, 'Anmeldung nicht erreichbar', 'Pocket ID ist gerade nicht erreichbar. Bitte in ein paar Minuten nochmals versuchen.'],
} as const;
export const failedPage = (why: keyof typeof FAILED, cookies: string[] = []) => page(FAILED[why][0], FAILED[why][1], FAILED[why][2], false, cookies);
