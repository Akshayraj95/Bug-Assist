/** @type {import('tailwindcss').Config} */
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  content: ['./src/sidepanel/**/*.{ts,tsx,html}', './src/permission/**/*.{ts,tsx,html}', './src/recorder/**/*.{ts,tsx,html}'],
  theme: {
    extend: {
      // Semantic design tokens (src/sidepanel/index.css). Light + dark follow the OS setting.
      colors: {
        bg: token('bg'),
        surface: token('surface'),
        'surface-2': token('surface-2'),
        line: token('line'),
        'line-strong': token('line-strong'),
        fg: token('fg'),
        'fg-muted': token('fg-muted'),
        primary: token('primary'),
        'primary-hover': token('primary-hover'),
        'primary-soft': token('primary-soft'),
        'on-primary': token('on-primary'),
        brand: token('brand'),
        'brand-hover': token('brand-hover'),
        'on-brand': token('on-brand'),
        ink: token('ink'),
        label: token('label'),
        'ink-hover': token('ink-hover'),
        'on-ink': token('on-ink'),
        focus: token('focus'),
        danger: token('danger'),
        'danger-soft': token('danger-soft'),
        'danger-line': token('danger-line'),
        warn: token('warn'),
        'warn-soft': token('warn-soft'),
        'warn-line': token('warn-line'),
        success: token('success'),
        'success-soft': token('success-soft'),
        'success-line': token('success-line'),
        info: token('info'),
        'info-soft': token('info-soft'),
        'info-line': token('info-line'),
        rec: token('rec'),
      },
      fontFamily: {
        sans: ['Figtree Variable', 'Figtree', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Consolas', 'monospace'],
      },
      boxShadow: {
        card: '0 1px 2px rgb(15 23 42 / 0.06), 0 1px 3px rgb(15 23 42 / 0.04)',
        pop: '0 8px 24px rgb(15 23 42 / 0.16)',
      },
    },
  },
  plugins: [],
};
