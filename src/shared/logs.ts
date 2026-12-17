// Live logs (console, network, actions) for the Logs tab and logs.html. Console and network entries come from the
// page hooks (src/content/main-world.ts → index.ts, masked in the page); actions are the step-recording events
// (src/shared/steps.ts). Pure — unit tested.
import type { StepEvent } from './steps';
import { describeClick, describeField, describeInput, pageRef, routePattern } from './steps';

export const LOG_LIMITS = {
  /** Same window as the step trail: the last 10 minutes. */
  windowMs: 10 * 60 * 1000,
  maxConsole: 500,
  maxNetwork: 800,
  messageChars: 2000,
} as const;

export const LOGS_KEY_PREFIX = 'logs:';
export const logsKey = (tabId: number) => `${LOGS_KEY_PREFIX}${tabId}`;

export type ConsoleLevel = 'error' | 'warn' | 'info' | 'log' | 'debug';
export type NetworkType = 'fetch' | 'xhr' | 'document' | 'script' | 'stylesheet' | 'image' | 'font' | 'other';

export interface ConsoleLog {
  kind: 'console';
  ts: number;
  level: ConsoleLevel;
  message: string;
  /** file:line:col of an uncaught error. */
  source?: string;
  /** Page URL (masked). */
  url: string;
}

export interface NetworkLog {
  kind: 'network';
  ts: number;
  method: string;
  /** Request URL (masked: sensitive query values REDACTED). */
  requestUrl: string;
  /** 0 = failed before a response (network error, CORS, aborted); undefined = not reported (some resources). */
  status?: number;
  durationMs?: number;
  type: NetworkType;
  /** Transferred bytes, when the browser reports them. */
  size?: number;
  contentType?: string;
  error?: string;
  url: string;
}

export type LogEntry = ConsoleLog | NetworkLog;

export interface LogBuffer {
  console: ConsoleLog[];
  network: NetworkLog[];
  /** Older entries were trimmed. */
  dropped?: boolean;
  updatedAt: number;
}

export function emptyLogs(now = Date.now()): LogBuffer {
  return { console: [], network: [], updatedAt: now };
}

/** Add a batch; keep the last 10 minutes and at most maxConsole / maxNetwork entries, sorted by time. */
export function appendLogs(buf: LogBuffer | undefined, incoming: LogEntry[], now: number): LogBuffer {
  const b = buf ?? emptyLogs(now);
  const minTs = now - LOG_LIMITS.windowMs;
  let dropped = !!b.dropped;
  const trim = <T extends LogEntry>(list: T[], max: number): T[] => {
    const sorted = list.filter((e) => e.ts >= minTs).sort((x, y) => x.ts - y.ts);
    if (sorted.length < list.length) dropped = true;
    if (sorted.length > max) {
      dropped = true;
      return sorted.slice(sorted.length - max);
    }
    return sorted;
  };
  const c = [...b.console, ...incoming.filter((e): e is ConsoleLog => e.kind === 'console')];
  // Network log = the app's API calls (fetch / XHR) only; page resources (scripts, images…) are left out.
  const n = [...b.network, ...incoming.filter((e): e is NetworkLog => e.kind === 'network')].filter(isApiCall);
  return {
    console: trim(c, LOG_LIMITS.maxConsole),
    network: trim(n, LOG_LIMITS.maxNetwork),
    dropped,
    updatedAt: now,
  };
}

/** Accept only well-formed entries from a page (pages are untrusted). */
export function sanitizeLogEntries(raw: unknown): LogEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: LogEntry[] = [];
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
  for (const r of raw.slice(0, 300)) {
    if (!r || typeof r !== 'object') continue;
    const e = r as Record<string, unknown>;
    const ts = Number(e.ts);
    if (!Number.isFinite(ts)) continue;
    if (e.kind === 'console') {
      const level = (['error', 'warn', 'info', 'log', 'debug'] as const).find((l) => l === e.level) ?? 'log';
      out.push({
        kind: 'console',
        ts,
        level,
        message: str(e.message, LOG_LIMITS.messageChars),
        ...(e.source ? { source: str(e.source, 300) } : {}),
        url: str(e.url, 1000),
      });
    } else if (e.kind === 'network') {
      const types: NetworkType[] = [
        'fetch',
        'xhr',
        'document',
        'script',
        'stylesheet',
        'image',
        'font',
        'other',
      ];
      const status = e.status === undefined ? undefined : Number(e.status);
      out.push({
        kind: 'network',
        ts,
        method: str(e.method, 12).toUpperCase() || 'GET',
        requestUrl: str(e.requestUrl, 2000),
        ...(status !== undefined && Number.isFinite(status) ? { status } : {}),
        ...(Number.isFinite(Number(e.durationMs)) && e.durationMs !== undefined
          ? { durationMs: Math.max(0, Math.round(Number(e.durationMs))) }
          : {}),
        type: types.find((t) => t === e.type) ?? 'other',
        ...(Number(e.size) > 0 ? { size: Math.round(Number(e.size)) } : {}),
        ...(e.contentType ? { contentType: str(e.contentType, 100) } : {}),
        ...(e.error ? { error: str(e.error, 200) } : {}),
        url: str(e.url, 1000),
      });
    }
  }
  return out;
}

// ---------- actions (from step events) ----------

export type ActionKind = 'click' | 'input' | 'navigation' | 'key' | 'submit' | 'marker';

export interface ActionLog {
  kind: 'action';
  ts: number;
  action: ActionKind;
  /** Readable line: Clicked button “Add to Cart”. */
  text: string;
  /** Navigation detail: open / reload / back_forward / push / replace / pop / hash. */
  via?: string;
  /** Navigation target URL. */
  to?: string;
  /** Secondary line: the route of a navigation (/web/index.php/auth/login). */
  detail?: string;
  url: string;
}

const PAST: [RegExp, string][] = [
  [/^Click /, 'Clicked '],
  [/^Choose /, 'Chose '],
  [/^Open /, 'Opened '],
  [/^Type /, 'Typed '],
  [/^Enter /, 'Entered '],
  [/^Select /, 'Selected '],
  [/^Uncheck /, 'Unchecked '],
  [/^Check /, 'Checked '],
  [/^Clear /, 'Cleared '],
  [/^Press /, 'Pressed '],
  [/^Submit /, 'Submitted '],
];
/** Step wording (an instruction) → log wording (what happened): Click the … → Clicked the … */
export function pastTense(text: string): string {
  for (const [re, to] of PAST) if (re.test(text)) return text.replace(re, to);
  return text;
}

export function actionsFromSteps(events: StepEvent[]): ActionLog[] {
  const out: ActionLog[] = [];
  const push = (e: StepEvent, action: ActionKind, text: string, extra: Partial<ActionLog> = {}) =>
    out.push({ kind: 'action', ts: e.ts, action, text, url: e.url, ...extra });
  for (const e of events) {
    switch (e.type) {
      case 'click':
        push(e, 'click', pastTense(describeClick(e.target)));
        break;
      case 'input':
        push(e, 'input', pastTense(describeInput(e.target, e.value)));
        break;
      case 'key':
        push(e, 'key', `Pressed ${e.key}${e.target ? ` in ${describeField(e.target)}` : ''}`);
        break;
      case 'submit': {
        // A submit right after clicking Login / pressing Enter is the same action.
        const prev = out[out.length - 1];
        if (prev && (prev.action === 'click' || prev.action === 'key') && e.ts - prev.ts < 1500) break;
        push(e, 'submit', e.target?.name ? `Submitted the “${e.target.name}” form` : 'Submitted a form');
        break;
      }
      case 'pageload': {
        const p = routePattern(e.url);
        const text =
          e.navType === 'reload'
            ? `Reloaded ${pageRef(p)}`
            : e.navType === 'back_forward'
              ? `Went back/forward to ${pageRef(p)}`
              : `Opened ${pageRef(p)}`;
        push(e, 'navigation', text, { via: e.navType, to: e.url, detail: p });
        break;
      }
      case 'route': {
        const p = routePattern(e.to);
        const text = e.kind === 'pop' ? `Went back/forward to ${pageRef(p)}` : `Moved to ${pageRef(p)}`;
        push(e, 'navigation', text, { via: e.kind, to: e.to, detail: p });
        break;
      }
      case 'marker':
        push(
          e,
          'marker',
          e.label === 'recording-start' ? 'Started recording steps' : 'Stopped recording steps',
        );
        break;
      default:
        break; // console / network step evidence is already in the console and network logs
    }
  }
  return out;
}

// ---------- filtering and wording ----------

export type TimelineEntry = ConsoleLog | NetworkLog | ActionLog;

export const isApiCall = (n: NetworkLog) => n.type === 'fetch' || n.type === 'xhr';

export function mergeTimeline(logs: LogBuffer | undefined, actions: ActionLog[]): TimelineEntry[] {
  return [...(logs?.console ?? []), ...(logs?.network ?? []).filter(isApiCall), ...actions].sort(
    (a, b) => a.ts - b.ts,
  );
}

export function isFailed(n: NetworkLog): boolean {
  return n.status === 0 || (n.status ?? 0) >= 400 || !!n.error;
}

/** Path + query of a URL for compact rows (/api/cart?x=1). */
export function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    return (u.pathname || '/') + u.search;
  } catch {
    return url;
  }
}

export function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '(unknown)';
  }
}

/** Fetched /api/cart · Posted /api/order — the network sentence used in timelines. */
export function networkVerb(method: string): string {
  const m = method.toUpperCase();
  return m === 'GET'
    ? 'Fetched'
    : m === 'POST'
      ? 'Posted'
      : m === 'PUT' || m === 'PATCH'
        ? 'Updated'
        : m === 'DELETE'
          ? 'Deleted'
          : m;
}

export function formatBytesShort(n?: number): string {
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} kB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function clockTime(ts: number): string {
  const d = new Date(ts);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** m:ss offset from a start time (video time). Negative offsets read −m:ss. */
export function offsetTime(ts: number, start: number): string {
  const s = Math.round((ts - start) / 1000);
  const a = Math.abs(s);
  return `${s < 0 ? '−' : ''}${Math.floor(a / 60)}:${String(a % 60).padStart(2, '0')}`;
}

export function entryText(e: TimelineEntry): string {
  if (e.kind === 'console') return e.message;
  if (e.kind === 'action') return e.text;
  const api = e.type === 'fetch' || e.type === 'xhr';
  return `${api ? networkVerb(e.method) : 'Loaded'} ${shortUrl(e.requestUrl)}`;
}

export function matchesSearch(e: TimelineEntry, q: string): boolean {
  if (!q.trim()) return true;
  const s = q.trim().toLowerCase();
  const hay =
    e.kind === 'network'
      ? `${e.method} ${e.requestUrl} ${e.status ?? ''} ${e.contentType ?? ''} ${e.error ?? ''}`
      : e.kind === 'console'
        ? `${e.level} ${e.message} ${e.source ?? ''}`
        : `${e.text} ${e.detail ?? ''} ${e.to ?? ''}`;
  return hay.toLowerCase().includes(s);
}

export interface LogCounts {
  console: number;
  errors: number;
  warnings: number;
  network: number;
  failed: number;
  actions: number;
}

export function countLogs(logs: LogBuffer | undefined, actions: ActionLog[]): LogCounts {
  const c = logs?.console ?? [];
  const n = (logs?.network ?? []).filter(isApiCall);
  return {
    console: c.length,
    errors: c.filter((e) => e.level === 'error').length,
    warnings: c.filter((e) => e.level === 'warn').length,
    network: n.length,
    failed: n.filter(isFailed).length,
    actions: actions.length,
  };
}

/** Plain-text export (Copy logs). */
export function logsAsText(entries: TimelineEntry[]): string {
  return entries
    .map((e) => {
      const t = new Date(e.ts).toISOString();
      if (e.kind === 'console')
        return `${t} [console.${e.level}] ${e.message}${e.source ? ` (${e.source})` : ''}`;
      if (e.kind === 'network')
        return `${t} [network] ${e.method} ${e.requestUrl} → ${e.status === undefined ? '—' : e.status || 'failed'}${
          e.durationMs !== undefined ? ` ${e.durationMs}ms` : ''
        }${e.error ? ` (${e.error})` : ''}`;
      return `${t} [action] ${e.text}${e.detail ? ` (${e.detail})` : ''}`;
    })
    .join('\n');
}
