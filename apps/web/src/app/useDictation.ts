import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Diktat für Eingabefelder (14.12.2026): Spracherkennung des Browsers (Web Speech API), Sprache de-CH.
 * Hört weiter zu, bis der Knopf erneut gedrückt wird. Liefert Zwischentext laufend und den fertigen Text am Ende. Wo der Browser keine Spracherkennung hat,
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

/** Sicherheitsnetz: nach so langer Zeit ohne erkannte Sprache endet das Diktat von selbst */
const IDLE_MS = 3 * 60_000;
/** Fehler, bei denen ein Neustart nichts bringt */
const FATAL = new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported']);

const ERROR_TEXT: Record<string, string> = {
  'not-allowed': 'Der Zugriff aufs Mikrofon wurde nicht erlaubt. Bitte im Browser (Schloss-Symbol in der Adresszeile) erlauben.',
  'service-not-allowed': 'Die Spracherkennung ist in diesem Browser gesperrt. Bitte Chrome, Edge oder Safari verwenden.',
  'audio-capture': 'Es wurde kein Mikrofon gefunden.',
  network: 'Die Spracherkennung des Browsers ist nicht erreichbar (z. B. in Brave oder Arc gesperrt). Bitte Chrome, Edge oder Safari verwenden.',
  'language-not-supported': 'Deutsch wird von der Spracherkennung dieses Browsers nicht unterstützt.',
};

/**
 * Diktat (überarbeitet 15.12.2026): Klick aufs Mikrofon startet, erneuter Klick beendet. Pausen beenden das Diktat
 * nicht mehr – beendet der Browser die Erkennung von sich aus (Stille, Zeitlimit), startet sie sofort neu. Der Text
 * wird an den bestehenden Feldinhalt angehängt (`start(base)`), danach kann man ihn normal weiterbearbeiten.
 */
export function useDictation(opts: { onText: (text: string) => void; onDone?: (text: string) => void; onError?: (msg: string) => void }) {
  const [listening, setListening] = useState(false);
  const rec = useRef<Recognition | null>(null);
  const want = useRef(false);
  const base = useRef('');
  const finalText = useRef('');
  const idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cb = useRef(opts);
  cb.current = opts;
  const supported = !!Ctor();

  const full = () => [base.current, finalText.current.trim()].filter(Boolean).join(base.current && !/\s$/.test(base.current) ? ' ' : '');

  const finish = useCallback(() => {
    want.current = false;
    clearTimeout(idle.current);
    rec.current?.stop();
  }, []);

  const armIdle = useCallback(() => {
    clearTimeout(idle.current);
    idle.current = setTimeout(finish, IDLE_MS);
  }, [finish]);

  const run = useCallback(() => {
    const C = Ctor();
    if (!C) return;
    const r = new C();
    r.lang = 'de-CH';
    r.continuous = true;
    r.interimResults = true;
    r.onresult = (e) => {
      armIdle();
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]!;
        if (res.isFinal) finalText.current += (finalText.current && !/\s$/.test(finalText.current) ? ' ' : '') + res[0]!.transcript.trim();
        else interim += res[0]!.transcript;
      }
      const t = full();
      cb.current.onText(interim.trim() ? `${t}${t ? ' ' : ''}${interim.trim()}` : t);
    };
    r.onerror = (e) => {
      if (e.error === 'aborted' || e.error === 'no-speech') return;
      if (FATAL.has(e.error) || e.error === 'network') want.current = false;
      cb.current.onError?.(ERROR_TEXT[e.error] ?? 'Die Spracherkennung ist fehlgeschlagen.');
    };
    r.onend = () => {
      rec.current = null;
      // Browser hat von sich aus aufgehört (Pause, Zeitlimit) → weiter zuhören, bis der Knopf gedrückt wird
      if (want.current) {
        setTimeout(() => want.current && run(), 150);
        return;
      }
      clearTimeout(idle.current);
      setListening(false);
      cb.current.onText(full());
      cb.current.onDone?.(full());
    };
    rec.current = r;
    try {
      r.start();
    } catch {
      rec.current = null;
      want.current = false;
      setListening(false);
    }
  }, [armIdle]);

  const start = useCallback(
    (prefix = '') => {
      if (!Ctor() || want.current) return;
      base.current = prefix.replace(/\s+$/, '');
      finalText.current = '';
      want.current = true;
      setListening(true);
      armIdle();
      run();
    },
    [run, armIdle],
  );

  useEffect(
    () => () => {
      want.current = false;
      clearTimeout(idle.current);
      rec.current?.abort();
    },
    [],
  );

  return { supported, listening, start, stop: finish, toggle: (prefix = '') => (want.current ? finish() : start(prefix)) };
}
