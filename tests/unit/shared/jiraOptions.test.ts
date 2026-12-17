import { describe, expect, it } from 'vitest';
import { matchOption, optionNames } from '@/shared/jiraOptions';
import { PRIORITIES } from '@/shared/constants';
import { buildIssueFields, extraFormFields } from '@/background/jira/fields';
import { defaultProfile } from '@/shared/defaults';
import type { FieldMeta } from '@/shared/types';
import { validDraft } from '../../fixtures/drafts';

const select = (fieldId: string, name: string, values: string[], required = false): FieldMeta => ({
  fieldId,
  key: fieldId,
  name,
  required,
  hasDefaultValue: false,
  schema:
    fieldId === 'priority'
      ? { type: 'priority', system: 'priority' }
      : { type: 'option', custom: 'x:select' },
  allowedValues: values.map((v, i) =>
    fieldId === 'priority' ? { id: `${i + 1}`, name: v } : { id: `${i + 1}`, value: v },
  ),
});

describe('optionNames', () => {
  it('reads name or value, keeps order, drops blanks/duplicates', () =>
    expect(optionNames(select('customfield_1', 'Sev', ['S1', 'S2', '', 'S2']))).toEqual(['S1', 'S2']));
  it('no field → []', () => expect(optionNames(undefined)).toEqual([]));
});

describe('matchOption', () => {
  it('exact, case-insensitive', () =>
    expect(matchOption('high', ['Highest', 'High', 'Low'], PRIORITIES)).toBe('High'));
  it('contains', () =>
    expect(matchOption('High', ['P1 - Highest', 'P2 - High', 'P3 - Medium'], PRIORITIES)).toBe('P2 - High'));
  it('falls back to the same position on the scale', () => {
    expect(matchOption('Highest', ['P1', 'P2', 'P3'], PRIORITIES)).toBe('P1');
    expect(matchOption('High', ['P1', 'P2', 'P3', 'P4', 'P5'], PRIORITIES)).toBe('P2');
    expect(matchOption('Lowest', ['Urgent', 'Normal', 'Later'], PRIORITIES)).toBe('Later');
  });
  it('no options → undefined', () => expect(matchOption('High', [], PRIORITIES)).toBeUndefined());
});

describe('board-specific fields in the create payload', () => {
  const meta = [
    select('priority', 'Priority', ['P1', 'P2', 'P3']),
    select('customfield_200', 'Severity', ['S1', 'S2'], true),
  ];
  const f = buildIssueFields({
    projectKey: 'ABC',
    issueTypeId: '1',
    draft: { ...validDraft, priority: 'P2' },
    profile: defaultProfile(),
    meta,
    assignee: null,
    customFields: {},
    adf: { sections: [], attachmentNames: [] },
  });
  it('sends the chosen priority by id, and never a severity', () => {
    expect(f.priority).toEqual({ id: '2' });
    expect(f.customfield_200).toBeUndefined();
  });
  it("a board's required Severity field is asked for in the Jira section like any other required field", () =>
    expect(extraFormFields(meta, defaultProfile()).map((m) => m.fieldId)).toContain('customfield_200'));
});
