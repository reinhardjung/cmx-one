import { createE2EVault, decryptE2EBytes, decryptE2EText, E2E_TOKEN_RE, E2EPassphraseError, encryptE2EBytes, encryptE2EText, rewrapE2EVault, unlockE2EVault } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

describe('Tresor Ende-zu-Ende (Altversion 6.3)', () => {
  it('verpackt den Datenschlüssel mit der Passphrase; falsche Passphrase scheitert; Passphrase ändern behält Inhalte', async () => {
    await expect(createE2EVault('zu kurz')).rejects.toThrow(/mindestens 12/);
    const { setup, key } = await createE2EVault('richtig langes Geheimnis', 1000);
    expect(JSON.stringify(setup)).not.toContain('Geheimnis');
    const title = await encryptE2EText(key, 'Bankzugang Ä', 'title');
    expect(title).toMatch(E2E_TOKEN_RE);
    expect(title).not.toContain('Bank');
    const again = await unlockE2EVault('richtig langes Geheimnis', setup);
    expect(await decryptE2EText(again, title, 'title')).toBe('Bankzugang Ä');
    await expect(unlockE2EVault('falsches Geheimnis!!', setup)).rejects.toBeInstanceOf(E2EPassphraseError);
    // Zweck ist gebunden: Titel lässt sich nicht als Text entschlüsseln
    await expect(decryptE2EText(again, title, 'text')).rejects.toBeTruthy();
    const moved = await rewrapE2EVault(again, 'neue lange Passphrase', 1000);
    const k3 = await unlockE2EVault('neue lange Passphrase', moved);
    expect(await decryptE2EText(k3, title, 'title')).toBe('Bankzugang Ä');
    await expect(unlockE2EVault('richtig langes Geheimnis', moved)).rejects.toBeInstanceOf(E2EPassphraseError);
    const data = new TextEncoder().encode('%PDF geheim');
    const enc = await encryptE2EBytes(k3, data);
    expect(new TextDecoder().decode(enc)).not.toContain('geheim');
    expect(new TextDecoder().decode(await decryptE2EBytes(k3, enc))).toBe('%PDF geheim');
    enc[enc.length - 1] ^= 1;
    await expect(decryptE2EBytes(k3, enc)).rejects.toBeTruthy();
  });
});
