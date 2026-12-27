import { isLightHtml, lightEmpty, lightFromHtml, lightToHtml, linkUrls, sanitizeRichText, safeLink, unlinkUrls } from '@cmx/contracts';
import { Bold, Button, Code, FieldShell, IconButton, Italic, Link, List, ListOrdered, Quote, TextField, Unlink } from '@cmx/core';
import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type MouseEvent, type ReactNode } from 'react';

/**
 * Einfacher Editor für alle mehrzeiligen Texte (Altversion „Rich-Text-Beschreibung“, Regel 102): Fett, Kursiv, Listen,
 * Zitat, Links und HTML-Ansicht – ohne zusätzliche Bibliothek. Gespeichert wird immer bereinigt (gleiche
 * Erlaubnisliste wie Server und Mock); Einfügen wird bereinigt.
 *
 * `RichTextField`: Artikelbeschreibung und Wissen, Wert ist immer HTML, Absätze mit Abstand, Feld wächst mit.
 * `LightTextField`: alle übrigen Felder, Wert ist reiner Text, solange nichts formatiert ist (contracts/light-text);
 * Enter = neue Zeile, Shift+Enter speichert (Regel 13), Höhe wie das frühere Textfeld (`rows`).
 *
 * Links stehen immer im Text und öffnen mit einem Klick in einem neuen Tab, auch beim Bearbeiten (Reiny 23.12.2026).
 * Adressen in reinem Text werden dafür nur in der Anzeige zu Links (`linkUrls`), der Wert bleibt reiner Text.
 */
interface Codec {
  toHtml: (value: string) => string;
  fromHtml: (html: string) => string;
}
const RICH: Codec = { toHtml: sanitizeRichText, fromHtml: (h) => sanitizeRichText(h && !/<[a-z!/]/i.test(h) ? `<p>${h}</p>` : h) };
const LIGHT: Codec = { toHtml: lightToHtml, fromHtml: lightFromHtml };

interface EditorProps {
  label?: ReactNode;
  'aria-label'?: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  disabled?: boolean;
  required?: boolean;
  placeholder?: string;
  hint?: ReactNode;
  error?: string | null;
  className?: string;
  /** Zusatzklasse nur für das Schreibfeld */
  fieldClassName?: string;
  'data-testid'?: string;
}

export function RichTextField({ testId, ...p }: Omit<EditorProps, 'data-testid' | 'label'> & { label: string; testId?: string }) {
  return <Editor {...p} data-testid={testId} codec={RICH} />;
}
export function LightTextField({ rows = 3, ...p }: EditorProps & { rows?: number }) {
  return <Editor {...p} codec={LIGHT} rows={rows} />;
}

/** Formatierten oder reinen Text anzeigen (z. B. Kommentare) – immer bereinigt */
export function LightText({ value, className }: { value: string; className?: string }) {
  return <div className={`cmx-rich cmx-light ${className ?? ''}`} dangerouslySetInnerHTML={{ __html: linkUrls(lightToHtml(value)) }} />;
}

/** HTML-Ansicht: je Block eine Zeile */
const sourceOf = (html: string) => html.replace(/(<\/(?:p|ul|ol|li|blockquote|pre)>|<(?:ul|ol)>)(?=<)/g, '$1\n');

function Editor({ label, 'aria-label': ariaLabel, value, onChange, onBlur, disabled, required, placeholder, hint, error, className, fieldClassName = '', 'data-testid': testId, codec, rows }: EditorProps & { codec: Codec; rows?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const saved = useRef<Range | null>(null);
  const [link, setLink] = useState<string | null>(null);
  /** HTML-Ansicht offen: Text des Quelltextfelds */
  const [source, setSource] = useState<string | null>(null);
  const light = codec === LIGHT;
  const name = ariaLabel ?? (typeof label === 'string' ? label : undefined);
  const html = codec.toHtml(value);
  const norm = codec.fromHtml(html);
  const shown = light ? linkUrls(html) : html;
  const visual = source === null;

  // Safari ersetzt beim Tippen und Einfügen Leerzeichen durch geschützte: zurückwandeln, ausser der Text enthält selbst welche
  const keepNbsp = !light || /\u00a0|&nbsp;/.test(value);
  const read = useCallback((raw: string) => {
    const h = unlinkUrls(raw);
    return codec.fromHtml(keepNbsp ? h : h.replace(/&nbsp;|\u00a0/g, ' '));
  }, [codec, keepNbsp]);

  // Nur von aussen geänderte Werte übernehmen (sonst springt der Cursor beim Tippen)
  useEffect(() => {
    const el = ref.current;
    if (visual && el && read(el.innerHTML) !== norm) el.innerHTML = shown;
    if (!visual) setSource((s) => (s !== null && codec.fromHtml(s) !== norm ? sourceOf(html) : s));
  }, [codec, html, norm, read, shown, visual]);
  // Beim Tippen neu entstandene Adressen werden beim Verlassen des Felds zu Links (nicht vorher, sonst springt der Cursor)
  const autoLinks = (root: ParentNode) => [...root.querySelectorAll('a[data-auto]')].map((a) => `${a.getAttribute('href')} ${a.textContent}`).join('\n');
  const relink = () => {
    const el = ref.current;
    if (!el || !light) return;
    const next = document.createElement('template');
    next.innerHTML = linkUrls(codec.toHtml(read(el.innerHTML)));
    if (autoLinks(el) !== autoLinks(next.content)) el.innerHTML = next.innerHTML;
  };
  // Im bearbeitbaren Feld folgt der Browser Links nicht selbst; mit markiertem Text wird nichts geöffnet
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const a = (e.target as Element).closest('a[href]');
    if (!a || !e.currentTarget.contains(a) || !window.getSelection()?.isCollapsed) return;
    e.preventDefault();
    const url = a.getAttribute('href')!;
    if (safeLink(url)) window.open(url, '_blank', 'noopener,noreferrer');
  };

  const emit = () => {
    const el = ref.current;
    if (!el) return;
    const v = read(el.innerHTML);
    if (v !== norm) onChange(v);
  };
  const exec = (cmd: string, arg?: string) => {
    ref.current?.focus();
    document.execCommand(cmd, false, arg);
    emit();
  };
  const quote = () => {
    const at = window.getSelection()?.anchorNode;
    const el = at instanceof Element ? at : at?.parentElement;
    if (el?.closest('blockquote') && ref.current?.contains(el)) exec('outdent');
    else exec('formatBlock', 'blockquote');
  };
  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    const pasted = unlinkUrls(e.clipboardData.getData('text/html'));
    // Ohne Formatierung (oder Tabelle) zählt der reine Text – mit genau seinen Zeilen
    const v = pasted && !(text && /<table/i.test(pasted)) ? lightFromHtml(pasted) : '';
    const out = !light ? sanitizeRichText(pasted || text) : isLightHtml(v) ? v : lightToHtml(text || v);
    // Ein einzelner Absatz wird in die Zeile eingefügt
    const one = /^<p>((?:(?!<p>|<ul>|<ol>|<blockquote>|<pre>).)*)<\/p>$/s.exec(out);
    document.execCommand('insertHTML', false, one ? one[1]! : out);
    emit();
  };
  const openLink = () => {
    const sel = window.getSelection();
    saved.current = sel && sel.rangeCount && ref.current?.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
    setLink('https://');
  };
  const applyLink = () => {
    if (!link || !safeLink(link)) return;
    ref.current?.focus();
    const sel = window.getSelection();
    if (saved.current && sel) {
      sel.removeAllRanges();
      sel.addRange(saved.current);
    }
    if (sel && sel.isCollapsed) document.execCommand('insertHTML', false, sanitizeRichText(`<a href="${link.replace(/"/g, '&quot;')}">${link.replace(/</g, '&lt;')}</a>`));
    else {
      // Eine markierte Adresse bekommt ein eigenes Ziel: ab jetzt ein gespeicherter Link
      const range = sel?.rangeCount ? sel.getRangeAt(0) : null;
      for (const a of ref.current?.querySelectorAll('a[data-auto]') ?? []) if (range?.intersectsNode(a)) a.removeAttribute('data-auto');
      document.execCommand('createLink', false, link);
    }
    setLink(null);
    emit();
  };

  const height = rows ? { height: `max(5rem, calc(${rows} * 1.3125rem + 1.25rem + 2px))` } : undefined;
  if (disabled)
    return (
      <FieldShell label={label} required={required} error={error} hint={hint} className={className}>
        {() =>
          light ? (
            <div role="textbox" aria-multiline="true" aria-readonly="true" aria-disabled="true" aria-label={name} tabIndex={0} className="cmx-field cmx-rich cmx-light" style={height} data-testid={testId} dangerouslySetInnerHTML={{ __html: shown }} />
          ) : (
            <div className="cmx-rich min-h-10 py-2" data-testid={testId} dangerouslySetInnerHTML={{ __html: html || '<p>—</p>' }} />
          )
        }
      </FieldShell>
    );

  // Werkzeugknöpfe behalten die Auswahl im Editor (mousedown verhindert Fokuswechsel)
  const tool = (icon: typeof Bold, title: string, run: () => void, id: string, active?: boolean) => (
    <span onMouseDown={(e) => e.preventDefault()}>
      <IconButton icon={icon} size="sm" variant="ghost" label={title} onPress={run} isActive={active} isDisabled={!visual && id !== 'html'} data-testid={`rt-${id}`} />
    </span>
  );
  return (
    <FieldShell label={label} required={required} error={error} hint={hint} className={className}>
      {({ inputId, describedBy, invalid }) => (
        <div>
          <div className="flex flex-wrap items-center gap-0.5 mb-1" role="toolbar" aria-label="Formatierung">
            {tool(Bold, 'Fett', () => exec('bold'), 'bold')}
            {tool(Italic, 'Kursiv', () => exec('italic'), 'italic')}
            {tool(List, 'Aufzählung', () => exec('insertUnorderedList'), 'ul')}
            {tool(ListOrdered, 'Nummerierung', () => exec('insertOrderedList'), 'ol')}
            {tool(Quote, 'Zitat', quote, 'quote')}
            {tool(Link, 'Link einfügen', openLink, 'link')}
            {tool(Unlink, 'Link entfernen', () => exec('unlink'), 'unlink')}
            {tool(Code, 'HTML-Ansicht', () => (setLink(null), setSource(visual ? sourceOf(html) : null)), 'html', !visual)}
          </div>
          {link !== null ? (
            <div className="flex items-end gap-2 mb-2" data-testid="rt-link-form">
              <TextField label="Link-Adresse" className="flex-1" value={link} onChange={setLink} error={link && link !== 'https://' && !safeLink(link) ? 'Nur http- oder https-Adressen.' : undefined} data-testid="rt-link-url" autoFocus />
              <Button size="sm" variant="primary" onPress={applyLink} isDisabled={!safeLink(link)} data-testid="rt-link-apply">
                Übernehmen
              </Button>
              <Button size="sm" onPress={() => setLink(null)}>
                Abbrechen
              </Button>
            </div>
          ) : null}
          {visual ? (
            <div
              id={inputId}
              ref={ref}
              role="textbox"
              aria-multiline="true"
              aria-label={name}
              aria-required={required || undefined}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              contentEditable
              suppressContentEditableWarning
              className={`cmx-field cmx-rich${light ? ' cmx-light' : ''} ${fieldClassName}`}
              style={height}
              data-shift-enter-save={light || undefined}
              data-empty={lightEmpty(light ? value : norm) || undefined}
              data-placeholder={placeholder ?? ''}
              onFocus={() => document.execCommand('defaultParagraphSeparator', false, 'p')}
              onInput={emit}
              onBlur={() => {
                emit();
                // offene Link-Eingabe: die gemerkte Markierung muss gültig bleiben
                if (link === null) relink();
                onBlur?.();
              }}
              onClick={onClick}
              onPaste={onPaste}
              data-testid={testId}
            />
          ) : (
            <textarea
              id={inputId}
              aria-label={name}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              className={`cmx-field font-mono ${fieldClassName}`}
              style={height ?? { minHeight: '8rem' }}
              spellCheck={false}
              value={source ?? ''}
              onChange={(e) => {
                setSource(e.target.value);
                onChange(codec.fromHtml(e.target.value));
              }}
              onBlur={onBlur}
              data-testid={testId ? `${testId}-html` : undefined}
            />
          )}
        </div>
      )}
    </FieldShell>
  );
}
