import { inboxIssues, REPLY_MARKER, senderAllowed, TICKET_NUMBER_RE, type TicketInboxInput } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';
import { decodeWords, headerParams, htmlToText, parseAddresses, parseMail, stripQuoted } from '../../apps/server/src/mail/mime';

const crlf = (s: string) => Buffer.from(s.replace(/\r?\n/g, '\r\n'), 'utf8');

describe('MIME-Parser (Ticket-E-Mail-Eingang)', () => {
  it('kodierte Kopfzeilen (RFC 2047) inkl. Latin-1 und zusammenhängender Wörter', () => {
    expect(decodeWords('=?UTF-8?B?WsO8cmljaA==?= =?UTF-8?Q?_B=C3=BCro?=')).toBe('Zürich Büro');
    expect(decodeWords('=?ISO-8859-1?Q?M=FCller?= AG')).toBe('Müller AG');
  });
  it('Dateinamen nach RFC 2231 mit Fortsetzungen', () => {
    const p = headerParams(`attachment; filename*0*=UTF-8''Rechnung%20M%C3; filename*1*=%BCller%20Z%C3%BCrich; filename*2=".pdf"`);
    expect(p.params.filename).toBe('Rechnung Müller Zürich.pdf');
    expect(headerParams('text/plain; charset="iso-8859-1"; format=flowed')).toEqual({ value: 'text/plain', params: { charset: 'iso-8859-1', format: 'flowed' } });
  });
  it('Adresslisten mit Kommas in Namen und ohne spitze Klammern', () => {
    expect(parseAddresses('"Muster, Hans" <Hans@Example.ch>, info@firma.ch, Team: a@b.ch, c@d.ch;')).toEqual([
      { address: 'hans@example.ch', name: 'Muster, Hans' },
      { address: 'info@firma.ch', name: '' },
      { address: 'a@b.ch', name: '' },
      { address: 'c@d.ch', name: '' },
    ]);
  });
  it('Quoted-Printable mit weichen Umbrüchen, Latin-1-Text, Kopfzeilen für Zuordnung und Schleifenschutz', () => {
    const m = parseMail(
      Buffer.concat([
        crlf('From: Kunde <k@example.ch>\nTo: support@example.ch\nCc: "X" <Andere@Example.ch>\nSubject: Test\nMessage-ID: <abc@x>\nIn-Reply-To: <r1@y>\nReferences: <r0@y>\n <r1@y>\nAuto-Submitted: auto-replied\nPrecedence: bulk\nReturn-Path: <>\nContent-Type: text/plain; charset=iso-8859-1\nContent-Transfer-Encoding: quoted-printable\n\n'),
        Buffer.from('Gr=FCezi mitein=\r\nander\r\n', 'latin1'),
      ]),
    );
    expect(m).toMatchObject({ messageId: 'abc@x', inReplyTo: ['r1@y'], references: ['r0@y', 'r1@y'], autoSubmitted: 'auto-replied', precedence: 'bulk', returnPath: '<>', text: 'Grüezi miteinander' });
    expect(m.from).toEqual([{ address: 'k@example.ch', name: 'Kunde' }]);
    expect(m.recipients).toEqual(['support@example.ch', 'andere@example.ch']);
  });
  it('nur HTML: wird zu reinem Text (Skripte, Stile und Tags entfernt, Entities dekodiert)', () => {
    const m = parseMail(crlf('From: a@b.ch\nContent-Type: text/html; charset=utf-8\n\n<html><head><style>p{}</style></head><body><p>Gr&uuml;ezi&nbsp;Team</p><script>alert(1)</script><ul><li>Eins</li><li>Zwei &#x2713;</li></ul></body></html>'));
    expect(m.text).toBe('Grüezi Team\n• Eins\n• Zwei ✓');
    expect(htmlToText('<a href="javascript:x">Link</a><img src=x onerror=alert(1)>')).toBe('Link');
  });
  it('Anhänge: Base64, eingebettete Nachricht, inline-Text bleibt Text; Tiefe begrenzt', () => {
    const raw = crlf(
      [
        'From: a@b.ch',
        'Content-Type: multipart/mixed; boundary=b1',
        '',
        '--b1',
        'Content-Type: text/plain',
        '',
        'Hallo',
        '--b1',
        'Content-Type: image/png',
        'Content-Transfer-Encoding: base64',
        '',
        Buffer.from([137, 80, 78, 71]).toString('base64'),
        '--b1',
        'Content-Type: message/rfc822',
        '',
        'Subject: alt',
        '',
        'weitergeleitet',
        '--b1--',
      ].join('\n'),
    );
    const m = parseMail(raw);
    expect(m.text).toBe('Hallo');
    expect(m.attachments.map((a) => [a.name, a.mime, a.content.length])).toEqual([
      ['Anhang-1', 'image/png', 4],
      ['Nachricht.eml', 'message/rfc822', expect.any(Number)],
    ]);
    let deep = 'Content-Type: text/plain\n\ninnen';
    for (let i = 0; i < 12; i++) deep = `Content-Type: multipart/mixed; boundary=d${i}\n\n--d${i}\n${deep}\n--d${i}--`;
    expect(parseMail(crlf(`From: a@b.ch\n${deep}`)).problems.length).toBeGreaterThan(0);
  });
  it('Kundenantwort: Zitat, Markierung und Mail-Kopf werden entfernt', () => {
    expect(stripQuoted(`Danke!\n\nAm 1. Dez. 2026 um 10:00 schrieb CMX Support <support@x.ch>:\n> ${REPLY_MARKER}\n> Text`, REPLY_MARKER)).toBe('Danke!');
    expect(stripQuoted(`Erledigt.\n\nVon: Support\nGesendet: Montag\nBetreff: x\n\n${REPLY_MARKER}`, REPLY_MARKER)).toBe('Erledigt.');
    expect(stripQuoted(`Oben\n${REPLY_MARKER}\nunten`, REPLY_MARKER)).toBe('Oben');
    expect(stripQuoted('> nur Zitat\n> mehr', REPLY_MARKER)).toBe('> nur Zitat\n> mehr');
    expect(stripQuoted('Antwort\n> zitiert\nweiter', REPLY_MARKER)).toBe('Antwort\n> zitiert\nweiter');
  });
});

describe('E-Mail-Eingang: Regeln', () => {
  const base: TicketInboxInput = { label: 'Support', address: 'support@example.ch', enabled: true, imapHost: 'imap.example.ch', imapPort: 993, imapTls: 'imaps', imapFolder: 'INBOX', smtpHost: 'smtp.example.ch', smtpPort: 587, smtpTls: 'starttls', username: 'support', fromName: 'Support', senderPolicy: 'any', allowedSenders: [], responsibleUserId: 'u1', responsibleGroupIds: [], autoAck: false, expectedVersion: 0 };
  it('gültiger Eingang', () => expect(inboxIssues(base)).toEqual([]));
  it('Pflichtangaben, Ports, Ordner, Absenderregel und Zuständigkeit', () => {
    const f = (p: Partial<TicketInboxInput>) => inboxIssues({ ...base, ...p }).map((e) => e.field);
    expect(f({ address: 'kein', imapHost: 'a b', imapPort: 0, imapFolder: 'IN"BOX' })).toEqual(['address', 'imapHost', 'imapPort', 'imapFolder']);
    expect(f({ senderPolicy: 'allowlist' })).toEqual(['allowedSenders']);
    expect(f({ senderPolicy: 'allowlist', allowedSenders: ['@kunde.ch', 'x@y.ch'] })).toEqual([]);
    expect(f({ allowedSenders: ['kunde.ch'] })).toEqual(['allowedSenders']);
    expect(f({ responsibleUserId: null })).toEqual(['responsibleUserId']);
    expect(f({ responsibleUserId: null, responsibleGroupIds: ['g'] })).toEqual([]);
    expect(f({ fromName: 'a\r\nBcc: x' })).toEqual(['fromName']);
  });
  it('Absenderliste (Adresse oder @domain) und Ticketnummer im Betreff', () => {
    expect(senderAllowed('Max@Kunde.ch', ['@kunde.ch'])).toBe(true);
    expect(senderAllowed('max@evil-kunde.ch.org', ['@kunde.ch'])).toBe(false);
    expect(senderAllowed('a@b.ch', ['A@B.ch'])).toBe(true);
    expect(TICKET_NUMBER_RE.exec('AW: Re: [T-000123] Drucker')?.[1]).toBe('T-000123');
    expect(TICKET_NUMBER_RE.exec('T-000123 ohne Klammern')).toBeNull();
  });
});
