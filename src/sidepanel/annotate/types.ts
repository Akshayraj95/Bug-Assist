export type Tool = 'move' | 'arrow' | 'rect' | 'pen' | 'text' | 'blur';

export type Shape =
  | { id: string; type: 'arrow'; points: [number, number, number, number]; color: string; width: number }
  | { id: string; type: 'rect'; x: number; y: number; w: number; h: number; color: string; width: number }
  | { id: string; type: 'pen'; points: number[]; color: string; width: number }
  | { id: string; type: 'text'; x: number; y: number; text: string; color: string; size: number }
  | { id: string; type: 'blur'; x: number; y: number; w: number; h: number };

export function normRect<T extends { x: number; y: number; w: number; h: number }>(r: T): T {
  return {
    ...r,
    x: Math.min(r.x, r.x + r.w),
    y: Math.min(r.y, r.y + r.h),
    w: Math.abs(r.w),
    h: Math.abs(r.h),
  };
}

/** Move an annotation by (dx, dy) image pixels. Pure — unit tested. */
export function translateShape(s: Shape, dx: number, dy: number): Shape {
  switch (s.type) {
    case 'arrow':
      return { ...s, points: [s.points[0] + dx, s.points[1] + dy, s.points[2] + dx, s.points[3] + dy] };
    case 'pen':
      return { ...s, points: s.points.map((v, i) => v + (i % 2 ? dy : dx)) };
    default:
      return { ...s, x: s.x + dx, y: s.y + dy };
  }
}

/** Approximate bounding box in image pixels (text width estimated from character count). */
export function shapeBounds(s: Shape): { x: number; y: number; w: number; h: number } {
  switch (s.type) {
    case 'arrow':
    case 'pen': {
      const xs = s.points.filter((_, i) => i % 2 === 0);
      const ys = s.points.filter((_, i) => i % 2 === 1);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
    }
    case 'text':
      return {
        x: s.x - s.size * 0.25,
        y: s.y - s.size * 0.25,
        w: s.text.length * s.size * 0.62 + s.size * 0.5,
        h: s.size * 1.5,
      };
    default:
      return normRect(s);
  }
}

/** Human-readable name for lists and screen-reader announcements. */
export function describeShape(s: Shape, index: number): string {
  const n = index + 1;
  switch (s.type) {
    case 'text':
      return `${n}. Text “${s.text}”`;
    case 'arrow':
      return `${n}. Arrow`;
    case 'rect':
      return `${n}. Box`;
    case 'pen':
      return `${n}. Drawing`;
    case 'blur':
      return `${n}. Blur`;
  }
}
