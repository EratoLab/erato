import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resetStartHolds, startHolds } from "@/lib/startHolds";
import { expectStartReport, resetStartPhase } from "@/lib/startPhase";

import { ProfileProvider } from "../ProfileProvider";

interface ProfileApi {
  profile?: { id: string };
  isLoading: boolean;
  error: unknown;
}

const profileState = vi.hoisted((): { value: ProfileApi } => ({
  value: { profile: undefined, isLoading: true, error: null },
}));

vi.mock("@/hooks/profile/useProfileApi", () => ({
  useProfileApi: () => profileState.value,
}));
vi.mock("@/hooks/profile/useClientLocaleReport", () => ({
  useClientLocaleReport: () => undefined,
}));
vi.mock("@/hooks/audio/voiceTraces", () => ({
  usePrimeVoiceTraces: () => undefined,
}));
vi.mock("@/hooks/audio/spokenLanguage", () => ({
  usePrimeMainLanguage: () => undefined,
}));

const page = () => (
  <ProfileProvider>
    <div />
  </ProfileProvider>
);

describe("ProfileProvider and a covering app's start", () => {
  afterEach(() => {
    resetStartHolds();
    resetStartPhase();
    profileState.value = { profile: undefined, isLoading: true, error: null };
  });

  it("holds the start while the profile loads, and lets go once it is in", () => {
    expectStartReport();
    const view = render(page());
    expect(startHolds()).toEqual(["profile"]);

    profileState.value = {
      profile: { id: "user-1" },
      isLoading: false,
      error: null,
    };
    view.rerender(page());
    expect(startHolds()).toEqual([]);
  });

  it("lets go when the profile failed to load: its error is the screen", () => {
    expectStartReport();
    const view = render(page());
    expect(startHolds()).toEqual(["profile"]);

    profileState.value = {
      profile: undefined,
      isLoading: false,
      error: new Error("down"),
    };
    view.rerender(page());
    expect(startHolds()).toEqual([]);
  });

  it("takes no hold in a browser, where no app covers the page", () => {
    render(page());
    expect(startHolds()).toEqual([]);
  });
});
