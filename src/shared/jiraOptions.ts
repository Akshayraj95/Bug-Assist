// Priority options differ per Jira project ("board"): priority schemes are configured per project + issue type.
// These helpers read the real options from createmeta and map the AI's generic suggestion (High…) onto them. Pure — shared by the panel and the service worker, unit tested.
import type { FieldMeta } from './types';

/** Display names of a field's allowed values, in Jira's order (highest first for priorities). */
export function optionNames(m: FieldMeta | undefined): string[] {
  return [...new Set((m?.allowedValues ?? []).map((a) => (a.name ?? a.value ?? '').trim()).filter(Boolean))];
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Map a suggested value onto the board's options:
 * exact (case-insensitive) → same letters/digits → one contains the other ("High" ↔ "P2 - High") →
 * same position on the scale (2nd of 5 generic levels → 2nd-highest option). Empty options → undefined.
 */
export function matchOption(value: string, options: string[], scale: readonly string[]): string | undefined {
  if (!options.length) return undefined;
  const v = value.trim();
  if (!v) return undefined;
  const exact = options.find((o) => o.toLowerCase() === v.toLowerCase());
  if (exact) return exact;
  const nv = norm(v);
  const same = options.find((o) => norm(o) === nv);
  if (same) return same;
  // A whole word: "High" → "P2 - High" (not "P1 - Highest").
  const lv = v.toLowerCase();
  const word = options.find((o) =>
    o
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .includes(lv),
  );
  if (word) return word;
  if (nv.length >= 3) {
    const contains = options.find(
      (o) => norm(o).includes(nv) || (norm(o).length >= 3 && nv.includes(norm(o))),
    );
    if (contains) return contains;
  }
  const idx = scale.findIndex((s) => s.toLowerCase() === v.toLowerCase());
  if (idx >= 0 && scale.length > 1) {
    return options[Math.round((idx / (scale.length - 1)) * (options.length - 1))];
  }
  return options[Math.floor((options.length - 1) / 2)];
}
