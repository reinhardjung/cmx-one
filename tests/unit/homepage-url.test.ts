import { describe, expect, it } from 'vitest';
import { homepageUrl } from '../../apps/web/src/app/nav';

describe('homepageUrl – Logo auf der Anmeldeseite', () => {
  it('führt von one.<Basisdomain> zur Startseite der Basisdomain', () => {
    expect(homepageUrl('one.cloudmeister.one')).toBe('https://cloudmeister.one/');
  });

  it('funktioniert mit mehrteiligen Basisdomains', () => {
    expect(homepageUrl('one.example.co.uk')).toBe('https://example.co.uk/');
  });

  it('liefert lokal ohne Domain keine Adresse', () => {
    expect(homepageUrl('localhost')).toBeNull();
  });
});
