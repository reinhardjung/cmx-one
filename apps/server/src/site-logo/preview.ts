/**
 * Vorschaubild für weitergeleitete Links der Hilfeseite (Regel 120): Logo auf heller Fläche, 1200 × 630 als PNG, weil
 * WhatsApp, Teams usw. kein SVG zeigen. Gezeichnet mit dem Chromium des Abbilds aus einer eigenen Seite; das geprüfte
 * Logo steckt als Bild darin (Skripte in Bildern laufen nie), nichts wird nachgeladen.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromiumPath } from '../wordpress/visual';
import type { CheckedImage } from './image';

export const PREVIEW = { width: 1200, height: 630 };

export function previewHtml(img: CheckedImage): string {
  const scale = Math.min(760 / img.width, 330 / img.height);
  const w = Math.round(img.width * scale);
  const h = Math.round(img.height * scale);
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>html,body{margin:0;height:100%;overflow:hidden}body{display:grid;place-items:center;background:#fff}</style>
<img id="l" width="${w}" height="${h}" src="data:${img.mime};base64,${img.content.toString('base64')}">
<script>
// helles Logo (z. B. weiss für einen dunklen Seitenkopf) auf dunkle Fläche stellen
const i=document.getElementById('l');i.decode().then(()=>{const c=document.createElement('canvas');c.width=c.height=48;const x=c.getContext('2d');x.drawImage(i,0,0,48,48);const d=x.getImageData(0,0,48,48).data;let s=0,n=0;for(let p=0;p<d.length;p+=4){const a=d[p+3]/255;s+=a*(0.2126*d[p]+0.7152*d[p+1]+0.0722*d[p+2]);n+=a}if(n&&n<2200&&s/n>205)document.body.style.background='#1c1c22'}).catch(()=>{});
</script>`;
}

export type RenderPreview = (img: CheckedImage) => Promise<Buffer | null>;
export const renderPreview: RenderPreview = async (img) => {
  const bin = chromiumPath();
  if (!bin) return null;
  const dir = await mkdtemp(join(tmpdir(), 'cmx-logo-'));
  const src = join(dir, 'logo.html');
  const out = join(dir, 'logo.png');
  try {
    await writeFile(src, previewHtml(img), { mode: 0o600 });
    await new Promise<void>((resolve) =>
      execFile(
        bin,
        ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run', '--disable-extensions', '--disable-background-networking', '--disable-component-update', '--hide-scrollbars', '--force-device-scale-factor=1', `--user-data-dir=${dir}/profile`, `--window-size=${PREVIEW.width},${PREVIEW.height}`, '--virtual-time-budget=3000', `--screenshot=${out}`, `file://${src}`],
        { timeout: 60_000, maxBuffer: 4 * 1024 * 1024 },
        () => resolve(),
      ),
    );
    return await readFile(out).catch(() => null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};
