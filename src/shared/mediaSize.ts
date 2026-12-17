// Pixel size of an image from its first bytes (PNG / JPEG / GIF / WebP), without decoding it. Used to give Jira
// both width and height for embedded media: with a width alone Jira guesses the height, which squeezes images and
// lets the video player overlap the screenshot above it. Pure — unit tested.

export interface MediaSize {
  width: number;
  height: number;
}

export function imageSize(bytes: Uint8Array): MediaSize | undefined {
  const b = bytes;
  const u16 = (i: number) => (b[i]! << 8) | b[i + 1]!;
  const u32 = (i: number) => ((b[i]! << 24) >>> 0) + (b[i + 1]! << 16) + (b[i + 2]! << 8) + b[i + 3]!;
  const ok = (s: MediaSize) => (s.width > 0 && s.height > 0 ? s : undefined);
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47)
    return ok({ width: u32(16), height: u32(20) });
  if (b.length >= 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46)
    return ok({ width: b[6]! | (b[7]! << 8), height: b[8]! | (b[9]! << 8) });
  if (
    b.length >= 30 &&
    b[0] === 0x52 &&
    b[8] === 0x57 &&
    b[12] === 0x56 &&
    b[13] === 0x50 &&
    b[14] === 0x38
  ) {
    const kind = String.fromCharCode(b[15]!);
    if (kind === ' ')
      return ok({ width: (b[26]! | (b[27]! << 8)) & 0x3fff, height: (b[28]! | (b[29]! << 8)) & 0x3fff });
    if (kind === 'L')
      return ok({
        width: 1 + (b[21]! | ((b[22]! & 0x3f) << 8)),
        height: 1 + (((b[22]! >> 6) | (b[23]! << 2) | ((b[24]! & 0x0f) << 10)) >>> 0),
      });
    if (kind === 'X')
      return ok({
        width: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)),
        height: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)),
      });
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return undefined;
      const m = b[i + 1]!;
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
        return ok({ width: u16(i + 7), height: u16(i + 5) });
      i += 2 + u16(i + 2);
    }
  }
  return undefined;
}

/** Largest width an embed asks Jira for; Jira also fits it to the description's column. */
export const EMBED_MAX_WIDTH = 1000;

/** Size to ask Jira for: the real aspect ratio, at most EMBED_MAX_WIDTH wide. */
export function embedSize(s: MediaSize | undefined, max = EMBED_MAX_WIDTH): MediaSize | undefined {
  if (!s || !(s.width > 0) || !(s.height > 0)) return undefined;
  const width = Math.min(Math.round(s.width), max);
  return { width, height: Math.max(1, Math.round((s.height * width) / s.width)) };
}
