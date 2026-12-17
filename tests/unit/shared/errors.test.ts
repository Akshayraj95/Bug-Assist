import { describe, expect, it } from 'vitest';
import { JiraError, LlmError, redactSecrets, serializeError } from '@/shared/errors';

describe('errors (SEC-2)', () => {
  it('redacts tokens and keys', () => {
    const t = redactSecrets(
      'Authorization: Bearer sk-abcdefghijklmnop and Basic dXNlcjpwYXNz and my-token-123',
      ['my-token-123'],
    );
    expect(t).not.toContain('sk-abcdefghijklmnop');
    expect(t).not.toContain('dXNlcjpwYXNz');
    expect(t).not.toContain('my-token-123');
  });
  it('serializes typed errors', () => {
    expect(serializeError(new JiraError('x', 'd', 400, { summary: 'bad' }))).toMatchObject({
      kind: 'JiraError',
      status: 400,
      fieldErrors: { summary: 'bad' },
    });
    expect(serializeError(new LlmError('y', undefined, undefined, 'timeout'))).toMatchObject({
      kind: 'LlmError',
      code: 'timeout',
    });
    expect(serializeError('z')).toMatchObject({ message: 'z' });
  });
});
