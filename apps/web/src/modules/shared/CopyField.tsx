/**
 * Graues Feld mit Schlüssel oder Befehl; das Kopieren-Symbol liegt rechts im Feld (Reiny 22.12.2026).
 * Mit Maus nur beim Darüberfahren sichtbar, bei Tastaturfokus und auf Touch-Geräten immer.
 */
import { Copy, cx, IconButton } from '@cmx/core';

export function CopyField({ value, label, className, testId }: { value: string; label: string; className?: string; testId?: string }) {
  return (
    // rechts bleibt Platz für das Symbol, damit es den Text nie überdeckt
    <div className={cx('group relative flex items-center rounded-lg bg-[var(--default)] pr-11 pointer-coarse:min-h-11 pointer-coarse:pr-12', className ?? 'p-2')}>
      <code className="block min-w-0 flex-1 break-all text-xs" data-testid={testId}>
        {value}
      </code>
      <span className="absolute right-1.5 top-1/2 flex -translate-y-1/2 transition-opacity [@media(hover:hover)]:[.group:not(:hover)_&:not(:has(:focus-visible))]:opacity-0">
        <IconButton icon={Copy} size="sm" label={label} className="size-7 min-w-0 pointer-coarse:size-9" onPress={() => void navigator.clipboard?.writeText(value)} />
      </span>
    </div>
  );
}
