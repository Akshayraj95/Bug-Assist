// Typed errors carrying a user-facing message plus a debug detail (conventions).
export type ErrorKind = 'JiraError' | 'LlmError' | 'ValidationError' | 'LockedError' | 'PermissionError';

export interface SerializedError {
  kind: ErrorKind;
  message: string; // user-facing
  detail?: string; // debug detail (never secrets)
  status?: number;
  fieldErrors?: Record<string, string>;
  code?: string;
}

export class AppError extends Error {
  constructor(
    public kind: ErrorKind,
    message: string,
    public detail?: string,
    public status?: number,
  ) {
    super(message);
    this.name = kind;
  }
  toJSON(): SerializedError {
    return { kind: this.kind, message: this.message, detail: this.detail, status: this.status };
  }
}

export class JiraError extends AppError {
  constructor(
    message: string,
    detail?: string,
    status?: number,
    public fieldErrors?: Record<string, string>,
  ) {
    super('JiraError', message, detail, status);
  }
  override toJSON(): SerializedError {
    return { ...super.toJSON(), fieldErrors: this.fieldErrors };
  }
}

export class LlmError extends AppError {
  constructor(
    message: string,
    detail?: string,
    status?: number,
    public code?: 'timeout' | 'cancelled' | 'invalid_output' | 'http' | 'network' | 'config',
  ) {
    super('LlmError', message, detail, status);
  }
  override toJSON(): SerializedError {
    return { ...super.toJSON(), code: this.code };
  }
}

export class ValidationError extends AppError {
  constructor(
    message: string,
    detail?: string,
    public fieldErrors?: Record<string, string>,
  ) {
    super('ValidationError', message, detail);
  }
  override toJSON(): SerializedError {
    return { ...super.toJSON(), fieldErrors: this.fieldErrors };
  }
}

export type CaptureErrorCode = 'restricted_page' | 'needs_grant' | 'policy_blocked' | 'unknown';

export class PermissionError extends AppError {
  constructor(
    message: string,
    public code: CaptureErrorCode,
    detail?: string,
  ) {
    super('PermissionError', message, detail);
  }
  override toJSON(): SerializedError {
    return { ...super.toJSON(), code: this.code };
  }
}

export class LockedError extends AppError {
  constructor() {
    super('LockedError', 'Secrets are locked. Enter your passphrase to unlock.');
  }
}

export function serializeError(e: unknown): SerializedError {
  if (e instanceof AppError) return e.toJSON();
  if (e instanceof Error) return { kind: 'ValidationError', message: e.message };
  return { kind: 'ValidationError', message: String(e) };
}

/** Remove anything that looks like a secret from a string before logging/showing (SEC-2). */
export function redactSecrets(text: string, secrets: (string | undefined)[] = []): string {
  let out = text;
  for (const s of secrets) if (s && s.length >= 4) out = out.split(s).join('***');
  return out
    .replace(/(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/g, '$1 ***')
    .replace(/sk-[A-Za-z0-9_-]{10,}/g, 'sk-***')
    .replace(/(x-api-key|api-key)["':\s]+[A-Za-z0-9._-]+/gi, '$1: ***');
}
