import { randomUUID as u, generateKeyPairSync } from 'node:crypto';
import type { CmxApi } from '@cmx/contracts';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Listen mit Export und Import (Eigenschaft `backup` der Liste) in der Reihenfolge, in der man sie auf ein anderes CMX One bringt */
export const LISTS = [
  ['contacts', 'contact'], ['bankAccounts', 'bankAccount'], ['articles', 'article'], ['sshKeys', 'sshkey'], ['servers', 'server'], ['instances', 'instance'], ['snippets', 'snippet'],
  ['projects', 'project'], ['tasks', 'task'], ['tickets', 'ticket'], ['receipts', 'receipt'], ['timeEntries', 'timeEntry'], ['agreements', 'agreement'], ['transactions', 'transaction'], ['budgetItems', 'budgetItem'],
  ['knowledge', 'knowledge'], ['inventory', 'inventory'], ['devices', 'device'], ['handovers', 'handover'],
] as const;
export type ListName = (typeof LISTS)[number][0];

const TEXT = 'Zürich «Ä Ö Ü ß é ñ» 😀; "Zitat", Komma, 5% = +41\nZweite Zeile\n\n- Punkt';
const TITLE = 'Müller & Söhne; "Größe" 😀';
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

export const every = async (svc: any): Promise<any[]> => (await svc.list({ page: 1, pageSize: 1000, includeArchived: true })).items;
const input = ({ id: _i, version: _v, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, ...d }: any, ...without: string[]) => Object.fromEntries(Object.entries(d).filter(([k]) => !without.includes(k))) as any;
const sshKey = () => {
  const raw = generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  return `ssh-ed25519 ${Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from('ssh-ed25519'), Buffer.from([0, 0, 0, 32]), raw]).toString('base64')} test`;
};

/** Legt zu jeder Liste einen Datensatz an, in dem möglichst jedes Feld belegt ist, samt Anhang, Bild und Archiviertem. `userId`: zweite Person */
export async function fillLists(realApi: CmxApi, userId: string): Promise<Record<ListName, any>> {
  const api = realApi as any;
  const seed: any = {};
  for (const [r] of LISTS) seed[r] = await every(api[r]);
  const values = (await api.lookups.all()) as any[];
  const own = new Map<string, string>();
  const lk = async (type: string) => {
    if (!own.has(type)) own.set(type, (await api.lookups.create(type, `Prüfwert Ä ${type}`)).id);
    return own.get(type)!;
  };
  const note = async (s = 'contact.noteSubject') => ({ id: u(), subjectId: await lk(s), date: '2026-02-28', time: '23:59', text: TEXT });
  const tag = await lk('file.tag');
  const file = (name: string, body: BlobPart, type: string, links: string[] = []) => api.files.upload(new File([body], name, { type }), { area: 'business', links, tagIds: [tag] });
  const save = async (r: string, data: any) => {
    try {
      return await api[r].save({ data });
    } catch (e: any) {
      throw new Error(`${r}: ${e.message} ${JSON.stringify(e.fieldErrors ?? '')}`);
    }
  };
  const archived = async (r: string, data: any) => void (await api[r].setArchived((await save(r, data)).id, true));
  const customFields: any = {};
  for (const module of ['contacts', 'articles']) {
    customFields[module] = [];
    for (const [type, value] of [['text', TITLE], ['number', '12.35'], ['integer', '7'], ['date', '2026-02-28'], ['checkbox', 'true']]) customFields[module].push({ fieldId: (await api.customFields.save({ module, label: `Feld ${type}`, type, sortOrder: 0 })).id, value });
  }
  const out: any = {};
  const picture = await file('Bild Zoë.png', PNG, 'image/png');
  const paper = await file('Vertrag Müller (1).txt', 'Inhalt äöü €', 'text/plain');

  const channel = (type: string, value: string, label = 'Geschäft') => ({ id: u(), type, value, isDefault: true, label });
  const person = (f: string, l: string) => ({ id: u(), isDefault: true, salutationId: null, firstName: f, lastName: l, jobTitle: 'Größter Chef', department: 'Büro', role: 'Käufer', greeting: 'Grüezi', birthday: '1980-02-29', label: 'Kurz ä', channels: [channel('email', 'zoe@example.invalid'), channel('mobile', '+41 79 123 45 67')] });
  const address = (kind: string) => ({ id: u(), kind, isDelivery: kind === 'business', street: 'Rämistrasse', houseNumber: '12a', addition: 'c/o Größe', poBox: 'Postfach 1', postalCode: '08001', city: 'Zürich', countryCode: 'CH', region: 'ZH', label: 'Büro', latitude: 47.3712345, longitude: 8.5487654 });
  const c0 = { ...input(seed.contacts[0]), isMe: false, isOwnCompany: false, channels: [], persons: [], addresses: [], relations: [], categoryIds: [], projectIds: [], activities: [], notes: [], fileIds: [], customFields: [], photoFileId: null, logoFileId: null, organizationId: null, customerNumber: '' };
  const org = await save('contacts', { ...c0, kind: 'organization', displayName: 'Größe AG', firstName: '', lastName: '', companyName: 'Größe AG', legalFormId: await lk('contact.legalForm'), foundedOn: '1999-12-31', logoFileId: picture.id, channels: [channel('email', 'info@example.invalid', 'Rechnung')], persons: [person('Ömer', 'Weiß')], addresses: [address('business')], responsibleUserId: userId });
  out.contacts = await save('contacts', { ...c0, kind: 'person', displayName: 'Zoë Voll', firstName: 'Zoë', lastName: 'Voll', companyName: '', legalFormId: null, website: 'https://müller.example', foundedOn: null, customerSince: '2024-02-29', customerNumber: '00123', hrId: 'CHE-1', vatNumber: 'CHE-123.456.789 MWST', photoFileId: picture.id, organizationId: org.id, persons: [person('Zoë', 'Voll')], addresses: [address('business'), address('private')], relations: [{ id: u(), relatedContactId: org.id, relationTypeId: await lk('contact.relationType'), note: TITLE }], categoryIds: [await lk('contact.category')], levelId: await lk('contact.level'), activities: [{ id: u(), service: 'Beratung ä', product: TITLE, durationHours: 1.25, info: TEXT, date: '2026-03-29', time: '02:30', billable: true, billed: false, source: 'manual', articleId: null }], notes: [await note()], fileIds: [paper.id], customFields: customFields.contacts, responsibleUserId: userId });
  await file('Verknüpft 😀.txt', 'nur verknüpft', 'text/plain', [`contact:${out.contacts.id}`]);
  await archived('contacts', { ...c0, kind: 'person', displayName: 'Alt Archiv', firstName: 'Alt', lastName: 'Archiv', companyName: '', persons: [person('Alt', 'Archiv')] });

  out.bankAccounts = await save('bankAccounts', { ...input(seed.bankAccounts[0]), label: 'Voll ä', isDefault: false, iban: 'CH9300762011623852957', holder: TITLE });

  const unitId = await lk('article.unit');
  const variant = (name: string, o: any = {}) => ({ ...seed.articles[0].variants[0], id: u(), name, number: '', quantity: 3.5, size: 'Größe L', color: 'Grün', unitId, purchasePrice: 10.05, effort: 1.15, salesPrice: 1234.55, costPrice: 11.2, status: 'limited', receiptDescription: TEXT, isDefault: false, parts: [], partsPrice: 'fixed', ...o });
  const a0 = { ...input(seed.articles[0], 'numberLocked'), number: '', imageFileId: null, fileIds: [], publicFileIds: [], customFields: [] };
  out.articles = await save('articles', { ...a0, title: `Voll ${TITLE}`, description: TEXT, kind: 'product', structure: 'variants', vatPercent: 2.6, shippingCost: 7.05, brandId: await lk('article.brand'), shippingMethodId: await lk('article.shipping'), categoryIds: [await lk('article.category')], typeIds: [await lk('article.type')], imageFileId: picture.id, fileIds: [paper.id], publicFileIds: [paper.id], pageEnabled: true, links: [{ id: u(), title: TITLE, url: 'https://example.invalid/ä', public: true }], suppliers: [{ id: u(), supplierContactId: org.id, supplierArticleNumber: '007', supplierPrice: 9.95, source: 'Web', leadTimeDays: 3, stock: 12, note: TITLE }], notes: [await note()], customFields: customFields.articles, variants: [variant('Rot', { isDefault: true }), variant('Blau ü')], responsibleUserId: userId });
  const bundle = await save('articles', { ...a0, title: 'AAA Bündel', kind: 'product', structure: 'parts', variants: [variant('', { isDefault: true, partsPrice: 'calculated', parts: [{ id: u(), articleId: out.articles.id, variantId: out.articles.variants[1].id, quantity: 2.5 }] })] });

  out.sshKeys = await save('sshKeys', { name: 'Schlüssel Ä', fileName: 'ä.pub', publicKey: sshKey(), contactId: out.contacts.id, responsibleUserId: userId });
  await archived('sshKeys', { name: 'Alter Schlüssel', fileName: 'x.pub', publicKey: sshKey() });
  out.servers = await save('servers', { ...input(seed.servers[0], 'own'), name: 'voll-ä', hostname: 'voll.example.invalid', ipAddress: '192.0.2.77', contactId: out.contacts.id, sshKeyIds: [out.sshKeys.id], sshPort: 2222, sshUser: 'root', provider: 'Prüfanbieter ä', tags: ['Größe', 'b; c'], external: true, notes: [await note()], responsibleUserId: userId });
  out.instances = await save('instances', { ...input(seed.instances[0], 'hosted'), name: 'Voll ü', serverId: out.servers.id, domain: 'voll.example.invalid', application: 'Andere Ä', appVersion: '1.10', contactId: out.contacts.id, notes: [await note()], installPath: '/srv/ä', url: 'https://voll.example.invalid', tags: ['Größe'], responsibleUserId: userId });
  out.snippets = await save('snippets', { name: `Voll ${TITLE}`, scope: 'server', content: '#!/bin/sh\n\techo "ä;ö"  \n\n', contactId: out.contacts.id, responsibleUserId: userId });

  out.projects = await save('projects', { ...input(seed.projects[0], 'myAccess', 'fixedBilled'), name: `Voll ${TITLE}`, description: TEXT, contactId: out.contacts.id, billingMode: 'fixed', fixedPrice: 12345.65, notes: [await note()], fileIds: [paper.id], participantIds: [userId], responsibleUserId: userId, estimateMinutes: 95, progress: 35 });
  const t0 = { ...input(seed.tasks[0], 'myAccess'), notes: [], projectId: out.projects.id, parentTaskId: null, dependsOnIds: [] };
  const parent = await save('tasks', { ...t0, title: 'ZZZ Übergeordnet', isMilestone: true });
  out.tasks = await save('tasks', { ...t0, title: `Aufgabe voll ${TITLE}`, description: TEXT, parentTaskId: parent.id, dependsOnIds: [parent.id], notes: [await note()], participantIds: [userId], responsibleUserId: userId, estimateMinutes: 45, progress: 50 });
  const k0 = { ...input(seed.tickets[0], 'myAccess', 'sla', 'closedAt', 'number'), notes: [], fileIds: [] };
  out.tickets = await save('tickets', { ...k0, subject: `Ticket voll ${TITLE}`, description: TEXT, contactId: out.contacts.id, projectId: out.projects.id, groupId: values.find((l) => l.type === 'ticket.group').id, serverId: out.servers.id, notes: [await note()], fileIds: [paper.id], responsibleUserId: userId, dueDate: '2026-12-31', priority: 'urgent' });
  await save('tickets', { ...k0, subject: 'Geschlossen', projectId: null, contactId: out.contacts.id, serverId: null, status: 'closed' });

  const position = (kind: string, o: any = {}) => ({ id: u(), kind, title: TITLE, articleId: null, variantId: null, serverId: null, quantity: 1.5, unitPrice: 99.95, discountPercent: null, vatPercent: 8.1, note: TEXT, ...o });
  const none = { quantity: null, unitPrice: null, vatPercent: null };
  const r0 = { ...input(seed.receipts.find((r: any) => r.type === 'invoice'), 'assignedPayments', 'sentFileIds', 'filedIn', 'intake', 'number'), projectId: null, contactId: out.contacts.id, billingAddressId: null, bankAccountId: out.bankAccounts.id, notes: [], fileIds: [], partialPayments: [] };
  out.receipts = await save('receipts', { ...r0, type: 'invoice', status: 'draft', subject: `Beleg voll ${TITLE}`, introText: TEXT, projectId: out.projects.id, billingAddressId: out.contacts.addresses[0].id, receiptDate: '2026-01-31', dueDate: '2026-02-28', validUntil: '2026-03-31', currency: 'CHF', vatIncluded: true, paymentReason: 'Grund ä', paymentTerms: '10 Tage', notes: [await note()], fileIds: [paper.id], responsibleUserId: userId, partialPayments: [{ id: u(), date: '2026-02-01', amount: 50.05, note: TITLE }], recurringTemplate: false, positions: [position('section', none), position('article', { articleId: out.articles.id, variantId: out.articles.variants[1].id, discountPercent: 12.5, unitId }), position('article', { articleId: bundle.id, variantId: bundle.variants[0].id, discountAmount: 5.55, showParts: true }), position('server', { serverId: out.servers.id }), position('text', none)] });

  const e0 = { userId, date: '2026-02-28', minutes: 95, description: TEXT, billable: true, rate: 145.5, taskId: null, ticketId: null, projectId: null };
  out.timeEntries = await save('timeEntries', { ...e0, taskId: out.tasks.id });
  await save('timeEntries', { ...e0, ticketId: out.tickets.id, billable: false, rate: null });

  out.agreements = await save('agreements', { ...input(seed.agreements[0] ?? {}, 'number', 'state', 'periodAmount'), title: `Vertrag ${TITLE}`, contactId: out.contacts.id, positions: [{ id: u(), title: TITLE, articleId: out.articles.id, quantity: 2.5, monthlyPrice: 33.35, vatPercent: 8.1 }], interval: 'year', freeMonths: 1, discountPercent: 0, startDate: '2026-01-01', noticeMonths: 3, cancelledOn: null, endDate: null, nextInvoiceDate: '2027-01-01', autoInvoice: true, autoSend: true, paymentDays: 20, notes: [await note()], responsibleUserId: userId });

  const z0 = { bankAccountId: out.bankAccounts.id, currency: 'CHF', receiptId: null, allocations: [], externalRef: '', camtImportId: null, reversalOfId: null, valueDate: null, purpose: '', contactId: null, responsibleUserId: null };
  out.transactions = await save('transactions', { ...z0, bookingDate: '2026-02-28', valueDate: '2026-03-01', amount: 20.05, counterparty: TITLE, counterpartyIban: 'CH9300762011623852957', reference: '210000000003139471430009017', allocations: [{ id: u(), receiptId: out.receipts.id, amount: 10.05 }], purpose: TEXT, contactId: out.contacts.id, responsibleUserId: userId });

  out.budgetItems = await save('budgetItems', { title: `Budget ${TITLE}`, kind: 'expense', category: 'Miete', interval: 'quarter', amount: 1234.55, startDate: '2026-02-28', endDate: '2027-12-31', source: 'contacts', contactIds: [out.contacts.id], bankVatPercent: 8.1, notes: [await note()], responsibleUserId: userId });
  out.knowledge = await save('knowledge', { title: `Wissen ${TITLE}`, body: '<p>Größe <strong>fett</strong> &amp; «ä»</p><ul><li>Punkt</li></ul>', categoryId: await lk('ticket.knowledgeCategory'), keywords: 'ä, "b", c;d', public: true, fileIds: [paper.id], notes: [await note()] });

  const g0 = { ...input(seed.inventory[0], 'inventoryNumber', 'pageKey'), notes: [], fileIds: [], tags: [], deviceId: null, contactId: null, assignedToUserId: null, supplierContactId: null, articleId: null, serverId: null };
  out.inventory = await save('inventory', { ...g0, name: `Gerät voll ${TITLE}`, categoryId: await lk('inventory.category'), manufacturerId: await lk('inventory.manufacturer'), conditionId: await lk('inventory.condition'), osId: await lk('inventory.os'), locationId: await lk('inventory.location'), description: TEXT, serialNumber: '000123', purchaseDate: '2026-02-28', purchasePrice: 1999.95, supplierContactId: org.id, assignedToUserId: userId, partStatus: 'lent', tags: ['Größe'], notes: [await note()], fileIds: [paper.id], articleId: out.articles.id, responsibleUserId: userId, sizeGb: 512.5, diskCount: 2 });
  const spare: any[] = [];
  for (let i = 0; i < 3; i++) spare.push(await save('inventory', { ...g0, name: `Ersatz ${i}`, serialNumber: `P${i}`, partStatus: 'stock' }));
  out.devices = await save('devices', { name: `Set voll ${TITLE}`, description: TEXT, componentIds: [spare[0].id, spare[1].id], notes: [await note()] });
  // ausgegeben und wieder zurück: ein späterer Import der Übergaben darf den heutigen Stand des Geräts nicht ändern
  for (const kind of ['issue', 'return']) out.handovers = await save('handovers', { kind, deviceId: null, itemIds: [spare[2].id], contactId: org.id, userId: null, plannedDate: '2026-05-01', actualDate: kind === 'issue' ? '2026-05-02' : '2026-05-09', performedByUserId: userId, accessories: TITLE, note: TEXT, notes: [await note()] });
  return out;
}
