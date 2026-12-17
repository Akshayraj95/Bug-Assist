import { beforeEach, describe, expect, it } from 'vitest';
import { decryptJson, deriveKey, encryptJson, fromB64, toB64 } from '@/background/storage/crypto';
import * as secrets from '@/background/storage/secrets';
import { STORAGE_KEYS } from '@/shared/constants';

describe('crypto (SEC-1)', () => {
  it('round-trips with AES-GCM', async () => {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const key = await deriveKey('correct horse', salt, 1000);
    const blob = await encryptJson({ a: 'secret' }, key, salt, 1000);
    expect(blob.ct).not.toContain('secret');
    expect(await decryptJson(blob, key)).toEqual({ a: 'secret' });
    const wrong = await deriveKey('wrong', salt, 1000);
    await expect(decryptJson(blob, wrong)).rejects.toBeTruthy();
  });
  it('b64 helpers', () =>
    expect(Array.from(fromB64(toB64(new Uint8Array([0, 255, 7]))))).toEqual([0, 255, 7]));
});

describe('secrets vault', () => {
  beforeEach(() => secrets._resetMemory());
  it('requires a passphrase on first save', async () => {
    await expect(secrets.save({ llmApiKey: 'sk-1' })).rejects.toMatchObject({ kind: 'ValidationError' });
  });
  it('stores only ciphertext, uses 310k iterations, and unlocks', async () => {
    await secrets.save({ passphrase: 'passphrase1', llmApiKey: 'sk-live-123', jiraApiToken: 'jt' });
    const raw = await chrome.storage.local.get(null);
    expect(JSON.stringify(raw)).not.toContain('sk-live-123');
    expect((raw[STORAGE_KEYS.secrets] as { iter: number }).iter).toBe(310_000);
    // Simulate browser restart: memory + session cleared.
    secrets._resetMemory();
    await chrome.storage.session.remove(STORAGE_KEYS.sessionPassphrase);
    expect(await secrets.status()).toMatchObject({ exists: true, unlocked: false });
    await expect(secrets.getSecrets()).rejects.toMatchObject({ kind: 'LockedError' });
    await expect(secrets.unlock('nope-nope')).rejects.toMatchObject({ message: 'Wrong passphrase.' });
    await secrets.unlock('passphrase1');
    expect(await secrets.getSecrets()).toEqual({ llmApiKey: 'sk-live-123', jiraApiToken: 'jt' });
  }, 20000);
  it('survives a service-worker restart within the browser session', async () => {
    await secrets.save({ passphrase: 'passphrase1', llmApiKey: 'k' });
    secrets._resetMemory(); // SW stopped; session storage keeps the derived key
    expect((await secrets.getSecrets()).llmApiKey).toBe('k');
    await secrets.save({ jiraApiToken: 't2' });
    expect(await secrets.getSecrets()).toEqual({ llmApiKey: 'k', jiraApiToken: 't2' });
    await secrets.lock();
    expect((await secrets.status()).unlocked).toBe(false);
    await secrets.reset();
    expect((await secrets.status()).exists).toBe(false);
  }, 20000);
});
