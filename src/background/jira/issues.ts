// Issues tab: list the bugs filed with R.Bug Assist, read one with its comments, comment with evidence and close.
// Bugs are found by the label every R.Bug Assist issue carries (TRACKING_LABEL; older ones have "ai-drafted").
import type {
  Attachment,
  IssueAttachment,
  IssueComment,
  IssueDetail,
  IssueRow,
  IssueTransition,
} from '@/shared/types';
import { TRACKING_LABEL } from '@/shared/constants';
import { isIssueKey } from '@/shared/util';
import { imageSize } from '@/shared/mediaSize';
import { fromB64 } from '../storage/crypto';
import type { JiraClient } from './client';
import { escapeJqlString, sanitizeTextTerm } from './jql';
import { embed, escWiki, isMedia } from './wiki';
import { JiraError } from '@/shared/errors';

export interface IssueQuery {
  scope: 'mine' | 'all';
  status: 'open' | 'all';
  query?: string;
}

export function issuesJql(q: IssueQuery): string {
  const parts = [`labels in ("${escapeJqlString(TRACKING_LABEL)}", "ai-drafted")`];
  if (q.scope === 'mine') parts.push('reporter = currentUser()');
  if (q.status === 'open') parts.push('statusCategory != Done');
  const text = q.query?.trim();
  if (text) {
    const term = sanitizeTextTerm(text);
    parts.push(
      isIssueKey(text.toUpperCase())
        ? `(key = "${escapeJqlString(text.toUpperCase())}" OR text ~ "${term}")`
        : `text ~ "${term}"`,
    );
  }
  return `${parts.join(' AND ')} ORDER BY created DESC`;
}

type Adf = { type?: string; text?: string; attrs?: Record<string, unknown>; content?: Adf[] };

/** ADF → readable plain text (paragraphs, lists, code, media names). */
export function adfToText(node: unknown): string {
  if (!node) return '';
  if (typeof node === 'string') return node;
  const walk = (n: Adf, depth = 0): string => {
    const kids = (n.content ?? []).map((c) => walk(c, depth + 1));
    switch (n.type) {
      case 'text':
        return n.text ?? '';
      case 'hardBreak':
        return '\n';
      case 'paragraph':
      case 'heading':
        return kids.join('') + '\n';
      case 'listItem':
        return '• ' + kids.join('').trim() + '\n';
      case 'codeBlock':
        return kids.join('') + '\n';
      case 'mediaSingle':
      case 'mediaGroup':
        return kids.join('');
      case 'media': {
        const alt = (n.attrs?.alt as string | undefined) ?? '';
        return `[${alt ? `attachment: ${alt}` : 'attachment'}]\n`;
      }
      case 'mention':
        return String(n.attrs?.text ?? '@someone');
      case 'emoji':
        return String(n.attrs?.text ?? '');
      case 'inlineCard':
        return String(n.attrs?.url ?? '');
      case 'rule':
        return '———\n';
      default:
        return kids.join('');
    }
  };
  return walk(node as Adf)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

interface RawFields {
  summary?: string;
  status?: { name?: string; statusCategory?: { key?: string } };
  priority?: { name?: string };
  assignee?: { displayName?: string } | null;
  reporter?: { displayName?: string } | null;
  issuetype?: { name?: string };
  created?: string;
  updated?: string;
  description?: unknown;
  attachment?: { id: string; filename: string; mimeType: string; size: number; created: string }[];
}

const ROW_FIELDS = 'summary,status,priority,assignee,reporter,issuetype,created,updated';

function toRow(key: string, f: RawFields, siteUrl: string): IssueRow {
  return {
    key,
    summary: f.summary ?? '',
    status: f.status?.name ?? '',
    statusCategory: f.status?.statusCategory?.key ?? 'new',
    priority: f.priority?.name,
    assignee: f.assignee?.displayName,
    reporter: f.reporter?.displayName,
    issueType: f.issuetype?.name,
    created: f.created ?? '',
    updated: f.updated,
    url: `${siteUrl.replace(/\/+$/, '')}/browse/${key}`,
  };
}

interface RawTransition {
  id: string;
  name: string;
  to?: { name?: string; statusCategory?: { key?: string } };
  fields?: Record<string, { required?: boolean; name?: string; allowedValues?: { name?: string }[] }>;
}

export function toTransition(t: RawTransition): IssueTransition {
  const fields = t.fields ?? {};
  const res = fields.resolution;
  return {
    id: t.id,
    name: t.name,
    to: t.to?.name ?? t.name,
    toCategory: t.to?.statusCategory?.key ?? '',
    ...(res ? { resolutions: (res.allowedValues ?? []).map((v) => v.name ?? '').filter(Boolean) } : {}),
    otherRequired: Object.entries(fields)
      .filter(([k, v]) => v.required && k !== 'resolution' && k !== 'comment')
      .map(([k, v]) => v.name ?? k),
  };
}

/** A resolution that means "fixed / done", else the first offered. */
export function pickResolution(options: string[] = []): string | undefined {
  return (
    options.find((o) => /^(done|fixed)$/i.test(o)) ??
    options.find((o) => /done|fixed|resolved/i.test(o)) ??
    options[0]
  );
}

/** Unique, safe evidence file names so wiki embeds point at the right file. */
export function evidenceName(original: string, i: number, now = new Date()): string {
  const ext = /\.([a-z0-9]{1,5})$/i.exec(original)?.[1]?.toLowerCase() ?? 'bin';
  const base = original
    .replace(/\.[^.]+$/, '')
    .replace(/[^\w-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const stamp = now.toISOString().slice(0, 19).replace(/[:T]/g, '-');
  return `evidence-${stamp}-${i + 1}${base ? `-${base}` : ''}.${ext}`;
}

/** Comment body in wiki markup: the tester's text, then the evidence (images/videos inline, other files linked). */
export function commentWiki(
  text: string,
  files: { fileName: string; mimeType: string; width?: number; height?: number }[],
  closing?: string,
): string {
  const parts: string[] = [];
  if (text.trim()) parts.push(escWiki(text.trim()));
  if (files.length) {
    parts.push(`*${closing ? `Evidence — ${escWiki(closing)}` : 'Evidence'}*`);
    parts.push(files.map((f) => (isMedia(f.mimeType) ? embed({ name: f.fileName, width: f.width, height: f.height }) : `[^${f.fileName}]`)).join('\n\n'));
  } else if (closing) parts.push(`*${escWiki(closing)}*`);
  parts.push('_Added with R.Bug Assist_');
  return parts.join('\n\n');
}

export function transitionBody(t: IssueTransition, resolution?: string) {
  const r = t.resolutions ? (resolution ?? pickResolution(t.resolutions)) : undefined;
  return { transition: { id: t.id }, ...(r ? { fields: { resolution: { name: r } } } : {}) };
}

export function makeIssuesApi(c: JiraClient, siteUrl: string) {
  return {
    list: async (q: IssueQuery, max = 50): Promise<IssueRow[]> => {
      const r = await c.request<{ issues?: { key: string; fields: RawFields }[] }>(
        `/rest/api/3/search/jql?jql=${encodeURIComponent(issuesJql(q))}&fields=${ROW_FIELDS}&maxResults=${max}`,
      );
      return (r.issues ?? []).map((i) => toRow(i.key, i.fields, siteUrl));
    },

    detail: async (key: string): Promise<IssueDetail> => {
      const k = encodeURIComponent(key);
      const [issue, comments, transitions] = await Promise.all([
        c.request<{ key: string; fields: RawFields }>(
          `/rest/api/3/issue/${k}?fields=${ROW_FIELDS},description,attachment`,
        ),
        c.request<{
          comments?: { id: string; author?: { displayName?: string }; created: string; body?: unknown }[];
        }>(`/rest/api/3/issue/${k}/comment?orderBy=created&maxResults=100`),
        c
          .request<{
            transitions?: RawTransition[];
          }>(`/rest/api/3/issue/${k}/transitions?expand=transitions.fields`)
          .catch(() => ({ transitions: [] as RawTransition[] })),
      ]);
      const attachments: IssueAttachment[] = (issue.fields.attachment ?? []).map((a) => ({
        id: a.id,
        filename: a.filename,
        mimeType: a.mimeType,
        size: a.size,
        created: a.created,
      }));
      const list: IssueComment[] = (comments.comments ?? []).map((cm) => ({
        id: cm.id,
        author: cm.author?.displayName ?? 'Someone',
        created: cm.created,
        text: adfToText(cm.body),
      }));
      return {
        ...toRow(issue.key, issue.fields, siteUrl),
        description: adfToText(issue.fields.description).slice(0, 4000),
        attachments,
        comments: list,
        transitions: (transitions.transitions ?? []).map(toTransition),
      };
    },

    transitions: async (key: string): Promise<IssueTransition[]> =>
      (
        (
          await c.request<{ transitions?: RawTransition[] }>(
            `/rest/api/3/issue/${encodeURIComponent(key)}/transitions?expand=transitions.fields`,
          )
        ).transitions ?? []
      ).map(toTransition),

    /** Change the status (no comment). Fills the resolution when the workflow asks for one. */
    transition: async (key: string, transitionId: string, resolution?: string): Promise<IssueTransition> => {
      const k = encodeURIComponent(key);
      const t = await c.request<{ transitions?: RawTransition[] }>(
        `/rest/api/3/issue/${k}/transitions?expand=transitions.fields`,
      );
      const raw = (t.transitions ?? []).find((x) => x.id === transitionId);
      if (!raw)
        throw new JiraError(
          'That status change is no longer available for this issue. Refresh and try again.',
        );
      const tr = toTransition(raw);
      if (tr.otherRequired.length)
        throw new JiraError(`Moving to ${tr.to} needs ${tr.otherRequired.join(', ')} — change it in Jira.`);
      await c.request(`/rest/api/3/issue/${k}/transitions`, {
        method: 'POST',
        json: transitionBody(tr, resolution),
      });
      return tr;
    },

    /** Upload evidence, add the comment (with the evidence shown in it), then optionally move the issue. */
    comment: async (
      key: string,
      input: { text: string; files: Attachment[]; transitionId?: string; resolution?: string },
    ): Promise<{ uploaded: string[]; commented: boolean; transitioned?: string; errors: string[] }> => {
      const k = encodeURIComponent(key);
      const errors: string[] = [];
      const uploaded: { fileName: string; mimeType: string; width?: number; height?: number }[] = [];
      for (const f of input.files) {
        if (!f.base64) continue;
        try {
          const bytes = fromB64(f.base64);
          const fd = new FormData();
          fd.append('file', new Blob([bytes], { type: f.mimeType }), f.fileName);
          await c.request(`/rest/api/3/issue/${k}/attachments`, { method: 'POST', form: fd });
          const size = f.mimeType.startsWith('image/') ? imageSize(bytes) : undefined;
          uploaded.push({ fileName: f.fileName, mimeType: f.mimeType, ...size });
        } catch (e) {
          errors.push(`${f.fileName}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      let transition: IssueTransition | undefined;
      if (input.transitionId) {
        const t = await c.request<{ transitions?: RawTransition[] }>(
          `/rest/api/3/issue/${k}/transitions?expand=transitions.fields`,
        );
        const raw = (t.transitions ?? []).find((x) => x.id === input.transitionId);
        transition = raw ? toTransition(raw) : undefined;
        if (!transition) errors.push('That status change is no longer available for this issue.');
      }
      let commented = false;
      try {
        await c.request(`/rest/api/2/issue/${k}/comment`, {
          method: 'POST',
          json: {
            body: commentWiki(input.text, uploaded, transition ? `moved to ${transition.to}` : undefined),
          },
        });
        commented = true;
      } catch (e) {
        errors.push(`Comment: ${e instanceof Error ? e.message : String(e)}`);
      }
      let transitioned: string | undefined;
      if (transition && commented) {
        if (transition.otherRequired.length) {
          errors.push(
            `${transition.name} needs ${transition.otherRequired.join(', ')} — finish closing it in Jira.`,
          );
        } else {
          const resolution = input.resolution;
          try {
            await c.request(`/rest/api/3/issue/${k}/transitions`, {
              method: 'POST',
              json: transitionBody(transition, resolution),
            });
            transitioned = transition.to;
          } catch (e) {
            errors.push(`Status change: ${e instanceof Error ? e.message : String(e)}`);
          }
        }
      }
      return { uploaded: uploaded.map((u) => u.fileName), commented, transitioned, errors };
    },
  };
}
