// JSON Schema for BugDraft, used for provider-side enforcement (OpenAI strict schema, Anthropic tool input).
import { PRIORITIES } from '@/shared/constants';

const str = { type: 'string' } as const;
const strArr = { type: 'array', items: str } as const;

export const BUG_DRAFT_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    summary: { type: 'string', description: 'One-line Jira summary following SUMMARY FORMAT, 10-180 chars' },
    issueDescription: {
      type: 'string',
      description:
        'Clear explanation of the bug for a developer: 1-2 short paragraphs (blank line between). Situation/mode and data involved, what happens, why it is wrong, and the impact. No numbered steps.',
    },
    priority: { type: 'string', enum: [...PRIORITIES] },
    preconditions: strArr,
    stepsToReproduce: { ...strArr, description: 'At least one step' },
    expectedResult: str,
    actualResult: str,
    environment: str,
    testData: strArr,
    additionalNotes: {
      type: 'string',
      description:
        'Anything else a developer should know, never empty: how often it happens, scope (other pages, browsers, users), workaround, related console/network errors, data used. One to four short lines.',
    },
    labels: strArr,
    suggestedStoryKeywords: { ...strArr, description: 'Up to 5 keywords to find the related story' },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    assumptions: { ...strArr, description: 'Things inferred rather than observed' },
  },
  required: [
    'summary',
    'issueDescription',
    'priority',
    'preconditions',
    'stepsToReproduce',
    'expectedResult',
    'actualResult',
    'environment',
    'testData',
    'additionalNotes',
    'labels',
    'suggestedStoryKeywords',
    'confidence',
    'assumptions',
  ],
} as const;
