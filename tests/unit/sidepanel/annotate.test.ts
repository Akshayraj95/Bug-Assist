import { describe, expect, it } from 'vitest';
import { commit, initHistory, redo, undo } from '@/sidepanel/annotate/history';
import { pixelateRegion } from '@/sidepanel/annotate/pixelate';
import * as T from '@/sidepanel/screens/Settings/profileText';

describe('history (FR-10)', () => {
  it('undo/redo', () => {
    let h = initHistory<number[]>([]);
    h = commit(h, [1]);
    h = commit(h, [1, 2]);
    h = undo(h);
    expect(h.present).toEqual([1]);
    h = redo(h);
    expect(h.present).toEqual([1, 2]);
    h = undo(undo(undo(h)));
    expect(h.present).toEqual([]);
  });
  it('keeps at most 20 undo steps', () => {
    let h = initHistory(0);
    for (let i = 1; i <= 30; i++) h = commit(h, i);
    expect(h.past).toHaveLength(20);
    for (let i = 0; i < 25; i++) h = undo(h);
    expect(h.present).toBe(10);
  });
  it('commit clears redo', () => expect(commit(undo(commit(initHistory(0), 1)), 5).future).toEqual([]));
});

describe('pixelate (FR-11 irreversible blur)', () => {
  it('replaces every pixel in each block with one value', () => {
    const w = 16,
      h = 16;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      data[i * 4] = (i * 37) % 256; // high-entropy "text"
      data[i * 4 + 1] = (i * 91) % 256;
      data[i * 4 + 2] = (i * 13) % 256;
      data[i * 4 + 3] = 255;
    }
    const before = data.slice();
    pixelateRegion(data, w, h, 0, 0, 8, 8, 8);
    const block = new Set<string>();
    for (let y = 0; y < 8; y++)
      for (let x = 0; x < 8; x++)
        block.add(Array.from(data.slice((y * w + x) * 4, (y * w + x) * 4 + 3)).join(','));
    expect(block.size).toBe(1); // 64 distinct inputs → 1 output: not recoverable
    // Outside the region untouched.
    expect(Array.from(data.slice((10 * w + 10) * 4, (10 * w + 10) * 4 + 4))).toEqual(
      Array.from(before.slice((10 * w + 10) * 4, (10 * w + 10) * 4 + 4)),
    );
  });
});

describe('profile text helpers', () => {
  it('round-trips', () => {
    expect(T.textToGlossary('PLP: Product listing page\nSKU:Stock unit')).toEqual([
      { term: 'PLP', meaning: 'Product listing page' },
      { term: 'SKU', meaning: 'Stock unit' },
    ]);
    expect(T.textToModules('Mini cart | Mini cart | /cart\nSearch')).toEqual([
      { name: 'Mini cart', jiraComponent: 'Mini cart', urlHint: '/cart' },
      { name: 'Search', jiraComponent: undefined, urlHint: undefined },
    ]);
    expect(T.modulesToText([{ name: 'Search' }])).toBe('Search');
    expect(T.textToEnvs('SIT | https://sit/*')).toEqual([{ name: 'SIT', urlPattern: 'https://sit/*' }]);
    expect(T.textToMap('severity=customfield_1\nbad')).toEqual({ severity: 'customfield_1' });
  });
});

import {
  elapsedMs,
  extensionFor,
  formatBytes,
  formatDuration,
  pickMimeType,
  recordingFileName,
  spokenDuration,
  surfaceLabel,
} from '@/sidepanel/recording/format';

describe('recording format helpers', () => {
  it('prefers MP4 then WebM', () => {
    expect(pickMimeType((t) => t.startsWith('video/mp4'))).toMatch(/^video\/mp4/);
    expect(pickMimeType((t) => t === 'video/webm;codecs=vp8,opus')).toBe('video/webm;codecs=vp8,opus');
    expect(pickMimeType(() => false)).toBe('video/webm');
    expect(extensionFor('video/mp4;codecs=avc1')).toBe('mp4');
    expect(extensionFor('video/webm')).toBe('webm');
  });
  it('formats durations, sizes and names', () => {
    expect(formatDuration(65_000)).toBe('1:05');
    expect(formatDuration(3_725_000)).toBe('1:02:05');
    expect(spokenDuration(61_000)).toBe('1 minute 1 second');
    expect(formatBytes(1536)).toBe('2 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(recordingFileName('2026-11-20T10:11:12.000Z', 'video/mp4')).toBe(
      'recording-2026-11-20-10-11-12.mp4',
    );
    expect(surfaceLabel('monitor')).toBe('Entire screen');
  });
  it('excludes paused time (no cap on length)', () => {
    expect(elapsedMs(0, 2000, null, 10_000)).toBe(8000);
    expect(elapsedMs(0, 0, 4000, 10_000)).toBe(4000);
  });
});

import { describeShape, shapeBounds, translateShape } from '@/sidepanel/annotate/types';

describe('moving annotations', () => {
  it('translates every shape type', () => {
    expect(
      translateShape({ id: 't', type: 'text', x: 10, y: 20, text: 'Bug', color: '#f00', size: 20 }, 5, -5),
    ).toMatchObject({ x: 15, y: 15 });
    expect(
      translateShape({ id: 'a', type: 'arrow', points: [0, 0, 10, 10], color: '#f00', width: 3 }, 1, 2),
    ).toMatchObject({ points: [1, 2, 11, 12] });
    expect(
      translateShape({ id: 'p', type: 'pen', points: [0, 0, 5, 5, 9, 1], color: '#f00', width: 3 }, 10, 100),
    ).toMatchObject({ points: [10, 100, 15, 105, 19, 101] });
    expect(translateShape({ id: 'b', type: 'blur', x: 0, y: 0, w: 5, h: 5 }, 3, 3)).toMatchObject({
      x: 3,
      y: 3,
      w: 5,
      h: 5,
    });
  });
  it('computes bounds and names', () => {
    expect(shapeBounds({ id: 'a', type: 'arrow', points: [10, 40, 30, 20], color: '', width: 1 })).toEqual({
      x: 10,
      y: 20,
      w: 20,
      h: 20,
    });
    expect(
      shapeBounds({ id: 'r', type: 'rect', x: 10, y: 10, w: -5, h: 5, color: '', width: 1 }),
    ).toMatchObject({ x: 5, w: 5 });
    expect(
      describeShape({ id: 't', type: 'text', x: 0, y: 0, text: 'Qty wrong', color: '', size: 10 }, 0),
    ).toBe('1. Text “Qty wrong”');
  });
});

import { applyPause, type RecState } from '@/shared/recording';

describe('offscreen recording state', () => {
  const s: RecState = {
    status: 'recording',
    tabId: 1,
    startedAt: 0,
    pausedTotal: 0,
    pausedAt: null,
    surface: 'monitor',
    hidePanel: true,
  };
  it('tracks paused time and auto-pause', () => {
    const p = applyPause(s, 'paused', 10_000, true);
    expect(p).toMatchObject({ status: 'paused', pausedAt: 10_000, autoPaused: true });
    expect(applyPause(p, 'paused', 12_000)).toBe(p); // idempotent
    const r = applyPause(p, 'resumed', 15_000);
    expect(r).toMatchObject({ status: 'recording', pausedTotal: 5000, pausedAt: null, autoPaused: false });
    expect(applyPause(r, 'resumed', 16_000)).toBe(r);
  });
});
