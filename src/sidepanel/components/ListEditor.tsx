// FR-17: list editor for steps / preconditions / test data. Reorder with buttons (WCAG 2.5.7: no dragging).
import { useId, useRef } from 'react';
import { Icon } from './Icon';

export default function ListEditor({
  label,
  items,
  onChange,
  numbered,
  error,
  addLabel = 'Add',
  required,
}: {
  label: string;
  items: string[];
  onChange: (v: string[]) => void;
  numbered?: boolean;
  error?: string;
  addLabel?: string;
  required?: boolean;
}) {
  const id = useId();
  const listRef = useRef<HTMLOListElement>(null);
  const focusItem = (i: number) =>
    setTimeout(() => listRef.current?.querySelectorAll('textarea')[i]?.focus(), 0);
  const update = (i: number, v: string) => onChange(items.map((x, j) => (j === i ? v : x)));
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= items.length) return;
    const next = [...items];
    [next[i], next[j]] = [next[j]!, next[i]!];
    onChange(next);
    focusItem(j);
  };
  return (
    <fieldset aria-describedby={error ? `${id}-err` : undefined}>
      <legend className="label">
        {label}
        {required && <span className="req">(required)</span>}
      </legend>
      {items.length === 0 && <p className="hint mb-1">None yet.</p>}
      <ol ref={listRef} className="space-y-1.5">
        {items.map((it, i) => (
          <li key={i} className="group flex items-start gap-1.5">
            {numbered && (
              <span
                className="mt-2 w-5 shrink-0 text-right text-xs font-semibold tabular-nums text-fg-muted"
                aria-hidden
              >
                {i + 1}.
              </span>
            )}
            <textarea
              rows={1}
              aria-label={`${label} item ${i + 1}`}
              aria-invalid={!!error && !it.trim()}
              className="input min-h-[36px] flex-1 resize-y"
              value={it}
              onChange={(e) => update(i, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  const next = [...items];
                  next.splice(i + 1, 0, '');
                  onChange(next);
                  focusItem(i + 1);
                }
              }}
            />
            <div className="flex shrink-0">
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm"
                aria-label={`Move item ${i + 1} up`}
                disabled={i === 0}
                onClick={() => move(i, -1)}
              >
                <Icon name="up" />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm"
                aria-label={`Move item ${i + 1} down`}
                disabled={i === items.length - 1}
                onClick={() => move(i, 1)}
              >
                <Icon name="down" />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm"
                aria-label={`Remove item ${i + 1}`}
                onClick={() => {
                  onChange(items.filter((_, j) => j !== i));
                  focusItem(Math.max(0, i - 1));
                }}
              >
                <Icon name="x" />
              </button>
            </div>
          </li>
        ))}
      </ol>
      <button
        type="button"
        className="btn btn-ghost btn-sm mt-1 text-primary"
        onClick={() => {
          onChange([...items, '']);
          focusItem(items.length);
        }}
      >
        <Icon name="plus" /> {addLabel}
      </button>
      {error && (
        <p className="err mt-1" id={`${id}-err`}>
          <Icon name="error" className="mt-px h-3.5 w-3.5" />
          {error}
        </p>
      )}
    </fieldset>
  );
}
