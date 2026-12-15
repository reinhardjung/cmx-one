import { describe, expect, it } from 'vitest';
import { installEscClear } from '../../packages/core/src/esc-clear';

describe('Escape leert Felder mit Vorschlagsliste', () => {
  installEscClear();
  const field = (attrs: Record<string, string>, value: string) => {
    const el = document.createElement('input');
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    el.value = value;
    document.body.appendChild(el);
    return el;
  };
  const esc = (el: HTMLElement) => {
    const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    el.dispatchEvent(ev);
    return ev;
  };

  it('leert das Feld und meldet die Änderung', () => {
    const el = field({ list: 'dl-vat' }, '8.1');
    let changed = 0;
    el.addEventListener('input', () => changed++);
    expect(esc(el).defaultPrevented).toBe(true);
    expect(el.value).toBe('');
    expect(changed).toBe(1);
  });

  it('leeres Feld: Escape läuft weiter (z. B. Dialog schliessen)', () => {
    expect(esc(field({ list: 'dl-vat' }, '')).defaultPrevented).toBe(false);
  });

  it('andere Felder bleiben unberührt', () => {
    const el = field({}, 'Text');
    expect(esc(el).defaultPrevented).toBe(false);
    expect(el.value).toBe('Text');
  });
});
