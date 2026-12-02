import { t } from "@lingui/core/macro";

import {
  useActivityDisplay,
  type ActivityDisplay,
} from "@/hooks/useActivityDisplay";

import { SegmentedControl } from "../Controls/SegmentedControl";

export function ActivityDisplaySetting() {
  const [display, setDisplay] = useActivityDisplay();
  const heading = t({
    id: "preferences.dialog.appearance.activity.heading",
    message: "Activity while responding",
  });

  return (
    <div className="space-y-4">
      <h2 className="text-sm font-medium text-theme-fg-primary">{heading}</h2>
      <SegmentedControl<ActivityDisplay>
        aria-label={heading}
        size="md"
        className="flex-wrap"
        options={[
          {
            value: "detailed",
            label: t({
              id: "preferences.dialog.appearance.activity.detailed",
              message: "Detailed",
            }),
          },
          {
            value: "compact",
            label: t({
              id: "preferences.dialog.appearance.activity.compact",
              message: "Compact",
            }),
          },
        ]}
        value={display}
        onChange={setDisplay}
      />
    </div>
  );
}
