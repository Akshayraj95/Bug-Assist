// Accessible async combobox (WAI-ARIA 1.2 combobox pattern) with debounce. Used by FR-21 / FR-22 pickers.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Icon, Spinner } from './Icon';

export interface ComboboxProps<T> {
  label: string;
  value: T | null;
  getKey: (t: T) => string;
  getLabel: (t: T) => string;
  renderItem?: (t: T) => ReactNode;
  search: (q: string) => Promise<T[]>;
  onSelect: (t: T | null) => void;
  placeholder?: string;
  debounceMs?: number;
  /** Items shown before the user types (e.g. recent, or a server default list). */
  initialItems?: T[];
  /** Extra fixed options shown at the top (e.g. Unassigned). */
  extraOptions?: { label: string; onSelect: () => void }[];
  disabled?: boolean;
  error?: string;
  hint?: string;
}

export default function Combobox<T>(p: ComboboxProps<T>) {
  const id = useId();
  const listId = `${id}-list`;
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<T[]>([]);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);
  const debounce = p.debounceMs ?? 400;
  const { search } = p;

  useEffect(() => {
    if (!open) return;
    if (timer.current) clearTimeout(timer.current);
    const mySeq = ++seq.current;
    timer.current = setTimeout(
      async () => {
        setLoading(true);
        setErr('');
        try {
          const r = await search(query);
          if (mySeq === seq.current) {
            setItems(r);
            setActive(0);
          }
        } catch (e) {
          if (mySeq === seq.current) setErr(e instanceof Error ? e.message : String(e));
        } finally {
          if (mySeq === seq.current) setLoading(false);
        }
      },
      query ? debounce : 0,
    );
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [query, open, search, debounce]);

  const extras = p.extraOptions ?? [];
  const initial =
    !query && p.initialItems?.length
      ? p.initialItems.filter((i) => !items.some((x) => p.getKey(x) === p.getKey(i)))
      : [];
  const all: { key: string; node: ReactNode; select: () => void }[] = [
    ...extras.map((e) => ({
      key: `extra:${e.label}`,
      node: <span className="text-fg-muted">{e.label}</span>,
      select: e.onSelect,
    })),
    ...initial.map((t) => ({
      key: `recent:${p.getKey(t)}`,
      node: (
        <span>
          {p.renderItem ? p.renderItem(t) : p.getLabel(t)}{' '}
          <span className="text-xs text-fg-muted">· recent</span>
        </span>
      ),
      select: () => p.onSelect(t),
    })),
    ...items.map((t) => ({
      key: p.getKey(t),
      node: p.renderItem ? p.renderItem(t) : p.getLabel(t),
      select: () => p.onSelect(t),
    })),
  ];

  const choose = (i: number) => {
    all[i]?.select();
    setOpen(false);
    setQuery('');
  };
  const describedBy =
    [p.error ? `${id}-err` : '', p.hint ? `${id}-hint` : ''].filter(Boolean).join(' ') || undefined;

  return (
    <div className="relative">
      <label className="label" htmlFor={id}>
        {p.label}
      </label>
      {p.value && !open ? (
        <div
          className={`flex min-h-[36px] items-center justify-between gap-2 rounded-lg border bg-surface-2 py-0.5 pl-3 pr-0.5 ${p.error ? 'border-danger' : 'border-line-strong'}`}
        >
          <span className="truncate text-sm" id={`${id}-value`}>
            {p.getLabel(p.value)}
          </span>
          <span className="flex shrink-0">
            <button
              type="button"
              id={id}
              className="btn btn-ghost btn-sm"
              onClick={() => setOpen(true)}
              disabled={p.disabled}
              aria-label={`Change ${p.label}`}
              aria-describedby={`${id}-value`}
            >
              Change
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm"
              aria-label={`Clear ${p.label}`}
              onClick={() => p.onSelect(null)}
            >
              <Icon name="x" />
            </button>
          </span>
        </div>
      ) : (
        <input
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && all[active] ? `${id}-opt-${active}` : undefined}
          aria-invalid={!!p.error}
          aria-describedby={describedBy}
          className="input"
          placeholder={p.placeholder}
          disabled={p.disabled}
          value={query}
          autoFocus={open && !!p.value}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setOpen(true);
              setActive((a) => Math.min(a + 1, all.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === 'Enter' && open && all[active]) {
              e.preventDefault();
              choose(active);
            } else if (e.key === 'Escape') setOpen(false);
          }}
        />
      )}
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label={p.label}
          className="absolute z-30 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-line bg-surface py-1 shadow-pop"
        >
          {loading && (
            <li role="presentation" className="flex items-center gap-2 px-3 py-2 text-xs text-fg-muted">
              <Spinner className="h-3.5 w-3.5" /> Searching…
            </li>
          )}
          {err && (
            <li role="presentation" className="px-3 py-2 text-xs text-danger">
              {err}
            </li>
          )}
          {!loading && !err && all.length === 0 && (
            <li role="presentation" className="px-3 py-2 text-xs text-fg-muted">
              No results
            </li>
          )}
          {all.map((o, i) => (
            <li
              key={o.key}
              id={`${id}-opt-${i}`}
              role="option"
              aria-selected={i === active}
              className={`flex min-h-[32px] cursor-pointer items-center px-3 py-1.5 text-sm ${i === active ? 'bg-ink text-on-ink' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(i);
              }}
              onMouseEnter={() => setActive(i)}
            >
              {o.node}
            </li>
          ))}
        </ul>
      )}
      <p className="sr-only" aria-live="polite">
        {open && !loading ? `${all.length} result${all.length === 1 ? '' : 's'} available` : ''}
      </p>
      {p.hint && !p.error && (
        <p className="hint mt-1" id={`${id}-hint`}>
          {p.hint}
        </p>
      )}
      {p.error && (
        <p className="err mt-1" id={`${id}-err`}>
          <Icon name="error" className="mt-px h-3.5 w-3.5" />
          {p.error}
        </p>
      )}
    </div>
  );
}
