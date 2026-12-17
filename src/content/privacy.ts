// Privacy rules for step capture (NFR-1..4). Runs in the content script, so raw values never leave the page:
// secrets become [redacted], personal fields [masked: kind], and free text is scrubbed of emails and long numbers.
// Imported only by src/content/index.ts (bundled into it — content scripts can't load shared chunks).

export type FieldClass = { kind: 'secret' } | { kind: 'personal'; label: string } | null;

/** Split ids/names into lowercase words: "billingCardNumber" → billing card number. */
export function words(s: string | null | undefined): string[] {
  if (!s) return [];
  return s
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

const SECRET_WORDS = new Set([
  'password',
  'passwd',
  'pwd',
  'pass',
  'passcode',
  'card',
  'cardnumber',
  'ccnumber',
  'cvv',
  'cvc',
  'csc',
  'cvv2',
  'otp',
  'totp',
  'mfa',
  '2fa',
  'pin',
  'token',
  'secret',
  'apikey',
  'iban',
  'ssn',
]);
const SECRET_PHRASES = [
  'one time',
  'security code',
  'verification code',
  'auth code',
  'api key',
  'card number',
  'credit card',
  'debit card',
];
const SECRET_AUTOCOMPLETE = /^(current-password|new-password|one-time-code|cc-|transaction-)/;

const PERSONAL: [RegExp, string][] = [
  [/\b(e ?mail|mail)\b/, 'email'],
  [/\b(phone|mobile|tel|telephone|cell|msisdn)\b/, 'phone'],
  [/\b(address|street|addr|postcode|postal|zip|zipcode|city|line1|line2)\b/, 'address'],
  [/\b(dob|birthday|birthdate|bday|birth date|date of birth)\b/, 'date of birth'],
  [/\b(first ?name|last ?name|full ?name|given ?name|family ?name|surname|fname|lname|name)\b/, 'name'],
];
const PERSONAL_AUTOCOMPLETE: [RegExp, string][] = [
  [/^email/, 'email'],
  [/^tel/, 'phone'],
  [/^(street-address|address-line|address-level|postal-code|country)/, 'address'],
  [/^bday/, 'date of birth'],
  [/^(name|given-name|family-name|additional-name|honorific)/, 'name'],
];

/** NFR-1/2: classify a form field from its type, autocomplete, name, id, label and placeholder. */
export function classifyField(hints: {
  type?: string;
  autocomplete?: string;
  name?: string;
  id?: string;
  label?: string;
  placeholder?: string;
}): FieldClass {
  const type = (hints.type ?? '').toLowerCase();
  const ac = (hints.autocomplete ?? '').toLowerCase().trim().split(/\s+/).pop() ?? '';
  if (type === 'password' || SECRET_AUTOCOMPLETE.test(ac)) return { kind: 'secret' };
  const w = [hints.name, hints.id, hints.label, hints.placeholder].flatMap(words);
  const text = w.join(' ');
  if (w.some((x) => SECRET_WORDS.has(x)) || SECRET_PHRASES.some((p) => text.includes(p)))
    return { kind: 'secret' };
  if (type === 'email') return { kind: 'personal', label: 'email' };
  if (type === 'tel') return { kind: 'personal', label: 'phone' };
  for (const [re, label] of PERSONAL_AUTOCOMPLETE) if (re.test(ac)) return { kind: 'personal', label };
  // "username" / "file name" / "product name" are not personal names.
  const filtered = text.replace(/\b(user ?name|file ?name|product ?name|company ?name|display ?name)\b/g, '');
  for (const [re, label] of PERSONAL) if (re.test(filtered)) return { kind: 'personal', label };
  return null;
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
/** 9+ digits, optionally grouped by spaces or dashes (card, phone, account numbers). */
const LONG_NUMBER = /(?<![\dA-Za-z])(?:\d[ -]?){8,}\d(?![\dA-Za-z])/g;

/** NFR-3: scrub emails and 9+ digit numbers from any captured text. */
export function scrub(text: string): string {
  return text.replace(EMAIL, '[masked: email]').replace(LONG_NUMBER, '[masked: number]');
}

const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const BEARER = /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{12,}/gi;
const KEY_VALUE =
  /\b(password|passwd|pwd|token|access_token|refresh_token|api[_-]?key|secret|session(?:id)?|auth|otp|cvv)(["']?\s*[:=]\s*["']?)([^\s"',;&}]{3,})/gi;
const LONG_TOKEN = /\b[A-Za-z0-9_-]{40,}\b/g;

/** Console messages: the usual scrub plus tokens, credentials in key=value / JSON form and long opaque strings. */
export function scrubLog(text: string): string {
  return scrub(
    text
      .replace(JWT, '[redacted]')
      .replace(BEARER, '$1 [redacted]')
      .replace(KEY_VALUE, '$1$2[redacted]')
      .replace(LONG_TOKEN, '[redacted]'),
  );
}

const SENSITIVE_PARAM = /(token|code|session|auth|key|email|password|secret|sig|signature|otp)/i;

/** NFR-4: sensitive query parameters → REDACTED; other values scrubbed. Fragment kept only for hash routes. */
export function maskUrl(url: string): string {
  try {
    const u = new URL(url);
    for (const k of [...new Set(u.searchParams.keys())]) {
      const values = u.searchParams.getAll(k);
      u.searchParams.delete(k);
      for (const v of values) u.searchParams.append(k, SENSITIVE_PARAM.test(k) ? 'REDACTED' : scrub(v));
    }
    if (u.hash && !u.hash.startsWith('#/') && !u.hash.startsWith('#!/')) u.hash = '';
    u.username = '';
    u.password = '';
    return scrub(u.toString());
  } catch {
    return scrub(url.split('?')[0] ?? '');
  }
}

/** Value to store for a field change: [redacted], [masked: kind], or the scrubbed text (max 100 chars). */
export function maskValue(cls: FieldClass, value: string): string {
  if (cls?.kind === 'secret') return '[redacted]';
  if (cls?.kind === 'personal') return value ? `[masked: ${cls.label}]` : '';
  return scrub(value).slice(0, 100);
}
