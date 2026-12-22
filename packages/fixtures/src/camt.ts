/** Synthetische CAMT.053-Datei (ISO 20022, Version 2019) für Tests. Keine echten Konten oder Personen. */
export interface CamtFixtureEntry {
  amount: number;
  credit: boolean;
  date: string;
  ref: string;
  party: string;
  iban?: string;
  acctSvcrRef: string;
  structured?: boolean;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function camt053(iban: string, entries: CamtFixtureEntry[]): string {
  const ntry = entries
    .map(
      (e) => `
      <Ntry>
        <Amt Ccy="CHF">${e.amount.toFixed(2)}</Amt>
        <CdtDbtInd>${e.credit ? 'CRDT' : 'DBIT'}</CdtDbtInd>
        <Sts><Cd>BOOK</Cd></Sts>
        <BookgDt><Dt>${e.date}</Dt></BookgDt>
        <ValDt><Dt>${e.date}</Dt></ValDt>
        <AcctSvcrRef>${esc(e.acctSvcrRef)}</AcctSvcrRef>
        <NtryDtls><TxDtls>
          <Refs><AcctSvcrRef>${esc(e.acctSvcrRef)}</AcctSvcrRef><EndToEndId>NOTPROVIDED</EndToEndId></Refs>
          <Amt Ccy="CHF">${e.amount.toFixed(2)}</Amt>
          <CdtDbtInd>${e.credit ? 'CRDT' : 'DBIT'}</CdtDbtInd>
          <RltdPties>${e.credit ? `<Dbtr><Pty><Nm>${esc(e.party)}</Nm></Pty></Dbtr>` : `<Cdtr><Pty><Nm>${esc(e.party)}</Nm></Pty></Cdtr>`}${e.iban ? `<${e.credit ? 'Dbtr' : 'Cdtr'}Acct><Id><IBAN>${e.iban}</IBAN></Id></${e.credit ? 'Dbtr' : 'Cdtr'}Acct>` : ''}</RltdPties>
          <RmtInf>${e.structured ? `<Strd><CdtrRefInf><Tp><CdOrPrtry><Prtry>QRR</Prtry></CdOrPrtry></Tp><Ref>${esc(e.ref)}</Ref></CdtrRefInf></Strd>` : `<Ustrd>${esc(e.ref)}</Ustrd>`}</RmtInf>
        </TxDtls></NtryDtls>
      </Ntry>`,
    )
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08">
  <BkToCstmrStmt>
    <GrpHdr><MsgId>TEST-${entries.length}</MsgId><CreDtTm>2026-11-27T08:00:00</CreDtTm></GrpHdr>
    <Stmt>
      <Id>STMT-1</Id>
      <Acct><Id><IBAN>${iban}</IBAN></Id></Acct>${ntry}
    </Stmt>
  </BkToCstmrStmt>
</Document>`;
}
