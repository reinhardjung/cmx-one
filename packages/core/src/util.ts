export const cx = (...parts: Array<string | false | null | undefined>): string => parts.filter(Boolean).join(' ');

/** Stabile Client-ID für neue Unterdatensätze (Server vergibt endgültige IDs). */
export const newId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
      });
