// Typed Jira endpoint functions. Search is isolated here (old /search endpoint retirement risk).
import type {
  FieldMeta,
  JiraIssue,
  JiraIssueType,
  JiraLinkType,
  JiraProject,
  JiraUser,
} from '@/shared/types';
import { isIssueKey } from '@/shared/util';
import type { JiraClient } from './client';
import { duplicateJql, storyDefaultJql, storyRecentJql, storyTextJql } from './jql';
import { JiraError } from '@/shared/errors';

interface RawUser {
  accountId: string;
  displayName: string;
  emailAddress?: string;
  avatarUrls?: Record<string, string>;
  accountType?: string;
  active?: boolean;
}
const toUser = (u: RawUser): JiraUser => ({
  accountId: u.accountId,
  displayName: u.displayName,
  emailAddress: u.emailAddress,
  avatarUrl: u.avatarUrls?.['24x24'],
});

interface RawIssue {
  key: string;
  fields?: { summary?: string; status?: { name?: string }; issuetype?: { name?: string } };
}
const toIssue = (i: RawIssue): JiraIssue => ({
  key: i.key,
  summary: i.fields?.summary ?? '',
  status: i.fields?.status?.name,
  issueType: i.fields?.issuetype?.name,
});

export function makeApi(c: JiraClient) {
  return {
    myself: async (): Promise<JiraUser> => toUser(await c.request<RawUser>('/rest/api/3/myself')),

    projects: async (): Promise<JiraProject[]> => {
      const out: JiraProject[] = [];
      for (let startAt = 0; startAt < 2000; startAt += 50) {
        const r = await c.request<{ values: JiraProject[]; isLast?: boolean; total?: number }>(
          `/rest/api/3/project/search?action=create&startAt=${startAt}&maxResults=50&orderBy=name`,
        );
        out.push(...r.values.map((p) => ({ id: p.id, key: p.key, name: p.name })));
        if (r.isLast !== false || r.values.length === 0) break;
      }
      return out;
    },

    issueTypes: async (projectKey: string): Promise<JiraIssueType[]> => {
      const r = await c.request<{ issueTypes?: JiraIssueType[]; values?: JiraIssueType[] }>(
        `/rest/api/3/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes?maxResults=100`,
      );
      return (r.issueTypes ?? r.values ?? [])
        .filter((t) => !t.subtask)
        .map((t) => ({ id: t.id, name: t.name, subtask: t.subtask }));
    },

    createmeta: async (projectKey: string, issueTypeId: string): Promise<FieldMeta[]> => {
      const out: FieldMeta[] = [];
      for (let startAt = 0; startAt < 1000; startAt += 50) {
        const r = await c.request<{ fields?: FieldMeta[]; values?: FieldMeta[]; total?: number }>(
          `/rest/api/3/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes/${encodeURIComponent(issueTypeId)}?startAt=${startAt}&maxResults=50`,
        );
        const page = r.fields ?? r.values ?? [];
        out.push(
          ...page.map((f) => ({
            fieldId: f.fieldId ?? f.key,
            key: f.key ?? f.fieldId,
            name: f.name,
            required: !!f.required,
            hasDefaultValue: !!f.hasDefaultValue,
            schema: f.schema,
            allowedValues: f.allowedValues?.map((v) => ({ id: v.id, name: v.name, value: v.value })),
          })),
        );
        if (page.length < 50 || (r.total !== undefined && out.length >= r.total)) break;
      }
      return out;
    },

    assignableUsers: async (projectKey: string, query: string): Promise<JiraUser[]> => {
      const r = await c.request<RawUser[]>(
        `/rest/api/3/user/assignable/search?project=${encodeURIComponent(projectKey)}&query=${encodeURIComponent(query)}&maxResults=20`,
      );
      return r.filter((u) => u.accountType !== 'app' && u.active !== false).map(toUser);
    },

    searchJql: async (jql: string, maxResults = 20): Promise<JiraIssue[]> => {
      const r = await c.request<{ issues?: RawIssue[] }>(
        `/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&fields=summary,status,issuetype&maxResults=${maxResults}`,
      );
      return (r.issues ?? []).map(toIssue);
    },

    issue: async (key: string): Promise<JiraIssue> =>
      toIssue(
        await c.request<RawIssue>(
          `/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary,issuetype,status`,
        ),
      ),

    components: async (projectKey: string): Promise<string[]> =>
      (
        await c.request<{ name: string }[]>(
          `/rest/api/3/project/${encodeURIComponent(projectKey)}/components`,
        )
      ).map((x) => x.name),

    linkTypes: async (): Promise<JiraLinkType[]> =>
      (await c.request<{ issueLinkTypes: JiraLinkType[] }>('/rest/api/3/issueLinkType')).issueLinkTypes.map(
        (t) => ({
          id: t.id,
          name: t.name,
          inward: t.inward,
          outward: t.outward,
        }),
      ),

    createIssue: async (fields: Record<string, unknown>): Promise<{ id: string; key: string }> =>
      c.request('/rest/api/3/issue', { method: 'POST', json: { fields } }),

    /** Re-save the description as wiki markup (REST v2) — used to embed uploaded attachments inline. */
    setDescriptionWiki: async (key: string, wiki: string): Promise<void> =>
      c.request(`/rest/api/2/issue/${encodeURIComponent(key)}`, {
        method: 'PUT',
        json: { fields: { description: wiki } },
      }),

    addAttachment: async (
      key: string,
      file: { fileName: string; mimeType: string; bytes: Uint8Array<ArrayBuffer> | Blob },
    ) => {
      const fd = new FormData();
      const blob = file.bytes instanceof Blob ? file.bytes : new Blob([file.bytes], { type: file.mimeType });
      fd.append('file', blob, file.fileName);
      return c.request<unknown[]>(`/rest/api/3/issue/${encodeURIComponent(key)}/attachments`, {
        method: 'POST',
        form: fd,
      });
    },

    createLink: async (typeName: string, inwardKey: string, outwardKey: string) =>
      c.request<void>('/rest/api/3/issueLink', {
        method: 'POST',
        json: {
          type: { name: typeName },
          inwardIssue: { key: inwardKey },
          outwardIssue: { key: outwardKey },
        },
      }),

    addComment: async (key: string, body: unknown) =>
      c.request(`/rest/api/3/issue/${encodeURIComponent(key)}/comment`, { method: 'POST', json: { body } }),
  };
}

export type JiraApi = ReturnType<typeof makeApi>;

/** FR-22 story picker: key lookup, text search, or default open-sprint list (with fallback). */
export async function searchStories(api: JiraApi, projectKey: string, query?: string): Promise<JiraIssue[]> {
  const q = (query ?? '').trim();
  if (q && isIssueKey(q)) {
    try {
      return [await api.issue(q.toUpperCase())];
    } catch (e) {
      if (e instanceof JiraError && e.status === 404) return [];
      throw e;
    }
  }
  if (q) return api.searchJql(storyTextJql(projectKey, q));
  try {
    const list = await api.searchJql(storyDefaultJql(projectKey));
    if (list.length) return list;
  } catch (e) {
    // openSprints() fails on projects without Jira Software sprints — fall back.
    if (!(e instanceof JiraError) || e.status !== 400) throw e;
  }
  return api.searchJql(storyRecentJql(projectKey));
}

export async function findDuplicates(
  api: JiraApi,
  projectKey: string,
  summary: string,
): Promise<JiraIssue[]> {
  const jql = duplicateJql(projectKey, summary);
  return jql ? api.searchJql(jql, 3) : [];
}
