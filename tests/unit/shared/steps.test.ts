import { describe, expect, it } from 'vitest';
import {
  appendEvents,
  buildStepPayload,
  buildTrail,
  defaultStartIndex,
  routePattern,
  selectedSteps,
  stepLines,
  STEP_LIMITS,
  trailWarnings,
  type StepEvent,
  type StepTarget,
} from '@/shared/steps';

const O = 'https://shop.test';
const T = (role: string, name: string, extra: Partial<StepTarget> = {}): StepTarget => ({
  role,
  name,
  selector: `#${name.replace(/\W/g, '')}`,
  ...extra,
});
let t = 1_000_000;
const at = (dt = 1000) => (t += dt);

/** AC-1: /home → Account → Order History → View details. */
function orderHistory(): StepEvent[] {
  t = 1_000_000;
  return [
    { type: 'pageload', ts: at(), url: `${O}/home`, navType: 'navigate', title: 'Home' },
    { type: 'click', ts: at(), url: `${O}/home`, target: T('button', 'Account') },
    {
      type: 'click',
      ts: at(),
      url: `${O}/home`,
      target: T('link', 'Order History', { context: 'navigation "Account"' }),
    },
    { type: 'route', ts: at(200), url: `${O}/home`, kind: 'push', to: `${O}/account/orders?page=1` },
    {
      type: 'route',
      ts: at(500),
      url: `${O}/account/orders`,
      kind: 'replace',
      to: `${O}/account/orders?page=2`,
    },
    {
      type: 'click',
      ts: at(),
      url: `${O}/account/orders`,
      target: T('button', 'View details', { context: 'item "Order #4821"' }),
    },
    {
      type: 'pageload',
      ts: at(400),
      url: `${O}/account/orders/4821`,
      navType: 'navigate',
      title: 'Order details',
    },
    {
      type: 'network',
      ts: at(100),
      url: `${O}/account/orders/4821`,
      method: 'GET',
      requestUrl: `${O}/api/orders/4821`,
      status: 500,
    },
  ];
}

describe('routePattern (FR-15)', () => {
  it('replaces record ids', () => {
    expect(routePattern(`${O}/account/orders/4821`)).toBe('/account/orders/:id');
    expect(routePattern('/u/3f2a9c1e-1111-2222-3333-444455556666/edit')).toBe('/u/:id/edit');
    expect(routePattern('/orders/ab12cd34ef56gh78')).toBe('/orders/:id');
    expect(routePattern('/account/orders')).toBe('/account/orders');
    expect(routePattern(`${O}/app#/orders/12`)).toBe('/app#/orders/:id');
  });
});

describe('buildTrail (FR-14)', () => {
  it('AC-1: four steps from /home, the last one opens the order page', () => {
    const tr = buildTrail(orderHistory());
    expect(tr.steps.map((s) => s.action)).toEqual([
      'Open the Home page (/home)',
      'Click the “Account” button',
      'Click the “Order History” link in the “Account” navigation',
      'Click the “View details” button for “Order #4821”',
    ]);
    expect(tr.steps[2]!.leadsTo).toBe('/account/orders'); // AC-8: SPA route is the result of the click
    expect(tr.steps[3]!.leadsTo).toBe('/account/orders/:id');
  });
  it('AC-6: a failed request is evidence on the step it followed', () => {
    const tr = buildTrail(orderHistory());
    expect(tr.steps[3]!.evidence).toEqual([
      expect.objectContaining({ kind: 'network', text: 'GET /api/orders/4821 returned 500' }),
    ]);
  });
  it('AC-4: typing is merged into the final value', () => {
    t = 0;
    const box = T('searchbox', 'Search orders');
    const tr = buildTrail([
      { type: 'pageload', ts: at(), url: `${O}/orders`, navType: 'navigate' },
      { type: 'input', ts: at(), url: `${O}/orders`, target: box, value: 'deliv' },
      { type: 'input', ts: at(), url: `${O}/orders`, target: box, value: 'delivered' },
    ]);
    expect(tr.steps.map((s) => s.action)).toEqual([
      'Open the Orders page (/orders)',
      'Type “delivered” in the “Search orders” search field',
    ]);
  });
  it('AC-9: a reload sits between the steps before and after it', () => {
    t = 0;
    const tr = buildTrail([
      { type: 'pageload', ts: at(), url: `${O}/a`, navType: 'navigate' },
      { type: 'click', ts: at(), url: `${O}/a`, target: T('button', 'One') },
      { type: 'pageload', ts: at(9000), url: `${O}/a`, navType: 'reload' },
      { type: 'click', ts: at(), url: `${O}/a`, target: T('button', 'Two') },
    ]);
    expect(tr.steps.map((s) => s.action)).toEqual([
      'Open the A page (/a)',
      'Click the “One” button',
      'Reload the A page',
      'Click the “Two” button',
    ]);
  });
  it('drops double clicks, submits caused by a click, and query-only changes', () => {
    t = 0;
    const b = T('button', 'Save');
    const tr = buildTrail([
      { type: 'pageload', ts: at(), url: `${O}/a`, navType: 'navigate' },
      { type: 'click', ts: at(), url: `${O}/a`, target: b },
      { type: 'click', ts: at(200), url: `${O}/a`, target: b },
      { type: 'submit', ts: at(100), url: `${O}/a`, target: T('form', 'Profile') },
      { type: 'route', ts: at(9000), url: `${O}/a`, kind: 'replace', to: `${O}/a?tab=2` },
    ]);
    expect(tr.steps).toHaveLength(2);
  });
  it('masked values, checkboxes, selects, Enter and back', () => {
    t = 0;
    const tr = buildTrail([
      { type: 'pageload', ts: at(), url: `${O}/a`, navType: 'navigate' },
      { type: 'input', ts: at(), url: `${O}/a`, target: T('textbox', 'Email'), value: '[masked: email]' },
      { type: 'input', ts: at(), url: `${O}/a`, target: T('checkbox', 'Gift wrap'), value: 'checked' },
      { type: 'input', ts: at(), url: `${O}/a`, target: T('combobox', 'Size'), value: 'Large' },
      { type: 'key', ts: at(), url: `${O}/a`, key: 'Enter', target: T('textbox', 'Email') },
      { type: 'pageload', ts: at(9000), url: `${O}/b`, navType: 'back_forward' },
    ]);
    expect(stepLines(tr.steps).slice(1)).toEqual([
      'Enter an email address in the “Email” field (masked)',
      'Check the “Gift wrap” checkbox',
      'Select “Large” in the “Size” dropdown',
      'Press Enter in the “Email” field',
      'Go back to the B page (/b)',
    ]);
  });
});

describe('start, selection and warnings (FR-17..19)', () => {
  it('defaults to the most recent fresh page open, or the recording start (AC-3)', () => {
    const ev = orderHistory();
    expect(defaultStartIndex(buildTrail(ev))).toBe(0);
    const withMarker: StepEvent[] = [
      ...ev.slice(0, 3),
      { type: 'marker', label: 'recording-start', ts: ev[2]!.ts + 1, url: '' },
      ...ev.slice(3),
    ];
    const tr = buildTrail(withMarker);
    expect(defaultStartIndex(tr)).toBe(3);
  });
  it('AC-7: excluding the step that opens the bug page warns and reachesBugPage is false', () => {
    const tr = buildTrail(orderHistory());
    const sel = { excluded: [tr.steps[3]!.id] };
    expect(selectedSteps(tr, sel)).toHaveLength(3);
    expect(trailWarnings(tr, sel, '/account/orders/:id').notReaching).toBe(true);
    const p = buildStepPayload({
      trail: tr,
      selection: sel,
      bugUrl: `${O}/account/orders/4821?email=a@b.co`,
      bugTitle: 'Order details',
      summary: 's',
      expected: 'e',
      actual: 'a',
      preconditionNotes: '',
      viewport: { width: 1280, height: 900 },
      language: 'en-US',
      userAgent: 'UA',
    });
    expect(p.trail.reachesBugPage).toBe(false);
    expect(p.bugPage).toEqual({
      route: '/account/orders/4821',
      pattern: '/account/orders/:id',
      title: 'Order details',
    });
  });
  it('payload (schemaVersion 1) for the full trail', () => {
    const tr = buildTrail(orderHistory());
    const p = buildStepPayload({
      trail: tr,
      bugUrl: `${O}/account/orders/4821`,
      bugTitle: 'Order details',
      summary: 'Order total wrong',
      expected: 'Total matches items',
      actual: 'Total is 0',
      preconditionNotes: 'Customer with orders',
      appContext: { role: 'customer' },
      viewport: { width: 1280, height: 900 },
      language: 'en-US',
      userAgent: 'UA',
    });
    expect(p.schemaVersion).toBe(1);
    expect(p.trail).toMatchObject({ startPage: '/home', startsAtEntryPoint: true, reachesBugPage: true });
    expect(p.trail.steps[3]).toEqual({
      n: 4,
      page: '/account/orders',
      action: 'Click the “View details” button for “Order #4821”',
      leadsTo: '/account/orders/:id',
    });
    expect(p.evidence).toEqual([
      { afterStep: 4, kind: 'network', text: 'GET /api/orders/4821 returned 500' },
    ]);
    expect(p.preconditions).toEqual({ appContext: { role: 'customer' }, notes: 'Customer with orders' });
  });
});

describe('appendEvents (FR-1, FR-10)', () => {
  const ev = (ts: number): StepEvent => ({ type: 'click', ts, url: O, target: T('button', 'x') });
  it('keeps the last 10 minutes and 400 events and flags dropped history', () => {
    const now = 10_000_000;
    const b = appendEvents(undefined, [ev(now - STEP_LIMITS.windowMs - 1), ev(now - 1000)], now);
    expect(b.events).toHaveLength(1);
    expect(b.dropped).toBe(true);
    const many = appendEvents(
      undefined,
      Array.from({ length: 450 }, (_, i) => ev(now - 1000 + i)),
      now,
    );
    expect(many.events).toHaveLength(400);
  });
  it('never time-trims events after a recording start (AC-3)', () => {
    const now = 100_000_000;
    const start = now - 30 * 60 * 1000;
    const b = appendEvents(
      { events: [ev(start + 1)], recordingSince: start, updatedAt: start },
      [ev(now)],
      now,
    );
    expect(b.events).toHaveLength(2);
    expect(b.dropped).toBe(false);
  });
});

import { matchesPattern } from '@/background/steps';
describe('matchesPattern', () => {
  it('matches Chrome match patterns', () => {
    expect(matchesPattern('http://localhost/*', 'http://localhost:4100/home')).toBe(true);
    expect(matchesPattern('https://*.acme.com/*', 'https://app.acme.com/x')).toBe(true);
    expect(matchesPattern('https://*.acme.com/*', 'https://acme.org/x')).toBe(false);
    expect(matchesPattern('http://localhost/*', 'http://127.0.0.1/home')).toBe(false);
    expect(matchesPattern('*://shop.test/app/*', 'https://shop.test/app/orders')).toBe(true);
  });
});

describe('readable wording', () => {
  it('page names come from the route', async () => {
    const { pageName } = await import('@/shared/steps');
    expect(pageName('/web/index.php/dashboard/index')).toBe('Dashboard');
    expect(pageName('/web/index.php/auth/login')).toBe('Login');
    expect(pageName('/account/orders/:id')).toBe('Order details');
    expect(pageName('/')).toBe('Home');
    expect(pageName('/plp')).toBe('PLP');
    expect(pageName('/my-account/order-history')).toBe('Order history');
  });
  it('menus, passwords, unnamed icons and hints', () => {
    const ev = (target: StepTarget, ts: number): StepEvent => ({
      type: 'click',
      ts,
      url: 'https://x.test/a',
      target,
    });
    const tr = buildTrail([
      ev({ role: 'generic', name: 'Paul Collings', hint: 'user dropdown', selector: 'li > span' }, 1),
      ev({ role: 'menuitem', name: 'Logout', context: 'a menu', selector: 'a' }, 2),
      ev({ role: 'generic', name: '', hint: 'close icon', selector: 'div > i' }, 3),
      ev({ role: 'generic', name: '', selector: 'ul > li > span > i' }, 4),
      {
        type: 'input',
        ts: 5,
        url: 'u',
        target: { role: 'textbox', name: 'Password', selector: '#p' },
        value: '[redacted]',
      },
      {
        type: 'input',
        ts: 6,
        url: 'u',
        target: { role: 'textbox', name: 'Username', selector: '#u' },
        value: 'Admin',
      },
    ]);
    expect(tr.steps.map((s) => s.action)).toEqual([
      'Click “Paul Collings” (user dropdown)',
      'Choose “Logout” from the menu',
      'Click the close icon',
      'Click an unlabelled element (span > i)',
      'Enter the password in the “Password” field (hidden)',
      'Type “Admin” in the “Username” field',
    ]);
  });
});
