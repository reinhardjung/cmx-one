import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Diktat für Eingabefelder (14.12.2026): Spracherkennung des Browsers (Web Speech API), Sprache de-CH.
 * Hört weiter zu, bis 2,5 s Stille sind oder der Knopf gedrückt wird. Liefert Zwischentext laufend und den fertigen Text am Ende. Wo der Browser keine Spracherkennung hat,
 * ist `supported` false und das Mikrofon wird nicht angezeigt.
 */
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};

const Ctor = (): (new () => Recognition) | null => {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

/** So lange Stille, bis das Diktat endet (Denkpausen beim Sprechen sind oft 1–2 s) */
const SILENCE_MS = 2500;

const ERROR_TEXT: Record<string, string> = {
  'not-allowed': 'Der Zugriff aufs Mikrofon wurde nicht erlaubt.',
  'service-not-allowed': 'Der Zugriff aufs Mikrofon wurde nicht erlaubt.',
  'no-speech': 'Ich habe nichts gehört. Bitte noch einmal sprechen.',
  'audio-capture': 'Es wurde kein Mikrofon gefunden.',
  network: 'Die Spracherkennung ist gerade nicht erreichbar.',
};

export function useDictation(opts: { onText: (text: string) => void; onDone: (text: string) => void; onError?: (msg: string) => void }) {
  const [listening, setListening] = useState(false);
  const rec = useRef<Recognition | null>(null);
  const finalText = useRef('');
  const cb = useRef(opts);
  cb.current = opts;
  const supported = !!Ctor();

  const stop = useCallback(() => rec.current?.stop(), []);

  const start = useCallback(() => {
    const C = Ctor();
    if (!C || rec.current) return;
    const r = new C();
    r.lang = 'de-CH';
    // weiter zuhören, auch bei kurzen Denkpausen; Ende nach SILENCE_MS Stille oder per Knopf
    r.continuous = true;
    r.interimResults = true;
    finalText.current = '';
    let silence: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(silence);
      silence = setTimeout(() => r.stop(), SILENCE_MS);
    };
    arm();
    r.onresult = (e) => {
      arm();
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]!;
        if (res.isFinal) finalText.current += res[0]!.transcript;
        else interim += res[0]!.transcript;
      }
      cb.current.onText((finalText.current + interim).trim());
    };
    r.onerror = (e) => {
      if (e.error !== 'aborted') cb.current.onError?.(ERROR_TEXT[e.error] ?? 'Die Spracherkennung ist fehlgeschlagen.');
    };
    r.onend = () => {
      clearTimeout(silence);
      rec.current = null;
      setListening(false);
      const t = finalText.current.trim();
      if (t) cb.current.onDone(t);
    };
    rec.current = r;
    setListening(true);
    try {
      r.start();
    } catch {
      rec.current = null;
      setListening(false);
    }
  }, []);

  useEffect(() => () => rec.current?.abort(), []);

  return { supported, listening, start, stop };
}
