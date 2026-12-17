// Flatten base image + shapes into a PNG (FR-9). Blur regions are pixelated in the real pixels (FR-11).
import { blockSizeFor, pixelateRegion } from './pixelate';
import { normRect, type Shape } from './types';

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load screenshot'));
    img.src = src;
  });
}

export function drawArrow(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  width: number,
) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const head = Math.max(12, width * 4);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2 - Math.cos(angle) * head * 0.6, y2 - Math.sin(angle) * head * 0.6);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 7), y2 - head * Math.sin(angle - Math.PI / 7));
  ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 7), y2 - head * Math.sin(angle + Math.PI / 7));
  ctx.closePath();
  ctx.fill();
}

/** Pixelated copy of the whole image, used for the live blur preview. */
export function pixelatedCanvas(img: HTMLImageElement): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, c.width, c.height);
  pixelateRegion(d.data, c.width, c.height, 0, 0, c.width, c.height, blockSizeFor(c.width));
  ctx.putImageData(d, 0, 0);
  return c;
}

export async function flatten(src: string, shapes: Shape[]): Promise<string> {
  const img = await loadImage(src);
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  // Blur first, on the real pixels, so annotations stay readable on top.
  for (const s of shapes) {
    if (s.type !== 'blur') continue;
    const r = normRect(s);
    if (r.w < 1 || r.h < 1) continue;
    const x = Math.max(0, Math.floor(r.x));
    const y = Math.max(0, Math.floor(r.y));
    const w = Math.min(c.width - x, Math.ceil(r.w));
    const h = Math.min(c.height - y, Math.ceil(r.h));
    if (w <= 0 || h <= 0) continue;
    const d = ctx.getImageData(x, y, w, h);
    pixelateRegion(d.data, w, h, 0, 0, w, h, blockSizeFor(c.width));
    ctx.putImageData(d, x, y);
  }
  for (const s of shapes) {
    switch (s.type) {
      case 'rect': {
        const r = normRect(s);
        ctx.strokeStyle = s.color;
        ctx.lineWidth = s.width;
        ctx.strokeRect(r.x, r.y, r.w, r.h);
        break;
      }
      case 'arrow':
        drawArrow(ctx, ...s.points, s.color, s.width);
        break;
      case 'pen':
        ctx.strokeStyle = s.color;
        ctx.lineWidth = s.width;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        for (let i = 0; i < s.points.length; i += 2) {
          if (i === 0) ctx.moveTo(s.points[0]!, s.points[1]!);
          else ctx.lineTo(s.points[i]!, s.points[i + 1]!);
        }
        ctx.stroke();
        break;
      case 'text': {
        ctx.font = `bold ${s.size}px system-ui, sans-serif`;
        ctx.textBaseline = 'top';
        const m = ctx.measureText(s.text);
        const pad = s.size * 0.25;
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.fillRect(s.x - pad, s.y - pad, m.width + pad * 2, s.size + pad * 2);
        ctx.fillStyle = s.color;
        ctx.fillText(s.text, s.x, s.y);
        break;
      }
    }
  }
  return c.toDataURL('image/png');
}
