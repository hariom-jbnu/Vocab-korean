import { describe, expect, it } from 'vitest';
import { renderPage } from './page';

const template = '<!doctype html><html><head><title>Vocab</title></head><body><div id="root"></div></body></html>';
const config = (html: string) => JSON.parse(/<script id="vp-config" type="application\/json">(.*?)<\/script>/.exec(html)![1]);

describe('the page', () => {
  it('carries the settings, with the creator subdomain worked out from the host', () => {
    expect(config(renderPage(template, { host: 'localhost:8787', path: '/', baseDomain: 'localhost', google: 'mock' }))).toEqual({ baseDomain: 'localhost', google: 'mock', tenant: null });
    expect(config(renderPage(template, { host: 'ravi.vocab.example', path: '/', baseDomain: 'vocab.example', google: 'google' }))).toMatchObject({ tenant: 'ravi' });
  });

  it('preloads the deck on deck links only', () => {
    const preload = (path: string) =>
      /<link rel="preload" as="fetch" crossorigin="anonymous" href="([^"]+)">/.exec(renderPage(template, { host: 'localhost', path, baseDomain: 'localhost', google: 'mock' }))?.[1];
    expect(preload('/p/KR24')).toBe('/api/decks/code/KR24');
    expect(preload('/p/kr24/vocab')).toBe('/api/decks/code/kr24');
    expect(preload('/p/KR2')).toBeUndefined();
    expect(preload('/p/KR24x')).toBeUndefined();
    expect(preload('/studio')).toBeUndefined();
  });

  it('cannot be broken out of by a hostile Host header', () => {
    const html = renderPage(template, { host: '</script><script>alert(1)</script>.localhost', path: '/', baseDomain: 'localhost', google: 'mock' });
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html).toContain('</head><body>');
  });
});
