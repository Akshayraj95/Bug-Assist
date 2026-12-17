// FR-11: irreversible blur. Replaces every pixel in a block with the block average, so the original
// pixel values cannot be recovered from the exported PNG. Pure — unit tested.
export function pixelateRegion(
  data: Uint8ClampedArray,
  imgWidth: number,
  imgHeight: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  block: number,
): void {
  const x0 = Math.max(0, Math.floor(rx));
  const y0 = Math.max(0, Math.floor(ry));
  const x1 = Math.min(imgWidth, Math.ceil(rx + rw));
  const y1 = Math.min(imgHeight, Math.ceil(ry + rh));
  const b = Math.max(2, Math.round(block));
  for (let by = y0; by < y1; by += b) {
    for (let bx = x0; bx < x1; bx += b) {
      const ex = Math.min(bx + b, x1);
      const ey = Math.min(by + b, y1);
      let r = 0,
        g = 0,
        bl = 0,
        n = 0;
      for (let y = by; y < ey; y++)
        for (let x = bx; x < ex; x++) {
          const i = (y * imgWidth + x) * 4;
          r += data[i]!;
          g += data[i + 1]!;
          bl += data[i + 2]!;
          n++;
        }
      // Quantise the average a little more so neighbouring blocks don't leak gradients.
      const q = (v: number) => Math.round(v / n / 8) * 8;
      const R = q(r),
        G = q(g),
        B = q(bl);
      for (let y = by; y < ey; y++)
        for (let x = bx; x < ex; x++) {
          const i = (y * imgWidth + x) * 4;
          data[i] = R;
          data[i + 1] = G;
          data[i + 2] = B;
          data[i + 3] = 255;
        }
    }
  }
}

export function blockSizeFor(imgWidth: number): number {
  return Math.max(12, Math.round(imgWidth / 80));
}
