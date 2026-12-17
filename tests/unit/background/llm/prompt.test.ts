import { describe, expect, it } from 'vitest';
import { buildPrompt, buildRepairMessage } from '@/background/llm/prompt';
import { defaultProfile } from '@/shared/defaults';
import type { DraftRequest } from '@/shared/types';

function req(over: Partial<DraftRequest> = {}): DraftRequest {
  const profile = {
    ...defaultProfile(),
    appContext: 'B2B storefront',
    glossary: [{ term: 'PLP', meaning: 'Product listing page' }],
    modules: [{ name: 'Mini cart' }],
  };
  return {
    screenshots: [{ mimeType: 'image/png', base64: 'AAA' }],
    profile,
    testerNote: 'mini cart qty not updating',
    pageContext: {
      url: 'https://shop.test/plp?email=a@b.com',
      title: 'PLP',
      userAgent: 'UA',
      browser: 'Chrome 130',
      os: 'Windows 11',
      viewport: { width: 1280, height: 720, dpr: 1 },
      capturedAt: '2026-11-10T10:00:00.000+05:30',
      environment: 'SIT',
      consoleErrors: Array.from({ length: 15 }, (_, i) => ({
        level: 'error' as const,
        message: `err ${i} ` + 'x'.repeat(400),
        ts: 't',
      })),
      failedRequests: [
        {
          method: 'POST',
          url: 'https://shop.test/api/cart?token=secret',
          status: 500,
          durationMs: 120,
          ts: 't',
        },
      ],
      evidenceAvailable: true,
    },
    ...over,
  };
}

describe('buildPrompt (FR-12)', () => {
  it('includes all five inputs and rules', () => {
    const p = buildPrompt(req());
    expect(p.system).toContain('Use ONLY what is visible');
    expect(p.system).toContain('B2B storefront');
    expect(p.system).toContain('PLP: Product listing page');
    expect(p.system).toContain('Mini cart');
    expect(p.system).toContain('SUMMARY FORMAT: [{module}] {short description}');
    expect(p.user).toContain('Tester note: mini cart qty not updating');
    expect(p.user).toContain('Environment: SIT, Chrome 130 on Windows 11, viewport 1280x720');
    expect(p.user).toContain('[1 screenshot image(s) attached]');
  });
  it('strips query values from URLs', () => {
    const p = buildPrompt(req());
    expect(p.user).not.toContain('a@b.com');
    expect(p.user).not.toContain('secret');
    expect(p.user).toContain('?email=');
  });
  it('limits console errors to 10, most recent first, 300 chars each', () => {
    const p = buildPrompt(req());
    const lines = p.user.split('\n').filter((l) => l.startsWith('- [error]'));
    expect(lines).toHaveLength(10);
    expect(lines[0]).toContain('err 14');
    expect(lines.every((l) => l.length <= 300 + '- [error] '.length)).toBe(true);
  });
  it('keeps the context block under 6000 chars', () => {
    const big = req();
    big.pageContext.title = 'T'.repeat(10000);
    expect(buildPrompt(big).user.length).toBeLessThan(6000 + 500);
  });
  it('omits logs when the profile disables them (SEC-6)', () => {
    const r = req();
    r.profile.sendLogsToLlm = false;
    const p = buildPrompt(r);
    expect(p.user).not.toContain('err 1');
    expect(p.user).toContain('(not shared)');
  });
  it('adds an extra instruction', () =>
    expect(buildPrompt(req({ extraInstruction: 'more detail' })).user).toContain(
      'Extra instruction: more detail',
    ));
  it('repair message carries the error and output', () => {
    const m = buildRepairMessage('{bad', 'severity: invalid');
    expect(m).toContain('severity: invalid');
    expect(m).toContain('{bad');
  });
});

describe('buildPrompt without a screenshot', () => {
  it('tells the model to rely on the note', () => {
    const p = buildPrompt(req({ screenshots: [] }));
    expect(p.system).toContain('No screenshot is available');
    expect(p.user).toContain('[No screenshot attached]');
  });
});
