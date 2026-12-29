import { Dropdown, Modal, Popover, Skeleton as HSkeleton, Spinner, Tabs as HTabs, Toast, toast as heroToast, Tooltip } from '@heroui/react';
import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { Button, Checkbox, IconButton } from './controls';
import { AlertTriangle, Check, ChevronDown, Inbox, Lock, MoreHorizontal, Plus, RefreshCw, X, type LucideIcon } from './icons';
import { todayIso, useFormat } from './format';
import { cx } from './util';

/* ------------------------------------------------------------------------------------------
 * Dialoge (ergänzende Dialoge modal – UI-UX-GUIDELINES)
 * ---------------------------------------------------------------------------------------- */

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  /** half: halb so breit wie cover (max. 880 px), z. B. Nachschlagetabellen */
  size?: 'sm' | 'md' | 'lg' | 'half' | 'cover' | 'full';
  description?: ReactNode;
  dismissable?: boolean;
  testId?: string;
  /** „+“ wie in der Liste: neuen Datensatz direkt aus dem Dialog anlegen */
  onAdd?: () => void;
  addLabel?: string;
  /** ungespeicherte Änderungen → Rückfrage vor „+“ */
  dirty?: boolean;
  /** kurzer Inhalt ohne Knopfleiste: unten und rechts gleich viel Abstand wie links (kein Platz für den Scrollbalken) */
  evenPadding?: boolean;
}

/**
 * Tastatur in Dialogen wie in den Editoren (15.12.2026): Enter in einem Eingabefeld bzw. Cmd/Ctrl+Enter (auch im
 * Textbereich) löst den Hauptknopf unten aus (z. B. „Speichern“). Felder mit eigener Enter-Taste (Auswahllisten,
 * Nachschlagetabellen: Enter fügt hinzu, Fenster bleibt offen) verhindern das selbst (preventDefault).
 */
function enterToSave(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== 'Enter' || e.defaultPrevented || e.nativeEvent.isComposing || e.altKey) return;
  const el = e.target as HTMLElement;
  const mod = e.metaKey || e.ctrlKey;
  if (el.isContentEditable && !mod) return;
  if (el.closest('[role="listbox"],[role="menu"],[data-no-enter-save]')) return;
  if (el.getAttribute('role') === 'combobox' || el.getAttribute('aria-expanded') === 'true') return;
  if (el instanceof HTMLTextAreaElement) {
    if (!mod) return;
  } else if (el instanceof HTMLInputElement) {
    if (e.shiftKey || ['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'color', 'range'].includes(el.type)) return;
  } else if (!(mod && el.isContentEditable)) return;
  const dlg = e.currentTarget;
  const btn = [...dlg.querySelectorAll<HTMLButtonElement>('[data-dialog-footer] button[data-variant="primary"], footer button[data-variant="primary"]')].filter((b) => !b.disabled && b.getAttribute('data-disabled') !== 'true' && b.getAttribute('aria-disabled') !== 'true').pop();
  if (!btn) return;
  e.preventDefault();
  el.blur(); // Feldwert übernehmen (Validierung beim Verlassen), dann auslösen
  setTimeout(() => btn.click(), 0);
}

export function Dialog({ open, onClose, title, children, footer, size = 'md', description, dismissable = true, testId, onAdd, addLabel, dirty, evenPadding }: DialogProps) {
  const [ask, setAsk] = useState(false);
  return (
    <>
    <Modal.Backdrop isOpen={open} onOpenChange={(o) => !o && onClose()} isDismissable={dismissable} isKeyboardDismissDisabled={!dismissable}>
      <Modal.Container size={size === 'half' ? 'cover' : size} scroll="inside">
        <Modal.Dialog className={size === 'half' ? 'max-h-[90dvh] w-full max-w-[880px] mx-auto' : 'max-h-[90dvh]'} data-testid={testId}>
          <div className="contents" onKeyDown={enterToSave}>
          <Modal.CloseTrigger aria-label="Dialog schliessen" />
          <Modal.Header>
            <div className="flex items-center gap-2 pr-8">
              <Modal.Heading className="text-xl font-semibold">{title}</Modal.Heading>
              {onAdd ? <IconButton icon={Plus} label={addLabel ?? 'Neu anlegen'} size="sm" onPress={() => (dirty ? setAsk(true) : onAdd())} data-testid="dialog-add" /> : null}
            </div>
            {description ? <p className="text-sm text-[var(--muted)] mt-1">{description}</p> : null}
          </Modal.Header>
          {/* Rechts Platz für den (eingeblendeten) Scrollbalken, damit er Felder und Knöpfe nicht überdeckt */}
          <Modal.Body className={evenPadding ? 'pt-2 -mb-[3px]' : 'py-2 pr-4 [scrollbar-gutter:stable]'}>{children}</Modal.Body>
          {footer ? <Modal.Footer className="flex flex-wrap justify-end gap-2" data-dialog-footer>{footer}</Modal.Footer> : null}
          </div>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
    {onAdd && ask ? (
      <ConfirmDialog
        open
        title="Ungespeicherte Änderungen verwerfen?"
        message="Die Änderungen in diesem Dialog sind noch nicht gespeichert. Trotzdem einen neuen Eintrag anlegen?"
        confirmLabel="Verwerfen und neu anlegen"
        danger
        onClose={() => setAsk(false)}
        onConfirm={() => {
          setAsk(false);
          onAdd();
        }}
      />
    ) : null}
    </>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Bestätigen',
  danger,
  onConfirm,
  onClose,
  pending,
  below,
}: {
  open: boolean;
  title: string;
  message: ReactNode;
  /** zentriert unter den beiden Knöpfen, z. B. „Speichern und verlassen“ (17.12.2026) */
  below?: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  pending?: boolean;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      testId="confirm-dialog"
      footer={
        below ? (
          <div className="inline-flex flex-col items-center gap-3">
            <div className="flex gap-2">
              <Button onPress={onClose}>Abbrechen</Button>
              <Button variant={danger ? 'danger' : 'primary'} onPress={onConfirm} isPending={pending} data-testid="confirm-ok">
                {confirmLabel}
              </Button>
            </div>
            {below}
          </div>
        ) : (
          <>
            <Button onPress={onClose}>Abbrechen</Button>
            <Button variant={danger ? 'danger' : 'primary'} onPress={onConfirm} isPending={pending} data-testid="confirm-ok">
              {confirmLabel}
            </Button>
          </>
        )
      }
    >
      <div className="text-sm">{message}</div>
    </Dialog>
  );
}

/* ------------------------------------------------------------------------------------------
 * Menüs
 * ---------------------------------------------------------------------------------------- */

export interface MenuAction {
  key: string;
  label: string;
  /** zweite Zeile, z. B. warum der Eintrag gesperrt ist */
  hint?: string;
  icon?: LucideIcon;
  danger?: boolean;
  isDisabled?: boolean;
  onAction: () => void;
}

/** Kontextmenü „…“ (Zeilenaktionen) bzw. beliebiger Auslöser. */
export function ActionMenu({ actions, label = 'Aktionen', trigger, testId, triggerClassName, align = 'end' }: { actions: MenuAction[]; label?: string; trigger?: ReactNode; testId?: string; triggerClassName?: string; /** Kante des Auslösers, an der das Menü beginnt */ align?: 'start' | 'end' }) {
  const disabledKeys = actions.filter((a) => a.isDisabled).map((a) => a.key);
  return (
    <Dropdown>
      <Dropdown.Trigger aria-label={label} className={triggerClassName ?? 'inline-flex size-8 items-center justify-center rounded-lg hover:bg-[var(--default)] text-[var(--muted)]'} data-testid={testId}>
        {trigger ?? <MoreHorizontal size={18} aria-hidden />}
      </Dropdown.Trigger>
      <Dropdown.Popover placement={`bottom ${align}`} className="min-w-48">
        <Dropdown.Menu
          aria-label={label}
          disabledKeys={disabledKeys}
          onAction={(k) => actions.find((a) => a.key === String(k))?.onAction()}
        >
          {actions.map((a) => (
            <Dropdown.Item key={a.key} id={a.key} textValue={a.label} variant={a.danger ? 'danger' : undefined}>
              <span className={cx('flex items-center gap-2', a.danger && 'text-[var(--danger)]')}>
                {a.icon ? <a.icon size={16} aria-hidden /> : null}
                {a.hint ? (
                  <span>
                    {a.label}
                    <span className="block text-xs text-[var(--muted)]">{a.hint}</span>
                  </span>
                ) : (
                  a.label
                )}
              </span>
            </Dropdown.Item>
          ))}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

/**
 * Auswahl über einen Titel (z. B. Adressart im Kartenkopf): Klick öffnet die festen Werte, der gewählte ist markiert.
 * Schreibgeschützt erscheint nur der Text.
 */
export function ChoiceMenu<K extends string>({ value, options, onChange, label, isDisabled, testId }: { value: K; options: { value: K; label: string }[]; onChange: (v: K) => void; label: string; isDisabled?: boolean; testId?: string }) {
  const current = options.find((o) => o.value === value)?.label ?? value;
  if (isDisabled) return <span className="truncate">{current}</span>;
  return (
    <Dropdown>
      <Dropdown.Trigger aria-label={`${label}: ${current}`} className="inline-flex items-center gap-1 rounded-md px-1 -mx-1 hover:bg-[var(--default)] truncate" data-testid={testId}>
        <span className="truncate">{current}</span>
      </Dropdown.Trigger>
      <Dropdown.Popover placement="bottom start" className="min-w-40">
        <Dropdown.Menu aria-label={label} onAction={(k) => String(k) !== value && onChange(String(k) as K)}>
          {options.map((o) => (
            <Dropdown.Item key={o.value} id={o.value} textValue={o.label}>
              <span className="flex items-center gap-2">
                <Check size={14} aria-hidden className={o.value === value ? 'text-[var(--accent)]' : 'invisible'} />
                {o.label}
              </span>
            </Dropdown.Item>
          ))}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

/** Menü mit Häkchen zum Ein-/Ausblenden (z. B. Dashboard-Kacheln); Auslöser ist ein Symbol. */
/**
 * Ein-/Ausblenden mehrerer Einträge (z. B. Dashboard-Kacheln eines Moduls): bleibt beim Anklicken offen,
 * je Eintrag ein Kontrollkästchen, darüber eine übergeordnete Checkbox „Alle“ (alle/teilweise/keine) und „Standard“.
 */
export function ToggleMenu({
  icon: Icon,
  label,
  items,
  onToggle,
  onSetAll,
  onDefault,
  testId,
}: {
  icon: LucideIcon;
  label: string;
  items: { key: string; label: string; on: boolean }[];
  onToggle: (key: string) => void;
  onSetAll?: (on: boolean) => void;
  onDefault?: () => void;
  testId?: string;
}) {
  const allOn = items.every((i) => i.on);
  const noneOn = items.every((i) => !i.on);
  return (
    <Popover>
      <Popover.Trigger
        aria-label={label}
        className="inline-flex size-8 items-center justify-center rounded-lg cursor-pointer text-[var(--muted)] hover:bg-[var(--default)] hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
        data-testid={testId}
      >
        <Icon size={20} aria-hidden />
      </Popover.Trigger>
      <Popover.Content placement="bottom start">
        <Popover.Dialog aria-label={label} className="p-3 min-w-56 text-left" data-testid={testId ? `${testId}-panel` : undefined}>
          {onSetAll ? (
            <div className="mb-2 pb-2 border-b border-[var(--separator)] flex flex-col items-start">
              <Checkbox
                label={<span className="font-semibold">Alle</span>}
                checked={allOn}
                isIndeterminate={!allOn && !noneOn}
                onChange={() => onSetAll(!allOn)}
                data-testid={testId ? `${testId}-all` : undefined}
              />
            </div>
          ) : null}
          {/* linksbündig, einheitlich unter „Alle“ eingerückt (Kontrollkästchen bündig untereinander) */}
          <div className={cx('flex flex-col items-start gap-2', onSetAll && 'pl-6')} role="group" aria-label={label}>
            {items.map((it) => (
              <Checkbox key={it.key} label={it.label} checked={it.on} onChange={() => onToggle(it.key)} data-testid={testId ? `${testId}-item-${it.key}` : undefined} />
            ))}
          </div>
          {onDefault ? (
            <div className="mt-3 pt-2 border-t border-[var(--separator)] flex">
              <Button size="sm" variant="ghost" className="-ml-2" onPress={onDefault} data-testid={testId ? `${testId}-default` : undefined}>
                Standard
              </Button>
            </div>
          ) : null}
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}

/**
 * Knopf mit Pfeil (Regel 151): links die Handlung, rechts der Pfeil zu den Angaben dafür. Mit `onCancel` wird der Pfeil
 * zum × und bricht die laufende Handlung ab. `labels` sind alle Texte, die vorkommen: Die Breite springt dadurch nicht.
 */
export function SplitButton({
  icon: Icon,
  label,
  labels,
  tooltip,
  onPress,
  isDisabled,
  menuLabel,
  isMenuDisabled,
  onCancel,
  cancelLabel = 'Abbrechen',
  open,
  onOpenChange,
  children,
  testId,
}: {
  icon: LucideIcon;
  label: string;
  labels?: string[];
  tooltip: string;
  onPress: () => void;
  isDisabled?: boolean;
  menuLabel: string;
  isMenuDisabled?: boolean;
  onCancel?: () => void;
  cancelLabel?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Inhalt des Pfeil-Menüs */
  children: ReactNode;
  testId?: string;
}) {
  const side = 'rounded-l-none border-l-0 min-w-0 w-8 px-0';
  const main = (
    <Button className="rounded-r-none px-3 disabled:opacity-60" onPress={onPress} isDisabled={isDisabled} aria-label={isDisabled ? `${label}: ${tooltip}` : undefined} data-testid={testId}>
      <Icon size={16} aria-hidden />
      <span className="grid text-left tabular-nums">
        <span className="[grid-area:1/1]">{label}</span>
        {(labels ?? []).map((l) => (
          <span key={l} aria-hidden className="[grid-area:1/1] invisible">
            {l}
          </span>
        ))}
      </span>
    </Button>
  );
  return (
    <span className="inline-flex" role="group" aria-label={menuLabel}>
      {/* ein gesperrter Knopf meldet kein Darüberfahren, darum dort der Hinweis am Rahmen */}
      {isDisabled ? (
        <span title={tooltip}>{main}</span>
      ) : (
        <Tooltip delay={300} closeDelay={0}>
          <Tooltip.Trigger>{main}</Tooltip.Trigger>
          <Tooltip.Content className="max-w-[min(30rem,90vw)]">{tooltip}</Tooltip.Content>
        </Tooltip>
      )}
      {onCancel ? (
        <span title={cancelLabel}>
          <Button className={side} onPress={onCancel} aria-label={cancelLabel} data-testid={testId ? `${testId}-cancel` : undefined}>
            <X size={16} aria-hidden />
          </Button>
        </span>
      ) : (
        <Popover isOpen={open} onOpenChange={onOpenChange}>
          <Button className={side} isDisabled={isMenuDisabled} aria-label={menuLabel} data-testid={testId ? `${testId}-menu` : undefined}>
            <ChevronDown size={16} aria-hidden />
          </Button>
          <Popover.Content placement="bottom end" className="max-w-[calc(100vw-2rem)]">
            <Popover.Dialog aria-label={menuLabel} className="p-4 w-[22rem] max-w-full text-left" data-testid={testId ? `${testId}-panel` : undefined}>
              {children}
            </Popover.Dialog>
          </Popover.Content>
        </Popover>
      )}
    </span>
  );
}

/* ------------------------------------------------------------------------------------------
 * Tabs
 * ---------------------------------------------------------------------------------------- */

export function Tabs<K extends string>({
  tabs,
  selected,
  onChange,
  label,
  variant = 'underline',
}: {
  tabs: { key: K; label: ReactNode; count?: number }[];
  selected: K;
  onChange: (k: K) => void;
  label: string;
  variant?: 'underline' | 'pills';
}) {
  return (
    <HTabs selectedKey={selected} onSelectionChange={(k) => onChange(String(k) as K)} variant={variant === 'pills' ? 'primary' : 'secondary'}>
      <HTabs.ListContainer className="overflow-x-auto cmx-scrollbar-thin w-fit max-w-full">
        <HTabs.List aria-label={label} className="gap-1 w-fit">
          {tabs.map((t) => (
            <HTabs.Tab key={t.key} id={t.key} className="whitespace-nowrap px-3">
              <span className="font-medium">{t.label}</span>
              {t.count !== undefined ? <span className="ml-2 rounded-md bg-[var(--default)] px-1.5 text-xs text-[var(--muted)]">{t.count}</span> : null}
              <HTabs.Indicator />
            </HTabs.Tab>
          ))}
        </HTabs.List>
      </HTabs.ListContainer>
    </HTabs>
  );
}

/* ------------------------------------------------------------------------------------------
 * Zustände: Laden, Leer, Fehler, keine Berechtigung
 * ---------------------------------------------------------------------------------------- */

export function LoadingState({ label = 'Wird geladen …', rows = 4 }: { label?: string; rows?: number }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="p-4 space-y-3" data-testid="state-loading">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <HSkeleton key={i} className="h-9 w-full rounded-lg" />
      ))}
    </div>
  );
}

export function InlineSpinner({ label = 'Wird geladen …' }: { label?: string }) {
  return (
    <span role="status" className="inline-flex items-center gap-2 text-sm text-[var(--muted)]">
      <Spinner size="sm" />
      {label}
    </span>
  );
}

export function EmptyState({ title = 'Noch keine Einträge', description, action, icon: Icon = Inbox }: { title?: string; description?: ReactNode; action?: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="py-10 px-4 text-center" data-testid="state-empty">
      <Icon size={22} className="mx-auto mb-2 text-[var(--muted)]" aria-hidden />
      <p className="font-semibold">{title}</p>
      {description ? <p className="mt-1 text-sm text-[var(--muted)]">{description}</p> : null}
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ title = 'Daten konnten nicht geladen werden', message, onRetry }: { title?: string; message?: ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className="m-4 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] p-4 flex items-start gap-3" data-testid="state-error">
      <AlertTriangle size={20} className="text-[var(--danger)] mt-0.5 shrink-0" aria-hidden />
      <div className="flex-1 min-w-0">
        <p className="font-semibold">{title}</p>
        {message ? <p className="text-sm mt-1 text-[var(--muted)]">{message}</p> : null}
      </div>
      {onRetry ? (
        <Button icon={RefreshCw} onPress={onRetry} size="sm">
          Erneut versuchen
        </Button>
      ) : null}
    </div>
  );
}

export function ForbiddenState({ what = 'diesen Bereich' }: { what?: string }) {
  return (
    <div className="py-10 text-center" data-testid="state-forbidden">
      <Lock size={22} className="mx-auto mb-2 text-[var(--muted)]" aria-hidden />
      <p className="font-semibold">Keine Berechtigung</p>
      <p className="mt-1 text-sm text-[var(--muted)]">Deine Rolle erlaubt keinen Zugriff auf {what}.</p>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------
 * Status, Fortschritt, Meldungen
 * ---------------------------------------------------------------------------------------- */

export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

/** Farben der Zustands-Tags (hell hinterlegt, Schrift in derselben Farbe) – auch für Kennzahl-Kacheln (Regel 92) */
export const toneClass: Record<Tone, string> = {
  neutral: 'bg-[var(--default)] text-[var(--muted)]',
  accent: 'bg-[var(--accent-soft)] text-[var(--accent-soft-foreground)]',
  success: 'bg-[var(--success-soft)] text-[var(--success-soft-foreground)]',
  warning: 'bg-[var(--warning-soft)] text-[var(--warning-soft-foreground)]',
  danger: 'bg-[var(--danger-soft)] text-[var(--danger-soft-foreground)]',
};

export function StatusChip({ tone = 'neutral', children, dot }: { tone?: Tone; children: ReactNode; dot?: boolean }) {
  return (
    <span className={cx('inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap', toneClass[tone])}>
      {dot ? <span className="size-1.5 shrink-0 rounded-full bg-current" aria-hidden /> : null}
      {children}
    </span>
  );
}

/**
 * Kleiner Balken. kind='load' (Standard): Auslastung, hoch = kritisch (rot ab 90 %).
 * kind='progress': Fortschritt, hoch = gut (grün bei 100 %, sonst Akzentfarbe) – G23.
 */
export function MiniProgress({ value, label, kind = 'load' }: { value: number | null; label: string; kind?: 'load' | 'progress' }) {
  if (value == null) return null;
  const v = Math.max(0, Math.min(100, Math.round(value)));
  // Auslastung: grün, ab 70 % orange, ab 90 % rot (einheitlich mit der Server-Ansicht, 15.12.2026)
  const tone = kind === 'progress' ? (v >= 100 ? 'var(--success)' : 'var(--accent)') : v >= 90 ? 'var(--danger)' : v >= 70 ? 'var(--warning)' : 'var(--success)';
  return (
    <span className="inline-flex items-center gap-2" role="meter" aria-valuenow={v} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      {/* breit genug, dass 11 % auch wie 11 % aussieht; Balken ohne Rundung am Ende (sonst wirkt ein kurzer Balken wie ein Punkt) */}
      <span className="h-2 w-20 rounded-full bg-[var(--default)] overflow-hidden" aria-hidden>
        <span className="block h-full" style={{ width: `${v}%`, background: tone }} />
      </span>
      <span className="tabular-nums text-xs" style={{ color: tone }}>
        {v} %
      </span>
    </span>
  );
}

/** Fälligkeitsdatum; überfällig (vor heute, nicht erledigt) rot mit Text „überfällig“ (G23, G16). */
export function DueDate({ value, done, today = todayIso() }: { value: string | null | undefined; done?: boolean; today?: string }) {
  const fmt = useFormat();
  if (!value) return null;
  const overdue = !done && value.slice(0, 10) < today;
  return overdue ? (
    <span className="inline-flex items-center gap-1 font-medium text-[var(--danger)]" data-testid="due-overdue">
      {fmt.date(value)}
      <span className="text-xs">überfällig</span>
    </span>
  ) : (
    <span>{fmt.date(value)}</span>
  );
}

export function SimulatedBadge({ children = 'Simulierte Schnittstelle' }: { children?: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--warning)]/50 bg-[var(--warning-soft)] px-2 py-0.5 text-xs font-medium text-[var(--warning-soft-foreground)]" data-testid="simulated-badge">
      <span className="size-1.5 rounded-full bg-[var(--warning)]" aria-hidden />
      {children}
    </span>
  );
}

export const notify = {
  success: (msg: ReactNode, description?: ReactNode) => heroToast.success(msg, { description }),
  /** `timeout: 0` = bleibt stehen, bis man sie schliesst (z. B. mit Link in der Meldung) */
  error: (msg: ReactNode, description?: ReactNode, { timeout = 7000 }: { timeout?: number } = {}) => heroToast.danger(msg, { description, timeout }),
  close: (id: string) => heroToast.close(id),
  info: (msg: ReactNode, description?: ReactNode) => heroToast.info(msg, { description }),
  warning: (msg: ReactNode, description?: ReactNode) => heroToast.warning(msg, { description }),
};

export function ToastHost() {
  return <Toast.Provider placement="bottom end" />;
}

