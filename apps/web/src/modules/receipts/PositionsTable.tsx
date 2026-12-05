import { POSITION_KIND_LABEL, positionTotal, type Article, type PositionKind, type ReceiptPosition, type Server } from '@cmx/contracts';
import { ChevronDown, ChevronRight, formatMoney, GripVertical, IconButton, NumberField, SelectField, StickyNote, TextArea, TextField, Trash2 } from '@cmx/core';
import { useRef, useState, type KeyboardEvent } from 'react';
import { useLookupLabel } from '../../app/context';

/**
 * G17: Belegpositionen als kompakte Tabelle – eine Zeile je Position (Nr., Artikel/Titel, Menge, Einheit, Preis, Rabatt,
 * MWST, Total), aufklappbar für Variante und Notiz; Abschnitte als Zwischenüberschrift. Reihenfolge per Ziehen am Griff
 * oder per Tastatur (Griff fokussieren, Pfeil hoch/runter).
 */
export function PositionsTable({
  positions,
  currency,
  articles,
  servers,
  ro,
  errors,
  onChange,
  onArticle,
}: {
  positions: ReceiptPosition[];
  currency: string;
  articles: Article[];
  servers: Server[];
  ro: boolean;
  errors: Record<string, string | undefined>;
  onChange: (next: ReceiptPosition[]) => void;
  /** Artikel gewählt: Titel, Preis, MWST und Belegtext aus dem Artikel übernehmen */
  onArticle: (p: ReceiptPosition, articleId: string | null) => void;
}) {
  const lookupLabel = useLookupLabel();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [announce, setAnnounce] = useState('');
  const handles = useRef(new Map<string, HTMLButtonElement | null>());
  const setP = (id: string, patch: Partial<ReceiptPosition>) => onChange(positions.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const move = (from: number, to: number) => {
    if (to < 0 || to >= positions.length || from === to) return;
    const next = [...positions];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x!);
    onChange(next);
    setAnnounce(`Position ${from + 1} ist jetzt Position ${to + 1}.`);
    // Fokus bleibt am Griff der verschobenen Position
    requestAnimationFrame(() => handles.current.get(x!.id)?.focus());
  };
  const onHandleKey = (e: KeyboardEvent, i: number) => {
    if (e.key === 'ArrowUp') (e.preventDefault(), move(i, i - 1));
    else if (e.key === 'ArrowDown') (e.preventDefault(), move(i, i + 1));
  };
  const toggle = (id: string) => setOpen((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])));
  const amount = (k: PositionKind) => k === 'article' || k === 'server';

  if (!positions.length) return <p className="text-sm text-[var(--muted)]">Noch keine Positionen.</p>;
  return (
    <div className="overflow-x-auto -mx-1 px-1">
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
      <table className="cmx-pos-table w-full min-w-[780px] table-fixed text-sm border-separate border-spacing-0" aria-label="Positionen" data-testid="positions-table">
        <thead>
          <tr className="text-left text-xs text-[var(--muted)] whitespace-nowrap">
            <th className="w-12 font-medium pb-2 pl-1">Nr.</th>
            <th className="font-medium pb-2">Artikel / Titel</th>
            <th className="w-16 font-medium pb-2 text-right pr-3">Menge</th>
            <th className="w-16 font-medium pb-2">Einheit</th>
            <th className="w-20 font-medium pb-2 text-right pr-3">Preis</th>
            <th className="w-16 font-medium pb-2 text-right pr-3">Rabatt %</th>
            <th className="w-16 font-medium pb-2 text-right pr-3">MWST %</th>
            <th className="w-[6.5rem] font-medium pb-2 text-right pr-2">Total</th>
            <th className="w-16 pb-2">
              <span className="sr-only">Aktionen</span>
            </th>
          </tr>
        </thead>
        {positions.map((p, i) => {
          const art = articles.find((a) => a.id === p.articleId);
          const variant = art?.variants.find((v) => v.id === p.variantId) ?? art?.variants.find((v) => v.isDefault) ?? art?.variants[0];
          const expanded = open.has(p.id);
          const section = p.kind === 'section';
          const rowCls = `${section ? 'bg-[var(--cmx-subcard)]' : ''} ${overId === p.id && dragId !== p.id ? 'outline outline-2 -outline-offset-2 outline-[var(--accent)]' : ''}`;
          const cell = 'py-1.5 pr-2 align-top border-t border-[var(--separator)]';
          return (
            <tbody
              key={p.id}
              onDragOver={(e) => {
                if (!dragId) return;
                e.preventDefault();
                setOverId(p.id);
              }}
              onDrop={(e) => {
                e.preventDefault();
                const from = positions.findIndex((x) => x.id === dragId);
                setDragId(null);
                setOverId(null);
                if (from >= 0) move(from, i);
              }}
            >
              <tr className={rowCls} data-testid={`position-${p.kind}`}>
                <td className={`${cell} pl-1 whitespace-nowrap`}>
                  <span className="inline-flex items-center gap-0.5">
                    {!ro ? (
                      <button
                        type="button"
                        ref={(el) => {
                          handles.current.set(p.id, el);
                        }}
                        draggable
                        onDragStart={(e) => {
                          setDragId(p.id);
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', p.id);
                          const row = (e.currentTarget as HTMLElement).closest('tr');
                          if (row) e.dataTransfer.setDragImage(row, 16, 16);
                        }}
                        onDragEnd={() => (setDragId(null), setOverId(null))}
                        onKeyDown={(e) => onHandleKey(e, i)}
                        className="cursor-grab rounded p-0.5 text-[var(--muted)] hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
                        aria-label={`Position ${i + 1} verschieben (Pfeil hoch/runter)`}
                        data-testid="position-handle"
                      >
                        <GripVertical size={14} aria-hidden />
                      </button>
                    ) : null}
                    <span className="tabular-nums font-semibold mt-1.5" data-testid="position-number">
                      {i + 1} <span className="sr-only">{POSITION_KIND_LABEL[p.kind]}</span>
                    </span>
                  </span>
                </td>
                {/* Artikel/Titel; Abschnitte und Texte über die Wertspalten */}
                <td className={cell} colSpan={amount(p.kind) ? 1 : 7}>
                  {p.kind === 'article' ? (
                    <div className="grid gap-1">
                      <SelectField
                        aria-label="Artikel"
                        placeholder="Artikel wählen (optional)"
                        value={p.articleId}
                        onChange={(aid) => onArticle(p, aid)}
                        options={articles.map((a) => ({ value: a.id, label: `${a.number} ${a.title}`.trim() }))}
                        isDisabled={ro}
                        data-testid="position-article-select"
                      />
                      <TextField aria-label="Titel" placeholder="Titel" value={p.title} onChange={(v) => setP(p.id, { title: v })} disabled={ro} data-testid="position-title" />
                    </div>
                  ) : p.kind === 'server' ? (
                    // R06: Serverposition ohne redundantes Titelfeld
                    <SelectField aria-label="Server" value={p.serverId} onChange={(sid) => setP(p.id, { serverId: sid })} options={servers.map((s) => ({ value: s.id, label: `${s.name} (${s.hostname})` }))} isDisabled={ro} data-testid="position-server-select" />
                  ) : (
                    <TextField
                      aria-label={section ? 'Abschnittstitel' : 'Text'}
                      placeholder={section ? 'Abschnitt' : 'Text'}
                      value={p.title}
                      onChange={(v) => setP(p.id, { title: v })}
                      disabled={ro}
                      fieldClassName={section ? 'font-semibold' : undefined}
                      data-testid="position-title"
                    />
                  )}
                </td>
                {amount(p.kind) ? (
                  <>
                    <td className={cell}>
                      <NumberField aria-label="Menge" value={p.quantity} onChange={(v) => setP(p.id, { quantity: v })} disabled={ro} fieldClassName="text-right" data-testid="position-quantity" />
                    </td>
                    <td className={`${cell} pt-3.5 text-[var(--muted)] truncate`}>{p.kind === 'article' ? lookupLabel(variant?.unitId) || '–' : '–'}</td>
                    <td className={cell}>
                      <NumberField aria-label="Preis" value={p.unitPrice} onChange={(v) => setP(p.id, { unitPrice: v })} disabled={ro} fieldClassName="text-right" data-testid="position-price" />
                    </td>
                    <td className={cell}>
                      <NumberField aria-label="Rabatt %" value={p.discountPercent} onChange={(v) => setP(p.id, { discountPercent: v })} error={errors[`positions.${i}.discountPercent`]} disabled={ro} fieldClassName="text-right" />
                    </td>
                    <td className={cell}>
                      <NumberField aria-label="MWST %" value={p.vatPercent} onChange={(v) => setP(p.id, { vatPercent: v })} error={errors[`positions.${i}.vatPercent`]} disabled={ro} fieldClassName="text-right" data-testid="position-vat" list="dl-vat-rates" />
                    </td>
                    <td className={`${cell} pt-3.5 text-right tabular-nums font-medium whitespace-nowrap`} data-testid="position-total">
                      {formatMoney(positionTotal(p), currency)}
                    </td>
                  </>
                ) : null}
                <td className={`${cell} whitespace-nowrap text-right`}>
                  <IconButton
                    icon={expanded ? ChevronDown : p.note.trim() ? StickyNote : ChevronRight}
                    size="sm"
                    label={expanded ? 'Details zuklappen' : p.note.trim() ? 'Notiz anzeigen' : 'Details aufklappen (Notiz)'}
                    onPress={() => toggle(p.id)}
                    aria-expanded={expanded}
                    data-testid="position-expand"
                    tooltip={false}
                  />
                  {!ro ? <IconButton icon={Trash2} size="sm" label={`Position ${i + 1} entfernen`} onPress={() => onChange(positions.filter((x) => x.id !== p.id))} tooltip={false} data-testid="position-remove" /> : null}
                </td>
              </tr>
              {expanded ? (
                <tr className={rowCls} data-testid="position-details">
                  <td />
                  <td colSpan={8} className="pb-3 pr-2">
                    <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                      {p.kind === 'article' && art && art.variants.length > 1 ? (
                        <SelectField label="Variante" value={p.variantId} onChange={(vid) => setP(p.id, { variantId: vid, unitPrice: art.variants.find((x) => x.id === vid)?.salesPrice ?? p.unitPrice })} options={art.variants.map((v) => ({ value: v.id, label: v.number || v.name }))} isDisabled={ro} />
                      ) : null}
                      <TextArea label="Zusätzliche Notiz" className={p.kind === 'article' && art && art.variants.length > 1 ? '' : 'md:col-span-2'} rows={2} value={p.note} onChange={(v) => setP(p.id, { note: v })} disabled={ro} data-testid="position-note" />
                    </div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}
