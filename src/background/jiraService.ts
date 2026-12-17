// Wires Jira client/api with settings, secrets and caching for the router.
import { cached } from './storage/cache';
import { getSettings } from './storage/settings';
import { getSecrets } from './storage/secrets';
import { save as saveSecrets } from './storage/secrets';
import { authFrom, createClient, type JiraAuth } from './jira/client';
import { makeApi } from './jira/api';
import { apiBase, needsRefresh, refreshTokens } from './jira/oauth';
import { JiraError } from '@/shared/errors';

// One refresh at a time (Atlassian rotates refresh tokens: two parallel refreshes would invalidate each other).
let refreshing: Promise<string> | null = null;

async function oauthAccessToken(force = false): Promise<string> {
  const [settings, secrets] = await Promise.all([getSettings(), getSecrets()]);
  const t = secrets.jiraOAuth;
  if (!t?.refreshToken || !settings.jira.cloudId)
    throw new JiraError('Jira is not connected. Open Settings → Connectors and sign in with Atlassian.');
  if (!force && !needsRefresh(t)) return t.accessToken;
  if (!settings.jira.oauthServer)
    throw new JiraError('The sign-in service address is missing. Reconnect Jira.');
  refreshing ??= refreshTokens(settings.jira.oauthServer, t)
    .then(async (next) => {
      await saveSecrets({ jiraOAuth: { ...next, cloudId: t.cloudId } });
      return next.accessToken;
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

export async function jiraAuth(): Promise<JiraAuth> {
  const settings = await getSettings();
  if (settings.jira.authMode === 'oauth') {
    if (!settings.jira.cloudId) throw new JiraError('Jira is not connected. Open Settings → Connectors.');
    return {
      kind: 'oauth',
      siteUrl: settings.jira.siteUrl.replace(/\/+$/, ''),
      baseUrl: apiBase(settings.jira.cloudId),
      accessToken: await oauthAccessToken(),
      refresh: () => oauthAccessToken(true),
    };
  }
  return authFrom(settings, await getSecrets());
}

/** Is Jira set up (either way)? */
export async function jiraConnected(): Promise<boolean> {
  const [s, sec] = await Promise.all([
    getSettings(),
    getSecrets().catch(() => ({}) as Awaited<ReturnType<typeof getSecrets>>),
  ]);
  return s.jira.authMode === 'oauth'
    ? !!(s.jira.cloudId && sec.jiraOAuth?.refreshToken)
    : !!(s.jira.siteUrl && s.jira.email && sec.jiraApiToken);
}

export async function jiraApi() {
  return makeApi(createClient(jiraAuth));
}

export async function cachedProjects(refresh = false) {
  const s = await getSettings();
  return cached(`projects:${s.jira.siteUrl}:${s.jira.email}`, refresh, async () =>
    (await jiraApi()).projects(),
  );
}
export async function cachedIssueTypes(projectKey: string, refresh = false) {
  const s = await getSettings();
  return cached(`issuetypes:${s.jira.siteUrl}:${projectKey}`, refresh, async () =>
    (await jiraApi()).issueTypes(projectKey),
  );
}
export async function cachedLinkTypes(refresh = false) {
  const s = await getSettings();
  return cached(`linktypes:${s.jira.siteUrl}`, refresh, async () => (await jiraApi()).linkTypes());
}
export async function cachedCreatemeta(projectKey: string, issueTypeId: string, refresh = false) {
  const s = await getSettings();
  return cached(`createmeta:${s.jira.siteUrl}:${projectKey}:${issueTypeId}`, refresh, async () =>
    (await jiraApi()).createmeta(projectKey, issueTypeId),
  );
}
