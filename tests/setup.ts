import '@testing-library/jest-dom/vitest';
import { webcrypto } from 'node:crypto';
import { beforeEach } from 'vitest';

if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto });

function area() {
  let data: Record<string, unknown> = {};
  return {
    async get(keys?: string | string[] | null) {
      if (keys == null) return structuredClone(data);
      const ks = Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(ks.filter((k) => k in data).map((k) => [k, structuredClone(data[k])]));
    },
    async set(items: Record<string, unknown>) {
      data = { ...data, ...structuredClone(items) };
    },
    async remove(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) delete data[k];
    },
    _reset() {
      data = {};
    },
  };
}

const local = area();
const session = area();
(globalThis as unknown as { chrome: unknown }).chrome = {
  storage: { local, session },
  runtime: { id: 'test-extension', getManifest: () => ({ version: '0.0.0' }) },
};

beforeEach(() => {
  local._reset();
  session._reset();
});
