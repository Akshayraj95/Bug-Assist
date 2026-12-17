import { describe, expect, it } from 'vitest';
import { classifyField, maskUrl, maskValue, scrub } from '@/content/privacy';

describe('step capture privacy (NFR-1..4, AC-5)', () => {
  it('secrets are [redacted]', () => {
    for (const hints of [
      { type: 'password' },
      { autocomplete: 'cc-number' },
      { name: 'cardNumber' },
      { id: 'cvv' },
      { label: 'One-time code' },
      { name: 'pin' },
      { name: 'api_token' },
    ])
      expect(maskValue(classifyField(hints), '4111 1111 1111 1111')).toBe('[redacted]');
  });
  it('personal fields are [masked: kind]', () => {
    expect(maskValue(classifyField({ type: 'email' }), 'a@b.co')).toBe('[masked: email]');
    expect(maskValue(classifyField({ type: 'tel' }), '0123')).toBe('[masked: phone]');
    expect(maskValue(classifyField({ name: 'shipping_address_line1' }), 'x')).toBe('[masked: address]');
    expect(maskValue(classifyField({ label: 'First name' }), 'Ann')).toBe('[masked: name]');
    expect(maskValue(classifyField({ autocomplete: 'bday' }), '1990')).toBe('[masked: date of birth]');
  });
  it('ordinary fields keep their (scrubbed) value', () => {
    expect(maskValue(classifyField({ label: 'Search orders' }), 'delivered')).toBe('delivered');
    expect(maskValue(classifyField({ label: 'Username' }), 'qa1')).toBe('qa1');
    expect(maskValue(classifyField({ label: 'Notes' }), 'call a@b.co or 0412 345 678 9')).toBe(
      'call [masked: email] or [masked: number]',
    );
  });
  it('scrubs emails and 9+ digit numbers from any text', () => {
    expect(scrub('Order #4821 for jane.doe@corp.com, card 4111-1111-1111-1111')).toBe(
      'Order #4821 for [masked: email], card [masked: number]',
    );
  });
  it('redacts sensitive URL parameters and drops non-route fragments', () => {
    const u = maskUrl('https://x.test/cb?code=abc&state=1&access_token=t&email=a@b.co&q=hello#top');
    expect(u).toBe('https://x.test/cb?code=REDACTED&state=1&access_token=REDACTED&email=REDACTED&q=hello');
    expect(maskUrl('https://x.test/app#/orders/1')).toBe('https://x.test/app#/orders/1');
  });
});

describe('scrubLog', () => {
  it('redacts tokens and credentials in console text', async () => {
    const { scrubLog } = await import('@/content/privacy');
    const jwt =
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
    expect(scrubLog(`token ${jwt}`)).not.toContain('eyJ');
    expect(scrubLog('Authorization: Bearer abcdefghijklmnop1234')).toBe('Authorization: Bearer [redacted]');
    expect(scrubLog('{"password":"hunter22","ok":1}')).toBe('{"password":"[redacted]","ok":1}');
    expect(scrubLog('api_key=abc123def')).toBe('api_key=[redacted]');
    expect(scrubLog('mail me at a@b.com')).toBe('mail me at [masked: email]');
    expect(scrubLog('Add to cart failed: qty undefined')).toBe('Add to cart failed: qty undefined');
  });
});
