import { useStore } from '../store';
import { defaultProfile } from '@/shared/defaults';
import type { AppProfile } from '@/shared/types';

export function useSessionProfile(): AppProfile {
  const { profiles, session, settings } = useStore();
  return (
    profiles.find((p) => p.id === session?.profileId) ??
    profiles.find((p) => p.id === settings?.defaultProfileId) ??
    profiles[0] ??
    defaultProfile()
  );
}
