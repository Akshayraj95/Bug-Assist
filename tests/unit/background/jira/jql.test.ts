import { describe, expect, it } from 'vitest';
import {
  duplicateJql,
  escapeJqlString,
  sanitizeTextTerm,
  storyDefaultJql,
  storyTextJql,
  topKeywords,
} from '@/background/jira/jql';

describe('JQL', () => {
  it('escapes quotes and backslashes', () => expect(escapeJqlString('a "b" \\c')).toBe('a \\"b\\" \\\\c'));
  it('strips reserved characters from text terms', () =>
    expect(sanitizeTextTerm('cart (qty) +1 - [x] "y"?')).toBe('cart qty 1 x \\"y\\"'));
  it('story default list', () =>
    expect(storyDefaultJql('NEJP')).toBe(
      'project = "NEJP" AND issuetype = Story AND sprint in openSprints() ORDER BY updated DESC',
    ));
  it('story text search', () =>
    expect(storyTextJql('NEJP', 'mini cart!')).toBe(
      'project = "NEJP" AND issuetype = Story AND text ~ "mini cart" ORDER BY updated DESC',
    ));
  it('rejects injected project keys', () => expect(() => storyDefaultJql('X" OR 1=1')).toThrow());
  it('duplicate JQL uses top keywords', () => {
    expect(topKeywords('[Mini cart] Quantity not updated after Add to Cart on PLP')).toEqual([
      'quantity',
      'updated',
      'add',
      'cart',
      'plp',
    ]);
    expect(duplicateJql('NEJP', '[x] the a')).toBeNull();
    expect(duplicateJql('NEJP', 'cart broken')).toContain('summary ~ "cart broken"');
  });
});
