import { describe, expect, it } from 'vitest';
import {
  actionsFromSteps,
  appendLogs,
  countLogs,
  entryText,
  isFailed,
  LOG_LIMITS,
  logsAsText,
  matchesSearch,
  mergeTimeline,
  offsetTime,
  sanitizeLogEntries,
  type ConsoleLog,
  type NetworkLog,
} from '@/shared/logs';
import type { StepEvent } from '@/shared/steps';

const T = 1_800_000_000_000;
const c = (ts: number, level: ConsoleLog['level'] = 'log', message = 'hi'): ConsoleLog => ({
  kind: 'console',
  ts,
  level,
  message,
  url: 'https://shop.test/plp',
});
const n = (ts: number, status?: number, method = 'GET'): NetworkLog => ({
  kind: 'network',
  ts,
  method,
  requestUrl: 'https://shop.test/api/cart?x=1',
  ...(status !== undefined ? { status } : {}),
  durationMs: 12,
  type: 'fetch',
  url: 'https://shop.test/plp',
});

describe('appendLogs', () => {
  it('keeps entries sorted and splits console / network', () => {
    const b = appendLogs(undefined, [n(T + 2, 200), c(T + 1), c(T)], T + 5);
    expect(b.console.map((e) => e.ts)).toEqual([T, T + 1]);
    expect(b.network).toHaveLength(1);
    expect(b.dropped).toBe(false);
  });
  it('drops entries older than the window and beyond the cap', () => {
    const old = appendLogs(undefined, [c(T)], T);
    const later = appendLogs(old, [c(T + LOG_LIMITS.windowMs + 1000)], T + LOG_LIMITS.windowMs + 1000);
    expect(later.console).toHaveLength(1);
    expect(later.dropped).toBe(true);
    const many = Array.from({ length: LOG_LIMITS.maxConsole + 5 }, (_, i) => c(T + i));
    const capped = appendLogs(undefined, many, T + 1000);
    expect(capped.console).toHaveLength(LOG_LIMITS.maxConsole);
    expect(capped.console[0]!.ts).toBe(T + 5);
  });
});

describe('sanitizeLogEntries', () => {
  it('accepts well-formed entries and normalises the rest', () => {
    const out = sanitizeLogEntries([
      { kind: 'console', ts: T, level: 'shout', message: 'x'.repeat(5000), url: 'u' },
      {
        kind: 'network',
        ts: T,
        method: 'post',
        requestUrl: 'https://a/b',
        status: 500,
        type: 'weird',
        url: 'u',
      },
      { kind: 'cookie', ts: T },
      { kind: 'console', ts: 'nope' },
      null,
    ]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ level: 'log' });
    expect((out[0] as ConsoleLog).message).toHaveLength(LOG_LIMITS.messageChars);
    expect(out[1]).toMatchObject({ method: 'POST', status: 500, type: 'other' });
    expect(sanitizeLogEntries('x')).toEqual([]);
  });
});

describe('actionsFromSteps', () => {
  const target = { role: 'button', name: 'Add to Cart', selector: '#add' };
  const ev: StepEvent[] = [
    { type: 'pageload', ts: T, url: 'https://shop.test/plp', navType: 'navigate' },
    { type: 'click', ts: T + 1, url: 'https://shop.test/plp', target },
    {
      type: 'input',
      ts: T + 2,
      url: 'u',
      target: { role: 'textbox', name: 'Qty', selector: '#q' },
      value: '2',
    },
    {
      type: 'input',
      ts: T + 3,
      url: 'u',
      target: { role: 'combobox', name: 'Size', selector: '#s' },
      value: 'L',
    },
    { type: 'key', ts: T + 4, url: 'u', key: 'Enter' },
    { type: 'route', ts: T + 5, url: 'u', kind: 'push', to: 'https://shop.test/cart' },
    { type: 'pageload', ts: T + 6, url: 'https://shop.test/cart', navType: 'reload' },
    { type: 'console', ts: T + 7, url: 'u', level: 'error', message: 'boom' },
  ];
  it('turns step events into readable actions', () => {
    const a = actionsFromSteps(ev);
    expect(a.map((x) => x.text)).toEqual([
      'Opened the PLP page',
      'Clicked the “Add to Cart” button',
      'Typed “2” in the “Qty” field',
      'Selected “L” in the “Size” dropdown',
      'Pressed Enter',
      'Moved to the Cart page',
      'Reloaded the Cart page',
    ]);
    expect(a.filter((x) => x.action === 'navigation').map((x) => x.detail)).toEqual([
      '/plp',
      '/cart',
      '/cart',
    ]);
  });
});

describe('timeline helpers', () => {
  it('merges, counts, searches and formats', () => {
    const logs = appendLogs(
      undefined,
      [c(T, 'error', 'TypeError: qty'), n(T + 1, 500, 'POST'), n(T + 2, 200)],
      T,
    );
    const actions = actionsFromSteps([
      { type: 'click', ts: T + 3, url: 'u', target: { role: 'link', name: 'Cart', selector: 'a' } },
    ]);
    const all = mergeTimeline(logs, actions);
    expect(all.map((e) => e.kind)).toEqual(['console', 'network', 'network', 'action']);
    expect(countLogs(logs, actions)).toEqual({
      console: 1,
      errors: 1,
      warnings: 0,
      network: 2,
      failed: 1,
      actions: 1,
    });
    expect(entryText(all[1]!)).toBe('Posted /api/cart?x=1');
    expect(isFailed(n(T, 0))).toBe(true);
    expect(isFailed(n(T))).toBe(false);
    expect(all.filter((e) => matchesSearch(e, '500'))).toHaveLength(1);
    expect(all.filter((e) => matchesSearch(e, 'cart'))).toHaveLength(3);
    expect(offsetTime(T + 65_000, T)).toBe('1:05');
    expect(offsetTime(T - 2000, T)).toBe('−0:02');
    expect(logsAsText(all)).toContain('[network] POST https://shop.test/api/cart?x=1 → 500 12ms');
  });
});
