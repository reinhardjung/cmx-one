import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Lokaler Ollama-Ersatz für Tests (nur /api/tags und /api/chat wie die echte Schnittstelle). Kein Modell, kein Netz.
 * `answer` bestimmt die Modellantwort; `requests` hält die Chat-Anfragen fest.
 */
export interface FakeOllama {
  url: string;
  model: string;
  digest: string;
  answer: (body: Record<string, unknown>) => string;
  /** KI-Assistent: Werkzeugaufrufe je Anfrage (leer = nur Text aus `answer`) */
  toolCalls: (body: Record<string, unknown>) => { name: string; arguments: Record<string, unknown> }[];
  /** Status für /api/chat (z. B. 500) */
  chatStatus: number;
  delayMs: number;
  requests: Record<string, unknown>[];
  tags: { name: string; model: string; digest: string }[];
  close(): Promise<void>;
}

const read = (req: IncomingMessage) =>
  new Promise<string>((res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => res(Buffer.concat(chunks).toString('utf8')));
  });

export async function startFakeOllama(model = 'qwen2.5:1.5b', digest = 'a'.repeat(64)): Promise<FakeOllama> {
  const fake: FakeOllama = {
    url: '',
    model,
    digest,
    chatStatus: 200,
    delayMs: 0,
    requests: [],
    tags: [{ name: model, model, digest }],
    toolCalls: () => [],
    answer: () => JSON.stringify({ summary: 'Zusammenfassung', category: 'request', priority: 'normal', possible_cause: 'Ursache', recommendation: 'Empfehlung', source_ids: ['s1'] }),
    close: async () => undefined,
  };
  const srv: Server = createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'GET' && req.url === '/api/tags') return send(200, { models: fake.tags.map((t) => ({ ...t, size: 1 })) });
    if (req.method === 'POST' && req.url === '/api/chat') {
      const body = JSON.parse(await read(req)) as Record<string, unknown>;
      fake.requests.push(body);
      if (fake.delayMs) await new Promise((r) => setTimeout(r, fake.delayMs));
      if (fake.chatStatus !== 200) return send(fake.chatStatus, { error: 'kaputt' });
      return send(200, { model: body.model, created_at: new Date().toISOString(), message: { role: 'assistant', content: fake.answer(body), ...(body.tools ? { tool_calls: fake.toolCalls(body).map((f) => ({ function: f })) } : {}) }, done: true });
    }
    send(404, { error: 'not found' });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  fake.url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  fake.close = () => new Promise<void>((r) => srv.close(() => r()));
  return fake;
}
