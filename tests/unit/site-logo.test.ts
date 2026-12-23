import { describe, expect, it } from 'vitest';
import { mainDomain } from '../../packages/contracts/src/main-domain';
import { allowedUrl, isPublicAddress } from '../../apps/server/src/site-logo/fetch';
import { findLogos } from '../../apps/server/src/site-logo/find';
import { checkImage, safeSvg } from '../../apps/server/src/site-logo/image';

/** Logo der Hauptdomain (Regel 120, 23.12.2026) */
const PAGE = 'https://example.ch/';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 16"><path d="M0 0h32v16H0z"/></svg>';

describe('Hauptdomain', () => {
  it('aus one.<Domain>, nicht lokal oder bei IP-Adressen', () => {
    expect(mainDomain('one.blumio.ch')).toBe('blumio.ch');
    expect(['localhost', 'blumio.ch', '192.168.1.5', '::1'].map(mainDomain)).toEqual([null, null, null, null]);
  });
});

describe('Logo auf der Startseite finden', () => {
  it('nimmt das Logo im Kopf vor strukturierten Daten, keine Kunden-Logos', () => {
    const r = findLogos(
      `<head><script type="application/ld+json">{"@graph":[{"@type":"Organization","logo":{"@id":"#l"}},{"@id":"#l","url":"/ld.png"}]}</script></head>
       <!-- <header><img src="/alt-logo.png"></header> -->
       <header><a class="home" href="https://www.example.ch/"><img src="data:image/gif;base64,x" data-src='/img/a.png?x=1&amp;y=2' alt="Start > hier"></a><nav><img src="/flagge.png"></nav></header>
       <main><a href="https://kunde.ch"><img class="kundenlogo" src="/kunde.png"></a></main>`,
      PAGE,
    );
    expect(r.logos).toEqual([{ url: 'https://example.ch/img/a.png?x=1&y=2' }, { url: 'https://example.ch/ld.png' }]);
  });
  it('übernimmt ein eingebettetes SVG-Logo', () => {
    expect(findLogos(`<header><a href="/">${SVG}</a><button>${SVG}</button></header>`, PAGE).logos).toEqual([{ svg: SVG }]);
  });
  it('ohne Logo bleibt das Website-Symbol, das grösste zuerst', () => {
    const r = findLogos(`<link rel="icon" sizes="32x32" href="/32.png"><link rel="apple-touch-icon" href="/180.png"><link rel="icon" type="image/svg+xml" href="/favicon.svg"><header><a href="#top">blumio</a></header>`, PAGE);
    expect(r).toEqual({ logos: [], icons: [{ url: 'https://example.ch/favicon.svg' }, { url: 'https://example.ch/180.png' }, { url: 'https://example.ch/32.png' }] });
  });
  it('kaputtes HTML bleibt schnell', () => {
    const t = Date.now();
    findLogos('<a "'.repeat(200_000), PAGE);
    findLogos(`<a${' '.repeat(500_000)}`, PAGE);
    expect(Date.now() - t).toBeLessThan(2000);
  });
});

describe('Bilder prüfen', () => {
  it('SVG nur ohne Skripte und Verweise nach aussen', () => {
    expect(safeSvg(`<?xml version="1.0"?>\n<!-- x -->${SVG}`)).toMatchObject({ width: 32, height: 16 });
    expect(safeSvg('<svg viewBox="0 0 1 1"></svg>')!.text).toContain('xmlns="http://www.w3.org/2000/svg"');
    const bad = [
      '<script>alert(1)</script>', '<s:script xmlns:s="http://www.w3.org/2000/svg"/>', '<path onload="x()"/>', '<foreignObject/>', '<image href="https://x.ch/a.png"/>', '<use xlink:href="//x.ch/a#b"/>',
      '<style>@import "https://x.ch/a.css"</style>', '<path fill="url( https://x.ch/a)"/>', '<a href="java&#115;cript:alert(1)"/>', '<!ENTITY a "b">',
    ];
    for (const b of bad) expect(safeSvg(`<svg viewBox="0 0 1 1">${b}</svg>`), b).toBeNull();
    expect(safeSvg('<svg viewBox="0 0 1 1"><defs><linearGradient id="a"/></defs><path fill="url(#a)"/><use href="#a"/></svg>')).not.toBeNull();
  });
  it('Art am Inhalt, HTML und Winzlinge fallen weg', () => {
    expect(checkImage(Buffer.from('<!doctype html><html></html>'))).toBeNull();
    const gif = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00', 'latin1');
    expect(checkImage(gif)).toBeNull();
  });
});

describe('nur öffentliche Adressen', () => {
  it('interne Netze sind gesperrt', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.5', '192.168.1.1', '169.254.169.254', '100.64.1.1', '0.0.0.0', '::1', '::ffff:10.0.0.1', '::ffff:8.8.8.8', 'fe80::1', 'fd00::1', '2002:7f00:1::', 'x']) expect(isPublicAddress(ip), ip).toBe(false);
    for (const ip of ['185.215.165.204', '2a02:1::1']) expect(isPublicAddress(ip), ip).toBe(true);
  });
  it('nur https mit Namen', () => {
    for (const u of ['http://example.ch/', 'https://example.ch:8443/', 'https://127.0.0.1/', 'https://[::1]/', 'https://app/', 'https://a:b@example.ch/', 'file:///etc/passwd']) expect(() => allowedUrl(u), u).toThrow();
    expect(allowedUrl('https://example.ch/x').href).toBe('https://example.ch/x');
  });
});
