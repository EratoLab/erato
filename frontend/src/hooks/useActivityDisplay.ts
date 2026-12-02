import { usePersistedState } from "./usePersistedState";

export type ActivityDisplay = "detailed" | "compact";

const options = {
  parse: (value: unknown): ActivityDisplay | null =>
    value === "compact" || value === "detailed" ? value : null,
};

export const useActivityDisplay = () =>
  usePersistedState<ActivityDisplay>(
    "activity-while-responding",
    "detailed",
    options,
  );
