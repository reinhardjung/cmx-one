import { FRIGATE_CAMERA_RE, FRIGATE_EVENT_RE, frigateCameraLabel, frigateCameraPath, frigateEventPath, frigateLabelGroup, frigateLink } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

/** Phase 6 (G04): reine Regeln der Frigate-Anbindung. */
describe('Frigate', () => {
  it('Objektklassen in Gruppen, Kameranamen, Kennungen und Verweise', () => {
    expect(['person', 'car', 'Truck', 'dog', 'package', 'license_plate'].map(frigateLabelGroup)).toEqual(['Person', 'Fahrzeug', 'Fahrzeug', 'Tier', 'Sonstiges', 'Fahrzeug']);
    expect(frigateCameraLabel('garage_hinten')).toBe('Garage hinten');
    expect(frigateCameraLabel('front-door')).toBe('Front door');
    for (const ok of ['eingang', 'Garage_2', 'cam-1']) expect(FRIGATE_CAMERA_RE.test(ok)).toBe(true);
    for (const bad of ['../x', 'a/b', 'a b', '', 'x'.repeat(65), 'a%2F']) expect(FRIGATE_CAMERA_RE.test(bad)).toBe(false);
    expect(FRIGATE_EVENT_RE.test('1733480000.123456-ab12cd')).toBe(true);
    expect(FRIGATE_EVENT_RE.test('1/../x')).toBe(false);
    expect(frigateLink('https://nvr.example.ch/', frigateCameraPath('eingang'))).toBe('https://nvr.example.ch/#eingang');
    expect(frigateLink('https://nvr.example.ch', frigateEventPath('1.5-ab'))).toBe('https://nvr.example.ch/explore?event_id=1.5-ab');
    expect(frigateLink('', frigateCameraPath('eingang'))).toBe('');
  });
});
