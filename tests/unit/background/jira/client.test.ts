// @vitest-environment node
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { server } from '../../../msw';
import { basicHeader, createClient } from '@/background/jira/client';
import { makeApi, searchStories } from '@/background/jira/api';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const SITE = 'https://acme.atlassian.net';
const client = createClient(async () => ({ siteUrl: SITE, email: 'qa@acme.test', apiToken: 'tok' }));
const noSleep = { sleep: async () => undefined };

describe('Jira client', () => {
  it('sends Basic auth and X-Atlassian-Token', async () => {
    let h: Headers | null = null;
    server.use(
      http.get(
        `${SITE}/rest/api/3/myself`,
        ({ request }) => ((h = request.headers), HttpResponse.json({ accountId: 'a', displayName: 'QA' })),
      ),
    );
    expect(await makeApi(client).myself()).toMatchObject({ accountId: 'a', displayName: 'QA' });
    expect(h!.get('authorization')).toBe(basicHeader('qa@acme.test', 'tok'));
    expect(h!.get('x-atlassian-token')).toBe('no-check');
  });
  it('honours Retry-After on 429 (max 3 retries)', async () => {
    let n = 0;
    server.use(
      http.get(`${SITE}/x`, () =>
        ++n < 3
          ? new HttpResponse(null, { status: 429, headers: { 'Retry-After': '1' } })
          : HttpResponse.json({ ok: 1 }),
      ),
    );
    expect(await client.request('/x', noSleep)).toEqual({ ok: 1 });
    expect(n).toBe(3);
    n = -10;
    await expect(client.request('/x', noSleep)).rejects.toMatchObject({ status: 429 });
  });
  it('401 asks to re-enter token', async () => {
    server.use(http.get(`${SITE}/x`, () => new HttpResponse(null, { status: 401 })));
    await expect(client.request('/x')).rejects.toMatchObject({
      status: 401,
      message: expect.stringContaining('Re-enter'),
    });
  });
  it('400 exposes field errors', async () => {
    server.use(
      http.post(`${SITE}/rest/api/3/issue`, () =>
        HttpResponse.json(
          { errorMessages: [], errors: { customfield_10045: 'Option id 9 is not valid' } },
          { status: 400 },
        ),
      ),
    );
    await expect(makeApi(client).createIssue({})).rejects.toMatchObject({
      status: 400,
      fieldErrors: { customfield_10045: 'Option id 9 is not valid' },
    });
  });
  it('network failure is a JiraError', async () => {
    server.use(http.get(`${SITE}/x`, () => HttpResponse.error()));
    await expect(client.request('/x')).rejects.toMatchObject({ kind: 'JiraError' });
  });
});

describe('Jira api', () => {
  it('paginates projects with action=create', async () => {
    const seen: string[] = [];
    server.use(
      http.get(`${SITE}/rest/api/3/project/search`, ({ request }) => {
        const u = new URL(request.url);
        seen.push(u.searchParams.get('action')!);
        const start = Number(u.searchParams.get('startAt'));
        return HttpResponse.json(
          start === 0
            ? { values: [{ id: '1', key: 'A', name: 'a' }], isLast: false }
            : { values: [{ id: '2', key: 'B', name: 'b' }], isLast: true },
        );
      }),
    );
    expect((await makeApi(client).projects()).map((p) => p.key)).toEqual(['A', 'B']);
    expect(seen).toEqual(['create', 'create']);
  });
  it('createmeta handles the `fields` shape', async () => {
    server.use(
      http.get(`${SITE}/rest/api/3/issue/createmeta/NEJP/issuetypes/10004`, () =>
        HttpResponse.json({
          fields: [
            {
              fieldId: 'summary',
              key: 'summary',
              name: 'Summary',
              required: true,
              schema: { type: 'string' },
            },
          ],
          total: 1,
        }),
      ),
    );
    expect(await makeApi(client).createmeta('NEJP', '10004')).toHaveLength(1);
  });
  it('assignable users use accountId and skip app users', async () => {
    server.use(
      http.get(`${SITE}/rest/api/3/user/assignable/search`, () =>
        HttpResponse.json([
          { accountId: 'u1', displayName: 'Dev', accountType: 'atlassian' },
          { accountId: 'bot', displayName: 'Bot', accountType: 'app' },
        ]),
      ),
    );
    expect(await makeApi(client).assignableUsers('NEJP', 'de')).toEqual([
      { accountId: 'u1', displayName: 'Dev', emailAddress: undefined, avatarUrl: undefined },
    ]);
  });
  it('story search: key lookup, text, default and openSprints fallback (FR-22)', async () => {
    const jqls: string[] = [];
    server.use(
      http.get(`${SITE}/rest/api/3/issue/NEJP-12`, () =>
        HttpResponse.json({ key: 'NEJP-12', fields: { summary: 'Cart story' } }),
      ),
      http.get(`${SITE}/rest/api/3/search/jql`, ({ request }) => {
        const jql = new URL(request.url).searchParams.get('jql')!;
        jqls.push(jql);
        if (jql.includes('openSprints'))
          return HttpResponse.json({ errorMessages: ['no sprint field'] }, { status: 400 });
        return HttpResponse.json({
          issues: [{ key: 'NEJP-1', fields: { summary: 's', status: { name: 'To Do' } } }],
        });
      }),
    );
    const api = makeApi(client);
    expect(await searchStories(api, 'NEJP', 'nejp-12')).toEqual([
      { key: 'NEJP-12', summary: 'Cart story', status: undefined, issueType: undefined },
    ]);
    expect((await searchStories(api, 'NEJP', 'mini cart'))[0]!.key).toBe('NEJP-1');
    expect((await searchStories(api, 'NEJP'))[0]!.key).toBe('NEJP-1');
    expect(jqls.some((j) => j.includes('text ~ "mini cart"'))).toBe(true);
    expect(jqls.some((j) => j.includes('statusCategory != Done'))).toBe(true);
  });
  it('attachments are multipart with field "file"', async () => {
    let name = '';
    server.use(
      http.post(`${SITE}/rest/api/3/issue/NEJP-9/attachments`, async ({ request }) => {
        const fd = await request.formData();
        name = (fd.get('file') as File).name;
        return HttpResponse.json([{}]);
      }),
    );
    await makeApi(client).addAttachment('NEJP-9', {
      fileName: 'shot.png',
      mimeType: 'image/png',
      bytes: new Uint8Array([1, 2]),
    });
    expect(name).toBe('shot.png');
  });
});
