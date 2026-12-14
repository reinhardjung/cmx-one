import { contactListName, contactToVCard, type Contact, type LookupValue } from '@cmx/contracts';
import { downloadText } from '../../app/hooks';

type Api = {
  contacts: { get(id: string): Promise<Contact> };
  files: { content(id: string): Promise<Blob> };
};

/**
 * Einen Kontakt als vCard herunterladen (Altversion „Diesen Kontakt als vCard herunterladen“) – gespeicherter Stand
 * inkl. Kontaktbild und Organisation. Gemeinsam für Kontakteditor und Kontaktliste (Export-Spalte, 14.12.2026).
 */
export async function downloadContactVCard(api: Api, c: Contact, lookups: LookupValue[]): Promise<void> {
  const org = c.kind === 'person' && c.organizationId ? await api.contacts.get(c.organizationId).then(contactListName, () => '') : '';
  let photo: { mime: string; base64: string } | null = null;
  if (c.photoFileId) {
    const blob = await api.files.content(c.photoFileId);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let k = 0; k < bytes.length; k += 0x8000) bin += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
    photo = { mime: blob.type || 'image/jpeg', base64: btoa(bin) };
  }
  const text = contactToVCard(c, { lookupLabel: (id) => lookups.find((l) => l.id === id)?.label ?? '', organizationName: org, photo });
  const name = (contactListName(c) || 'kontakt').replace(/[^\p{L}\p{N} ._-]+/gu, '').trim() || 'kontakt';
  downloadText(`${name}.vcf`, text, 'text/vcard;charset=utf-8');
}
