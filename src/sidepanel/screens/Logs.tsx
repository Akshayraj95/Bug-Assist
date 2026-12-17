// Logs: what happened in this tab — console output, network requests and the tester's actions — live, with filters,
// search and details. Recorded on the same sites as step recording; everything is masked in the page.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import { send, errorMessage } from '../bridge';
import { useStepTrail } from '../steps/useStepTrail';
import { useLogs } from '../logs/useLogs';
import { Segmented } from '../components/Segmented';
import { Banner } from '../components/Banner';
import { Icon, type IconName } from '../components/Icon';
import {
  actionsFromSteps,
  clockTime,
  countLogs,
  entryText,
  formatBytesShort,
  isFailed,
  logsAsText,
  matchesSearch,
  mergeTimeline,
  originOf,
  shortUrl,
  type ActionLog,
  type ConsoleLog,
  type NetworkLog,
  type TimelineEntry,
} from '@/shared/logs';

type Tab = 'all' | 'console' | 'network' | 'actions';
type Filter = string;

const FILTERS: Record<Tab, { value: Filter; label: string }[]> = {
  all: [
    { value: 'all', label: 'All' },
    { value: 'problems', label: 'Problems' },
  ],
  console: [
    { value: 'all', label: 'All' },
    { value: 'error', label: 'Errors' },
    { value: 'warn', label: 'Warnings' },
    { value: 'info', label: 'Info' },
  ],
  network: [
    { value: 'all', label: 'All' },
    { value: 'failed', label: 'Failed' },
  ],
  actions: [
    { value: 'all', label: 'All' },
    { value: 'click', label: 'Clicks' },
    { value: 'input', label: 'Input' },
    { value: 'navigation', label: 'Navigation' },
    { value: 'key', label: 'Keys' },
  ],
};

export function iconFor(e: TimelineEntry): IconName {
  if (e.kind === 'console') return e.level === 'error' ? 'error' : e.level === 'warn' ? 'alert' : 'terminal';
  if (e.kind === 'network')
    return e.type === 'fetch' || e.type === 'xhr' ? 'swap' : e.type === 'image' ? 'image' : 'file';
  return e.action === 'navigation'
    ? 'pin'
    : e.action === 'input'
      ? 'text'
      : e.action === 'key'
        ? 'keyboard'
        : e.action === 'marker'
          ? 'record'
          : 'pointer';
}

function passes(tab: Tab, f: Filter, e: TimelineEntry): boolean {
  if (tab === 'console' && e.kind !== 'console') return false;
  if (tab === 'network' && e.kind !== 'network') return false;
  if (tab === 'actions' && e.kind !== 'action') return false;
  if (f === 'all') return true;
  if (tab === 'all')
    return (
      (e.kind === 'console' && (e.level === 'error' || e.level === 'warn')) ||
      (e.kind === 'network' && isFailed(e)) ||
      (e.kind === 'action' && e.action === 'navigation')
    );
  if (e.kind === 'console') return f === 'info' ? !['error', 'warn'].includes(e.level) : e.level === f;
  if (e.kind === 'network')
    return f === 'failed'
      ? isFailed(e)
      : f === 'api'
        ? e.type === 'fetch' || e.type === 'xhr'
        : f === 'document'
          ? e.type === 'document'
          : !['fetch', 'xhr', 'document'].includes(e.type);
  return f === 'click' ? e.action === 'click' || e.action === 'submit' : e.action === f;
}

export default function Logs({ tabUrl }: { tabUrl: string }) {
  const { tabId } = useStore();
  const st = useStepTrail(tabId);
  const { logs, setLogs } = useLogs(tabId);
  const [tab, setTab] = useState<Tab>('all');
  const [filter, setFilter] = useState<Filter>('all');
  const [origin, setOrigin] = useState<string>('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [announce, setAnnounce] = useState('');
  const [err, setErr] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  const actions = useMemo<ActionLog[]>(() => actionsFromSteps(st.buffer?.events ?? []), [st.buffer]);
  const all = useMemo(() => mergeTimeline(logs, actions), [logs, actions]);
  const counts = countLogs(logs, actions);
  const origins = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of all) {
      const o = originOf(e.kind === 'network' ? e.requestUrl : e.url);
      m.set(o, (m.get(o) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [all]);
  const shown = useMemo(
    () =>
      all.filter(
        (e) =>
          passes(tab, filter, e) &&
          matchesSearch(e, q) &&
          (!origin || originOf(e.kind === 'network' ? e.requestUrl : e.url) === origin),
      ),
    [all, tab, filter, q, origin],
  );

  const inTab = useMemo(() => all.filter((e) => passes(tab, 'all', e)).length, [all, tab]);

  // Keep the newest entry in view while the tester is at the bottom of the list.
  useEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [shown.length]);

  let host = '';
  try {
    host = new URL(tabUrl).host;
  } catch {
    /* none */
  }
  const sitePattern = /^https?:/.test(tabUrl) ? `${new URL(tabUrl).origin}/*` : undefined;
  const status = st.status;
  const paused = !!st.buffer?.paused;

  function turnOn() {
    if (!sitePattern || tabId === null) return;
    setErr('');
    void chrome.permissions
      .request({ origins: [sitePattern] })
      .then(async (granted) => {
        if (!granted) return setErr('Access was not granted, so nothing is recorded on this site.');
        await send('STEPS_ENABLE_SITE', { tabId, pattern: sitePattern });
        await st.refresh();
        setAnnounce(`Logs are on for ${host}.`);
      })
      .catch((e: unknown) => setErr(errorMessage(e)));
  }

  async function clear() {
    if (tabId === null) return;
    try {
      if (tab === 'actions' || tab === 'all') await send('STEPS_CONTROL', { tabId, action: 'clear' });
      else setLogs((await send('LOGS_CLEAR', { tabId, which: tab })).logs);
      await st.refresh();
      setAnnounce(
        tab === 'all'
          ? 'All logs cleared.'
          : `${tab === 'actions' ? 'Actions' : tab === 'console' ? 'Console' : 'Network'} log cleared.`,
      );
    } catch (e) {
      setErr(errorMessage(e));
    }
  }
  async function pause() {
    if (tabId === null) return;
    await send('STEPS_CONTROL', { tabId, action: paused ? 'resume' : 'pause' }).catch(() => undefined);
    await st.refresh();
    setAnnounce(paused ? 'Recording resumed.' : 'Recording paused.');
  }
  async function copy() {
    await navigator.clipboard.writeText(logsAsText(shown));
    setAnnounce(`${shown.length} log lines copied.`);
  }

  const tabs = [
    { value: 'all' as const, label: 'All', count: all.length, controls: 'logs-list' },
    {
      value: 'console' as const,
      label: 'Console',
      count: counts.console,
      alert: counts.errors > 0,
      controls: 'logs-list',
    },
    {
      value: 'network' as const,
      label: 'Network',
      count: counts.network,
      alert: counts.failed > 0,
      controls: 'logs-list',
    },
    {
      value: 'actions' as const,
      label: 'Actions',

      count: counts.actions,
      controls: 'logs-list',
    },
  ];

  const statusBanner =
    status === 'disabled' ? (
      <Banner tone="info" title="Recording is turned off">
        Turn on “Record steps and logs” in Settings → General.
      </Banner>
    ) : status === 'unsupported' ? (
      <Banner tone="info" title="Nothing can be recorded on this page">
        Chrome pages and the Web Store are protected. Open the application you’re testing.
      </Banner>
    ) : status === 'reload' ? (
      <Banner tone="info" title={`Logs are on for ${host || 'this site'}`}>
        Reload the page to start recording.
      </Banner>
    ) : status === 'off' && !st.loading ? (
      <Banner
        tone="info"
        title={`Logs aren’t recorded on ${host || 'this site'} yet`}
        actions={
          sitePattern ? (
            <button className="btn btn-secondary btn-sm" onClick={turnOn}>
              Turn on for {host}
            </button>
          ) : undefined
        }
      >
        Console output, network requests and your actions appear here once it’s on. Passwords, card numbers
        and personal details are masked.
      </Banner>
    ) : null;

  return (
    <section className="card flex min-h-0 flex-col gap-3 p-3" aria-labelledby="logs-h">
      <h2 id="logs-h" className="sr-only">
        Logs
      </h2>
      <Segmented
        tabs
        stretch
        label="Log type"
        options={tabs}
        value={tab}
        idPrefix="logtab"
        onChange={(v) => {
          setTab(v);
          setFilter('all');
          setOpen(null);
        }}
      />
      {statusBanner}
      {err && <Banner tone="danger" title={err} />}
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          size="sm"
          label="Filter"
          options={FILTERS[tab].map((f) => ({ ...f }))}
          value={filter}
          onChange={setFilter}
        />
        <label className="search ml-auto min-w-[140px] flex-1 max-w-[260px]">
          <Icon name="search" className="h-4 w-4 text-fg-muted" />
          <span className="sr-only">Search logs</span>
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={tab === 'network' ? 'Search URL, status…' : 'Search logs…'}
          />
        </label>
      </div>
      {origins.length > 1 && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Origin">
          {origins.slice(0, 6).map(([o, n]) => (
            <button
              key={o}
              type="button"
              className="chip hover:border-line-strong"
              aria-pressed={origin === o}
              data-on={origin === o || undefined}
              onClick={() => setOrigin(origin === o ? '' : o)}
            >
              {o.replace(/^https?:\/\//, '')} <span className="text-fg-muted">{n}</span>
            </button>
          ))}
        </div>
      )}
      <div className="flex items-center justify-between gap-2 text-xs text-fg-muted">
        <span>
          {shown.length === inTab ? `${inTab} entries` : `${shown.length} of ${inTab} entries`}
          {logs?.dropped ? ' · older entries trimmed (last 10 minutes kept)' : ''}
          {paused ? ' · paused' : ''}
        </span>
        <span className="flex items-center gap-0.5">
          {status === 'on' && (
            <button className="btn btn-ghost btn-sm" onClick={() => void pause()}>
              <Icon name={paused ? 'play' : 'pause'} /> {paused ? 'Resume' : 'Pause'}
            </button>
          )}
          <button className="btn btn-ghost btn-sm" onClick={() => void copy()} disabled={!shown.length}>
            <Icon name="copy" /> Copy
          </button>
          <button className="btn btn-ghost btn-sm" onClick={() => void clear()} disabled={!inTab}>
            <Icon name="trash" /> Clear
          </button>
        </span>
      </div>
      <div
        id="logs-list"
        ref={listRef}
        role="tabpanel"
        aria-labelledby={`logtab-${tab}`}
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
        className="log-list"
      >
        {shown.length === 0 ? (
          <p className="px-3 py-8 text-center text-[13px] text-fg-muted">
            {inTab ? 'No entries match.' : 'Nothing recorded yet. Use the page and entries appear here.'}
          </p>
        ) : (
          <ul>
            {shown.map((e, i) => {
              const id = `${e.kind}-${e.ts}-${i}`;
              return (
                <LogRow key={id} e={e} open={open === id} onToggle={() => setOpen(open === id ? null : id)} />
              );
            })}
          </ul>
        )}
      </div>
      <p className="sr-only" role="status" aria-live="polite">
        {announce}
      </p>
    </section>
  );
}

function tone(e: TimelineEntry): string {
  if (e.kind === 'console') return e.level === 'error' ? 'log-error' : e.level === 'warn' ? 'log-warn' : '';
  if (e.kind === 'network') return isFailed(e) ? 'log-error' : '';
  return e.action === 'navigation' ? 'log-nav' : '';
}

function LogRow({ e, open, onToggle }: { e: TimelineEntry; open: boolean; onToggle: () => void }) {
  return (
    <li className={`log-row ${tone(e)}`}>
      <button type="button" className="log-head" aria-expanded={open} onClick={onToggle}>
        <span className="log-time">{clockTime(e.ts)}</span>
        <Icon name={iconFor(e)} className="log-icon" />
        <span className={`log-text ${e.kind === 'action' ? 'log-text-action' : ''}`}>
          {entryText(e)}
          {e.kind === 'action' && e.detail && <span className="log-sub">{e.detail}</span>}
        </span>
        {e.kind === 'network' && <NetMeta n={e} />}
        <Icon name={open ? 'up' : 'down'} className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
      </button>
      {open && <LogDetail e={e} />}
    </li>
  );
}

function NetMeta({ n }: { n: NetworkLog }) {
  const failed = isFailed(n);
  return (
    <span className="log-meta">
      <span className={n.method === 'GET' ? 'text-primary' : 'text-fg'}>{n.method}</span>
      <span className={failed ? 'font-semibold text-danger' : 'text-fg-muted'}>
        {n.status === undefined ? '—' : n.status === 0 ? 'failed' : n.status}
      </span>
      {n.durationMs !== undefined && <span className="text-fg-muted">{n.durationMs}ms</span>}
    </span>
  );
}

function LogDetail({ e }: { e: TimelineEntry }) {
  const rows: [string, string][] =
    e.kind === 'console' ? detailConsole(e) : e.kind === 'network' ? detailNetwork(e) : detailAction(e);
  return (
    <dl className="log-detail">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function detailConsole(e: ConsoleLog): [string, string][] {
  return [
    ['Level', e.level],
    ['Message', e.message],
    ...(e.source ? ([['Source', e.source]] as [string, string][]) : []),
    ['Page', e.url],
    ['Time', new Date(e.ts).toLocaleString()],
  ];
}
function detailNetwork(e: NetworkLog): [string, string][] {
  return [
    ['URL', e.requestUrl],
    ['Method', e.method],
    [
      'Status',
      e.status === undefined ? 'not reported' : e.status === 0 ? 'failed (no response)' : String(e.status),
    ],
    ...(e.error ? ([['Error', e.error]] as [string, string][]) : []),
    ['Type', e.type],
    ...(e.durationMs !== undefined ? ([['Time', `${e.durationMs} ms`]] as [string, string][]) : []),
    ...(e.contentType ? ([['Content type', e.contentType]] as [string, string][]) : []),
    ...(e.size ? ([['Size', formatBytesShort(e.size)]] as [string, string][]) : []),
    ['Path', shortUrl(e.requestUrl)],
    ['Started', new Date(e.ts).toLocaleString()],
  ];
}
function detailAction(e: ActionLog): [string, string][] {
  return [
    ['Action', e.text],
    ...(e.to ? ([['To', e.to]] as [string, string][]) : []),
    ['Page', e.url],
    ['Time', new Date(e.ts).toLocaleString()],
  ];
}
