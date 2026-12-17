// Segmented control: a soft track with the selected option raised as a white pill (dark mode: lighter pill).
// `tabs` renders a WAI-ARIA tablist (arrow keys move between tabs); otherwise a group of toggle buttons.
import { useRef, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

export interface SegOption<T extends string> {
  value: T;
  label: string;
  icon?: IconName;
  count?: number;
  /** Count shown in the danger colour (e.g. errors). */
  alert?: boolean;
  /** id of the panel this tab controls (tabs only). */
  controls?: string;
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  tabs = false,
  size = 'md',
  stretch = false,
  className = '',
  idPrefix,
}: {
  options: SegOption<T>[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  tabs?: boolean;
  size?: 'sm' | 'md';
  stretch?: boolean;
  className?: string;
  idPrefix?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: React.KeyboardEvent, i: number) => {
    if (!tabs) return;
    const n = options.length;
    const next =
      e.key === 'ArrowRight'
        ? (i + 1) % n
        : e.key === 'ArrowLeft'
          ? (i - 1 + n) % n
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? n - 1
              : -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(options[next]!.value);
    refs.current[next]?.focus();
  };
  return (
    <div
      role={tabs ? 'tablist' : 'group'}
      aria-label={label}
      className={`seg ${size === 'sm' ? 'seg-sm' : ''} ${stretch ? 'flex w-full' : 'inline-flex'} ${className}`}
    >
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            id={idPrefix ? `${idPrefix}-${o.value}` : undefined}
            role={tabs ? 'tab' : undefined}
            aria-selected={tabs ? on : undefined}
            aria-pressed={tabs ? undefined : on}
            aria-controls={tabs ? o.controls : undefined}
            tabIndex={tabs && !on ? -1 : undefined}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => onKey(e, i)}
            className={`seg-item ${stretch ? 'flex-1' : ''}`}
            data-on={on || undefined}
          >
            {o.icon && <Icon name={o.icon} />}
            <span className="truncate">{o.label}</span>
            {o.count !== undefined && <CountBadge n={o.count} alert={o.alert} />}
          </button>
        );
      })}
    </div>
  );
}

export function CountBadge({ n, alert }: { n: number; alert?: boolean }): ReactNode {
  return (
    <span className={`count ${alert ? 'count-alert' : ''}`} aria-label={`${n}`}>
      {n > 999 ? '999+' : n}
    </span>
  );
}
