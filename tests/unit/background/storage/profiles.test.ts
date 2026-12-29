import { describe, expect, it } from 'vitest';
import {
  deleteProfile,
  isValidPattern,
  listProfiles,
  resolveEnvironment,
  saveProfile,
  selectProfile,
} from '@/background/storage/profiles';
import { getSettings, saveSettings } from '@/background/storage/settings';
import { cached } from '@/background/storage/cache';
import { pushRecent } from '@/background/storage/recent';
import { defaultProfile, defaultSettings } from '@/shared/defaults';

const shop = {
  ...defaultProfile(),
  id: 'shop',
  name: 'Shop SIT',
  urlPatterns: ['https://*.shop.test/*'],
  environments: [
    { name: 'SIT', urlPattern: 'https://sit.shop.test/*' },
    { name: 'UAT', urlPattern: 'https://uat.shop.test/*' },
  ],
};

describe('profiles (FR-29)', () => {
  it('always includes a default profile', async () =>
    expect((await listProfiles()).map((p) => p.id)).toEqual(['default']));
  it('CRUD + auto-select by URL + environment', async () => {
    const list = await saveProfile(shop);
    expect(list).toHaveLength(2);
    expect(selectProfile(list, 'https://uat.shop.test/cart')).toMatchObject({
      matched: true,
      environment: 'UAT',
      profile: { id: 'shop' },
    });
    expect(selectProfile(list, 'https://other.test/')).toMatchObject({
      matched: false,
      profile: { id: 'default' },
    });
    expect(resolveEnvironment(shop, 'https://sit.shop.test/')).toBe('SIT');
    expect(await deleteProfile('shop')).toHaveLength(1);
  });
  it('rejects bad patterns and deleting default', async () => {
    await expect(saveProfile({ ...shop, urlPatterns: ['shop.test'] })).rejects.toMatchObject({
      kind: 'ValidationError',
    });
    await expect(deleteProfile('default')).rejects.toBeTruthy();
    expect(isValidPattern('https://*.a.b/*')).toBe(true);
    expect(isValidPattern('https://a*.b/*')).toBe(false);
  });
});

describe('settings & cache', () => {
  it('saves normalised settings', async () => {
    const s = defaultSettings();
    s.jira.siteUrl = 'https://acme.atlassian.net/';
    await saveSettings(s);
    expect((await getSettings()).jira.siteUrl).toBe('https://acme.atlassian.net');
  });
  it('moves a retired Anthropic model to the current default', async () => {
    const s = defaultSettings();
    s.llm = { ...s.llm, provider: 'anthropic', model: 'claude-sonnet-4-5' };
    await saveSettings(s);
    expect((await getSettings()).llm.model).toBe('claude-sonnet-5-6');
  });
  it('requires Azure endpoint', async () => {
    const s = defaultSettings();
    s.llm.provider = 'azure-openai';
    await expect(saveSettings(s)).rejects.toMatchObject({ kind: 'ValidationError' });
  });
  it('caches for 24 h', async () => {
    let n = 0;
    const load = async () => ++n;
    expect(await cached('k', false, load, 1000)).toBe(1);
    expect(await cached('k', false, load, 1000 + 23 * 3600e3)).toBe(1);
    expect(await cached('k', false, load, 1000 + 25 * 3600e3)).toBe(2);
    expect(await cached('k', true, load, 1000 + 25 * 3600e3)).toBe(3);
  });
  it('recent keeps last 5, deduped', () => {
    let l: string[] = [];
    for (const x of ['a', 'b', 'c', 'd', 'e', 'f', 'b']) l = pushRecent(l, x, (v) => v);
    expect(l).toEqual(['b', 'f', 'e', 'd', 'c']);
  });
});
