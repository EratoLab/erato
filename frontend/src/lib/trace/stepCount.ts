import { plural, t } from "@lingui/core/macro";

/** "3 steps": how many steps a trace or a run took. */
export const stepCountLabel = (count: number): string =>
  t({
    id: "trace.step_count",
    message: plural(count, { one: "# step", other: "# steps" }),
  });
