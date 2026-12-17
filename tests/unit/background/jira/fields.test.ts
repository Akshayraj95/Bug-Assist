import { describe, expect, it } from 'vitest';
import {
  buildIssueFields,
  extraFormFields,
  mapErrorsToForm,
  missingRequired,
  shapeValue,
} from '@/background/jira/fields';
import { defaultProfile } from '@/shared/defaults';
import { DEFAULT_SECTIONS } from '@/shared/constants';
import { validDraft } from '../../../fixtures/drafts';
import { createmeta } from '../../../fixtures/createmeta';

const profile = {
  ...defaultProfile(),
  modules: [{ name: 'Mini cart', jiraComponent: 'Mini cart' }],
  jiraDefaults: {
    ...defaultProfile().jiraDefaults,
    fieldMap: { severity: 'customfield_10045', environment: 'customfield_10060' },
    labels: ['ai-drafted'],
  },
};
const meta = (id: string) => createmeta.find((m) => m.fieldId === id);

describe('shapeValue (FR-27)', () => {
  it('option → id when allowed value matches', () =>
    expect(shapeValue(meta('customfield_10045'), 'Major')).toEqual({ id: '202' }));
  it('option → {value} for unknown custom value', () =>
    expect(shapeValue(meta('customfield_10045'), 'Weird')).toEqual({ value: 'Weird' }));
  it('priority → id', () => expect(shapeValue(meta('priority'), 'High')).toEqual({ id: '2' }));
  it('textarea → ADF', () =>
    expect(shapeValue(meta('customfield_10060'), 'x')).toMatchObject({ type: 'doc' }));
  it('labels array of strings', () => expect(shapeValue(meta('labels'), 'a, b')).toEqual(['a', 'b']));
  it('number / user / empty', () => {
    expect(shapeValue({ ...meta('summary')!, schema: { type: 'number' } }, '3')).toBe(3);
    expect(shapeValue({ ...meta('summary')!, schema: { type: 'user' } }, 'acc')).toEqual({
      accountId: 'acc',
    });
    expect(shapeValue(meta('summary'), '')).toBeUndefined();
  });
});

describe('buildIssueFields', () => {
  const f = buildIssueFields({
    projectKey: 'NEJP',
    issueTypeId: '10004',
    draft: validDraft,
    profile,
    meta: createmeta,
    assignee: { accountId: '5b10', displayName: 'Dev' },
    customFields: { customfield_10070: 'Sprint 13' },
    adf: { sections: DEFAULT_SECTIONS, attachmentNames: [] },
  });
  it('matches the PRD create payload shape', () => {
    expect(f).toMatchObject({
      project: { key: 'NEJP' },
      issuetype: { id: '10004' },
      summary: validDraft.summary,
      assignee: { accountId: '5b10' },
      priority: { id: '2' },
      labels: ['ai-drafted', 'sit', 'rbug-assist'],
      components: [{ name: 'Mini cart' }],
      customfield_10045: { id: '202' },
      customfield_10070: { id: '301' },
    });
    expect(f.description).toMatchObject({ type: 'doc', version: 1 });
  });
  it('never hard-codes custom fields absent from createmeta', () => {
    const g = buildIssueFields({
      projectKey: 'P',
      issueTypeId: '1',
      draft: validDraft,
      profile: {
        ...profile,
        jiraDefaults: { ...profile.jiraDefaults, fieldMap: { severity: 'customfield_99999' } },
      },
      meta: createmeta,
      assignee: null,
      customFields: {},
      adf: { sections: [], attachmentNames: [] },
    });
    expect(g).not.toHaveProperty('customfield_99999');
    expect(g).not.toHaveProperty('assignee');
  });
  it('required checks', () => {
    expect(missingRequired(createmeta, f)).toEqual({});
    const { customfield_10070: _x, ...rest } = f;
    expect(missingRequired(createmeta, rest)).toEqual({ customfield_10070: 'Found in sprint is required' });
  });
  it('extra form fields = required customs not mapped', () =>
    expect(extraFormFields(createmeta, profile).map((m) => m.fieldId)).toEqual(['customfield_10070']));
  it('maps Jira errors back to form fields', () =>
    expect(mapErrorsToForm({ customfield_10045: 'bad', components: 'x', summary: 's' }, profile)).toEqual({
      severity: 'bad',
      components: 'x',
      summary: 's',
    }));
});
