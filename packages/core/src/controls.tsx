import {
  Button as HButton,
  Checkbox as HCheckbox,
  Label,
  ListBox,
  Radio,
  RadioGroup as HRadioGroup,
  Select as HSelect,
  Switch as HSwitch,
  Tooltip,
} from '@heroui/react';
import { useId, useState, type ComponentProps, type ReactNode } from 'react';
import { ChevronDown, Eye, EyeOff, X } from './icons';
import { SearchSelect } from './creatable-select';
import type { LucideIcon } from './icons';
import { cx } from './util';

/* ------------------------------------------------------------------------------------------
 * Buttons
 * ---------------------------------------------------------------------------------------- */

export type ButtonVariant = 'primary' | 'secondary' | 'tertiary' | 'ghost' | 'outline' | 'danger' | 'danger-soft';

export interface ButtonProps {
  children?: ReactNode;
  variant?: ButtonVariant;
  size?: 'sm' | 'md' | 'lg';
  icon?: LucideIcon;
  onPress?: () => void;
  isDisabled?: boolean;
  isPending?: boolean;
  type?: 'button' | 'submit' | 'reset';
  className?: string;
  'aria-label'?: string;
  'data-testid'?: string;
  form?: string;
}

/** Standardbutton (HeroUI). Primäraktionen: variant="primary". */
export function Button({ children, variant = 'outline', size = 'md', icon: Icon, onPress, isDisabled, isPending, type = 'button', className, ...rest }: ButtonProps) {
  return (
    <HButton
      variant={variant}
      size={size}
      onPress={onPress}
      isDisabled={isDisabled || isPending}
      type={type}
      className={cx(variant === 'outline' && 'bg-[var(--surface)]', 'font-medium', className)}
      data-variant={variant}
      {...rest}
    >
      {Icon ? <Icon size={16} aria-hidden /> : null}
      {children}
    </HButton>
  );
}

export interface IconButtonProps {
  icon: LucideIcon;
  label: string;
  onPress?: () => void;
  variant?: 'ghost' | 'outline' | 'tertiary' | 'primary';
  size?: 'sm' | 'md';
  isDisabled?: boolean;
  isActive?: boolean;
  tooltip?: boolean;
  className?: string;
  badge?: number;
  'data-testid'?: string;
}

/** Symbolschaltfläche mit Pflicht-Beschriftung (Screenreader) und Tooltip. */
export function IconButton({ icon: Icon, label, onPress, variant = 'ghost', size = 'md', isDisabled, isActive, tooltip = true, className, badge, ...rest }: IconButtonProps) {
  const btn = (
    <HButton
      isIconOnly
      aria-label={label}
      aria-pressed={isActive === undefined ? undefined : isActive}
      variant={variant}
      size={size}
      onPress={onPress}
      isDisabled={isDisabled}
      className={cx(
        'relative',
        variant === 'outline' && 'bg-[var(--surface)] border-[var(--border)]',
        isActive && 'bg-[var(--cmx-nav-active)] text-[var(--cmx-nav-active-foreground)]',
        className,
      )}
      {...rest}
    >
      <Icon size={size === 'sm' ? 16 : 18} aria-hidden />
      {badge ? (
        <span className="absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 rounded-full bg-[var(--danger)] text-[10px] leading-4 text-white text-center" aria-hidden>
          {badge > 99 ? '99+' : badge}
        </span>
      ) : null}
    </HButton>
  );
  if (!tooltip) return btn;
  return (
    <Tooltip delay={500} closeDelay={0}>
      <Tooltip.Trigger>{btn}</Tooltip.Trigger>
      <Tooltip.Content>{label}</Tooltip.Content>
    </Tooltip>
  );
}

/** Hinweis beim Darüberfahren bzw. bei Tastaturfokus für ein Element ohne eigenen Knopf (z. B. Avatar); mit onPress anklickbar. */
export function HoverHint({ label, children, className, onPress }: { label: string; children: ReactNode; className?: string; onPress?: () => void }) {
  return (
    <Tooltip delay={300} closeDelay={0}>
      <Tooltip.Trigger
        aria-label={label}
        className={cx('inline-flex rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]', onPress && 'cursor-pointer', className)}
        onClick={onPress}
        onKeyDown={onPress ? (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onPress()) : undefined}
      >
        {children}
      </Tooltip.Trigger>
      <Tooltip.Content>{label}</Tooltip.Content>
    </Tooltip>
  );
}

/* ------------------------------------------------------------------------------------------
 * Felder – einheitliche Beschriftung, Pflichtkennzeichnung, Fehlertext, ARIA-Verknüpfung
 * ---------------------------------------------------------------------------------------- */

interface FieldShellProps {
  label?: ReactNode;
  required?: boolean;
  error?: string | null;
  hint?: ReactNode;
  labelAction?: ReactNode;
  className?: string;
  /** Klick auf das Label (z. B. Uhrzeit: jetzt eintragen, Regel 66) */
  onLabelClick?: () => void;
  labelTitle?: string;
  children: (ids: { inputId: string; describedBy: string | undefined; invalid: boolean }) => ReactNode;
}

export function FieldShell({ label, required, error, hint, labelAction, className, onLabelClick, labelTitle, children }: FieldShellProps) {
  const id = useId();
  const inputId = `f${id}`;
  const errId = error ? `${inputId}-err` : undefined;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const describedBy = [errId, hintId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cx('min-w-0', className)}>
      {label !== undefined ? (
        <div className="flex items-baseline justify-between gap-2">
          <label
            htmlFor={inputId}
            className={cx('cmx-label flex min-w-0', onLabelClick && 'cursor-pointer hover:text-[var(--accent)]')}
            title={labelTitle ?? (typeof label === 'string' ? label : undefined)}
            onClick={onLabelClick}
          >
            <span className="truncate">{label}</span>
            {required ? <span aria-hidden className="ms-0.5 shrink-0 text-[var(--danger)]">*</span> : null}
          </label>
          {labelAction}
        </div>
      ) : null}
      {children({ inputId, describedBy, invalid: !!error })}
      {hint ? (
        <p id={hintId} className="mt-1 text-xs text-[var(--muted)]">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errId} role="alert" className="mt-1 text-xs text-[var(--danger)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}

type NativeInputProps = Omit<ComponentProps<'input'>, 'onChange' | 'value' | 'type'>;

export interface TextFieldProps extends NativeInputProps {
  label?: ReactNode;
  value: string;
  onChange: (v: string) => void;
  error?: string | null;
  hint?: ReactNode;
  required?: boolean;
  type?: 'text' | 'email' | 'tel' | 'url' | 'password' | 'search' | 'date' | 'time' | 'month' | 'number';
  labelAction?: ReactNode;
  /** Klick auf das Label trägt einen Wert ein (Regel 66); `labelTitle` = Hinweis dazu */
  onLabelClick?: () => void;
  labelTitle?: string;
  fieldClassName?: string;
  endContent?: ReactNode;
}

/** Text-, E-Mail-, Datums-, Zeit- und Zahlenfeld (native Eingabe für robuste Tastatur-/Mobilbedienung). */
const nowHm = (d = new Date()) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

export function TextField({ label, value, onChange, error, hint, required, type = 'text', labelAction, onLabelClick, labelTitle, className, fieldClassName, endContent, ...rest }: TextFieldProps) {
  // Kennwortfelder: Auge im Feld schaltet die Eingabe sichtbar/verdeckt (20.12.2026, Regel 89)
  const [revealed, setRevealed] = useState(false);
  const isPassword = type === 'password';
  const eye = isPassword ? (
    <IconButton
      icon={revealed ? EyeOff : Eye}
      label={revealed ? 'Kennwort verbergen' : 'Kennwort anzeigen'}
      size="sm"
      onPress={() => setRevealed((x) => !x)}
      isDisabled={rest.disabled}
      tooltip={false}
      data-testid="password-toggle"
    />
  ) : null;
  const end = eye && endContent ? <span className="flex">{eye}{endContent}</span> : eye ?? endContent;
  return (
    <FieldShell
      label={label}
      required={required}
      error={error}
      hint={hint}
      labelAction={labelAction}
      className={className}
      // Uhrzeitfelder: Klick auf das Label trägt die aktuelle Uhrzeit ein (17.12.2026, Regel 66)
      onLabelClick={type === 'time' && !rest.disabled && !rest.readOnly ? () => onChange(nowHm()) : onLabelClick}
      labelTitle={type === 'time' && !rest.disabled && !rest.readOnly ? 'Jetzt eintragen' : labelTitle}
    >
      {({ inputId, describedBy, invalid }) => (
        <div className="relative">
          <input
            id={inputId}
            type={isPassword && revealed ? 'text' : type}
            className={cx('cmx-field', end ? (eye && endContent ? 'pr-20' : 'pr-10') : undefined, fieldClassName)}
            value={value ?? ''}
            onChange={(e) => onChange(e.target.value)}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            aria-required={required || undefined}
            {...rest}
          />
          {end ? <div className="absolute inset-y-0 right-1 flex items-center">{end}</div> : null}
        </div>
      )}
    </FieldShell>
  );
}

export interface NumberFieldProps extends Omit<TextFieldProps, 'value' | 'onChange' | 'type'> {
  value: number | null;
  onChange: (v: number | null) => void;
  step?: number;
}

export function NumberField({ value, onChange, step = 0.01, ...rest }: NumberFieldProps) {
  return (
    <TextField
      {...rest}
      type="text"
      inputMode="decimal"
      step={step}
      value={value == null ? '' : String(value)}
      onChange={(v) => {
        const t = v.replace(/'/g, '').replace(',', '.').trim();
        if (t === '' || t === '-') return onChange(null);
        const n = Number(t);
        if (!Number.isNaN(n)) onChange(n);
      }}
    />
  );
}

export interface PercentFieldProps extends Omit<NumberFieldProps, 'step' | 'endContent'> {
  /** Schrittweite der Auswahlliste (Standard 10 → 0, 10, … 100) */
  steps?: number;
}

/** Prozentfeld: freie Eingabe (0–100) und zusätzlich Auswahl in Zehnerschritten über den Pfeil rechts. */
export function PercentField({ value, onChange, steps = 10, disabled, ...rest }: PercentFieldProps) {
  const clamp = (n: number | null) => (n == null ? null : Math.max(0, Math.min(100, Math.round(n))));
  const options = Array.from({ length: Math.floor(100 / steps) + 1 }, (_, i) => i * steps);
  return (
    <NumberField
      {...rest}
      disabled={disabled}
      step={1}
      value={value}
      onChange={(v) => onChange(clamp(v))}
      endContent={
        <span className="relative inline-flex size-8 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--default)]">
          <ChevronDown size={16} aria-hidden />
          <select
            aria-label="Prozent auswählen"
            className="absolute inset-0 cursor-pointer opacity-0 disabled:cursor-default"
            value=""
            disabled={disabled}
            onChange={(e) => e.target.value !== '' && onChange(clamp(Number(e.target.value)))}
          >
            <option value="" disabled hidden>
              Auswählen
            </option>
            {options.map((n) => (
              <option key={n} value={n}>
                {n} %
              </option>
            ))}
          </select>
        </span>
      }
    />
  );
}

export interface TextAreaProps extends Omit<ComponentProps<'textarea'>, 'onChange' | 'value'> {
  label?: ReactNode;
  value: string;
  onChange: (v: string) => void;
  error?: string | null;
  hint?: ReactNode;
  required?: boolean;
}

export function TextArea({ label, value, onChange, error, hint, required, className, fieldClassName, rows = 3, ...rest }: TextAreaProps & { fieldClassName?: string }) {
  return (
    <FieldShell label={label} required={required} error={error} hint={hint} className={className}>
      {({ inputId, describedBy, invalid }) => (
        <textarea
          id={inputId}
          rows={rows}
          className={cx('cmx-field', fieldClassName)}
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          {...rest}
        />
      )}
    </FieldShell>
  );
}

export interface Option<V extends string = string> {
  value: V;
  label: string;
  description?: string;
  /** Zwischenüberschrift (nur durchsuchbare Auswahl) */
  group?: string;
  /** kleine Marke rechts (nur durchsuchbare Auswahl) */
  badge?: string;
}

export interface SelectFieldProps<V extends string> {
  label?: ReactNode;
  value: V | null;
  onChange: (v: V | null) => void;
  options: Option<V>[];
  placeholder?: string;
  error?: string | null;
  required?: boolean;
  isDisabled?: boolean;
  className?: string;
  allowEmpty?: boolean;
  'aria-label'?: string;
  'data-testid'?: string;
  renderValue?: (o: Option<V>) => ReactNode;
  /** Aktion rechts neben der Beschriftung (z. B. „öffnen“) */
  labelAction?: ReactNode;
  /** immer durchsuchbar – für Stammdaten (Nachschlagetabellen, Kontakte, Projekte, Server …), die wachsen */
  searchable?: boolean;
  /** Neuen Wert direkt in der Nachschlagetabelle anlegen („„X“ hinzufügen“ bei fehlendem Treffer); liefert den neuen Wert */
  onCreate?: (label: string) => Promise<V | null>;
  /** freier Text statt eines Eintrags (macht die Auswahl durchsuchbar) */
  onFreeText?: (text: string) => void;
  /** Zeile am Ende der Liste (macht die Auswahl durchsuchbar) */
  action?: { label: string; onAction: (query: string) => void };
}

/** Ab so vielen Einträgen wird jede Auswahl durchsuchbar (Entscheid 14.12.2026, einheitlich in allen Modulen) */
export const SEARCHABLE_SELECT_MIN = 7;

/**
 * Auswahlliste. Kurze feste Listen (bis 6 Einträge, z. B. Status, Priorität): klassisches Dropdown
 * (HeroUI Select / React Aria ListBox). Längere Listen: durchsuchbare Auswahl wie bei Kategorien –
 * tippen sucht, Pfeiltasten + Enter wählen, × leert.
 */
export function SelectField<V extends string>(props: SelectFieldProps<V>) {
  if (props.searchable || props.onCreate || props.onFreeText || props.action || props.options.length >= SEARCHABLE_SELECT_MIN) {
    const { label, value, onChange, options, placeholder, error, required, isDisabled, className, allowEmpty = true, labelAction, renderValue: _rv, searchable: _s, onCreate, onFreeText, action, ...rest } = props;
    return (
      <SearchSelect
        label={
          label !== undefined && (labelAction || required) ? (
            <span className="flex items-end justify-between gap-2">
              <span>
                {label}
                {required ? <span aria-hidden className="ms-0.5 text-[var(--danger)]">*</span> : null}
              </span>
              {labelAction}
            </span>
          ) : (
            label
          )
        }
        value={value}
        onChange={(v) => (v === null && (required || !allowEmpty) ? undefined : onChange(v))}
        options={options}
        placeholder={placeholder && placeholder !== 'Bitte wählen' ? placeholder : 'Suchen oder wählen …'}
        className={className}
        isDisabled={isDisabled}
        error={error}
        onCreate={onCreate}
        onFreeText={onFreeText}
        action={action}
        isRequired={required || !allowEmpty}
        aria-label={rest['aria-label'] ?? (typeof label === 'string' ? label : undefined)}
        data-testid={rest['data-testid']}
      />
    );
  }
  return <DropdownField {...props} />;
}

function DropdownField<V extends string>({ label, value, onChange, options, placeholder = 'Bitte wählen', error, required, isDisabled, className, allowEmpty = true, renderValue, labelAction, searchable: _s, ...rest }: SelectFieldProps<V>) {
  const items = allowEmpty && !required ? [{ value: '__none__' as V, label: '— keine Auswahl —' }, ...options] : options;
  return (
    <div className={cx('min-w-0', className)}>
      <HSelect
        className="w-full"
        placeholder={placeholder}
        selectedKey={value ?? null}
        onSelectionChange={(k) => onChange(k == null || k === '__none__' ? null : (String(k) as V))}
        isDisabled={isDisabled}
        isRequired={required}
        isInvalid={!!error}
        aria-label={rest['aria-label'] ?? (typeof label === 'string' ? label : undefined)}
        data-testid={rest['data-testid']}
      >
        {label !== undefined ? (
          labelAction ? (
            <div className="flex items-end justify-between gap-2">
              <Label className="cmx-label">{label}</Label>
              {labelAction}
            </div>
          ) : (
            <Label className="cmx-label">{label}</Label>
          )
        ) : null}
        <HSelect.Trigger className="cmx-field flex items-center justify-between gap-2 text-left">
          <HSelect.Value className="flex-1 min-w-0 truncate">
            {({ selectedText, isPlaceholder }) => {
              if (isPlaceholder) return <span className="text-[var(--muted)]">{placeholder}</span>;
              const o = options.find((x) => x.value === value);
              return o && renderValue ? renderValue(o) : <span className="block truncate" title={selectedText ?? undefined}>{selectedText}</span>;
            }}
          </HSelect.Value>
          {value && allowEmpty && !required && !isDisabled ? (
            // × leert die Auswahl (wie bei den durchsuchbaren Feldern, 15.12.2026)
            <span
              role="button"
              tabIndex={-1}
              aria-label="Auswahl leeren"
              title="Auswahl leeren"
              className="shrink-0 text-[var(--muted)] hover:text-[var(--foreground)]"
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onChange(null);
              }}
              data-testid="field-clear"
            >
              <X size={14} aria-hidden />
            </span>
          ) : null}
          <HSelect.Indicator className="shrink-0" />
        </HSelect.Trigger>
        <HSelect.Popover>
          <ListBox>
            {items.map((o) => (
              <ListBox.Item key={o.value} id={o.value} textValue={o.label}>
                {o.label}
                <ListBox.ItemIndicator />
              </ListBox.Item>
            ))}
          </ListBox>
        </HSelect.Popover>
      </HSelect>
      {error ? (
        <p role="alert" className="mt-1 text-xs text-[var(--danger)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export interface CheckboxProps {
  label: ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
  isDisabled?: boolean;
  className?: string;
  isIndeterminate?: boolean;
  hideLabel?: boolean;
  'data-testid'?: string;
}

export function Checkbox({ label, checked, onChange, isDisabled, className, isIndeterminate, hideLabel, ...rest }: CheckboxProps) {
  return (
    <HCheckbox
      isSelected={checked}
      onChange={onChange}
      isDisabled={isDisabled}
      isIndeterminate={isIndeterminate}
      className={cx('inline-flex items-center justify-start gap-2', className)}
      aria-label={hideLabel && typeof label === 'string' ? label : undefined}
      data-testid={rest['data-testid']}
    >
      <HCheckbox.Content>
        <HCheckbox.Control className="rounded-[5px]">
          <HCheckbox.Indicator />
        </HCheckbox.Control>
        {hideLabel ? null : <Label className="text-sm font-normal cursor-pointer">{label}</Label>}
      </HCheckbox.Content>
    </HCheckbox>
  );
}

export interface RadioGroupProps<V extends string> {
  label: ReactNode;
  value: V;
  onChange: (v: V) => void;
  options: Option<V>[];
  orientation?: 'horizontal' | 'vertical';
  className?: string;
  isDisabled?: boolean;
  /** Beschriftung links auf derselben Zeile statt darüber (z. B. Art im Artikel, 15.12.2026) */
  inlineLabel?: boolean;
}

export function RadioGroup<V extends string>({ label, value, onChange, options, orientation = 'horizontal', className, isDisabled, inlineLabel }: RadioGroupProps<V>) {
  return (
    <HRadioGroup value={value} onChange={(v) => onChange(v as V)} orientation={orientation} className={cx(inlineLabel ? 'flex flex-row flex-wrap items-center gap-x-6 gap-y-2' : 'flex flex-col gap-2', className)} isDisabled={isDisabled}>
      <Label className="cmx-label mb-0">{label}</Label>
      <div className={cx('flex gap-x-4 gap-y-2', orientation === 'horizontal' ? 'flex-row flex-wrap' : 'flex-col')}>
        {options.map((o) => (
          <Radio key={o.value} value={o.value} className="inline-flex items-center gap-1.5">
            <Radio.Content>
              <Radio.Control>
                <Radio.Indicator />
              </Radio.Control>
              <Label className="text-sm font-normal cursor-pointer">{o.label}</Label>
            </Radio.Content>
          </Radio>
        ))}
      </div>
    </HRadioGroup>
  );
}

export function SwitchField({ label, checked, onChange, isDisabled }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; isDisabled?: boolean }) {
  return (
    <HSwitch isSelected={checked} onChange={onChange} isDisabled={isDisabled} className="inline-flex items-center gap-2">
      <HSwitch.Content>
        <HSwitch.Control>
          <HSwitch.Thumb />
        </HSwitch.Control>
        <Label className="text-sm font-normal">{label}</Label>
      </HSwitch.Content>
    </HSwitch>
  );
}
