import { describe, expect, it } from "vitest";

import {
  settingsClosedLocation,
  settingsOpenLocation,
} from "./disclaimersSettingsLink";

describe("settingsOpenLocation", () => {
  it("opens Settings on its first tab and keeps the page's own state", () => {
    const opened = settingsOpenLocation({
      pathname: "/scheduled/new",
      search: "?from=run-1&preferencesTab=disclaimers&mcpServerId=s1",
      hash: "#top",
    });
    expect(opened).toEqual({
      pathname: "/scheduled/new",
      search: "?from=run-1&preferencesDialog=open",
      hash: "#top",
    });
    expect(settingsClosedLocation(opened).search).toBe("?from=run-1");
  });
});
