import type { Contact, ContactInput } from '@cmx/contracts';

/** Leerer Kontakt (Editor „neu“, Import). R14: Verantwortlich = anlegender Benutzer. */
export function emptyContact(userId: string, kind: Contact['kind'] = 'person'): ContactInput {
  return {
    kind,
    displayName: '',
    firstName: '',
    lastName: '',
    companyName: '',
    legalFormId: null,
    website: '',
    foundedOn: null,
    customerSince: null,
    customerNumber: '',
    hrId: '',
    status: 'active',
    isMe: false,
    isOwnCompany: false,
    vatNumber: '',
    logoFileId: null,
    photoFileId: null,
    organizationId: null,
    persons: [],
    addresses: [],
    relations: [],
    categoryIds: [],
    levelId: null,
    projectIds: [],
    activities: [],
    notes: [],
    fileIds: [],
    customFields: [],
    responsibleUserId: userId, // R14
  };
}
