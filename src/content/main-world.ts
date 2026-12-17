// Runs in the page's JS world at document_start (registered at runtime for granted profile URLs).
// Wraps console (all levels), window.onerror, unhandledrejection, fetch and XHR and posts sanitized
// metadata via window.postMessage; the isolated script masks it before it is stored (Logs tab).
// SEC-5: never reads request/response bodies, form values, storage or cookies — only method, URL, status,
// timing and the response's content type / length headers. Self-contained: no runtime imports.
(() => {
  const SOURCE = 'ai-bug-reporter';
  const w = window as unknown as { __abrHooked?: boolean };
  if (w.__abrHooked) return;
  w.__abrHooked = true;

  const now = () => new Date().toISOString();
  const post = (data: Record<string, unknown>) => {
    try {
      window.postMessage(
        { source: SOURCE, ...data },
        window.location.origin === 'null' ? '*' : window.location.origin,
      );
    } catch {
      /* ignore */
    }
  };
  const fmt = (args: unknown[]) =>
    args
      .map((a) => {
        if (a instanceof Error) return `${a.name}: ${a.message}`;
        if (typeof a === 'string') return a;
        try {
          return JSON.stringify(a)?.slice(0, 500) ?? String(a);
        } catch {
          return String(a);
        }
      })
      .join(' ')
      .slice(0, 2000);
  const urlNoQuery = (u: string) => {
    try {
      const x = new URL(u, location.href);
      return x.origin + x.pathname;
    } catch {
      return String(u).split('?')[0];
    }
  };

  // Every console level goes to the Logs tab; error and warn also feed the page-context evidence (as before).
  // A burst limit keeps a page that logs in a loop from flooding the extension.
  let burst = 0;
  let burstAt = 0;
  for (const level of ['error', 'warn', 'info', 'log', 'debug'] as const) {
    const orig = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      const t = Date.now();
      if (t - burstAt > 1000) {
        burstAt = t;
        burst = 0;
      }
      if (++burst <= 100) post({ kind: 'console', level, message: fmt(args), ts: now() });
      orig(...args);
    };
  }
  /** One line per request for the Logs tab (all statuses). The isolated script masks the URL. */
  const netLog = (d: {
    method: string;
    url: string;
    status: number;
    durationMs: number;
    type: 'fetch' | 'xhr';
    contentType?: string | null;
    size?: string | null;
    error?: string;
  }) => {
    let abs = d.url;
    try {
      abs = new URL(d.url, location.href).toString();
    } catch {
      /* keep as is */
    }
    post({
      kind: 'net-log',
      method: d.method,
      url: abs,
      status: d.status,
      durationMs: d.durationMs,
      type: d.type,
      contentType: d.contentType ? String(d.contentType).split(';')[0] : undefined,
      size: d.size ? Number(d.size) || undefined : undefined,
      error: d.error,
      ts: now(),
    });
  };
  window.addEventListener('error', (e) => {
    if (e instanceof ErrorEvent)
      post({
        kind: 'console',
        level: 'error',
        message: `Uncaught ${e.message}`,
        src: e.filename ? `${urlNoQuery(e.filename)}:${e.lineno}:${e.colno}` : undefined,
        ts: now(),
      });
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r = (e as PromiseRejectionEvent).reason;
    post({ kind: 'console', level: 'error', message: `Unhandled rejection: ${fmt([r])}`, ts: now() });
  });

  const origFetch = window.fetch;
  if (origFetch) {
    window.fetch = async function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
      const t0 = performance.now();
      const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
      const url = input instanceof Request ? input.url : String(input);
      try {
        const res = await origFetch.call(this as typeof window, input, init);
        netLog({
          method,
          url,
          status: res.status,
          durationMs: Math.round(performance.now() - t0),
          type: 'fetch',
          contentType: res.headers.get('content-type'),
          size: res.headers.get('content-length'),
        });
        if (res.status >= 400)
          post({
            kind: 'network',
            method,
            url: urlNoQuery(url),
            status: res.status,
            durationMs: Math.round(performance.now() - t0),
            ts: now(),
          });
        return res;
      } catch (err) {
        netLog({
          method,
          url,
          status: 0,
          durationMs: Math.round(performance.now() - t0),
          type: 'fetch',
          error: err instanceof Error ? `${err.name}: ${err.message}`.slice(0, 200) : 'Network error',
        });
        post({
          kind: 'network',
          method,
          url: urlNoQuery(url),
          status: 0,
          durationMs: Math.round(performance.now() - t0),
          ts: now(),
        });
        throw err;
      }
    } as typeof fetch;
  }

  const XO = XMLHttpRequest.prototype.open;
  const XS = XMLHttpRequest.prototype.send;
  const meta = new WeakMap<XMLHttpRequest, { method: string; url: string; t0: number }>();
  XMLHttpRequest.prototype.open = function (
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    ...rest: unknown[]
  ) {
    meta.set(this, { method: String(method).toUpperCase(), url: String(url), t0: 0 });
    return (XO as (...a: unknown[]) => void).call(this, method, url, ...rest);
  } as typeof XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.send = function (
    this: XMLHttpRequest,
    body?: Document | XMLHttpRequestBodyInit | null,
  ) {
    const m = meta.get(this);
    if (m) {
      m.t0 = performance.now();
      this.addEventListener('loadend', () => {
        let ct: string | null = null;
        let len: string | null = null;
        try {
          ct = this.getResponseHeader('content-type');
          len = this.getResponseHeader('content-length');
        } catch {
          /* headers not readable */
        }
        netLog({
          method: m.method,
          url: m.url,
          status: this.status,
          durationMs: Math.round(performance.now() - m.t0),
          type: 'xhr',
          contentType: ct,
          size: len,
          ...(this.status === 0 ? { error: 'Network error' } : {}),
        });
        if (this.status >= 400 || this.status === 0)
          post({
            kind: 'network',
            method: m.method,
            url: urlNoQuery(m.url),
            status: this.status,
            durationMs: Math.round(performance.now() - m.t0),
            ts: now(),
          });
      });
    }
    return XS.call(this, body);
  };

  // Single-page-app route changes (FR-3). The originals are called unchanged; we only report the new URL.
  const wrapHistory = (name: 'pushState' | 'replaceState', via: 'push' | 'replace') => {
    const orig = history[name];
    history[name] = function (this: History, ...args: Parameters<History['pushState']>) {
      const before = location.href;
      const r = orig.apply(this, args);
      if (location.href !== before) post({ kind: 'route', via, to: location.href, ts: now() });
      return r;
    } as History['pushState'];
  };
  wrapHistory('pushState', 'push');
  wrapHistory('replaceState', 'replace');
  window.addEventListener('popstate', () =>
    post({ kind: 'route', via: 'pop', to: location.href, ts: now() }),
  );
  window.addEventListener('hashchange', () =>
    post({ kind: 'route', via: 'hash', to: location.href, ts: now() }),
  );

  // App context the page chooses to expose (FR-7): window.bugAssistContext = { role, plan, appVersion, flags }.
  const postContext = () => {
    const c = (window as unknown as { bugAssistContext?: unknown }).bugAssistContext;
    if (!c || typeof c !== 'object') return;
    try {
      post({ kind: 'app-context', data: JSON.stringify(c).slice(0, 4000) });
    } catch {
      /* not serialisable */
    }
  };
  window.addEventListener('DOMContentLoaded', postContext);
  window.addEventListener('load', postContext);
  window.addEventListener('message', (e: MessageEvent) => {
    const d = e.data as Record<string, unknown> | null;
    if (e.source === window && d?.source === SOURCE && d.kind === 'ctx-request') postContext();
  });
})();
