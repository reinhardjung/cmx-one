import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, IconButton } from './controls';
import { ActionMenu, ConfirmDialog, type MenuAction, type Tone, toneClass } from './feedback';
import { ArrowLeft, LayoutGrid, Plus, Trash2, X, type LucideIcon } from './icons';
import { cx } from './util';

/** Seitenkopf einer Liste (Referenz Kontakte): Symbol, Titel, „+“, Untertitel. */
export function PageHeader({
  title,
  subtitle,
  onAdd,
  addLabel,
  icon: Icon = LayoutGrid,
  actions,
  badge,
  iconSlot,
  addActions,
  onTitle,
}: {
  title: string;
  subtitle?: ReactNode;
  onAdd?: () => void;
  addLabel?: string;
  icon?: LucideIcon;
  actions?: ReactNode;
  badge?: ReactNode;
  /** Ersetzt das Symbol links vom Titel (z. B. Menü der Dashboard-Kacheln) */
  iconSlot?: ReactNode;
  /** Bereichsübergreifende Seiten (Dashboard): „+“ öffnet eine Auswahl, was angelegt werden soll */
  addActions?: MenuAction[];
  /** Detailseiten: Klick auf den Titel führt zur Übersicht des Bereichs (blau beim Überfahren, 15.12.2026) */
  onTitle?: () => void;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="flex items-center gap-3">
          {iconSlot ?? <Icon size={20} className="text-[var(--muted)] shrink-0" aria-hidden />}
          <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight truncate min-w-0">
            {onTitle ? (
              <button type="button" onClick={onTitle} title="Zur Übersicht" className="max-w-full truncate text-left cursor-pointer rounded-md transition-colors hover:text-[var(--accent)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]" data-testid="page-title-link">
                {title}
              </button>
            ) : (
              title
            )}
          </h1>
          {badge}
          {onAdd ? <IconButton icon={Plus} label={addLabel ?? `${title}: neu anlegen`} onPress={onAdd} data-testid="page-add" /> : null}
          {!onAdd && addActions?.length ? (
            <ActionMenu
              label="Neu anlegen in …"
              actions={addActions}
              trigger={<Plus size={20} aria-hidden />}
              triggerClassName="inline-flex size-8 items-center justify-center rounded-lg shrink-0 text-[var(--muted)] hover:bg-[var(--default)] hover:text-[var(--foreground)] cursor-pointer"
              testId="page-add-menu"
            />
          ) : null}
        </div>
        {subtitle ? <p className="mt-2 text-sm text-[var(--muted)]">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/** Kopf einer Ganzseiten-Bearbeitung (Referenz Kontakteditor). */
export function EditorHeader({
  title,
  subtitle,
  onBack,
  onCancel,
  onSave,
  saving,
  canSave = true,
  extraActions,
  status,
  onAdd,
  addLabel,
  dirty,
}: {
  title: string;
  subtitle?: ReactNode;
  /** „+“ wie in der Liste: neuen Datensatz direkt aus dem Formular anlegen */
  onAdd?: () => void;
  addLabel?: string;
  /** ungespeicherte Änderungen → Rückfrage vor „+“ */
  dirty?: boolean;
  onBack: () => void;
  onCancel: () => void;
  onSave?: () => void;
  saving?: boolean;
  canSave?: boolean;
  extraActions?: ReactNode;
  status?: ReactNode;
}) {
  const [ask, setAsk] = useState(false);
  // Tastatur: Enter in einem Eingabefeld bzw. Shift+Enter in einem Textbereich speichert den Datensatz;
  // Cmd/Ctrl+Enter speichert aus jedem Feld (siehe unten).
  // Nicht in Dialogen/Popovers, offenen Auswahllisten, Comboboxen und Rich-Text-Editoren (die haben eigene Tasten).
  const saveRef = useRef<(() => void) | undefined>(undefined);
  saveRef.current = onSave && canSave && !saving ? onSave : undefined;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || !saveRef.current) return;
      const el = e.target as HTMLElement | null;
      // Einfacher Editor (Regel 102) wie ein Textbereich; andere Rich-Text-Editoren behalten ihre Enter-Taste
      const light = !!el?.isContentEditable && !!el.closest('[data-shift-enter-save]');
      if (!el || (el.isContentEditable && !light) || el.closest('[role="dialog"],[role="listbox"],[role="menu"],[data-no-enter-save]')) return;
      const role = el.getAttribute('role');
      if (role === 'combobox' || el.getAttribute('aria-expanded') === 'true') return;
      if (light || el instanceof HTMLTextAreaElement) {
        if (!e.shiftKey) return;
      } else if (el instanceof HTMLInputElement) {
        if (e.shiftKey || ['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'color', 'range'].includes(el.type)) return;
      } else return;
      e.preventDefault();
      el.blur(); // Feldwert übernehmen (Validierung bei Verlassen), dann speichern
      const save = saveRef.current;
      setTimeout(() => save?.(), 0);
    };
    // Cmd+Enter (Mac) bzw. Ctrl+Enter speichert aus jedem Feld – auch Textbereich und Rich-Text-Editor.
    // In der Capture-Phase, damit Editoren die Taste nicht vorher für sich beanspruchen (z. B. Zeilenumbruch).
    const mod = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey) || e.altKey || e.isComposing || !saveRef.current) return;
      const el = e.target as HTMLElement | null;
      if (!el || el.closest('[role="dialog"],[role="menu"],[data-no-enter-save]')) return;
      if (!(el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement || el.isContentEditable)) return;
      e.preventDefault();
      e.stopPropagation();
      el.blur();
      const save = saveRef.current;
      setTimeout(() => save?.(), 0);
    };
    window.addEventListener('keydown', h);
    window.addEventListener('keydown', mod, true);
    return () => {
      window.removeEventListener('keydown', h);
      window.removeEventListener('keydown', mod, true);
    };
  }, []);
  return (
    // Gleiche Lage wie der Listenkopf (PageHeader): Symbolplatz, Titelgrösse, „+“ und Unterzeile an derselben Stelle
    <div className="sticky -top-5 md:-top-6 z-20 -mx-4 md:-mx-6 -mt-5 md:-mt-6 px-4 md:px-6 pt-5 md:pt-6 pb-3 mb-2 bg-[var(--background)]/95 backdrop-blur flex flex-wrap items-start gap-3 justify-between">
      <div className="min-w-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Zurück zur Liste"
            title="Zurück zur Liste"
            className="inline-flex size-8 items-center justify-center rounded-lg shrink-0 text-[var(--muted)] hover:bg-[var(--default)] hover:text-[var(--foreground)] cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
            data-testid="editor-back"
          >
            <ArrowLeft size={20} aria-hidden />
          </button>
          {/* Titel führt immer zur Übersicht des Bereichs (wie der Pfeil), blau beim Überfahren (Entscheid 15.12.2026) */}
          <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight truncate min-w-0" data-testid="editor-title">
            <button
              type="button"
              onClick={onBack}
              title="Zur Übersicht"
              className="max-w-full truncate text-left cursor-pointer rounded-md transition-colors hover:text-[var(--accent)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
              data-testid="editor-title-link"
            >
              {title}
            </button>
          </h1>
          {onAdd ? <IconButton icon={Plus} label={addLabel ?? 'Neu anlegen'} onPress={() => (dirty ? setAsk(true) : onAdd())} data-testid="editor-add" /> : null}
        </div>
        {subtitle ? <p className="mt-2 text-sm text-[var(--muted)] truncate">{subtitle}</p> : null}
      </div>
      <div className="flex items-center gap-1 flex-wrap justify-end">
        {status}
        {extraActions}
        <Button variant="outline" onPress={onCancel} className="ml-1">
          Abbrechen
        </Button>
        {onSave ? (
          <Button variant="primary" onPress={onSave} isPending={saving} isDisabled={!canSave} data-testid="editor-save">
            {saving ? 'Speichert …' : 'Speichern'}
          </Button>
        ) : null}
      </div>
      {onAdd ? (
        <ConfirmDialog
          open={ask}
          title="Ungespeicherte Änderungen verwerfen?"
          message="Die Änderungen an diesem Datensatz sind noch nicht gespeichert. Trotzdem einen neuen Datensatz anlegen?"
          confirmLabel="Verwerfen und neu anlegen"
          danger
          onClose={() => setAsk(false)}
          onConfirm={() => {
            setAsk(false);
            onAdd();
          }}
        />
      ) : null}
    </div>
  );
}

/** Karte mit Titelzeile (Editorabschnitt). */
export function SectionCard({
  title,
  icon: Icon,
  warm,
  onAdd,
  addLabel,
  actions,
  children,
  className,
  id,
  href,
}: {
  title: string;
  /** Titel als Link: öffnet die zugehörige Seite in einem neuen Tab (15.12.2026) */
  href?: string;
  icon?: LucideIcon;
  warm?: boolean;
  onAdd?: () => void;
  addLabel?: string;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section className={cx('cmx-card p-4 md:p-5', className)} aria-labelledby={id ? `${id}-h` : undefined} data-section={title}>
      <div className={cx('flex items-center justify-between gap-2', children ? 'mb-4' : undefined)}>
        <div className="flex items-center gap-3 min-w-0">
          {Icon ? (
            <span
              className={cx(
                'size-9 rounded-xl grid place-items-center shrink-0',
                warm ? 'bg-[var(--cmx-icon-tile-warm)] text-[var(--cmx-icon-warm)]' : 'bg-[var(--cmx-icon-tile)] text-[var(--accent)]',
              )}
              aria-hidden
            >
              <Icon size={18} />
            </span>
          ) : null}
          <h2 id={id ? `${id}-h` : undefined} className="text-lg font-semibold truncate">
            {href ? (
              <a href={href} target="_blank" rel="noopener" className="hover:underline hover:text-[var(--accent)]" title={`${title} in neuem Tab öffnen`}>
                {title}
              </a>
            ) : (
              title
            )}
          </h2>
        </div>
        <div className="flex items-center gap-1">
          {actions}
          {onAdd ? <IconButton icon={Plus} label={addLabel ?? `${title} hinzufügen`} onPress={onAdd} variant="outline" size="sm" /> : null}
        </div>
      </div>
      {children}
    </section>
  );
}

/** Wiederholbarer Unterdatensatz (Ansprechpartner, Adresse, Variante, Position …). */
export function SubCard({
  title,
  icon: Icon,
  isDefault,
  onRemove,
  removeLabel,
  actions,
  trailing,
  children,
  className,
  testId,
}: {
  title: ReactNode;
  icon?: LucideIcon;
  isDefault?: boolean;
  onRemove?: () => void;
  removeLabel?: string;
  actions?: ReactNode;
  /** Symbole rechts vor dem Papierkorb (z. B. „Als Ticket erstellen“ bei Notizen) */
  trailing?: ReactNode;
  children: ReactNode;
  className?: string;
  testId?: string;
}) {
  return (
    <div className={cx('cmx-subcard p-3 md:p-4', className)} data-testid={testId}>
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 min-w-0 font-semibold text-sm">
          {Icon ? <Icon size={16} className="text-[var(--accent)] shrink-0" aria-hidden /> : null}
          {/* Textnamen kürzen; Bedienelemente als Titel (z. B. Adressart) nicht abschneiden, sonst überdeckt das Abzeichen sie */}
          {typeof title === 'string' ? <span className="truncate">{title}</span> : <span className="min-w-0 shrink-0">{title}</span>}
          {isDefault ? <span className="shrink-0 rounded-full bg-[var(--accent)] text-[var(--accent-foreground)] text-[11px] px-2 py-0.5 font-medium">Standard</span> : null}
          {actions}
        </div>
        {trailing || onRemove ? (
          <div className="flex items-center gap-1 shrink-0">
            {trailing}
            {onRemove ? <IconButton icon={Trash2} label={removeLabel ?? 'Entfernen'} onPress={onRemove} size="sm" /> : null}
          </div>
        ) : null}
      </div>
      {children}
    </div>
  );
}

/** Responsives Formularraster. */
export function FormGrid({ cols = 3, children, className }: { cols?: 1 | 2 | 3 | 4 | 5 | 6 | 7; children: ReactNode; className?: string }) {
  // 7: alle Felder in einer Zeile, sobald die Karte breit genug ist (Containerbreite, nicht Bildschirm)
  if (cols === 7)
    return (
      <div className={cx('@container', className)}>
        <div className="grid gap-x-3 gap-y-3 grid-cols-2 @xl:grid-cols-4 @4xl:grid-cols-7">{children}</div>
      </div>
    );
  // 6: ebenso nach Kartenbreite – Felder teilen sich die ganze Zeile gleichmässig (15.12.2026)
  if (cols === 6)
    return (
      <div className={cx('@container', className)}>
        <div className="grid gap-x-3 gap-y-3 grid-cols-2 @xl:grid-cols-3 @4xl:grid-cols-6">{children}</div>
      </div>
    );
  const map: Record<number, string> = {
    1: 'grid-cols-1',
    2: 'grid-cols-1 sm:grid-cols-2',
    3: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3',
    4: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4',
    5: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-5',
    6: 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6',
  };
  return <div className={cx('grid gap-x-3 gap-y-3', map[cols], className)}>{children}</div>;
}

/**
 * Kennzahlkachel – einheitlich mit den Dashboard-Kacheln (Entscheid 14.12.2026): Titel oben, grosse Zahl, kurze Angabe.
 * `icon` bleibt aus Kompatibilität erhalten, wird aber nicht mehr gezeigt (die Dashboard-Kacheln haben kein Symbol).
 */
export function StatTile({
  value,
  label,
  hint,
  onRemove,
  onPress,
  testId,
  tone,
}: {
  value: ReactNode;
  label: string;
  hint?: ReactNode;
  icon?: LucideIcon;
  onRemove?: () => void;
  onPress?: () => void;
  testId?: string;
  /** Zustandsfarbe der ganzen Kachel wie die Zustands-Tags (Regel 92); ohne = neutral */
  tone?: Tone;
}) {
  const colored = !!tone && tone !== 'neutral';
  const body = (
    <>
      <strong className="text-sm font-semibold pr-6">{label}</strong>
      <b className="text-[32px] leading-[1.1] tabular-nums">{value}</b>
      {hint ? <small className={cx('text-xs', colored ? 'opacity-80' : 'text-[var(--muted)]')}>{hint}</small> : null}
    </>
  );
  const cls = cx('cmx-card w-full h-full min-h-[145px] p-5 flex flex-col gap-2.5 text-left', colored && cx(toneClass[tone], 'border-transparent'));
  return (
    <div className="relative min-w-0 h-full" data-testid={testId} data-tone={colored ? tone : undefined}>
      {onPress ? (
        <button type="button" onClick={onPress} className={cx(cls, colored ? 'hover:border-[var(--accent)]' : 'hover:border-[var(--accent)] hover:bg-[var(--default)]')} aria-label={`${label} öffnen`}>
          {body}
        </button>
      ) : (
        <div className={cls}>{body}</div>
      )}
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Kachel ${label} ausblenden`}
          title="Kachel ausblenden"
          className="absolute top-1.5 right-1.5 z-[2] size-7 rounded-full border border-[var(--border)] bg-[var(--surface)] grid place-items-center text-[var(--muted)] hover:text-[var(--foreground)] hover:bg-[var(--default)]"
        >
          ×
        </button>
      ) : null}
    </div>
  );
}

/** Reihe von Kennzahlkacheln über einer Liste – gleiche Kacheln und gleiches Raster wie die Dashboards. */
export function StatRow({ items, className, testId }: { items: { label: string; value: ReactNode; hint?: ReactNode; testId?: string }[]; className?: string; testId?: string }) {
  return (
    <section className={cx('grid gap-4 grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))] min-w-0', className)} aria-label="Kennzahlen" data-testid={testId}>
      {items.map((m) => (
        <StatTile key={m.label} label={m.label} value={m.value} hint={m.hint} testId={m.testId} />
      ))}
    </section>
  );
}

export function Toolbar({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div role="toolbar" className={cx('flex flex-wrap items-center justify-end gap-2', className)}>
      {children}
    </div>
  );
}

/**
 * Formular-Panel rechts neben einer Liste (Designentscheid 30.11.2026, Variante B): für Einträge mit mehreren Feldern,
 * z. B. Bankverbindungen. Kopf mit „NEU“-Kennzeichen, „+“ (Rückfrage bei ungespeicherten Änderungen) und Schliessen.
 */
export function SidePanel({
  title,
  isNew,
  onClose,
  onAdd,
  addLabel,
  dirty,
  footer,
  children,
  testId,
}: {
  title: string;
  isNew?: boolean;
  onClose: () => void;
  onAdd?: () => void;
  addLabel?: string;
  dirty?: boolean;
  footer?: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  const [ask, setAsk] = useState(false);
  return (
    <aside aria-label={title} className="cmx-card overflow-hidden flex flex-col self-start lg:sticky lg:top-4" data-testid={testId}>
      <div className={cx('flex items-center gap-2 px-4 py-3 border-b border-[var(--border)]', isNew && 'bg-[var(--accent-soft)] shadow-[inset_0_3px_0_var(--accent)]')}>
        {isNew ? <span className="text-[11px] font-semibold text-[var(--accent)] rounded-md border border-[var(--accent)]/40 bg-[var(--surface)] px-1.5 py-0.5">NEU</span> : null}
        <h2 className="font-semibold flex-1 min-w-0 truncate">{title}</h2>
        {onAdd ? <IconButton icon={Plus} label={addLabel ?? 'Neu anlegen'} size="sm" onPress={() => (dirty ? setAsk(true) : onAdd())} data-testid="panel-add" /> : null}
        <IconButton icon={X} label="Panel schliessen" size="sm" onPress={onClose} />
      </div>
      <div className="p-4">{children}</div>
      {footer ? <div className="flex flex-wrap justify-end gap-2 px-4 py-3 border-t border-[var(--border)]">{footer}</div> : null}
      {onAdd && ask ? (
        <ConfirmDialog
          open
          title="Ungespeicherte Änderungen verwerfen?"
          message="Die Änderungen sind noch nicht gespeichert. Trotzdem einen neuen Eintrag anlegen?"
          confirmLabel="Verwerfen und neu anlegen"
          danger
          onClose={() => setAsk(false)}
          onConfirm={() => {
            setAsk(false);
            onAdd();
          }}
        />
      ) : null}
    </aside>
  );
}
