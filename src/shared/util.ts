// Pure helpers shared by all contexts.

/** Chrome match-pattern matcher: <scheme>://<host>/<path>, with `*` wildcards and <all_urls>. */
export function matchPattern(pattern: string, url: string): boolean {
  const p = pattern.trim();
  if (!p) return false;
  if (p === '<all_urls>') return /^(https?|file|ftp):/.test(url);
  const m = /^(\*|https?|file|ftp|wss?):\/\/([^/]*)(\/.*)?$/.exec(p);
  if (!m) return false;
  const [, scheme, host = '', path = '/*'] = m;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  const urlScheme = u.protocol.replace(':', '');
  if (scheme === '*' ? !['http', 'https'].includes(urlScheme) : scheme !== urlScheme) return false;
  if (host !== '*') {
    const hostNoPort = host.split(':')[0] ?? '';
    if (hostNoPort.startsWith('*.')) {
      const base = hostNoPort.slice(2).toLowerCase();
      const h = u.hostname.toLowerCase();
      if (h !== base && !h.endsWith('.' + base)) return false;
    } else if (hostNoPort.toLowerCase() !== u.hostname.toLowerCase()) return false;
  }
  const pathRe = new RegExp('^' + path.split('*').map(escapeRe).join('.*') + '$');
  return pathRe.test(u.pathname + u.search);
}

function escapeRe(s: string): string {
  return s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

/** Strip query-string values but keep parameter names (PII reduction). Hash removed too. */
export function stripQueryValues(url: string): string {
  try {
    const u = new URL(url);
    const names = [...new Set([...u.searchParams.keys()])];
    u.hash = '';
    u.search = names.length ? '?' + names.map((n) => `${encodeURIComponent(n)}=`).join('&') : '';
    return u.toString();
  } catch {
    return url.split('?')[0] ?? url;
  }
}

export function truncate(s: string, max: number): string {
  return s.length <= max ? s : s.slice(0, Math.max(0, max - 1)) + '…';
}

export function uid(prefix = ''): string {
  const a = new Uint8Array(8);
  crypto.getRandomValues(a);
  return prefix + Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function dataUrlToBase64(dataUrl: string): string {
  const i = dataUrl.indexOf(',');
  return i >= 0 ? dataUrl.slice(i + 1) : dataUrl;
}

export function base64ByteLength(b64: string): number {
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - pad;
}

export function parseBrowserAndOs(ua: string): { browser: string; os: string } {
  let browser = 'Unknown';
  const edge = /Edg\/([\d.]+)/.exec(ua);
  const chrome = /Chrome\/([\d.]+)/.exec(ua);
  const firefox = /Firefox\/([\d.]+)/.exec(ua);
  const safari = /Version\/([\d.]+).*Safari/.exec(ua);
  if (edge) browser = `Edge ${edge[1]}`;
  else if (chrome) browser = `Chrome ${chrome[1]}`;
  else if (firefox) browser = `Firefox ${firefox[1]}`;
  else if (safari) browser = `Safari ${safari[1]}`;
  let os = 'Unknown';
  const win = /Windows NT ([\d.]+)/.exec(ua);
  const mac = /Mac OS X ([\d_.]+)/.exec(ua);
  if (win) os = win[1] === '10.0' ? 'Windows 10/11' : `Windows NT ${win[1]}`;
  else if (mac) os = `macOS ${mac[1]!.replace(/_/g, '.')}`;
  else if (/CrOS/.test(ua)) os = 'ChromeOS';
  else if (/Android ([\d.]+)/.test(ua)) os = `Android ${/Android ([\d.]+)/.exec(ua)![1]}`;
  else if (/Linux/.test(ua)) os = 'Linux';
  return { browser, os };
}

/** ISO 8601 with local timezone offset, e.g. 2026-11-10T18:21:05.123+05:30 (FR-3). */
export function isoWithOffset(d = new Date()): string {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const abs = Math.abs(off);
  const pad = (n: number, l = 2) => String(n).padStart(l, '0');
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:` +
    `${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

export function isIssueKey(q: string): boolean {
  return /^[A-Z][A-Z0-9]+-\d+$/.test(q.trim().toUpperCase()) && /\d/.test(q);
}

/** Count of top-level BugDraft fields that differ (success metric: drafts submitted with no edits). */
export function countEditedFields(
  a: Record<string, unknown> | undefined,
  b: Record<string, unknown>,
): number {
  if (!a) return Object.keys(b).length;
  let n = 0;
  for (const k of Object.keys(b)) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) n++;
  return n;
}

export function formatEnvironment(ctx: {
  environment?: string;
  browser: string;
  os: string;
  viewport: { width: number; height: number; dpr: number };
  url: string;
  capturedAt: string;
  userAgent?: string;
}): string {
  return [
    ctx.environment ? `Environment: ${ctx.environment}` : undefined,
    `URL: ${ctx.url}`,
    `Browser: ${ctx.browser}`,
    `OS: ${ctx.os}`,
    `Viewport: ${ctx.viewport.width}x${ctx.viewport.height} @${ctx.viewport.dpr}x`,
    `Captured: ${ctx.capturedAt}`,
    ctx.userAgent ? `User agent: ${ctx.userAgent}` : undefined,
  ]
    .filter(Boolean)
    .join('\n');
}
