/**
 * Aufkleber mit QR-Code drucken (27.12.2026, Reiny, Regel 148): für Artikel und Inventar, auf Etikettendrucker (eine Seite je
 * Aufkleber) oder A4-Bogen. Alle Masse in Millimetern; dieselbe Darstellung dient als Vorschau und Druck.
 */
import { Button, Dialog, NumberField, Printer, SelectField, TextField } from '@cmx/core';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { QrSvg } from './QrSvg';

export interface Sticker {
  key: string;
  url: string;
  /** erste Zeile, fett */
  name: string;
  /** fester Text darunter; ohne Angabe gilt der Text aus dem Druckfenster */
  text?: string;
  /** Artikelnummer; auf dem grossen Aufkleber mit „Artikel“ davor */
  number?: string;
  /** kleine Zeilen */
  lines: string[];
}

interface Format {
  label: string;
  w: number;
  h: number;
  /** Kante des QR-Codes samt weissem Rand */
  qr: number;
  /** Abstand des Codes vom linken Rand */
  x: number;
  /** Schriftgrössen: Name, Text, kleine Zeilen */
  font: [number, number, number];
  text: string;
  big?: boolean;
  /** Bogen A4: Spalten, Zeilen, Rand links/oben, Abstand der Spalten/Zeilen; cut = Linien zum Ausschneiden */
  sheet?: { cols: number; rows: number; left: number; top: number; gapX: number; gapY: number; cut?: boolean };
}
const HELP = 'Anleitung und Hilfe';
export const STICKER_FORMATS = {
  brother62: { label: 'Brother 62 × 29 mm', w: 62, h: 29, qr: 28.6, x: 0, font: [3.5, 2.9, 2.45], text: HELP },
  brother100: { label: 'Brother 100 × 62 mm', w: 100, h: 62, qr: 52, x: 0, font: [6, 4, 3.3], text: `Code scannen für ${HELP}`, big: true },
  dymo89: { label: 'Dymo 89 × 36 mm', w: 89, h: 36, qr: 34, x: 2, font: [4.6, 3.6, 2.9], text: HELP },
  a4: { label: 'A4-Bogen, 12 Stück', w: 99.1, h: 42.3, qr: 39, x: 1, font: [5, 3.8, 3], text: HELP, sheet: { cols: 2, rows: 6, left: 4.65, top: 21.6, gapX: 2.6, gapY: 0 } },
  /** bisheriges Etikett im Inventar */
  inv70: { label: 'A4-Blatt, 70 × 32 mm', w: 70, h: 32, qr: 31, x: 0, font: [3.6, 2.9, 2.45], text: HELP, sheet: { cols: 2, rows: 8, left: 4, top: 4, gapX: 3, gapY: 3, cut: true } },
} satisfies Record<string, Format>;
export type StickerFormat = keyof typeof STICKER_FORMATS;
const ARTICLE_FORMATS: StickerFormat[] = ['brother62', 'brother100', 'dymo89', 'a4'];
export const STICKER_MAX = 200;

/** u: Länge eines Millimeters in dieser Darstellung (Druck 1mm, Vorschau vergrössert) */
function StickerView({ s, f, text, u, testId }: { s: Sticker; f: Format; text: string; u: string; testId?: string }) {
  const mm = (n: number) => `calc(${u} * ${n})`;
  const clamp = (n: number): CSSProperties => ({ display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: n, overflow: 'hidden', overflowWrap: 'anywhere' });
  const line = { fontSize: mm(f.font[2]), color: '#475569', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } as const;
  const second = s.text ?? text;
  const small = [s.number ? `${f.big ? 'Artikel ' : ''}${s.number}` : '', ...s.lines].filter(Boolean);
  return (
    <div data-testid={testId} style={{ width: mm(f.w), height: mm(f.h), display: 'flex', alignItems: 'center', gap: mm(f.big ? 1.5 : 0.4), paddingLeft: mm(f.x), paddingRight: mm(2), overflow: 'hidden', background: '#fff', color: '#000', fontFamily: 'Arial, Helvetica, sans-serif', lineHeight: 1.2, boxSizing: 'border-box' }}>
      <div style={{ flex: 'none' }}>
        <QrSvg text={s.url} size={mm(f.qr)} />
      </div>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontSize: mm(f.font[0]), fontWeight: 700, textWrap: 'balance', ...clamp(f.big ? 3 : 2) }}>{s.name}</div>
        {second ? <div style={{ fontSize: mm(f.font[1]), marginTop: mm(f.font[1] * 0.4), ...clamp(2) }}>{second}</div> : null}
        {small.length ? (
          <div style={{ marginTop: mm(f.font[2] * 0.5) }}>
            {small.map((l, i) => (
              <div key={i} style={line}>
                {l}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Druckseiten, direkt unter body: Der Druck zeigt nur sie (styles.css, .cmx-print-pages) */
function StickerPages({ stickers, f, text }: { stickers: Sticker[]; f: Format; text: string }) {
  const s = f.sheet;
  const per = s ? s.cols * s.rows : 1;
  const pages = Array.from({ length: Math.ceil(stickers.length / per) }, (_, i) => stickers.slice(i * per, (i + 1) * per));
  return createPortal(
    <div className="cmx-print-pages" data-testid="sticker-pages">
      <style>{`@page { size: ${s ? '210mm 297mm' : `${f.w}mm ${f.h}mm`}; margin: 0 }`}</style>
      {pages.map((p, i) => (
        <section key={i} style={{ position: 'relative', width: s ? '210mm' : `${f.w}mm`, height: s ? '296.9mm' : `${f.h - 0.05}mm`, overflow: 'hidden', breakAfter: i < pages.length - 1 ? 'page' : 'auto' }}>
          {p.map((x, k) => (
            <div key={k} style={s ? { position: 'absolute', left: `${s.left + (k % s.cols) * (f.w + s.gapX)}mm`, top: `${s.top + Math.floor(k / s.cols) * (f.h + s.gapY)}mm`, outline: s.cut ? '0.2mm dashed #cbd5e1' : undefined } : undefined}>
              <StickerView s={x} f={f} text={text} u="1mm" />
            </div>
          ))}
        </section>
      ))}
    </div>,
    document.body,
  );
}

const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};

/** Druckfenster. stickers null = wird geladen; je Eintrag wird „Anzahl“-mal gedruckt. Das Format merkt sich der Browser. */
export function StickerDialog({
  open,
  onClose,
  stickers,
  title,
  noun = 'Aufkleber',
  formats = ARTICLE_FORMATS,
  remember,
  note,
  testId,
  labelTestId,
}: {
  open: boolean;
  onClose: () => void;
  stickers: Sticker[] | null;
  title: string;
  noun?: 'Aufkleber' | 'Etikett';
  formats?: StickerFormat[];
  /** Schlüssel, unter dem der Browser das zuletzt gewählte Format behält */
  remember: string;
  note?: ReactNode;
  testId: string;
  labelTestId: string;
}) {
  const [format, setFormat] = useState<StickerFormat>(() => formats.find((x) => x === read(remember)) ?? formats[0]!);
  const [count, setCount] = useState<number | null>(1);
  const [typed, setTyped] = useState<string | null>(null);
  const f: Format = STICKER_FORMATS[format];
  const text = typed ?? f.text;
  const ok = count != null && Number.isInteger(count) && count >= 1 && count <= STICKER_MAX;
  const list = stickers ?? [];
  const pages = open && ok ? list.flatMap((s) => Array.from({ length: count }, () => s)) : [];
  // Vorschau so breit wie der Platz erlaubt, höchstens 100 mm
  const u = `calc(min(100mm, 74vw) / ${f.w})`;
  const close = () => (setTyped(null), setCount(1), onClose());
  return (
    <Dialog
      open={open}
      onClose={close}
      title={title}
      size="lg"
      testId={testId}
      footer={
        <>
          <Button onPress={close}>Schliessen</Button>
          <Button variant="primary" icon={Printer} isDisabled={!pages.length} onPress={() => window.print()} data-testid={`${testId}-print`}>
            Drucken / als PDF sichern
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="space-y-3">
          <div className="grid gap-3 grid-cols-[2fr_1fr]">
            <SelectField
              label={noun}
              required
              value={format}
              onChange={(v) => {
                if (!v) return;
                setFormat(v);
                try {
                  localStorage.setItem(remember, v);
                } catch {
                  /* ohne Speicher gilt die Wahl nur jetzt */
                }
              }}
              options={formats.map((k) => ({ value: k, label: STICKER_FORMATS[k].label }))}
              data-testid={`${testId}-format`}
            />
            <NumberField label={list.length > 1 ? 'Anzahl je Eintrag' : 'Anzahl'} value={count} onChange={setCount} step={1} error={ok ? undefined : `1 bis ${STICKER_MAX}`} data-testid={`${testId}-count`} />
          </div>
          {list.some((s) => s.text === undefined) ? <TextField label={`Text auf dem ${noun}`} value={text} onChange={(v) => setTyped(v.slice(0, 80))} data-testid={`${testId}-text`} /> : null}
        </div>
        {note}
        {stickers && !list.length ? null : (
          <div>
            <div className="text-xs text-[var(--muted)] mb-2">{list.length > 1 ? `Vorschau des ersten von ${list.length}` : 'Vorschau'}</div>
            {list[0] ? (
              <div className="w-fit mx-auto rounded-lg border border-[var(--border)] overflow-hidden">
                <StickerView s={list[0]} f={f} text={text} u={u} testId={labelTestId} />
              </div>
            ) : (
              <p className="text-sm text-[var(--muted)]">Wird geladen …</p>
            )}
          </div>
        )}
      </div>
      {pages.length ? <StickerPages stickers={pages} f={f} text={text} /> : null}
    </Dialog>
  );
}
