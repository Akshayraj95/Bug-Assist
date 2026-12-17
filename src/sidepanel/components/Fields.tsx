import { useId, type ReactNode } from 'react';
import { Icon } from './Icon';

interface Common {
  label: string;
  error?: string;
  hint?: ReactNode;
  required?: boolean;
  id?: string;
}

function describedBy(id: string, error?: string, hint?: ReactNode) {
  return [error ? `${id}-err` : '', hint ? `${id}-hint` : ''].filter(Boolean).join(' ') || undefined;
}

export function FieldWrap({
  label,
  error,
  hint,
  children,
  id,
  required,
}: Common & { children: ReactNode; id: string }) {
  return (
    <div>
      <label className="label" htmlFor={id}>
        {label}
        {required && <span className="req">(required)</span>}
      </label>
      {children}
      {hint && (
        <p className="hint mt-1" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {error && (
        <p className="err mt-1" id={`${id}-err`}>
          <Icon name="error" className="mt-px h-3.5 w-3.5 shrink-0" />
          {error}
        </p>
      )}
    </div>
  );
}

export function TextField(
  props: Common & {
    value: string;
    onChange: (v: string) => void;
    type?: string;
    placeholder?: string;
    maxLength?: number;
    list?: string;
    autoComplete?: string;
    inputMode?: 'numeric' | 'decimal' | 'email' | 'url' | 'text';
  },
) {
  const gen = useId();
  const id = props.id ?? gen;
  return (
    <FieldWrap {...props} id={id}>
      <input
        id={id}
        type={props.type ?? 'text'}
        className="input"
        value={props.value}
        placeholder={props.placeholder}
        maxLength={props.maxLength}
        list={props.list}
        inputMode={props.inputMode}
        autoComplete={props.autoComplete ?? 'off'}
        required={props.required}
        aria-required={props.required || undefined}
        aria-invalid={!!props.error}
        aria-describedby={describedBy(id, props.error, props.hint)}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </FieldWrap>
  );
}

export function TextArea(
  props: Common & { value: string; onChange: (v: string) => void; rows?: number; placeholder?: string },
) {
  const gen = useId();
  const id = props.id ?? gen;
  return (
    <FieldWrap {...props} id={id}>
      <textarea
        id={id}
        rows={props.rows ?? 3}
        className="input"
        value={props.value}
        placeholder={props.placeholder}
        required={props.required}
        aria-required={props.required || undefined}
        aria-invalid={!!props.error}
        aria-describedby={describedBy(id, props.error, props.hint)}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </FieldWrap>
  );
}

export function SelectField<T extends string>(
  props: Common & {
    value: T | '';
    options: { value: T; label: string; disabled?: boolean }[];
    onChange: (v: T) => void;
    placeholder?: string;
    disabled?: boolean;
  },
) {
  const gen = useId();
  const id = props.id ?? gen;
  return (
    <FieldWrap {...props} id={id}>
      <select
        id={id}
        className="input"
        value={props.value}
        title={props.options.find((o) => o.value === props.value)?.label}
        disabled={props.disabled}
        required={props.required}
        aria-required={props.required || undefined}
        aria-invalid={!!props.error}
        aria-describedby={describedBy(id, props.error, props.hint)}
        onChange={(e) => props.onChange(e.target.value as T)}
      >
        <SelectButton />
        {props.placeholder !== undefined && <option value="">{props.placeholder}</option>}
        {props.options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </FieldWrap>
  );
}

export function Checkbox({
  label,
  checked,
  onChange,
  hint,
}: {
  label: ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
  hint?: ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-2.5">
      <input
        id={id}
        type="checkbox"
        className="check mt-0.5"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        aria-describedby={hint ? `${id}-hint` : undefined}
      />
      <div>
        <label htmlFor={id} className="text-sm text-fg">
          {label}
        </label>
        {hint && (
          <p id={`${id}-hint`} className="hint">
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}

export function Section({
  title,
  children,
  action,
  id,
  className = '',
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
  id?: string;
  className?: string;
}) {
  const gen = useId();
  const hid = id ?? gen;
  return (
    <section className={`card min-w-0 space-y-3 ${className}`} aria-labelledby={hid}>
      <div className="flex items-center justify-between gap-2">
        <h2 id={hid} className="section-title">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * First child of every `select.input`: Chrome's customizable select shows the chosen option inside it, on one line
 * with "…" when it's long. Browsers without customizable select ignore it and draw the native field.
 */
export function SelectButton() {
  return (
    <button type="button" className="select-button" tabIndex={-1} aria-hidden>
      <selectedcontent />
    </button>
  );
}
