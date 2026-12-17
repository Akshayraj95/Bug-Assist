import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

type Tone = 'info' | 'warn' | 'danger' | 'success';
const ICON: Record<Tone, IconName> = { info: 'info', warn: 'alert', danger: 'error', success: 'check' };
// Full class names (not `banner-${tone}`) so Tailwind keeps them in the build.
const TONE_CLASS: Record<Tone, string> = {
  info: 'banner banner-info',
  warn: 'banner banner-warn',
  danger: 'banner banner-danger',
  success: 'banner banner-success',
};

/** Status banner. Tone is conveyed by icon + text, never colour alone (WCAG 1.4.1). */
export function Banner({
  tone,
  title,
  children,
  actions,
  live,
  id,
}: {
  tone: Tone;
  title?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  /** 'assertive' → role=alert, 'polite' → role=status. */
  live?: 'polite' | 'assertive';
  id?: string;
}) {
  const role = live === 'assertive' ? 'alert' : live === 'polite' ? 'status' : undefined;
  return (
    <div id={id} role={role} className={TONE_CLASS[tone]}>
      <Icon name={ICON[tone]} />
      <div className="min-w-0 flex-1 space-y-1.5">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className="[&_a]:text-current">{children}</div>}
        {actions && <div className="flex flex-wrap gap-2 pt-0.5">{actions}</div>}
      </div>
    </div>
  );
}
