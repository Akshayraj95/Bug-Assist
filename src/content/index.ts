// Isolated-world content script: ring-buffers events from main-world.ts, answers GET_PAGE_CONTEXT, and records
// navigation steps (clicks, field changes, page loads, route changes, errors) for the step trail.
// Makes no network calls. Self-contained (registered as a classic script).
import type { ConsoleEntry, FailedRequest } from '@/shared/types';
import type { StepEvent } from '@/shared/steps';
import type { LogEntry } from '@/shared/logs';
import { maskUrl, scrub, scrubLog } from './privacy';
import { startStepCapture } from './steps-capture';

(() => {
  const SOURCE = 'ai-bug-reporter';
  const MAX_CONSOLE = 50;
  const MAX_NETWORK = 20;
  const g = globalThis as unknown as { __abrIsolated?: boolean };
  if (g.__abrIsolated) return;
  g.__abrIsolated = true;

  // Step capture: batches go to the service worker, which keeps the per-tab buffer (NFR-6, NFR-10).
  const steps = startStepCapture((events: StepEvent[]) => {
    try {
      void chrome.runtime.sendMessage({ type: 'STEP_EVENTS', events }).catch(() => undefined);
    } catch {
      /* extension reloaded: this page's script is orphaned */
    }
  });
  // Live logs (Logs tab): console and network entries, masked here, batched to the service worker every second.
  const logQueue: LogEntry[] = [];
  let logTimer: ReturnType<typeof setTimeout> | null = null;
  const flushLogs = () => {
    if (logTimer) clearTimeout(logTimer);
    logTimer = null;
    if (!logQueue.length) return;
    const entries = logQueue.splice(0, logQueue.length).slice(-300);
    try {
      void chrome.runtime.sendMessage({ type: 'LOG_EVENTS', entries }).catch(() => undefined);
    } catch {
      /* extension reloaded */
    }
  };
  const queueLog = (e: LogEntry) => {
    logQueue.push(e);
    if (logQueue.length >= 100) flushLogs();
    else if (!logTimer) logTimer = setTimeout(flushLogs, 1000);
  };
  window.addEventListener('pagehide', flushLogs);
  const tsOf = (v: unknown) => {
    const t = Date.parse(String(v));
    return Number.isFinite(t) ? t : Date.now();
  };
  let appContext: Record<string, unknown> | undefined;
  const pageUrl = () => maskUrl(location.href);
  const requestContext = () => {
    try {
      window.postMessage(
        { source: SOURCE, kind: 'ctx-request' },
        location.origin === 'null' ? '*' : location.origin,
      );
    } catch {
      /* ignore */
    }
  };

  const consoleBuf: ConsoleEntry[] = [];
  const netBuf: FailedRequest[] = [];
  const push = <T>(buf: T[], item: T, max: number) => {
    buf.push(item);
    if (buf.length > max) buf.splice(0, buf.length - max);
  };

  window.addEventListener('message', (e: MessageEvent) => {
    if (e.source !== window) return;
    const d = e.data as Record<string, unknown> | null;
    if (!d || d.source !== SOURCE) return;
    if (d.kind === 'route')
      steps.emit({
        type: 'route',
        ts: Date.now(),
        url: pageUrl(),
        kind: (['push', 'replace', 'pop', 'hash'].includes(String(d.via)) ? d.via : 'push') as 'push',
        to: maskUrl(String(d.to ?? location.href)),
        title: scrub(document.title).slice(0, 120),
      });
    if (d.kind === 'route') requestContext();
    else if (d.kind === 'app-context' && typeof d.data === 'string') {
      try {
        appContext = sanitizeContext(JSON.parse(d.data));
      } catch {
        /* not JSON */
      }
    }
    if (d.kind === 'console')
      queueLog({
        kind: 'console',
        ts: tsOf(d.ts),
        level: (['error', 'warn', 'info', 'log', 'debug'].includes(String(d.level))
          ? d.level
          : 'log') as 'log',
        message: scrubLog(String(d.message ?? '')).slice(0, 2000),
        // main-world.ts already drops the query string from the file URL.
        ...(d.src ? { source: scrub(String(d.src)).slice(0, 300) } : {}),
        url: pageUrl(),
      });
    else if (d.kind === 'net-log')
      queueLog({
        kind: 'network',
        ts: tsOf(d.ts),
        method: String(d.method ?? 'GET').toUpperCase(),
        requestUrl: maskUrl(String(d.url ?? '')),
        status: Number(d.status) || 0,
        durationMs: Number(d.durationMs) || 0,
        type: d.type === 'xhr' ? 'xhr' : 'fetch',
        ...(d.contentType ? { contentType: String(d.contentType).slice(0, 100) } : {}),
        ...(Number(d.size) > 0 ? { size: Number(d.size) } : {}),
        ...(d.error ? { error: scrubLog(String(d.error)).slice(0, 200) } : {}),
        url: pageUrl(),
      });
    if (d.kind === 'console' && d.level === 'error')
      steps.emit({
        type: 'console',
        ts: Date.now(),
        url: pageUrl(),
        level: 'error',
        message: scrub(String(d.message ?? '')).slice(0, 300),
      });
    else if (d.kind === 'network')
      steps.emit({
        type: 'network',
        ts: Date.now(),
        url: pageUrl(),
        method: String(d.method),
        requestUrl: maskUrl(String(d.url)),
        status: Number(d.status) || 0,
        ...(Number(d.status) ? {} : { error: 'network error' }),
      });
    if (d.kind === 'console' && (d.level === 'error' || d.level === 'warn'))
      push(
        consoleBuf,
        {
          level: d.level,
          message: String(d.message ?? '').slice(0, 2000),
          source: d.src ? String(d.src) : undefined,
          ts: String(d.ts),
        },
        MAX_CONSOLE,
      );
    else if (d.kind === 'network')
      push(
        netBuf,
        {
          method: String(d.method),
          url: String(d.url),
          status: Number(d.status) || 0,
          durationMs: Number(d.durationMs) || 0,
          ts: String(d.ts),
        },
        MAX_NETWORK,
      );
  });

  chrome.runtime.onMessage.addListener((msg: { type?: string }, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (msg?.type === 'STEPS_PING') {
      steps.flush();
      flushLogs();
      sendResponse({ ok: true });
      return false;
    }
    if (msg?.type !== 'GET_PAGE_CONTEXT') return false;
    steps.flush();
    flushLogs();
    sendResponse({
      ok: true,
      data: {
        viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio },
        userAgent: navigator.userAgent,
        consoleErrors: [...consoleBuf],
        failedRequests: [...netBuf],
        ...(appContext ? { appContext } : {}),
      },
    });
    return false;
  });

  /** FR-7: keep only simple values from the app's context global, scrubbed. */
  function sanitizeContext(v: unknown): Record<string, unknown> | undefined {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, 30)) {
      if (typeof x === 'string') out[k] = scrub(x).slice(0, 200);
      else if (typeof x === 'number' || typeof x === 'boolean') out[k] = x;
      else if (Array.isArray(x))
        out[k] = x
          .filter((i) => typeof i === 'string' || typeof i === 'number' || typeof i === 'boolean')
          .slice(0, 30)
          .map((i) => (typeof i === 'string' ? scrub(i).slice(0, 100) : i));
      else if (x && typeof x === 'object')
        out[k] = Object.fromEntries(
          Object.entries(x as Record<string, unknown>)
            .filter(([, y]) => typeof y === 'string' || typeof y === 'number' || typeof y === 'boolean')
            .slice(0, 30)
            .map(([kk, y]) => [kk, typeof y === 'string' ? scrub(y).slice(0, 100) : y]),
        );
    }
    return out;
  }
})();
