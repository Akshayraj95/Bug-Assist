import { Icon } from './Icon';

const STEPS = [
  { id: 'capture', label: 'Capture' },
  { id: 'review', label: 'Review' },
  { id: 'success', label: 'Done' },
] as const;

export function StepIndicator({ current }: { current: 'capture' | 'review' | 'success' }) {
  const idx = STEPS.findIndex((s) => s.id === current);
  return (
    <nav aria-label="Progress">
      <ol className="flex items-center gap-1.5 text-xs">
        {STEPS.map((s, i) => {
          const done = i < idx;
          const active = i === idx;
          return (
            <li
              key={s.id}
              className="flex flex-1 items-center gap-1.5"
              aria-current={active ? 'step' : undefined}
            >
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                  done
                    ? 'bg-success text-surface'
                    : active
                      ? 'bg-primary text-on-primary'
                      : 'border border-line-strong text-fg-muted'
                }`}
                aria-hidden
              >
                {done ? <Icon name="check" className="h-3 w-3" /> : i + 1}
              </span>
              <span className={active ? 'font-semibold text-fg' : 'text-fg-muted'}>
                {s.label}
                <span className="sr-only">{done ? ' (completed)' : active ? ' (current step)' : ''}</span>
              </span>
              {i < STEPS.length - 1 && (
                <span className={`h-px flex-1 ${done ? 'bg-success' : 'bg-line'}`} aria-hidden />
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
