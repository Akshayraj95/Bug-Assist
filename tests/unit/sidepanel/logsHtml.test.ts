import { describe, expect, it } from 'vitest';
import { logsHtml, textToBase64 } from '@/sidepanel/logs/logsHtml';

describe('logsHtml', () => {
  it('embeds the data safely and keeps the page self-contained', () => {
    const html = logsHtml({
      title: 'Cart </script><img src=x onerror=alert(1)>',
      entries: [{ kind: 'console', ts: 1, level: 'error', message: '<b>boom</b>', url: 'https://a.test/' }],
      generatedAt: 1,
    });
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).not.toContain('__RBA_DATA__');
    // No raw "<" from the data inside the JSON block, so it cannot close the script tag.
    const json = html.slice(
      html.indexOf('type="application/json">') + 24,
      html.indexOf('</script>', html.indexOf('application/json')),
    );
    expect(json).not.toContain('<');
    expect(JSON.parse(json).title).toContain('</script>');
    expect(html).not.toMatch(/<script[^>]+src=/);
    expect(html).not.toMatch(/<link[^>]+href=/);
  });
  it('adds the recording start so times are video offsets', () => {
    const html = logsHtml({
      title: 't',
      entries: [],
      recording: {
        blobKey: 'k',
        fileName: 'recording.webm',
        mimeType: 'video/webm',
        size: 10,
        durationMs: 8000,
        surface: 'browser',
        hasAudio: false,
        recordedAt: '2026-12-16T10:00:00.000Z',
      },
    });
    expect(html).toContain('"videoStart":' + Date.parse('2026-12-16T10:00:00.000Z'));
    expect(html).toContain('"name":"recording.webm"');
  });
  it('encodes UTF-8 text as base64', () => {
    expect(atob(textToBase64('ok'))).toBe('ok');
    expect(textToBase64('“é”')).toBe(btoa(String.fromCharCode(...new TextEncoder().encode('“é”'))));
  });
});
