import { describe, expect, it, vi } from 'vitest';
import {
  adfToText,
  commentWiki,
  evidenceName,
  issuesJql,
  makeIssuesApi,
  pickResolution,
  toTransition,
} from '@/background/jira/issues';
import type { JiraClient } from '@/background/jira/client';

describe('issuesJql', () => {
  it('finds R.Bug Assist bugs, mine and open by default', () => {
    expect(issuesJql({ scope: 'mine', status: 'open' })).toBe(
      'labels in ("rbug-assist", "ai-drafted") AND reporter = currentUser() AND statusCategory != Done ORDER BY created DESC',
    );
    expect(issuesJql({ scope: 'all', status: 'all', query: 'nejp-99' })).toBe(
      'labels in ("rbug-assist", "ai-drafted") AND (key = "NEJP-99" OR text ~ "nejp 99") ORDER BY created DESC',
    );
    expect(issuesJql({ scope: 'all', status: 'all', query: 'cart "qty"' })).toContain(
      'text ~ "cart \\"qty\\""',
    );
  });
});

describe('adfToText', () => {
  it('flattens paragraphs, lists and media', () => {
    expect(
      adfToText({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'Retested' },
              { type: 'hardBreak' },
              { type: 'text', text: 'ok' },
            ],
          },
          {
            type: 'bulletList',
            content: [
              {
                type: 'listItem',
                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'SIT' }] }],
              },
            ],
          },
          { type: 'mediaSingle', content: [{ type: 'media', attrs: { alt: 'evidence.png' } }] },
        ],
      }),
    ).toBe('Retested\nok\n• SIT\n[attachment: evidence.png]');
    expect(adfToText(null)).toBe('');
  });
});

describe('transitions and comments', () => {
  it('reads transitions, resolutions and fields we cannot fill', () => {
    const t = toTransition({
      id: '31',
      name: 'Close',
      to: { name: 'Closed', statusCategory: { key: 'done' } },
      fields: {
        resolution: {
          required: true,
          name: 'Resolution',
          allowedValues: [{ name: "Won't Do" }, { name: 'Fixed' }],
        },
        customfield_1: { required: true, name: 'Root cause' },
        comment: { required: false },
      },
    });
    expect(t).toEqual({
      id: '31',
      name: 'Close',
      to: 'Closed',
      toCategory: 'done',
      resolutions: ["Won't Do", 'Fixed'],
      otherRequired: ['Root cause'],
    });
    expect(pickResolution(t.resolutions)).toBe('Fixed');
    expect(pickResolution(['Duplicate', 'Done'])).toBe('Done');
  });
  it('names evidence uniquely and builds the comment', () => {
    const now = new Date('2026-12-16T10:20:30Z');
    expect(evidenceName('My Screen shot!.PNG', 0, now)).toBe(
      'evidence-2026-12-16-10-20-30-1-My-Screen-shot.png',
    );
    expect(evidenceName('x', 1, now)).toBe('evidence-2026-12-16-10-20-30-2-x.bin');
    const wiki = commentWiki(
      'Fixed in *1.4*',
      [
        { fileName: 'a.png', mimeType: 'image/png' },
        { fileName: 'b.pdf', mimeType: 'application/pdf' },
      ],
      'moved to Done',
    );
    expect(wiki).toBe(
      'Fixed in \\*1.4\\*\n\n*Evidence — moved to Done*\n\n!a.png!\n\n[^b.pdf]\n\n_Added with R.Bug Assist_',
    );
  });
});

describe('comment with evidence and close', () => {
  const transitions = {
    transitions: [
      {
        id: '41',
        name: 'Done',
        to: { name: 'Done', statusCategory: { key: 'done' } },
        fields: { resolution: { required: true, allowedValues: [{ name: 'Done' }] } },
      },
    ],
  };
  it('uploads, comments with the files shown, then transitions with a resolution', async () => {
    const calls: { path: string; opts?: { method?: string; json?: unknown } }[] = [];
    const c = {
      request: vi.fn(async (path: string, opts?: { method?: string; json?: unknown }) => {
        calls.push({ path, opts });
        if (path.includes('/transitions?')) return transitions;
        return {};
      }),
    } as unknown as JiraClient;
    const r = await makeIssuesApi(c, 'https://acme.atlassian.net').comment('NEJP-9', {
      text: 'Retested',
      files: [{ fileName: 'ev.png', mimeType: 'image/png', base64: 'AQI=' }],
      transitionId: '41',
    });
    expect(r).toEqual({ uploaded: ['ev.png'], commented: true, transitioned: 'Done', errors: [] });
    expect(calls.map((x) => `${x.opts?.method ?? 'GET'} ${x.path.split('?')[0]}`)).toEqual([
      'POST /rest/api/3/issue/NEJP-9/attachments',
      'GET /rest/api/3/issue/NEJP-9/transitions',
      'POST /rest/api/2/issue/NEJP-9/comment',
      'POST /rest/api/3/issue/NEJP-9/transitions',
    ]);
    expect((calls[2]!.opts!.json as { body: string }).body).toContain('!ev.png!');
    expect(calls[3]!.opts!.json).toEqual({
      transition: { id: '41' },
      fields: { resolution: { name: 'Done' } },
    });
  });
  it('does not close when the comment fails', async () => {
    const c = {
      request: vi.fn(async (path: string, opts?: { method?: string }) => {
        if (path.includes('/transitions?')) return transitions;
        if (path.includes('/comment')) throw new Error('403');
        if (opts?.method === 'POST' && path.endsWith('/transitions')) throw new Error('should not happen');
        return {};
      }),
    } as unknown as JiraClient;
    const r = await makeIssuesApi(c, 'https://x').comment('A-1', {
      text: 't',
      files: [],
      transitionId: '41',
    });
    expect(r.commented).toBe(false);
    expect(r.transitioned).toBeUndefined();
    expect(r.errors[0]).toContain('Comment: 403');
  });
});

describe('status change without a comment', () => {
  it('moves to any available status and refuses ones needing other fields', async () => {
    const posted: unknown[] = [];
    const c = {
      request: vi.fn(async (path: string, opts?: { method?: string; json?: unknown }) => {
        if (opts?.method === 'POST') {
          posted.push(opts.json);
          return undefined;
        }
        return {
          transitions: [
            {
              id: '21',
              name: 'Start',
              to: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
            },
            {
              id: '51',
              name: 'Reject',
              to: { name: 'Rejected', statusCategory: { key: 'done' } },
              fields: { customfield_9: { required: true, name: 'Reason' } },
            },
          ],
        };
      }),
    } as unknown as JiraClient;
    const api = makeIssuesApi(c, 'https://x');
    expect((await api.transitions('A-1')).map((t) => t.to)).toEqual(['In Progress', 'Rejected']);
    expect((await api.transition('A-1', '21')).to).toBe('In Progress');
    expect(posted).toEqual([{ transition: { id: '21' } }]);
    await expect(api.transition('A-1', '51')).rejects.toThrow('needs Reason');
    await expect(api.transition('A-1', '99')).rejects.toThrow('no longer available');
  });
});
