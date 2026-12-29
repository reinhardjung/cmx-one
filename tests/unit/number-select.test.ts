import { describe, expect, it } from 'vitest';
import { installNumberSelect } from '../../packages/core/src/number-select';

/** Regel 172: Klick oder Tab in ein Zahlenfeld markiert den ganzen Wert, ein zweiter Klick setzt den Cursor. */
describe('Zahlenfelder', () => {
  installNumberSelect();
  const field = (attrs: Record<string, string>) => {
    const el = document.createElement('input');
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    el.value = '1234';
    document.body.appendChild(el);
    return el;
  };
  const click = (el: HTMLInputElement, caret: number) => {
    el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    el.focus();
    el.setSelectionRange(caret, caret);
    const up = new MouseEvent('mouseup', { bubbles: true, cancelable: true });
    el.dispatchEvent(up);
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    return up;
  };
  const range = (el: HTMLInputElement) => [el.selectionStart, el.selectionEnd];

  it('erster Klick markiert alles, der zweite setzt den Cursor', () => {
    const el = field({ inputmode: 'decimal' });
    expect(click(el, 2).defaultPrevented).toBe(true);
    expect(range(el)).toEqual([0, 4]);
    expect(click(el, 2).defaultPrevented).toBe(false);
    expect(range(el)).toEqual([2, 2]);
  });

  it('Tab markiert alles', () => {
    const el = field({ inputmode: 'decimal' });
    el.setSelectionRange(4, 4);
    el.focus();
    expect(range(el)).toEqual([0, 4]);
  });

  it('Text, Datum und Codes bleiben wie gewohnt', () => {
    for (const attrs of [{ type: 'text' }, { type: 'tel' }, { inputmode: 'numeric' }] as Record<string, string>[]) {
      const el = field(attrs);
      click(el, 2);
      expect(range(el)).toEqual([2, 2]);
    }
  });
});
