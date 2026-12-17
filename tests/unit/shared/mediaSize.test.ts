import { describe, expect, it } from 'vitest';
import { embedSize, imageSize } from '@/shared/mediaSize';
import { embed } from '@/background/jira/wiki';
import { commentWiki } from '@/background/jira/issues';

const png = (w: number, h: number) => {
  const b = new Uint8Array(24);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
};
const jpeg = (w: number, h: number) =>
  new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xe0,
    0,
    4,
    0,
    0,
    0xff,
    0xc0,
    0,
    11,
    8,
    h >> 8,
    h & 255,
    w >> 8,
    w & 255,
    3,
    0,
    0,
  ]);

describe('imageSize', () => {
  it('reads PNG and JPEG sizes from the header', () => {
    expect(imageSize(png(2294, 1464))).toEqual({ width: 2294, height: 1464 });
    expect(imageSize(jpeg(1280, 720))).toEqual({ width: 1280, height: 720 });
  });
  it('returns undefined for anything else', () => {
    expect(imageSize(new Uint8Array([1, 2, 3, 4]))).toBeUndefined();
    expect(imageSize(png(0, 10))).toBeUndefined();
  });
});

describe('sized embeds (Jira needs width and height together)', () => {
  it('keeps the aspect ratio, at most 1000px wide', () => {
    expect(embedSize({ width: 2294, height: 1464 })).toEqual({ width: 1000, height: 638 });
    expect(embedSize({ width: 800, height: 450 })).toEqual({ width: 800, height: 450 });
  });
  it('writes width and height, or nothing when the size is unknown', () => {
    expect(embed({ name: 'rec.webm', width: 1920, height: 1080 })).toBe('!rec.webm|width=1000,height=563!');
    expect(embed({ name: 'shot.png' })).toBe('!shot.png!');
    expect(embed({ name: 'a|b!.png', width: 10 })).toBe('!ab.png!');
  });
  it('sizes evidence in comments', () => {
    expect(
      commentWiki('', [{ fileName: 'ev.png', mimeType: 'image/png', width: 1600, height: 900 }]),
    ).toContain('!ev.png|width=1000,height=563!');
  });
});
