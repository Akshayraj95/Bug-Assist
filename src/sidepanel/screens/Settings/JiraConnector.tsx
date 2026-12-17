// Jira connector card: "Sign in with Atlassian" (OAuth, through the team's token service) or an API token.
import { useState } from 'react';
import { useStore } from '../../store';
import { ensureOrigins, errorMessage, send } from '../../bridge';
import { SelectField, TextField } from '../../components/Fields';
import { Icon } from '../../components/Icon';
import { Segmented } from '../../components/Segmented';
import type { JiraSite } from '@/shared/messages';
import type { Settings } from '@/shared/types';
import { StatusText, type Status } from './General';

/** The team's token service (server/oauth-token-service on Cloudflare). Override at build time with
 *  VITE_OAUTH_SERVER=https://… pnpm build */
const DEFAULT_SERVER =
  (import.meta.env.VITE_OAUTH_SERVER as string | undefined) ||
  'https://rbug-oauth.rbug-assist-oauth-token-service.workers.dev';

const sameServer = (a: string, b: string) => a.trim().replace(/\/+$/, '') === b.trim().replace(/\/+$/, '');

export function JiraConnector({
  s,
  setJira,
  errors,
  jiraToken,
  setJiraToken,
  testJira,
  jiraTest,
}: {
  s: Settings;
  setJira: (p: Partial<Settings['jira']>) => void;
  errors: Record<string, string>;
  jiraToken: string;
  setJiraToken: (v: string) => void;
  testJira: () => Promise<void>;
  jiraTest: Status;
}) {
  const { settings, secrets, refreshSettings, refreshSecrets, setUnlockOpen } = useStore();
  const [server, setServer] = useState(s.jira.oauthServer || DEFAULT_SERVER);
  // The address field stays hidden unless someone asks for it or already uses a different service.
  const [customServer, setCustomServer] = useState(
    !!s.jira.oauthServer && !sameServer(s.jira.oauthServer, DEFAULT_SERVER),
  );
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [sites, setSites] = useState<JiraSite[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);

  const method = s.jira.authMode;
  const saved = settings?.jira;
  const oauthConnected = saved?.authMode === 'oauth' && !!saved.cloudId && !!secrets?.hasJiraOAuth;
  const tokenConnected = saved?.authMode !== 'oauth' && !!saved?.siteUrl && !!secrets?.hasJiraToken;
  const firstTime = !secrets?.exists;
  const locked = secrets?.exists && !secrets.unlocked;

  function connect() {
    setStatus(null);
    const target = (customServer ? server : DEFAULT_SERVER).trim();
    let origin = '';
    try {
      origin = new URL(target).origin;
    } catch {
      setCustomServer(true);
      setStatus({
        kind: 'err',
        text: 'Enter the sign-in service address, e.g. https://rbug-oauth.example.com',
      });
      return;
    }
    if (firstTime && (pass.length < 8 || pass !== pass2)) {
      setStatus({
        kind: 'err',
        text: pass.length < 8 ? 'Choose a passphrase of at least 8 characters.' : 'Passphrases do not match.',
      });
      return;
    }
    if (locked) {
      setUnlockOpen(true);
      return;
    }
    // Host access must be requested inside the click.
    const granted = ensureOrigins([`${origin}/*`, 'https://api.atlassian.com/*']);
    setBusy(true);
    void (async () => {
      try {
        if (!(await granted))
          return setStatus({ kind: 'err', text: 'Access to the sign-in service was not allowed.' });
        setStatus({ kind: 'info', text: 'Finish signing in in the Atlassian window…' });
        const r = await send('JIRA_OAUTH_CONNECT', {
          server: target,
          ...(firstTime ? { passphrase: pass } : {}),
        });
        setSites(r.sites);
        setPass('');
        setPass2('');
        await Promise.all([refreshSettings(), refreshSecrets()]);
        setStatus({
          kind: 'ok',
          text: `Connected to ${r.site.name}${r.displayName ? ` as ${r.displayName}` : ''}.`,
        });
      } catch (e) {
        setStatus({ kind: 'err', text: errorMessage(e) });
      } finally {
        setBusy(false);
      }
    })();
  }

  async function chooseSite(cloudId: string) {
    setBusy(true);
    try {
      const r = await send('JIRA_OAUTH_SELECT_SITE', { cloudId });
      await refreshSettings();
      setStatus({ kind: 'ok', text: `Using ${r.site.name}.` });
    } catch (e) {
      setStatus({ kind: 'err', text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    if (!confirm('Disconnect Jira? You can connect again any time.')) return;
    await send('JIRA_DISCONNECT', {}).catch(() => undefined);
    setSites([]);
    await Promise.all([refreshSettings(), refreshSecrets()]);
    setStatus({ kind: 'info', text: 'Jira disconnected.' });
  }

  const chip = oauthConnected ? (
    <span className="chip border-success-line bg-success-soft text-success">
      <Icon name="check" className="h-3 w-3" /> Connected · OAuth
    </span>
  ) : tokenConnected ? (
    <span className="chip border-success-line bg-success-soft text-success">
      <Icon name="check" className="h-3 w-3" /> Connected · API token
    </span>
  ) : (
    <span className="chip text-fg-muted">Not connected</span>
  );

  return (
    <section className="card space-y-3" aria-labelledby="jira-h2">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#0C66E4] text-white">
          <Icon name="jira" className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 id="jira-h2" className="section-title">
            Jira Cloud
          </h3>
          <p className="hint">Creates the bugs, uploads screenshots and links stories.</p>
        </div>
        {chip}
      </div>

      <Segmented
        stretch
        label="How to connect to Jira"
        value={method}
        onChange={(v) => setJira({ authMode: v })}
        options={[
          { value: 'oauth', label: 'Sign in with Atlassian' },
          { value: 'api-token', label: 'API token' },
        ]}
      />

      {method === 'oauth' ? (
        <div className="space-y-3">
          {oauthConnected && saved ? (
            <div className="rounded-lg border border-line bg-surface-2 px-3 py-2.5 text-[13px]">
              <p className="font-semibold">{saved.siteName ?? saved.siteUrl}</p>
              <p className="text-xs text-fg-muted">
                {saved.siteUrl}
                {saved.accountName ? ` · signed in as ${saved.accountName}` : ''}
              </p>
            </div>
          ) : (
            <p className="hint">
              Sign in with your Atlassian account — no API token to create or paste. Access is refreshed
              automatically.
            </p>
          )}
          {customServer && (
            <TextField
              label="Sign-in service"
              placeholder="https://rbug-oauth.example.com"
              value={server}
              onChange={setServer}
              hint="The address of an R.Bug Assist token service (see server/oauth-token-service)."
            />
          )}
          {firstTime && !oauthConnected && (
            <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
              <TextField
                label="New passphrase (min 8)"
                type="password"
                autoComplete="new-password"
                value={pass}
                onChange={setPass}
                hint="Encrypts your sign-in on this computer."
              />
              <TextField
                label="Repeat passphrase"
                type="password"
                autoComplete="new-password"
                value={pass2}
                onChange={setPass2}
              />
            </div>
          )}
          {sites.length > 1 && (
            <SelectField
              label="Jira site"
              value={saved?.cloudId ?? sites[0]!.id}
              options={sites.map((x) => ({
                value: x.id,
                label: `${x.name} — ${x.url.replace(/^https:\/\//, '')}`,
              }))}
              onChange={(v) => void chooseSite(v)}
            />
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-primary" onClick={connect} disabled={busy}>
              <Icon name="jira" /> {oauthConnected ? 'Sign in again' : 'Sign in with Atlassian'}
            </button>
            {oauthConnected && (
              <>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setStatus(null);
                    void testJira();
                  }}
                >
                  Test connection
                </button>
                <button type="button" className="btn btn-danger" onClick={() => void disconnect()}>
                  Disconnect
                </button>
              </>
            )}
          </div>
          <StatusText s={status ?? jiraTest} />
          <button
            type="button"
            className="text-xs text-fg-muted underline underline-offset-2 hover:text-fg"
            aria-expanded={customServer}
            onClick={() => {
              if (customServer) setServer(DEFAULT_SERVER);
              setCustomServer(!customServer);
            }}
          >
            {customServer ? 'Use the default sign-in service' : 'Use a different sign-in service'}
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <TextField
            label="Site URL"
            placeholder="https://your-org.atlassian.net"
            value={s.jira.siteUrl}
            onChange={(v) => setJira({ siteUrl: v.trim() })}
            error={errors['jira.siteUrl']}
          />
          <TextField
            label="Email"
            type="email"
            value={s.jira.email}
            onChange={(v) => setJira({ email: v.trim() })}
            error={errors['jira.email']}
          />
          <TextField
            label="API token"
            type="password"
            autoComplete="new-password"
            value={jiraToken}
            placeholder={
              secrets?.hasJiraToken
                ? '•••••• saved (leave blank to keep)'
                : 'id.atlassian.com → Security → API tokens'
            }
            onChange={setJiraToken}
          />
          <p className="hint">Click Save settings below after entering these.</p>
          <div className="flex items-center gap-2">
            <button type="button" className="btn btn-secondary" onClick={() => void testJira()}>
              Test connection
            </button>
            <StatusText s={jiraTest} />
          </div>
        </div>
      )}
    </section>
  );
}
