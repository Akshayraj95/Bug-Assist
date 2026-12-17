// Step capture in the page (FR-1..6, FR-9): clicks, field changes, Enter/Escape, submits and page loads, described
// by role, visible name, context and a stable selector (FR-5). Everything is masked here, before it leaves the page.
// Batches go to the service worker every second or 25 events (NFR-8); actions that may navigate flush at once.
import type { StepEvent, StepTarget } from '@/shared/steps';
import { classifyField, maskUrl, maskValue, scrub, type FieldClass } from './privacy';

type Emit = (e: StepEvent) => void;

const INTERACTIVE =
  'a[href],button,input,select,textarea,summary,label,[role=button],[role=link],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=tab],[role=option],[role=checkbox],[role=radio],[role=switch],[role=treeitem],[onclick],[tabindex]:not([tabindex="-1"])';

const clean = (s: string | null | undefined, max = 80) =>
  scrub((s ?? '').replace(/\s+/g, ' ').trim()).slice(0, max);

export function roleOf(el: Element): string {
  const r = el.getAttribute('role');
  if (r) return r.split(/\s+/)[0]!;
  const tag = el.tagName.toLowerCase();
  if (tag === 'a' && el.hasAttribute('href')) return 'link';
  if (tag === 'button' || tag === 'summary') return 'button';
  if (tag === 'select') return 'combobox';
  if (tag === 'textarea') return 'textbox';
  if (tag === 'img') return 'img';
  if (tag === 'li') return 'listitem';
  if (tag === 'input') {
    const t = (el as HTMLInputElement).type;
    if (t === 'checkbox') return 'checkbox';
    if (t === 'radio') return 'radio';
    if (['button', 'submit', 'reset', 'image'].includes(t)) return 'button';
    if (t === 'search') return 'searchbox';
    return 'textbox';
  }
  return 'generic';
}

function labelText(el: Element): string {
  const id = el.getAttribute('id');
  if (id) {
    const l = el.ownerDocument.querySelector(`label[for="${CSS.escape(id)}"]`);
    if (l) return l.textContent ?? '';
  }
  const wrap = el.closest('label');
  return wrap?.textContent ?? '';
}

function labelledBy(el: Element): string {
  const ids = el.getAttribute('aria-labelledby');
  if (!ids) return '';
  return ids
    .split(/\s+/)
    .map((i) => el.ownerDocument.getElementById(i)?.textContent ?? '')
    .join(' ');
}

/** Visible / accessible name (FR-5). Field values are never used as names. */
export function nameOf(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const isField = tag === 'input' || tag === 'select' || tag === 'textarea';
  const input = el as HTMLInputElement;
  const fromAttrs =
    el.getAttribute('aria-label') ||
    labelledBy(el) ||
    (isField ? labelText(el) : '') ||
    el.getAttribute('alt') ||
    (isField ? input.placeholder || el.getAttribute('name') || '' : '') ||
    (tag === 'input' && ['button', 'submit', 'reset'].includes(input.type) ? input.value : '') ||
    '';
  if (fromAttrs.trim()) return clean(fromAttrs);
  if (tag === 'form') return clean(el.getAttribute('name') || el.getAttribute('id')?.replace(/[-_]+/g, ' '));
  if (!isField) {
    const text = (el as HTMLElement).innerText ?? el.textContent ?? '';
    if (text.trim()) return clean(text);
    const img = el.querySelector('img[alt],svg[aria-label],[aria-label]');
    const inner = img?.getAttribute('alt') || img?.getAttribute('aria-label');
    if (inner) return clean(inner);
  }
  return clean(el.getAttribute('title'));
}

/** Where the element sits: dialog, menu, navigation, list item, table row, form (FR-5). */
export function contextOf(el: Element): string | undefined {
  for (let p = el.parentElement; p && p !== el.ownerDocument.body; p = p.parentElement) {
    const role = p.getAttribute('role') ?? '';
    const tag = p.tagName.toLowerCase();
    const label = () => clean(p.getAttribute('aria-label') || labelledBy(p), 40);
    if (role === 'dialog' || role === 'alertdialog' || tag === 'dialog') {
      const h = p.querySelector('h1,h2,h3,[role=heading]');
      const n = label() || clean(h?.textContent, 40);
      return n ? `dialog "${n}"` : 'a dialog';
    }
    if (role === 'menu' || role === 'menubar' || role === 'listbox') {
      const n = label();
      return n ? `menu "${n}"` : 'a menu';
    }
    if (role === 'navigation' || tag === 'nav') {
      const n = label();
      return n ? `navigation "${n}"` : 'the navigation';
    }
    if (
      tag === 'li' ||
      role === 'listitem' ||
      role === 'row' ||
      tag === 'tr' ||
      role === 'article' ||
      tag === 'article'
    ) {
      // The item's own label — not a link inside a (possibly hidden) menu that sits in the same list item.
      const h = [...p.querySelectorAll('h1,h2,h3,h4,h5,h6,[role=heading],strong,b,a')].find(
        (x) =>
          !x.closest('[role=menu],[role=listbox],[hidden]') &&
          !x.contains(el) &&
          (typeof (x as HTMLElement).checkVisibility !== 'function' || (x as HTMLElement).checkVisibility()),
      );
      const n = clean(h?.textContent || (p as HTMLElement).innerText, 40);
      if (n && n !== nameOf(el)) return `item "${n}"`;
    }
  }
  return undefined;
}

const TEST_ATTRS = ['data-testid', 'data-test-id', 'data-test', 'data-cy', 'data-qa'];

/** Stable selector, preferring data-testid (FR-5). */
export function selectorOf(el: Element): { selector: string; testId?: string } {
  for (const a of TEST_ATTRS) {
    const v = el.getAttribute(a);
    if (v) return { selector: `[${a}="${v}"]`, testId: v };
  }
  const id = el.getAttribute('id');
  if (id && !/\d{3,}|[:_-][a-z0-9]{5,}$/i.test(id) && /^[A-Za-z][\w-]*$/.test(id))
    return { selector: `#${id}` };
  const parts: string[] = [];
  let cur: Element | null = el;
  for (let depth = 0; cur && depth < 4 && cur !== cur.ownerDocument.body; depth++) {
    const tag = cur.tagName.toLowerCase();
    const parent: Element | null = cur.parentElement;
    const same = parent ? [...parent.children].filter((c) => c.tagName === cur!.tagName) : [];
    parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(cur) + 1})` : tag);
    const pid = parent?.getAttribute('id');
    if (pid && /^[A-Za-z][\w-]*$/.test(pid)) {
      parts.unshift(`#${pid}`);
      break;
    }
    cur = parent;
  }
  return { selector: parts.join(' > ') };
}

// UI words found in class names, used to describe controls that have no visible name (icons, toggles).
const UI_WORDS = [
  'dropdown',
  'menu',
  'toggle',
  'button',
  'btn',
  'close',
  'search',
  'cart',
  'user',
  'profile',
  'avatar',
  'account',
  'settings',
  'caret',
  'chevron',
  'arrow',
  'hamburger',
  'burger',
  'sidebar',
  'logout',
  'login',
  'edit',
  'delete',
  'remove',
  'add',
  'plus',
  'minus',
  'filter',
  'sort',
  'notification',
  'bell',
  'help',
  'more',
  'kebab',
  'ellipsis',
  'expand',
  'collapse',
  'download',
  'upload',
  'calendar',
  'save',
  'cancel',
  'back',
  'next',
  'previous',
  'prev',
  'home',
  'info',
  'tab',
  'link',
  'icon',
  'up',
  'down',
  'left',
  'right',
  'copy',
  'share',
  'print',
  'refresh',
  'star',
  'favorite',
  'heart',
  'eye',
  'lock',
  'trash',
  'pencil',
  'gear',
];
const VOCAB = [...UI_WORDS].sort((a, b) => b.length - a.length);

function segment(token: string): string[] | null {
  if (!token) return [];
  for (const v of VOCAB) {
    if (!token.startsWith(v)) continue;
    const rest = segment(token.slice(v.length));
    if (rest) return [v, ...rest];
  }
  return null;
}

/** "oxd-userdropdown-tab" + "bi-caret-down-fill" → "user dropdown"; null when nothing recognisable. */
export function hintOf(el: Element): string | undefined {
  const found: string[] = [];
  for (let cur: Element | null = el, depth = 0; cur && depth < 2; cur = cur.parentElement, depth++) {
    const cls = typeof cur.className === 'string' ? cur.className : (cur.getAttribute('class') ?? '');
    for (const token of cls.toLowerCase().split(/[\s_-]+/)) {
      if (!token || /\d/.test(token) || token.length > 24) continue;
      // Only tokens made entirely of UI words count ("userdropdown" = user + dropdown; "address" doesn't).
      for (const w of segment(token) ?? []) {
        const word = w === 'btn' ? 'button' : w === 'prev' ? 'previous' : w;
        if (!found.includes(word)) found.push(word);
      }
    }
  }
  // "user dropdown" beats "caret down": what the control is matters more than the shape of its icon.
  const SHAPE = ['icon', 'up', 'down', 'left', 'right', 'tab', 'link', 'caret', 'chevron', 'arrow'];
  const main = found.filter((w) => !SHAPE.includes(w)).slice(0, 2);
  if (main.length) return main.join(' ');
  const shape = found.filter((w) => w !== 'icon' && w !== 'tab' && w !== 'link').slice(0, 2);
  if (shape.length) return `${shape.join(' ')} icon`;
  return found.includes('tab') ? 'tab' : found.includes('link') ? 'link' : undefined;
}

/** An icon inside a clickable control: use the nearest ancestor that has a visible name (e.g. the user menu). */
export function clickTarget(raw: Element): Element {
  const el = raw.closest(INTERACTIVE) ?? raw;
  if (nameOf(el)) return el;
  let cur = el.parentElement;
  for (let depth = 0; cur && depth < 5 && cur !== cur.ownerDocument.body; depth++, cur = cur.parentElement) {
    const text = ((cur as HTMLElement).innerText ?? '').trim();
    if (text.length > 60) break;
    const clickable =
      cur.matches(INTERACTIVE) ||
      /(btn|button|toggle|dropdown|menu|tab|link|trigger|item|clickable)/i.test(
        typeof cur.className === 'string' ? cur.className : '',
      ) ||
      (typeof getComputedStyle === 'function' && getComputedStyle(cur).cursor === 'pointer');
    if (clickable && nameOf(cur)) return cur;
  }
  return el;
}

export function describe(el: Element): StepTarget {
  const { selector, testId } = selectorOf(el);
  const ctx = contextOf(el);
  const role = roleOf(el);
  const name = nameOf(el);
  const hint = !name || role === 'generic' ? hintOf(el) : undefined;
  return {
    role,
    name,
    ...(ctx ? { context: ctx } : {}),
    ...(testId ? { testId } : {}),
    selector,
    ...(hint ? { hint } : {}),
  };
}

function fieldClass(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): FieldClass {
  return classifyField({
    type: (el as HTMLInputElement).type,
    autocomplete: el.getAttribute('autocomplete') ?? undefined,
    name: el.getAttribute('name') ?? undefined,
    id: el.id,
    label: labelText(el) || el.getAttribute('aria-label') || undefined,
    placeholder: (el as HTMLInputElement).placeholder,
  });
}

const isField = (el: Element): el is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement =>
  el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;

/** Install the listeners. Returns a flush function (used on page hide). */
export function startStepCapture(send: (events: StepEvent[]) => void): { emit: Emit; flush: () => void } {
  let queue: StepEvent[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!queue.length) return;
    const batch = queue;
    queue = [];
    send(batch);
  };
  const emit: Emit = (e) => {
    queue.push(e);
    if (queue.length >= 25) flush();
    else if (!timer) timer = setTimeout(flush, 1000);
  };
  const emitNow: Emit = (e) => {
    emit(e);
    flush(); // may navigate away: don't lose it
  };
  const url = () => maskUrl(location.href);

  // FR-2 / FR-9: page load with navigation type and referrer.
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  const navType = (nav?.type ?? 'navigate') as 'navigate' | 'reload' | 'back_forward' | 'prerender';
  const loadEvent = () =>
    emit({
      type: 'pageload',
      ts: Date.now(),
      url: url(),
      navType,
      ...(document.referrer ? { referrer: maskUrl(document.referrer) } : {}),
      title: clean(document.title, 120),
    });
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', loadEvent, { once: true });
  else loadEvent();

  // Typing: debounce per field, merge into the final value (FR-14), flush on Enter/blur/submit.
  const pending = new Map<Element, ReturnType<typeof setTimeout>>();
  const emitField = (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement) => {
    const t = pending.get(el);
    if (t) clearTimeout(t);
    pending.delete(el);
    const target = describe(el);
    let value: string;
    if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio'))
      value = el.checked ? 'checked' : 'unchecked';
    else if (el instanceof HTMLSelectElement)
      value = maskValue(fieldClass(el), el.selectedOptions[0]?.textContent?.trim() ?? el.value);
    else value = maskValue(fieldClass(el), el.value);
    if (el instanceof HTMLInputElement && el.type === 'radio' && !el.checked) return;
    emit({ type: 'input', ts: Date.now(), url: url(), target, value });
  };
  const flushFields = () => [...pending.keys()].forEach((el) => isField(el) && emitField(el));

  document.addEventListener(
    'input',
    (e) => {
      const el = e.target as Element;
      if (!e.isTrusted || !isField(el)) return;
      if (el instanceof HTMLInputElement && ['checkbox', 'radio', 'file', 'range', 'color'].includes(el.type))
        return;
      if (el instanceof HTMLSelectElement) return; // handled by change
      const t = pending.get(el);
      if (t) clearTimeout(t);
      pending.set(
        el,
        setTimeout(() => emitField(el), 800),
      );
    },
    true,
  );
  document.addEventListener(
    'change',
    (e) => {
      const el = e.target as Element;
      if (!e.isTrusted || !isField(el)) return;
      if (el instanceof HTMLInputElement && el.type === 'file') return;
      emitField(el);
    },
    true,
  );
  document.addEventListener(
    'focusout',
    (e) => {
      const el = e.target as Element;
      if (pending.has(el) && isField(el)) emitField(el);
    },
    true,
  );

  // FR-4: clicks (left button), on the nearest interactive element.
  document.addEventListener(
    'click',
    (e) => {
      if (!e.isTrusted || e.button !== 0) return;
      const raw = e.target as Element | null;
      if (!raw || !(raw instanceof Element)) return;
      if ((raw as HTMLElement).isContentEditable) return; // rich-text editors are out of scope
      const el = clickTarget(raw);
      // Checkboxes, radios and their labels are recorded by "change"; focusing fields is noise.
      if (el instanceof HTMLInputElement && !['button', 'submit', 'reset', 'image'].includes(el.type)) return;
      if (el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) return;
      if (el instanceof HTMLLabelElement && el.control) return;
      flushFields();
      emitNow({
        type: 'click',
        ts: Date.now(),
        url: url(),
        target: describe(el),
        pageTitle: clean(document.title, 120),
      });
    },
    true,
  );

  // FR-4: Enter / Escape.
  document.addEventListener(
    'keydown',
    (e) => {
      if (!e.isTrusted || (e.key !== 'Enter' && e.key !== 'Escape') || e.isComposing) return;
      const el = e.target as Element | null;
      if (el instanceof HTMLTextAreaElement && e.key === 'Enter') return; // new line
      if (el && (el as HTMLElement).isContentEditable) return;
      if (el && isField(el)) emitField(el);
      // Enter on a button/link becomes a click event anyway.
      if (e.key === 'Enter' && el && el.closest('a[href],button,[role=button],[role=link]')) return;
      emitNow({
        type: 'key',
        ts: Date.now(),
        url: url(),
        key: e.key,
        ...(el && el !== document.body && el !== document.documentElement ? { target: describe(el) } : {}),
      });
    },
    true,
  );

  // FR-4: form submits.
  document.addEventListener(
    'submit',
    (e) => {
      if (!e.isTrusted) return;
      flushFields();
      const form = e.target as HTMLFormElement;
      emitNow({ type: 'submit', ts: Date.now(), url: url(), target: describe(form) });
    },
    true,
  );

  window.addEventListener('pagehide', () => {
    flushFields();
    flush();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushFields();
      flush();
    }
  });

  return { emit, flush };
}
