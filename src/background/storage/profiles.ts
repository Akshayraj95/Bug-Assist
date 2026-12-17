// FR-29: application profiles CRUD + URL matching + environment resolution.
import { STORAGE_KEYS } from '@/shared/constants';
import { DEFAULT_PROFILE_ID, defaultProfile } from '@/shared/defaults';
import { AppProfileSchema } from '@/shared/schemas';
import { ValidationError } from '@/shared/errors';
import type { AppProfile } from '@/shared/types';
import { matchPattern } from '@/shared/util';
import { getItem, setItem } from './kv';

export async function listProfiles(): Promise<AppProfile[]> {
  const stored = (await getItem<AppProfile[]>('local', STORAGE_KEYS.profiles)) ?? [];
  const list = stored.map((p) => ({
    ...defaultProfile(),
    ...p,
    jiraDefaults: { ...defaultProfile().jiraDefaults, ...p.jiraDefaults },
  }));
  if (!list.some((p) => p.id === DEFAULT_PROFILE_ID)) list.unshift(defaultProfile());
  return list;
}

export async function saveProfile(profile: AppProfile): Promise<AppProfile[]> {
  const parsed = AppProfileSchema.safeParse(profile);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const i of parsed.error.issues) fieldErrors[i.path.join('.')] = i.message;
    throw new ValidationError('Profile is invalid', parsed.error.message, fieldErrors);
  }
  for (const pat of profile.urlPatterns) {
    if (!isValidPattern(pat))
      throw new ValidationError(`Invalid URL match pattern: ${pat}`, undefined, { urlPatterns: pat });
  }
  const list = await listProfiles();
  const i = list.findIndex((p) => p.id === profile.id);
  const clean = parsed.data as AppProfile;
  if (i >= 0) list[i] = clean;
  else list.push(clean);
  await setItem('local', STORAGE_KEYS.profiles, list);
  return list;
}

export async function deleteProfile(id: string): Promise<AppProfile[]> {
  if (id === DEFAULT_PROFILE_ID) throw new ValidationError('The default profile cannot be deleted.');
  const list = (await listProfiles()).filter((p) => p.id !== id);
  await setItem('local', STORAGE_KEYS.profiles, list);
  return list;
}

export function isValidPattern(p: string): boolean {
  return p === '<all_urls>' || /^(\*|https?|file):\/\/(\*|\*\.[^/*]+|[^/*]+)(\/.*)$/.test(p.trim());
}

/** Pure: pick the first non-default profile whose patterns match; else the default. */
export function selectProfile(
  profiles: AppProfile[],
  url: string,
  defaultId: string = DEFAULT_PROFILE_ID,
): { profile: AppProfile; matched: boolean; environment?: string } {
  const hit = profiles.find(
    (p) => p.id !== DEFAULT_PROFILE_ID && p.urlPatterns.some((pat) => matchPattern(pat, url)),
  );
  const profile = hit ?? profiles.find((p) => p.id === defaultId) ?? profiles[0] ?? defaultProfile();
  return { profile, matched: !!hit, environment: resolveEnvironment(profile, url) };
}

export function resolveEnvironment(profile: AppProfile, url: string): string | undefined {
  return profile.environments.find((e) => matchPattern(e.urlPattern, url))?.name;
}
