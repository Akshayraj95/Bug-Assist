import type { BugDraft } from '@/shared/types';

export const validDraft: BugDraft = {
  summary: '[Mini cart] Quantity not updated after Add to Cart on PLP',
  issueDescription:
    'On the PLP, when a B2B buyer clicks Add to Cart on an in-stock product, the mini cart quantity stays at 0.\n\nAdditionally, the cart page shows the item, so the badge and the cart disagree.',
  module: 'Mini cart',
  severity: 'Major',
  priority: 'High',
  preconditions: ['User is logged in as a B2B buyer'],
  stepsToReproduce: ['Open a PLP', 'Click Add to Cart on any product', 'Look at the mini cart badge'],
  expectedResult: 'Mini cart quantity increases by 1',
  actualResult: 'Mini cart quantity stays at 0',
  environment: 'SIT, Chrome 130 on Windows 11',
  testData: [],
  additionalNotes: 'Happens on every product in SIT; the cart page itself shows the item.',
  labels: ['sit'],
  suggestedStoryKeywords: ['mini cart'],
  confidence: 'high',
  assumptions: ['The product was in stock'],
};

export const validDraftJson = JSON.stringify(validDraft);
export const fencedDraft = '```json\n' + validDraftJson + '\n```';
export const invalidDraftJson = JSON.stringify({ ...validDraft, priority: 'Urgent', stepsToReproduce: [] });
export const notJson = 'Sure! Here is your bug report: summary is broken';
