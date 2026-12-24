/**
 * Werkzeugschleife mit der Claude-API (nur Websites). Verlauf wird nur angehängt, nie geändert; Antworten samt
 * Denkblöcken gehen unverändert zurück. stop_reason entscheidet: Werkzeuge laufen nur bei „tool_use“.
 * Vor jedem Aufruf werden dessen Höchstkosten reserviert (Lauf- und Monatsgrenze), danach der echte Verbrauch gebucht.
 */
import Anthropic from '@anthropic-ai/sdk';
import type { BetaContentBlock, BetaContentBlockParam, BetaMessage, BetaMessageParam, BetaTool, BetaToolResultBlockParam } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { CLAUDE_MODELS } from '@cmx/contracts';
import { isRecord } from '../engine/values';
import type { ClaudeClient } from './claude-client';
import { SiteRuleError, type Workspace } from './site-rules';

export const MAX_ROUNDS = 60;
const START_TOKENS = 32_000;
const RETRY_TOKENS = 64_000;
const MIN_TOKENS = 6_000;
const IMAGE_TOKENS = 5_000;

/* ------------------------------------------------------------------ Preise (USD je 1 Mio. Tokens = Millionstel USD je Token) */
interface Rate {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}
/** Modelle, auf die Anthropic bei einer Ablehnung ausweichen kann; Unbekanntes zählt zum höchsten Satz */
const OTHER: Record<string, Rate> = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-opus-5': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4-8': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
};
const HIGHEST: Rate = { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 };
/** höchster Satz der üblichen Ausweichmodelle, für die Reservierung */
const FALLBACK: Rate = OTHER['claude-opus-4-8']!;
export const rateOf = (model: string): Rate => CLAUDE_MODELS.find((m) => m.id === model) ?? OTHER[model] ?? HIGHEST;

export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costMicro: number;
}
/** Verbrauch einer Antwort: jeder Versuch (auch ein abgelehnter vor dem Ausweichen) zum Satz seines Modells */
export function usageOf(m: BetaMessage): Usage {
  const parts = (m.usage.iterations ?? []).map((i) => ({ ...i, model: 'model' in i && i.model ? (i.model as string) : m.model }));
  const rows = parts.length ? parts : [{ ...m.usage, model: m.model as string }];
  const u: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costMicro: 0 };
  for (const r of rows) {
    const rate = rateOf(r.model);
    const [i, o, cr, cw] = [r.input_tokens ?? 0, r.output_tokens ?? 0, r.cache_read_input_tokens ?? 0, r.cache_creation_input_tokens ?? 0];
    u.input += i;
    u.output += o;
    u.cacheRead += cr;
    u.cacheWrite += cw;
    u.costMicro += i * rate.input + o * rate.output + cr * rate.cacheRead + cw * rate.cacheWrite;
  }
  u.costMicro = Math.ceil(u.costMicro);
  return u;
}

/* ------------------------------------------------------------------ Werkzeuge */
const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[]): BetaTool => ({
  name,
  description,
  strict: true,
  eager_input_streaming: true,
  input_schema: { type: 'object', properties, required, additionalProperties: false },
});
const PATH = { type: 'string', description: 'Pfad ab der Wurzel des Projekts, z. B. src/pages/index.astro' };
export const TOOLS: BetaTool[] = [
  tool('list_files', 'Alle Dateien des Projekts mit Grösse; «nur lesbar» heisst gesperrt.', {}, []),
  tool('read_file', 'Inhalt einer Textdatei lesen.', { path: PATH }, ['path']),
  tool('write_file', 'Datei anlegen oder vollständig ersetzen.', { path: PATH, content: { type: 'string', description: 'vollständiger neuer Inhalt' } }, ['path', 'content']),
  tool('delete_file', 'Datei löschen.', { path: PATH }, ['path']),
  tool(
    'finish',
    'Arbeit abschliessen. CMX prüft das Ergebnis und meldet Fehler zurück.',
    { summary: { type: 'string', description: 'Was entstanden ist, zwei bis vier Sätze für den Auftraggeber, ohne Fachbegriffe' }, placeholders: { type: 'array', items: { type: 'string' }, description: 'alle offenen Platzhalter, z. B. Telefonnummer' } },
    ['summary', 'placeholders'],
  ),
];
const FIELDS: Record<string, string[]> = { list_files: [], read_file: ['path'], write_file: ['content', 'path'], delete_file: ['path'], finish: ['placeholders', 'summary'] };

/** Eingabe selbst gegen das Schema prüfen (gestreamte Eingaben können unvollständig ankommen) */
function validInput(name: string, input: unknown): input is Record<string, unknown> {
  const f = FIELDS[name];
  if (!f || !isRecord(input) || Object.keys(input).sort().join() !== f.join()) return false;
  return f.every((k) => (k === 'placeholders' ? Array.isArray(input[k]) && (input[k] as unknown[]).every((x) => typeof x === 'string') : typeof input[k] === 'string'));
}

/* ------------------------------------------------------------------ Schleife */
/** verständlicher Abbruch des Laufs */
export class GenerationError extends Error {}

export interface LoopHost {
  client: ClaudeClient;
  model: string;
  system: string;
  signal: AbortSignal;
  /** Höchstkosten eines Aufrufs reservieren: noch verfügbarer Betrag in Lauf- und Monatsgrenze, 0 = nichts mehr frei */
  available(): Promise<number>;
  reserve(micro: number): Promise<boolean>;
  /** Reservierung auflösen und Verbrauch buchen; null = Antwort verloren, die Reservierung gilt als verbraucht */
  book(u: Usage | null, servedModel: string | null): Promise<void>;
  progress(msg: string): Promise<void>;
}
export interface FinishResult {
  summary: string;
  placeholders: string[];
}

const LIMIT_TEXT = 'Die Kostengrenze reicht nicht für den nächsten Schritt (Einstellungen → KI-Zugang).';

/** Eigene Antwort für den Verlauf: nach einem Ausweichen entfallen Denk- und Werkzeugblöcke vor dem letzten „fallback“ */
export function echo(content: BetaContentBlock[]): BetaContentBlockParam[] {
  const last = content.map((b) => b.type).lastIndexOf('fallback');
  return content.filter((b, n) => n >= last || !['thinking', 'redacted_thinking', 'tool_use'].includes(b.type)) as BetaContentBlockParam[];
}

export class ClaudeConversation {
  private readonly messages: BetaMessageParam[] = [];
  private rounds = 0;
  /** Tokens des bisherigen Verlaufs laut letzter Antwort und seither angehängte Zeichen */
  private known = 0;
  private added: number;
  /** Ergebnisse des Schritts mit dem gültigen finish; gehen erst mit feedback() zurück */
  private openFinish: BetaContentBlockParam[] | null = null;
  constructor(
    private readonly host: LoopHost,
    private readonly ws: Workspace,
    first: BetaContentBlockParam[],
  ) {
    this.added = Math.ceil((host.system.length + JSON.stringify(TOOLS).length) / 2);
    this.push(first);
  }
  get roundCount() {
    return this.rounds;
  }

  private push(content: BetaContentBlockParam[]) {
    for (const b of content) this.added += b.type === 'image' ? IMAGE_TOKENS : Math.ceil(JSON.stringify(b).length / 2);
    this.messages.push({ role: 'user', content });
  }

  /** Nach einem fehlgeschlagenen Build: Rückmeldung als Daten anhängen, danach wieder run() */
  feedback(text: string) {
    if (!this.openFinish) throw new Error('feedback ohne finish');
    this.push([...this.openFinish, { type: 'text', text }]);
    this.openFinish = null;
  }

  private async call(maxTokens: number): Promise<{ msg: BetaMessage; max: number }> {
    const rate = rateOf(this.host.model);
    // schlimmster Fall: nichts mehr im Cache und nach einer Ablehnung ein zweiter Versuch mit dem Ausweichmodell
    const input = Math.ceil((this.known + this.added) * (rate.cacheWrite + FALLBACK.cacheWrite));
    const perToken = rate.output + FALLBACK.output;
    const free = await this.host.available();
    const max = Math.min(maxTokens, Math.floor((free - input) / perToken));
    if (max < MIN_TOKENS || !(await this.host.reserve(input + max * perToken))) throw new GenerationError(LIMIT_TEXT);
    let received = false;
    try {
      const msg = await this.host.client.message(
        {
          model: this.host.model,
          max_tokens: max,
          system: [{ type: 'text', text: this.host.system, cache_control: { type: 'ephemeral' } }],
          cache_control: { type: 'ephemeral' },
          tools: TOOLS,
          tool_choice: { type: 'auto' },
          output_config: { effort: 'medium' },
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          messages: [...this.messages],
        },
        this.host.signal,
        () => (received = true),
      );
      const u = usageOf(msg);
      await this.host.book(u, msg.model);
      if (msg.stop_reason === 'tool_use' || msg.stop_reason === 'end_turn') {
        this.known = u.input + u.cacheRead + u.cacheWrite + u.output;
        this.added = 0;
      }
      return { msg, max };
    } catch (e) {
      // vor dem ersten Ereignis gescheitert = nichts verrechnet; sonst gilt vorsichtshalber die Reservierung
      await this.host.book(received ? null : { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costMicro: 0 }, null);
      throw e;
    }
  }

  /** bis zum gültigen finish */
  async run(): Promise<FinishResult> {
    let maxTokens = START_TOKENS;
    let retries = 0;
    let nudges = 0;
    for (;;) {
      this.host.signal.throwIfAborted();
      if (this.rounds >= MAX_ROUNDS) throw new GenerationError(`Claude ist nach ${MAX_ROUNDS} Runden nicht fertig geworden.`);
      this.rounds++;
      await this.host.progress(`Runde ${this.rounds}, ${this.ws.changed.size} Dateien geschrieben`);
      let r: Awaited<ReturnType<typeof this.call>>;
      try {
        r = await this.call(maxTokens);
      } catch (e) {
        // beschädigter Datenstrom: das SDK meldet einen Fehler, der kein API-Fehler ist
        if (e instanceof Anthropic.AnthropicError && !(e instanceof Anthropic.APIError) && ++retries <= 2) continue;
        throw e;
      }
      const { msg } = r;
      if (msg.stop_reason === 'refusal') throw new GenerationError('Claude hat die Aufgabe abgelehnt. Bitte die Beschreibung anpassen.');
      if (msg.stop_reason === 'schema_enforcement_failed') {
        if (++retries <= 2) continue;
        throw new GenerationError('Claude hat mehrmals eine unbrauchbare Antwort geliefert. Bitte erneut versuchen.');
      }
      if (msg.stop_reason === 'max_tokens') {
        if (r.max < maxTokens) throw new GenerationError(LIMIT_TEXT);
        if (maxTokens < RETRY_TOKENS) {
          maxTokens = RETRY_TOKENS;
          continue;
        }
        throw new GenerationError('Die Antwort von Claude war zu lang. Bitte eine kleinere Website beschreiben oder in mehreren Versionen vorgehen.');
      }
      if (msg.stop_reason === 'model_context_window_exceeded') throw new GenerationError('Die Website ist zu gross geworden, um sie in einem Lauf zu bearbeiten.');
      if (msg.stop_reason !== 'tool_use' && msg.stop_reason !== 'end_turn') throw new GenerationError('Claude hat unerwartet aufgehört. Bitte erneut versuchen.');
      const own = echo(msg.content);
      if (own.length) this.messages.push({ role: 'assistant', content: own });
      if (msg.stop_reason === 'end_turn') {
        if (++nudges > 3) throw new GenerationError('Claude hat die Arbeit nicht abgeschlossen. Bitte erneut versuchen.');
        this.push([{ type: 'text', text: 'Mach mit den Werkzeugen weiter und schliesse mit finish ab, sobald die Website vollständig ist.' }]);
        continue;
      }
      const done = await this.tools(msg.content);
      if (done) return done;
    }
  }

  private async tools(content: BetaContentBlock[]): Promise<FinishResult | null> {
    const from = content.map((b) => b.type).lastIndexOf('fallback');
    const uses = content.filter((b, n) => n > from && b.type === 'tool_use');
    const results: BetaContentBlockParam[] = [];
    const add = (id: string, text: string, bad = false) => results.push({ type: 'tool_result', tool_use_id: id, content: text, ...(bad ? { is_error: true } : {}) } satisfies BetaToolResultBlockParam);
    let finish: { id: string; input: Record<string, unknown> } | null = null;
    let failed = false;
    for (const u of uses) {
      if (u.type !== 'tool_use') continue;
      if (!validInput(u.name, u.input)) {
        add(u.id, 'Ungültige Eingabe: genau die Felder des Werkzeugs als Text angeben.', true);
        failed = true;
        continue;
      }
      if (u.name === 'finish') {
        if (finish) add(u.id, 'finish nur einmal aufrufen.', true);
        else finish = { id: u.id, input: u.input };
        continue;
      }
      try {
        if (u.name === 'list_files') add(u.id, this.ws.list());
        else if (u.name === 'read_file') add(u.id, this.ws.read(u.input.path));
        else if (u.name === 'write_file') add(u.id, this.ws.write(u.input.path, u.input.content));
        else add(u.id, this.ws.remove(u.input.path));
      } catch (e) {
        if (!(e instanceof SiteRuleError)) throw e;
        add(u.id, e.message, true);
        failed = true;
      }
    }
    if (finish) {
      const issues = this.ws.issues();
      if (failed) issues.unshift('Mindestens ein Werkzeug dieses Schritts ist gescheitert.');
      if (!issues.length) {
        add(finish.id, 'Prüfung bestanden.');
        this.openFinish = results;
        return { summary: (finish.input.summary as string).slice(0, 4000), placeholders: (finish.input.placeholders as string[]).map((x) => x.slice(0, 200)).slice(0, 100) };
      }
      add(finish.id, `Noch nicht fertig:\n- ${issues.join('\n- ')}`, true);
    }
    const low = (await this.host.available()) < 1_000_000;
    if (low) results.push({ type: 'text', text: 'Hinweis von CMX: Das Kostenlimit ist bald erreicht. Schliesse die Website jetzt zügig ab.' });
    this.push(results);
    return null;
  }
}
