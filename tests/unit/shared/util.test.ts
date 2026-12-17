import { describe, expect, it } from 'vitest';
import {
  countEditedFields,
  formatEnvironment,
  isIssueKey,
  isoWithOffset,
  matchPattern,
  parseBrowserAndOs,
  stripQueryValues,
  truncate,
} from '@/shared/util';

describe('matchPattern (FR-29 URL matching)', () => {
  it.each([
    ['https://*.example.co.jp/*', 'https://sit.example.co.jp/cart?x=1', true],
    ['https://*.example.co.jp/*', 'https://example.co.jp/', true],
    ['https://*.example.co.jp/*', 'https://evil-example.co.jp/', false],
    ['https://*.example.co.jp/*', 'http://sit.example.co.jp/', false],
    ['*://shop.test/*', 'http://shop.test/a', true],
    ['https://shop.test/products/*', 'https://shop.test/products/1', true],
    ['https://shop.test/products/*', 'https://shop.test/cart', false],
    ['<all_urls>', 'https://a.b/', true],
    ['not a pattern', 'https://a.b/', false],
  ])('%s vs %s → %s', (p, u, exp) => expect(matchPattern(p, u)).toBe(exp));
});

describe('stripQueryValues (PII)', () => {
  it('keeps names, drops values and hash', () => {
    expect(stripQueryValues('https://a.test/p?email=x@y.com&id=5#frag')).toBe('https://a.test/p?email=&id=');
  });
  it('leaves URLs without query alone', () =>
    expect(stripQueryValues('https://a.test/p')).toBe('https://a.test/p'));
  it('handles junk', () => expect(stripQueryValues('nope?a=1')).toBe('nope'));
});

describe('misc', () => {
  it('isIssueKey', () => {
    expect(isIssueKey('NEJP-12')).toBe(true);
    expect(isIssueKey('nejp-12')).toBe(true);
    expect(isIssueKey('mini cart')).toBe(false);
  });
  it('parseBrowserAndOs', () => {
    expect(
      parseBrowserAndOs(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
      ),
    ).toEqual({ browser: 'Chrome 130.0.0.0', os: 'Windows 10/11' });
    expect(
      parseBrowserAndOs(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/129.0 Safari/537.36 Edg/129.0.1',
      ).browser,
    ).toBe('Edge 129.0.1');
  });
  it('isoWithOffset includes timezone', () =>
    expect(isoWithOffset(new Date())).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}[+-]\d\d:\d\d$/));
  it('truncate', () => expect(truncate('abcdef', 4)).toBe('abc…'));
  it('countEditedFields', () => {
    expect(countEditedFields({ a: 1, b: [1] }, { a: 1, b: [1] })).toBe(0);
    expect(countEditedFields({ a: 1, b: [1] }, { a: 2, b: [1, 2] })).toBe(2);
    expect(countEditedFields(undefined, { a: 1 })).toBe(1);
  });
  it('formatEnvironment has all FR-3 fields', () => {
    const t = formatEnvironment({
      environment: 'SIT',
      browser: 'Chrome 130',
      os: 'Windows 11',
      viewport: { width: 1280, height: 720, dpr: 2 },
      url: 'https://x',
      capturedAt: '2026-11-10T10:00:00.000+05:30',
      userAgent: 'UA',
    });
    for (const s of ['SIT', 'https://x', 'Chrome 130', 'Windows 11', '1280x720 @2x', '+05:30', 'UA'])
      expect(t).toContain(s);
  });
});
