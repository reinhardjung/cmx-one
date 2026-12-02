import { DEFAULT_ADDRESS_BOOK_ID, emptyContactInput, type Contact, type ContactInput } from '@cmx/contracts';

/** Leerer Kontakt (Editor „neu“, Import). R14: Verantwortlich = anlegender Benutzer. */
export function emptyContact(userId: string, kind: Contact['kind'] = 'person', addressBookId: string = DEFAULT_ADDRESS_BOOK_ID): ContactInput {
  return emptyContactInput(userId, kind, addressBookId);
}
