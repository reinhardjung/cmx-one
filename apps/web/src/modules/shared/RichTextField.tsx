import { sanitizeRichText, safeLink } from '@cmx/contracts';
import { Bold, Button, FieldShell, IconButton, Italic, Link, List, ListOrdered, Quote, TextField, Unlink } from '@cmx/core';
import { useEffect, useRef, useState, type ClipboardEvent } from 'react';

/**
 * Altversion „Rich-Text-Beschreibung“: Fett, Kursiv, Listen, Zitat, Links – ohne zusätzliche Bibliothek.
 * Gespeichert wird immer bereinigtes HTML (gleiche Erlaubnisliste wie Server und Mock); Einfügen wird bereinigt.
 */
export function RichTextField({ label, value, onChange, disabled, testId, placeholder, error }: { label: string; value: string; onChange: (html: string) => void; disabled?: boolean; testId?: string; placeholder?: string; error?: string | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const saved = useRef<Range | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const clean = sanitizeRichText(value);

  // Nur von aussen geänderte Werte übernehmen (sonst springt der Cursor beim Tippen)
  useEffect(() => {
    const el = ref.current;
    if (el && sanitizeRichText(el.innerHTML) !== clean) el.innerHTML = clean;
  }, [clean]);

  const emit = () => {
    const el = ref.current;
    if (!el) return;
    const html = sanitizeRichText(el.innerHTML);
    if (html !== clean) onChange(html);
  };
  const exec = (cmd: string, arg?: string) => {
    ref.current?.focus();
    document.execCommand(cmd, false, arg);
    emit();
  };
  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    e.preventDefault();
    const html = e.clipboardData.getData('text/html');
    const text = e.clipboardData.getData('text/plain');
    document.execCommand('insertHTML', false, sanitizeRichText(html || text));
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
    else document.execCommand('createLink', false, link);
    setLink(null);
    emit();
  };

  if (disabled)
    return (
      <FieldShell label={label} error={error}>
        {() => <div className="cmx-rich min-h-10 py-2" data-testid={testId} dangerouslySetInnerHTML={{ __html: clean || '<p>—</p>' }} />}
      </FieldShell>
    );

  // Werkzeugknöpfe behalten die Auswahl im Editor (mousedown verhindert Fokuswechsel)
  const tool = (icon: typeof Bold, title: string, run: () => void, id: string) => (
    <span onMouseDown={(e) => e.preventDefault()}>
      <IconButton icon={icon} size="sm" variant="ghost" label={title} onPress={run} data-testid={`rt-${id}`} />
    </span>
  );
  return (
    <FieldShell label={label} error={error}>
      {({ inputId }) => (
        <div>
          <div className="flex flex-wrap items-center gap-0.5 mb-1" role="toolbar" aria-label={`${label}: Formatierung`}>
            {tool(Bold, 'Fett', () => exec('bold'), 'bold')}
            {tool(Italic, 'Kursiv', () => exec('italic'), 'italic')}
            {tool(List, 'Aufzählung', () => exec('insertUnorderedList'), 'ul')}
            {tool(ListOrdered, 'Nummerierung', () => exec('insertOrderedList'), 'ol')}
            {tool(Quote, 'Zitat', () => exec('formatBlock', 'blockquote'), 'quote')}
            {tool(Link, 'Link einfügen', openLink, 'link')}
            {tool(Unlink, 'Link entfernen', () => exec('unlink'), 'unlink')}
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
          <div
            id={inputId}
            ref={ref}
            role="textbox"
            aria-multiline="true"
            aria-label={label}
            contentEditable
            suppressContentEditableWarning
            className="cmx-field cmx-rich"
            data-placeholder={placeholder ?? ''}
            onFocus={() => document.execCommand('defaultParagraphSeparator', false, 'p')}
            onInput={emit}
            onBlur={emit}
            onPaste={onPaste}
            data-testid={testId}
          />
        </div>
      )}
    </FieldShell>
  );
}
