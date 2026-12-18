// Chrome-API glue: content-script registration (permission model), metrics, debug log, capture context.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { syncContentScripts } from '@/background/permissions';
import { getMetrics, getRecent, recordMetric, rememberUsage } from '@/background/storage/recent';
import { getLog, log } from '@/background/storage/debugLog';
import { captureTab } from '@/background/capture';
import { clearSessionDraft, getSessionDraft, saveSessionDraft } from '@/background/storage/session';
import { defaultProfile } from '@/shared/defaults';

type C = Record<string, unknown>;
const g = globalThis as unknown as { chrome: C };
afterEach(() => {
  delete g.chrome.permissions;
  delete g.chrome.scripting;
  delete g.chrome.tabs;
});

describe('syncContentScripts (permission model)', () => {
  it('registers main-world at document_start only for granted patterns', async () => {
    const register = vi.fn();
    g.chrome.permissions = {
      contains: vi.fn(async ({ origins }: { origins: string[] }) => origins[0] === 'https://*.ok.test/*'),
    };
    g.chrome.scripting = {
      getRegisteredContentScripts: vi.fn(async () => [{ id: 'abr-main-world' }]),
      unregisterContentScripts: vi.fn(),
      registerContentScripts: register,
    };
    const profiles = [
      { ...defaultProfile(), id: 'a', urlPatterns: ['https://*.ok.test/*', 'https://*.no.test/*'] },
    ];
    expect(await syncContentScripts(profiles)).toEqual(['https://*.ok.test/*']);
    const scripts = register.mock.calls[0]![0] as {
      id: string;
      world?: string;
      runAt: string;
      matches: string[];
    }[];
    expect(scripts.find((s) => s.world === 'MAIN')).toMatchObject({
      runAt: 'document_start',
      matches: ['https://*.ok.test/*'],
    });
  });
  it('registers nothing without permission', async () => {
    const register = vi.fn();
    g.chrome.permissions = { contains: vi.fn(async () => false) };
    g.chrome.scripting = {
      getRegisteredContentScripts: vi.fn(async () => []),
      unregisterContentScripts: vi.fn(),
      registerContentScripts: register,
    };
    expect(await syncContentScripts([{ ...defaultProfile(), urlPatterns: ['https://x/*'] }])).toEqual([]);
    expect(register).not.toHaveBeenCalled();
  });
});

describe('local stores', () => {
  it('metrics + recent usage', async () => {
    await recordMetric({ ts: 't', durationMs: 1, editedFields: 0, issueKey: 'A-1', aiUsed: true });
    expect(await getMetrics()).toHaveLength(1);
    await rememberUsage({ accountId: 'u', displayName: 'U' }, [{ key: 'S-1', summary: 's', status: 'x' }]);
    expect(await getRecent()).toEqual({
      assignees: [{ accountId: 'u', displayName: 'U' }],
      stories: [{ key: 'S-1', summary: 's' }],
    });
  });
  it('debug log redacts secrets', async () => {
    await log('jira', { auth: 'Bearer abcdefghijkl', ok: true });
    const l = await getLog();
    expect(l.at(-1)).toContain('Bearer ***');
  });
  it('session drafts (FR-19)', async () => {
    await saveSessionDraft({
      tabId: 3,
      windowId: 7,
      stage: 'review',
      testerNote: 'n',
      jira: { customFields: {} },
      openedAt: 1,
      updatedAt: 1,
    });
    expect((await getSessionDraft(3))?.testerNote).toBe('n');
    expect(await getSessionDraft(7)).toBeUndefined(); // keyed by tab, not window
    await clearSessionDraft(3);
    expect(await getSessionDraft(3)).toBeUndefined();
  });
});

describe('captureTab (FR-2, FR-3)', () => {
  it('returns PNG and full page context from the content script', async () => {
    g.chrome.tabs = {
      get: vi.fn(async () => ({ id: 3, windowId: 1, url: 'https://sit.shop.test/cart', title: 'Cart' })),
      captureVisibleTab: vi.fn(async (_w: number, o: { format: string }) =>
        o.format === 'png' ? 'data:image/png;base64,AAA' : '',
      ),
      sendMessage: vi.fn(async () => ({
        ok: true,
        data: {
          viewport: { width: 1280, height: 720, dpr: 2 },
          userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0.0.0',
          consoleErrors: [{ level: 'error', message: 'x', ts: 't' }],
          failedRequests: [],
        },
      })),
    };
    const r = await captureTab({ type: 'CAPTURE_TAB', tabId: 3 }, async () => 'SIT');
    expect(r.pngDataUrl).toBe('data:image/png;base64,AAA');
    expect(r.pageContext).toMatchObject({
      url: 'https://sit.shop.test/cart',
      title: 'Cart',
      environment: 'SIT',
      viewport: { width: 1280, height: 720, dpr: 2 },
      evidenceAvailable: true,
      browser: expect.stringContaining('130'),
    });
    expect(r.pageContext.capturedAt).toMatch(/[+-]\d\d:\d\d$/);
  });
  it('falls back to executeScript and explains capture failures', async () => {
    g.chrome.tabs = {
      get: vi.fn(async () => ({ id: 3, windowId: 1, url: 'https://a.test/', title: 'A' })),
      captureVisibleTab: vi.fn(async () => 'data:image/png;base64,B'),
      sendMessage: vi.fn(async () => {
        throw new Error('no receiver');
      }),
    };
    g.chrome.scripting = {
      executeScript: vi.fn(async () => [{ result: { width: 800, height: 600, dpr: 1, ua: 'UA' } }]),
    };
    const r = await captureTab({ type: 'CAPTURE_TAB', tabId: 3 }, async () => undefined);
    expect(r.pageContext).toMatchObject({
      evidenceAvailable: false,
      viewport: { width: 800, height: 600, dpr: 1 },
    });
    (g.chrome.tabs as C).captureVisibleTab = vi.fn(async () => {
      throw new Error('activeTab');
    });
    await expect(captureTab({ type: 'CAPTURE_TAB', tabId: 3 }, async () => undefined)).rejects.toMatchObject({
      kind: 'PermissionError',
    });
  });
});

describe('capture error classification', () => {
  it('detects restricted pages', async () => {
    const { isRestrictedUrl } = await import('@/background/capture');
    expect(isRestrictedUrl('chrome://extensions/')).toBe(true);
    expect(isRestrictedUrl('chrome://newtab/')).toBe(true);
    expect(isRestrictedUrl('https://chromewebstore.google.com/detail/x')).toBe(true);
    expect(isRestrictedUrl('https://shop.example.com/')).toBe(false);
  });
  it('maps raw Chrome errors to actionable codes', async () => {
    const { classifyCaptureError } = await import('@/background/capture');
    expect(classifyCaptureError("Either the '<all_urls>' or 'activeTab' permission is required.").code).toBe(
      'needs_grant',
    );
    expect(
      classifyCaptureError('This page cannot be scripted due to an ExtensionsSettings policy.').code,
    ).toBe('policy_blocked');
    expect(classifyCaptureError('weird').code).toBe('unknown');
  });
  it('refuses chrome:// pages before calling Chrome', async () => {
    const cap = vi.fn();
    g.chrome.tabs = {
      get: vi.fn(async () => ({ id: 1, windowId: 1, url: 'chrome://newtab/' })),
      captureVisibleTab: cap,
    };
    await expect(captureTab({ type: 'CAPTURE_TAB', tabId: 1 }, async () => undefined)).rejects.toMatchObject({
      code: 'restricted_page',
    });
    expect(cap).not.toHaveBeenCalled();
  });
});
