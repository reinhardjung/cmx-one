import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Lokaler SMSly-Ersatz für Tests (nur /balance, /senders, /sms/send wie die veröffentlichte API). Kein Versand, kein Netz.
 * Empfänger mit Endung …0402 → 402, …0422 → 422 (zurückgehalten), …0999 → Verbindungsabbruch.
 */
export interface FakeSmsly {
  url: string;
  key: string;
  senders: string[];
  sent: { to: string; sender: string; message: string }[];
  close(): Promise<void>;
}

const read = (req: IncomingMessage) =>
  new Promise<string>((res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => res(Buffer.concat(chunks).toString('utf8')));
  });

export async function startFakeSmsly(key = 'test-smsly-key-0123456789'): Promise<FakeSmsly> {
  const fake: FakeSmsly = { url: '', key, senders: ['CMXOne'], sent: [], close: async () => undefined };
  const srv = createServer(async (req, res) => {
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.headers.authorization !== `Bearer ${fake.key}`) return json(401, { error: 'unauthorized' });
    if (req.method === 'GET' && req.url === '/api/v1/balance') return json(200, { credits: 42 });
    if (req.method === 'GET' && req.url === '/api/v1/senders') return json(200, { senders: fake.senders.map((s) => ({ sender_name: s })), allow_free_sender: false });
    if (req.method === 'POST' && req.url === '/api/v1/sms/send') {
      const b = JSON.parse(await read(req)) as { to: string; sender: string; message: string };
      if (b.to.endsWith('0999')) return req.socket.destroy();
      if (b.to.endsWith('0402')) return json(402, { error: 'insufficient credits' });
      if (b.to.endsWith('0422')) return json(422, { error: 'held for review' });
      fake.sent.push(b);
      return json(200, { success: true, message_id: 1000 + fake.sent.length, status: 'pending' });
    }
    json(404, {});
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  fake.url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/v1`;
  fake.close = () => new Promise((r) => srv.close(() => r()));
  return fake;
}
