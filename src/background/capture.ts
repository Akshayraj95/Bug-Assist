// FR-2, FR-3: capture visible tab and collect page context. NFR-2: downscale for the LLM.
import { LIMITS } from '@/shared/constants';
import { PermissionError } from '@/shared/errors';
import type { MessageOf, Response } from '@/shared/messages';
import type { PageContext } from '@/shared/types';
import { isoWithOffset, parseBrowserAndOs } from '@/shared/util';
import { toB64 } from './storage/crypto';

export async function captureTab(
  msg: MessageOf<'CAPTURE_TAB'>,
  resolveEnv: (url: string) => Promise<string | undefined>,
): Promise<Response<'CAPTURE_TAB'>> {
  const tab = await chrome.tabs.get(msg.tabId);
  const url = tab.url ?? tab.pendingUrl ?? '';
  if (isRestrictedUrl(url)) {
    throw new PermissionError(
      'Chrome does not let extensions capture this page (browser pages, the New Tab page and the Chrome Web Store are protected). Open the web app you are testing, then click Capture.',
      'restricted_page',
      url,
    );
  }
  let pngDataUrl: string;
  // Chrome allows ~2 captures per second; quick "Add screenshot" clicks wait briefly and retry.
  for (let attempt = 0; ; attempt++) {
    try {
      pngDataUrl = await chrome.tabs.captureVisibleTab(msg.windowId ?? tab.windowId, { format: 'png' });
      break;
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (/MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND/.test(m) && attempt < 3) {
        await new Promise((r) => setTimeout(r, 600));
        continue;
      }
      throw classifyCaptureError(m);
    }
  }
  const pageContext = await collectContext(tab, resolveEnv);
  return { pngDataUrl, pageContext };
}

export async function collectContext(
  tab: chrome.tabs.Tab,
  resolveEnv: (url: string) => Promise<string | undefined>,
): Promise<PageContext> {
  const url = tab.url ?? tab.pendingUrl ?? '';
  let viewport = { width: tab.width ?? 0, height: tab.height ?? 0, dpr: 1 };
  let userAgent = navigator.userAgent;
  let consoleErrors: PageContext['consoleErrors'] = [];
  let failedRequests: PageContext['failedRequests'] = [];
  let evidenceAvailable = false;
  let appContext: Record<string, unknown> | undefined;

  // Buffered evidence from the registered content script (only when host permission was granted).
  try {
    const r = (await chrome.tabs.sendMessage(tab.id!, { type: 'GET_PAGE_CONTEXT' })) as
      | {
          ok: true;
          data: {
            viewport: PageContext['viewport'];
            userAgent: string;
            consoleErrors: PageContext['consoleErrors'];
            failedRequests: PageContext['failedRequests'];
            appContext?: Record<string, unknown>;
          };
        }
      | undefined;
    if (r?.ok) {
      ({ viewport, userAgent, consoleErrors, failedRequests, appContext } = r.data);
      evidenceAvailable = true;
    }
  } catch {
    /* no content script in this tab */
  }
  // Viewport/DPR via activeTab one-off injection when the content script is absent.
  if (!evidenceAvailable && tab.id !== undefined) {
    try {
      const [res] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => ({
          width: window.innerWidth,
          height: window.innerHeight,
          dpr: window.devicePixelRatio,
          ua: navigator.userAgent,
        }),
      });
      const v = res?.result as { width: number; height: number; dpr: number; ua: string } | undefined;
      if (v) {
        viewport = { width: v.width, height: v.height, dpr: v.dpr };
        userAgent = v.ua;
      }
    } catch {
      /* e.g. chrome:// pages */
    }
  }
  const { browser, os } = await browserAndOs(userAgent);
  return {
    url,
    title: tab.title ?? '',
    userAgent,
    browser,
    os,
    viewport,
    capturedAt: isoWithOffset(),
    environment: await resolveEnv(url),
    consoleErrors,
    failedRequests,
    evidenceAvailable,
    ...(appContext ? { appContext } : {}),
  };
}

async function browserAndOs(ua: string): Promise<{ browser: string; os: string }> {
  const fallback = parseBrowserAndOs(ua);
  type UAData = {
    getHighEntropyValues(h: string[]): Promise<{
      fullVersionList?: { brand: string; version: string }[];
      platform?: string;
      platformVersion?: string;
    }>;
  };
  const uad = (navigator as unknown as { userAgentData?: UAData }).userAgentData;
  if (!uad) return fallback;
  try {
    const h = await uad.getHighEntropyValues(['fullVersionList', 'platform', 'platformVersion']);
    const brand = h.fullVersionList?.find((b) => /Chrome|Edge/.test(b.brand) && !/Not/.test(b.brand));
    let os = fallback.os;
    if (h.platform === 'Windows' && h.platformVersion)
      os = Number(h.platformVersion.split('.')[0]) >= 13 ? 'Windows 11' : 'Windows 10';
    else if (h.platform === 'macOS' && h.platformVersion) os = `macOS ${h.platformVersion}`;
    return {
      browser: brand ? `${brand.brand.replace('Google ', '')} ${brand.version}` : fallback.browser,
      os,
    };
  } catch {
    return fallback;
  }
}

/** Downscale a PNG data URL so the longest side ≤ maxSide (NFR-2). Returns base64 (no prefix). */
export async function downscalePng(
  base64: string,
  maxSide: number = LIMITS.llmImageMaxSide,
): Promise<string> {
  const blob = await (await fetch(`data:image/png;base64,${base64}`)).blob();
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  if (scale >= 1) {
    bmp.close();
    return base64;
  }
  const w = Math.round(bmp.width * scale);
  const h = Math.round(bmp.height * scale);
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const out = await canvas.convertToBlob({ type: 'image/png' });
  return toB64(await out.arrayBuffer());
}

/** Pages Chrome never lets extensions capture or script. */
export function isRestrictedUrl(url: string): boolean {
  if (!url) return false;
  return (
    /^(chrome|chrome-extension|chrome-untrusted|edge|about|devtools|view-source|chrome-search):/i.test(url) ||
    /^https:\/\/(chrome\.google\.com\/webstore|chromewebstore\.google\.com)\//i.test(url)
  );
}

/** Turn Chrome's raw captureVisibleTab error into an actionable message. */
export function classifyCaptureError(raw: string): PermissionError {
  if (/policy/i.test(raw))
    return new PermissionError(
      "Your organisation's Chrome policy blocks extensions on this site, so it cannot be captured. Ask IT to allow R.Bug Assist on this domain, or use Fill manually and attach a screenshot in Jira.",
      'policy_blocked',
      raw,
    );
  if (/activeTab|all_urls|permission/i.test(raw))
    return new PermissionError(
      'Chrome has not given the extension access to this tab yet. Click "Allow capture on all sites" below (one-time), or click the R.Bug Assist toolbar icon while on this page and then Capture.',
      'needs_grant',
      raw,
    );
  return new PermissionError(
    'Chrome could not capture this tab. Make sure the page is visible (not minimised), then try again.',
    'unknown',
    raw,
  );
}
