import { describe, expect, it } from 'vitest';
import { dataUrlToBlob, screenshotFileName, shapesOf } from '@/sidepanel/shots';

describe('screenshots helpers', () => {
  it('names one screenshot plainly and several with their position', () => {
    expect(screenshotFileName('2026-11-30T10:15:02.000Z', 0, 1)).toBe('screenshot-2026-11-30-10-15-02.png');
    expect(screenshotFileName('2026-11-30T10:15:02.000Z', 1, 3)).toBe(
      'screenshot-2-of-3-2026-11-30-10-15-02.png',
    );
  });
  it('decodes a data URL to a typed blob', async () => {
    const b = dataUrlToBlob('data:image/png;base64,' + btoa('abc'));
    expect(b.type).toBe('image/png');
    expect(b.size).toBe(3);
  });
  it('tolerates bad annotation JSON', () =>
    expect(shapesOf({ id: '1', blobKey: 'k', annotationsJson: '{oops', capturedAt: '' })).toEqual([]));
});
