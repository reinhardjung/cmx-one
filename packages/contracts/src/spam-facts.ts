/**
 * MailScan: Was sich ohne KI sicher feststellen lässt, vor allem ob der Absender zu der Firma gehört, als die er auftritt.
 * Ein 7B-Modell kennt die echten Domains nicht zuverlässig; darum vergleicht CMX und sagt es der KI. Die Hinweise allein
 * sortieren nie etwas aus.
 */
const SECOND_LEVEL = /^(ac|co|com|edu|gov|net|or|org)$/;
/** „login.kunde.co.uk“ → „kunde.co.uk“; genügt, um Absender und Links zu vergleichen */
export function baseDomain(host: string): string {
  const l = host.toLowerCase().replace(/\.$/, '').split('.');
  return l.slice(l.length > 2 && l[l.length - 1]!.length === 2 && SECOND_LEVEL.test(l[l.length - 2]!) ? -3 : -2).join('.');
}

/** Oft nachgeahmte Firmen: Name, Muster im Absender, echte Domains */
const BRANDS: readonly [name: string, pattern: RegExp, domains: string][] = [
  ['Die Post', /\b(die|swiss|schweizerische)[ -]?post\b|\bpost-?ch\b/, 'post.ch swisspost.ch swisspost.com'],
  ['PostFinance', /post-?finance/, 'postfinance.ch'],
  ['UBS', /\bubs\b/, 'ubs.com ubs.ch'],
  ['Raiffeisen', /raiffeisen/, 'raiffeisen.ch raiffeisen.at'],
  ['Credit Suisse', /credit-?suisse/, 'credit-suisse.com'],
  ['Kantonalbank', /kantonalbank/, 'zkb.ch tkb.ch sgkb.ch bekb.ch lukb.ch akb.ch gkb.ch szkb.ch shkb.ch blkb.ch bkb.ch nkb.ch okb.ch ukb.ch zugerkb.ch glkb.ch appkb.ch'],
  ['TWINT', /\btwint\b/, 'twint.ch'],
  ['Viseca', /\bviseca\b/, 'viseca.ch'],
  ['Swisscard', /swisscard/, 'swisscard.ch'],
  ['Mastercard', /mastercard/, 'mastercard.com mastercard.ch'],
  ['Visa', /\bvisa\b/, 'visa.com visa.ch visaeurope.ch'],
  ['PayPal', /pay-?pal/, 'paypal.com paypal.ch paypal.de'],
  ['Swisscom', /swisscom/, 'swisscom.com swisscom.ch'],
  ['Sunrise', /\bsunrise\b/, 'sunrise.ch sunrise.net'],
  ['Serafe', /\bserafe\b/, 'serafe.ch'],
  ['SBB', /\bsbb\b/, 'sbb.ch'],
  ['Steuerverwaltung', /steuerverwaltung|\bestv\b/, 'admin.ch ag.ch ai.ch ar.ch be.ch bl.ch bs.ch fr.ch ge.ch gl.ch gr.ch ju.ch lu.ch ne.ch nw.ch ow.ch sg.ch sh.ch so.ch sz.ch tg.ch ti.ch ur.ch vd.ch vs.ch zg.ch zh.ch'],
  ['DHL', /\bdhl\b/, 'dhl.com dhl.de dhl.ch dpdhl.com'],
  ['DPD', /\bdpd\b/, 'dpd.com dpd.ch dpd.de'],
  ['UPS', /\bups\b/, 'ups.com'],
  ['FedEx', /\bfedex\b/, 'fedex.com'],
  ['Microsoft', /microsoft|office ?365|\boutlook\b|onedrive|sharepoint/, 'microsoft.com microsoftonline.com office.com office365.com sharepoint.com sharepointonline.com live.com'],
  ['Google', /\bgoogle\b|\bgmail\b/, 'google.com google.ch youtube.com'],
  ['Apple', /\bapple(-?id)?\b|\bicloud\b/, 'apple.com icloud.com'],
  ['Amazon', /\bamazon\b/, 'amazon.com amazon.de amazon.ch amazon.fr amazon.it amazonaws.com'],
  ['Netflix', /netflix/, 'netflix.com'],
  ['Facebook', /facebook|\bmeta business\b|instagram/, 'facebook.com facebookmail.com instagram.com meta.com metamail.com'],
  ['LinkedIn', /linkedin/, 'linkedin.com'],
  ['WhatsApp', /whatsapp/, 'whatsapp.com'],
  ['DocuSign', /docusign/, 'docusign.com docusign.net'],
  ['Adobe', /\badobe\b/, 'adobe.com adobesign.com'],
  ['Dropbox', /dropbox/, 'dropbox.com dropboxmail.com'],
  ['WeTransfer', /wetransfer/, 'wetransfer.com'],
  ['cPanel', /\bcpanel\b/, 'cpanel.net'],
  ['Hostpoint', /hostpoint/, 'hostpoint.ch'],
  ['Hosttech', /hosttech/, 'hosttech.ch hosttech.eu'],
  ['Infomaniak', /infomaniak/, 'infomaniak.com infomaniak.ch'],
  ['ICANN', /\bicann\b/, 'icann.org'],
];

export interface SpamFactsInput {
  fromAddress: string;
  fromName: string;
  subject: string;
  linkHosts: string[];
  auth: string;
  /** geprüftes Postfach */
  mailbox: string;
}
/** Adressen, die jede Person haben kann: Der Anbieter hinter dem @ sagt nichts über den Absender */
const FREEMAIL = /^(gmail|googlemail|gmx|web|outlook|hotmail|live|msn|icloud|me|yahoo|aol|protonmail|proton|pm|bluewin|hispeed)\.(com|ch|net|de|me|at|fr|it)$/;
const FORWARDED = /^\s*(wg|fw|fwd|tr|i)\s*:/i;
const at = (address: string) => address.slice(address.lastIndexOf('@') + 1).toLowerCase();

/** Feststellungen als kurze Sätze für die KI; `warn` = der Absender tritt als jemand auf, der er nicht ist */
export function spamFacts(m: SpamFactsInput): { lines: string[]; warn: boolean } {
  const domain = baseDomain(at(m.fromAddress));
  const warnings: string[] = [];
  const good: string[] = [];
  const fake = /\bdmarc=fail\b/.test(m.auth);
  const genuine = /\bdmarc=pass\b/.test(m.auth);
  if (fake) warnings.push(`Achtung: Die Absender-Adresse ist gefälscht. Die Mail kommt nicht von ${domain}.`);
  // Betreff nicht: „Rechnung Swisscom falsch“ schreibt auch ein Kunde
  const freemail = FREEMAIL.test(domain);
  const claim = `${m.fromName} ${freemail ? m.fromAddress.split('@')[0] : m.fromAddress}`.toLowerCase().replace(/[_.]/g, ' ');
  for (const [name, pattern, domains] of BRANDS) {
    if (!pattern.test(claim)) continue;
    const list = domains.split(' ');
    if (freemail || !list.includes(domain)) warnings.push(`Achtung: Der Absender nennt sich „${name}“, aber ${domain} gehört nicht zu ${name}.`);
    else if (genuine) good.push(`Die Mail kommt wirklich von ${name}.`);
  }
  const own = baseDomain(at(m.mailbox));
  const ownName = own.split('.')[0]!;
  if (own && !FREEMAIL.test(own) && domain !== own && ownName.length > 3 && m.fromName.toLowerCase().includes(ownName)) warnings.push(`Achtung: Der Absender tritt als ${own} auf, also als die Firma des Empfängers, schreibt aber von ${domain}.`);
  const mailbox = m.mailbox.toLowerCase();
  if (mailbox.includes('@') && domain !== own && !good.length && `${m.fromName} ${m.subject}`.toLowerCase().includes(mailbox)) warnings.push(`Achtung: Name oder Betreff enthält die Adresse des Empfängers, die Mail kommt aber von ${domain}. So sehen automatisch erzeugte Betrugsmails aus.`);
  // nur am Wortende: „LinkedIn“ ist kein Trick
  if (/[a-zäöü]I(?![A-Za-zÄÖÜäöü])/.test(`${m.fromName} ${m.subject}`)) warnings.push('Achtung: Im Absender oder Betreff sind Buchstaben vertauscht (grosses I statt l), ein Trick gegen Filter.');
  const links = [...new Set(m.linkHosts.map(baseDomain))];
  if (genuine && !good.length && !warnings.length) good.push(`Die Absender-Adresse ist echt, die Mail kommt von ${domain}.`);
  if (links.length) good.push(links.every((h) => h === domain) ? 'Die Links führen zur Domain des Absenders.' : `Links führen zu ${links.slice(0, 6).join(', ')}.`);
  if (FORWARDED.test(m.subject) && !warnings.length) good.push(`Weitergeleitet: Der Absender (${domain}) zeigt eine Mail, die er selbst bekommen hat. Oft fragt ein Kunde, ob sie echt ist.`);
  if (own && domain !== own) good.push(`Das Postfach des Empfängers gehört zu ${own}. Die Mail kommt nicht von dort.`);
  return { lines: [...warnings, ...good], warn: warnings.length > 0 };
}

/** Ohne Link und Anhang bleiben nur Zahlungsaufträge und Gutscheinkarten */
const PAYMENT = /https?:|www\.|\biban\b|überweis|gutschein|geschenkkarte|gift ?card|wire transfer/i;
/** Erpressung und Vorschussbetrug kommen ohne Link aus; eine geprüfte Firmenadresse, die davon schreibt, ist aber eher ein Betroffener */
const SCAM = /bitcoin|\bbtc\b|kontodaten|bankdaten|bank details|erbschaft|ohne erben|inheritance|million/i;
/**
 * Phishing braucht einen falschen Absender, etwas zum Anklicken oder einen Zahlungsauftrag. Fehlt das alles, schildert
 * meist ein Kunde einen Betrug; und wer eine Mail weiterleitet, fragt, ob sie echt ist.
 */
export function spamNoBait(m: SpamFactsInput & { text: string; attachments: string[] }): boolean {
  if (spamFacts(m).warn) return false;
  if (FORWARDED.test(m.subject)) return true;
  const company = /\bdmarc=pass\b/.test(m.auth) && !FREEMAIL.test(baseDomain(at(m.fromAddress)));
  return !m.linkHosts.length && !m.attachments.length && !PAYMENT.test(m.text) && (company || !SCAM.test(m.text));
}
