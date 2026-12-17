import { TRACKING_LABEL } from '@/shared/constants';
// FR-27: map BugDraft + defaults to Jira system/custom fields, shaped by createmeta. Pure — unit tested.
import type { AppProfile, BugDraft, FieldMeta, JiraUser } from '@/shared/types';
import { draftToAdf, textToAdf, type AdfOptions } from './adf';

const SYSTEM_HANDLED = new Set([
  'project',
  'issuetype',
  'summary',
  'description',
  'assignee',
  'priority',
  'labels',
  'components',
  'reporter',
  'attachment',
  'issuelinks',
]);

const TEXTAREA = 'com.atlassian.jira.plugin.system.customfieldtypes:textarea';

/** Shape a plain value (string, string[], number…) into the JSON a field of this schema expects. */
export function shapeValue(meta: FieldMeta | undefined, value: unknown): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  if (!meta) return value;
  const t = meta.schema.type;
  const asList = (v: unknown): string[] =>
    Array.isArray(v)
      ? v.map(String)
      : String(v)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
  const option = (v: string) => {
    const hit = meta.allowedValues?.find((a) => a.value === v || a.name === v || a.id === v);
    if (hit?.id) return { id: hit.id };
    return meta.schema.custom ? { value: v } : { name: v };
  };
  if (typeof value === 'object' && !Array.isArray(value)) return value; // already shaped
  switch (t) {
    case 'string':
      return meta.schema.custom === TEXTAREA ? textToAdf(String(value)) : String(value);
    case 'number':
      return Number(value);
    case 'option':
    case 'priority':
    case 'version':
    case 'component':
    case 'resolution':
    case 'securitylevel':
      return option(String(value));
    case 'user':
      return { accountId: String(value) };
    case 'date':
    case 'datetime':
      return String(value);
    case 'array': {
      const items = meta.schema.items;
      const list = asList(value);
      if (items === 'string') return list;
      if (items === 'user') return list.map((accountId) => ({ accountId }));
      return list.map(option);
    }
    case 'sd-customerrequesttype':
      return String(value);
    default:
      return value;
  }
}

export function draftFieldValue(d: BugDraft, name: string): unknown {
  const v = (d as Record<string, unknown>)[name];
  if (Array.isArray(v)) return v.join('\n');
  return v;
}

export interface BuildFieldsInput {
  projectKey: string;
  issueTypeId: string;
  draft: BugDraft;
  profile: AppProfile;
  meta: FieldMeta[];
  assignee: JiraUser | null;
  customFields: Record<string, unknown>;
  adf: AdfOptions;
}

export function buildIssueFields(i: BuildFieldsInput): Record<string, unknown> {
  const byId = new Map(i.meta.map((m) => [m.fieldId, m]));
  const has = (id: string) => i.meta.length === 0 || byId.has(id);
  const fields: Record<string, unknown> = {
    project: { key: i.projectKey },
    issuetype: { id: i.issueTypeId },
    summary: i.draft.summary,
    description: draftToAdf(i.draft, i.adf),
  };
  if (i.assignee && has('assignee')) fields.assignee = { accountId: i.assignee.accountId };
  if (has('priority') && i.draft.priority)
    fields.priority = shapeValue(byId.get('priority'), i.draft.priority) ?? { name: i.draft.priority };
  const labels = [
    ...new Set(
      [...i.profile.jiraDefaults.labels, ...i.draft.labels, TRACKING_LABEL]
        .map((l) => l.trim().replace(/\s+/g, '-'))
        .filter(Boolean),
    ),
  ];
  if (labels.length && has('labels')) fields.labels = labels;
  // Component from the profile area the summary starts with, e.g. "[Mini cart] …".
  const area = /^\s*\[([^\]]+)\]/.exec(i.draft.summary)?.[1]?.trim().toLowerCase();
  const mod = area ? i.profile.modules.find((m) => m.name.trim().toLowerCase() === area) : undefined;
  const component = mod?.jiraComponent;
  if (component && has('components')) fields.components = [{ name: component }];

  // Template field map: draft field -> Jira field id (e.g. environment -> customfield_10060).
  for (const [draftField, jiraId] of Object.entries(i.profile.jiraDefaults.fieldMap)) {
    if (!jiraId || SYSTEM_HANDLED.has(jiraId) || (i.meta.length && !byId.has(jiraId))) continue;
    const v = shapeValue(byId.get(jiraId), draftFieldValue(i.draft, draftField));
    if (v !== undefined) fields[jiraId] = v;
  }
  for (const [id, v] of Object.entries(i.profile.jiraDefaults.fixedFields)) {
    if (i.meta.length && !byId.has(id)) continue;
    fields[id] = shapeValue(byId.get(id), v);
  }
  // Tester-entered values (required custom fields etc.) win.
  for (const [id, v] of Object.entries(i.customFields)) {
    const shaped = shapeValue(byId.get(id), v);
    if (shaped !== undefined) fields[id] = shaped;
  }
  return fields;
}

/** Required fields (without default) that are missing from the payload. Returns fieldId -> message. */
export function missingRequired(meta: FieldMeta[], fields: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of meta) {
    if (!m.required || m.hasDefaultValue || m.fieldId === 'reporter') continue;
    const v = fields[m.fieldId];
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0))
      out[m.fieldId] = `${m.name} is required`;
  }
  return out;
}

/** Fields the tester must/can fill in the form (required customs not covered by the map/fixed values). */
export function extraFormFields(meta: FieldMeta[], profile: AppProfile): FieldMeta[] {
  const covered = new Set([
    ...SYSTEM_HANDLED,
    ...Object.values(profile.jiraDefaults.fieldMap),
    ...Object.keys(profile.jiraDefaults.fixedFields),
  ]);
  return meta.filter((m) => m.required && !m.hasDefaultValue && !covered.has(m.fieldId));
}

/** Map Jira 400 field errors back to form field names. */
export function mapErrorsToForm(errors: Record<string, string>, profile: AppProfile): Record<string, string> {
  const reverse = new Map(Object.entries(profile.jiraDefaults.fieldMap).map(([k, v]) => [v, k]));
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(errors)) {
    const form = reverse.get(k) ?? k;
    out[form] = v;
  }
  return out;
}
