// SEC-1/SEC-2: encrypted secrets vault.
// The derived AES key (never the passphrase) is kept in service-worker memory and mirrored to
// chrome.storage.session (memory-only, TRUSTED_CONTEXTS access, cleared on browser restart) so that the
// MV3 service worker being stopped does not force a re-prompt every 30 s. After a browser restart the
// user is re-prompted, as SEC-1 requires.
import { LIMITS, STORAGE_KEYS } from '@/shared/constants';
import { LockedError, ValidationError } from '@/shared/errors';
import type { SecretsStatus } from '@/shared/messages';
import type { Secrets } from '@/shared/types';
import {
  decryptJson,
  deriveKey,
  encryptJson,
  exportKey,
  fromB64,
  importKey,
  type EncryptedBlob,
} from './crypto';
import { getItem, removeItem, setItem } from './kv';

let memKey: CryptoKey | null = null;
let memSecrets: Secrets | null = null;

async function loadKey(): Promise<CryptoKey | null> {
  if (memKey) return memKey;
  const raw = await getItem<string>('session', STORAGE_KEYS.sessionPassphrase);
  if (!raw) return null;
  memKey = await importKey(raw);
  return memKey;
}

export async function status(): Promise<SecretsStatus> {
  const blob = await getItem<EncryptedBlob>('local', STORAGE_KEYS.secrets);
  const key = await loadKey();
  let s: Secrets | null = null;
  if (blob && key) {
    try {
      s = await getSecrets();
    } catch {
      s = null;
    }
  }
  return {
    exists: !!blob,
    unlocked: !!blob && !!s,
    hasLlmKey: !!s?.llmApiKey,
    hasJiraToken: !!s?.jiraApiToken,
    hasJiraOAuth: !!s?.jiraOAuth?.refreshToken,
  };
}

export async function unlock(passphrase: string): Promise<SecretsStatus> {
  const blob = await getItem<EncryptedBlob>('local', STORAGE_KEYS.secrets);
  if (!blob) throw new ValidationError('No secrets stored yet. Save your API keys first.');
  const key = await deriveKey(passphrase, fromB64(blob.salt), blob.iter);
  try {
    memSecrets = await decryptJson<Secrets>(blob, key);
  } catch {
    throw new ValidationError('Wrong passphrase.');
  }
  memKey = key;
  await setItem('session', STORAGE_KEYS.sessionPassphrase, await exportKey(key));
  return status();
}

/** Save/merge secrets. Requires either an unlocked vault or a passphrase (first-time setup). */
export async function save(input: {
  passphrase?: string;
  llmApiKey?: string;
  jiraApiToken?: string;
  /** OAuth tokens; null removes them. */
  jiraOAuth?: Secrets['jiraOAuth'] | null;
}): Promise<SecretsStatus> {
  const blob = await getItem<EncryptedBlob>('local', STORAGE_KEYS.secrets);
  let key = await loadKey();
  let salt: Uint8Array<ArrayBuffer>;
  let iter: number = LIMITS.pbkdf2Iterations;
  let current: Secrets = {};
  if (blob && key) {
    salt = fromB64(blob.salt);
    iter = blob.iter;
    current = await getSecrets();
  } else if (blob && input.passphrase) {
    await unlock(input.passphrase);
    key = memKey!;
    salt = fromB64(blob.salt);
    iter = blob.iter;
    current = memSecrets ?? {};
  } else if (!blob) {
    if (!input.passphrase || input.passphrase.length < 8)
      throw new ValidationError('Choose a passphrase of at least 8 characters to encrypt your keys.');
    salt = crypto.getRandomValues(new Uint8Array(16));
    key = await deriveKey(input.passphrase, salt, iter);
  } else {
    throw new LockedError();
  }
  const next: Secrets = { ...current };
  if (input.llmApiKey !== undefined) next.llmApiKey = input.llmApiKey.trim() || undefined;
  if (input.jiraApiToken !== undefined) next.jiraApiToken = input.jiraApiToken.trim() || undefined;
  if (input.jiraOAuth !== undefined) next.jiraOAuth = input.jiraOAuth ?? undefined;
  await setItem('local', STORAGE_KEYS.secrets, await encryptJson(next, key!, salt, iter));
  memKey = key;
  memSecrets = next;
  await setItem('session', STORAGE_KEYS.sessionPassphrase, await exportKey(key!));
  return status();
}

export async function getSecrets(): Promise<Secrets> {
  if (memSecrets) return memSecrets;
  const blob = await getItem<EncryptedBlob>('local', STORAGE_KEYS.secrets);
  if (!blob) return {};
  const key = await loadKey();
  if (!key) throw new LockedError();
  memSecrets = await decryptJson<Secrets>(blob, key);
  return memSecrets;
}

export async function lock(): Promise<SecretsStatus> {
  memKey = null;
  memSecrets = null;
  await removeItem('session', STORAGE_KEYS.sessionPassphrase);
  return status();
}

export async function reset(): Promise<SecretsStatus> {
  await lock();
  await removeItem('local', STORAGE_KEYS.secrets);
  return status();
}

/** Test hook. */
export function _resetMemory(): void {
  memKey = null;
  memSecrets = null;
}
