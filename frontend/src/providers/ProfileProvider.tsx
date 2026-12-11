import { createContext, useMemo, type ReactNode } from "react";

import { usePrimeMainLanguage } from "@/hooks/audio/spokenLanguage";
import { usePrimeVoiceTraces } from "@/hooks/audio/voiceTraces";
import { useClientLocaleReport } from "@/hooks/profile/useClientLocaleReport";
import { useProfileApi } from "@/hooks/profile/useProfileApi";
import { useStartHold } from "@/lib/startHolds";

import type { UserProfile } from "@/lib/generated/v1betaApi/v1betaApiSchemas";

export interface ProfileContextType {
  profile?: UserProfile;
  isLoading: boolean;
  error: unknown;
}

export const ProfileContext = createContext<ProfileContextType | undefined>(
  undefined,
);

export function ProfileProvider({ children }: { children: ReactNode }) {
  const { profile, isLoading, error } = useProfileApi();
  // The first screen and a send need the profile: a covering app's start
  // waits for it.
  useStartHold("profile", isLoading);
  useClientLocaleReport(profile);
  usePrimeVoiceTraces(profile?.id);
  usePrimeMainLanguage(profile?.id);

  // Memoize context value to prevent unnecessary rerenders of consumers
  const value = useMemo(
    () => ({ profile, isLoading, error }),
    [profile, isLoading, error],
  );

  return (
    <ProfileContext.Provider value={value}>{children}</ProfileContext.Provider>
  );
}
