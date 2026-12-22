import { render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { getClientToolExecutor } from "@/hooks/chat/clientToolExecutors";
import {
  installHostShell,
  removeHostShell,
  shellAnswers,
} from "@/test/hostShellStub";

import { StaticFeatureConfigProvider } from "./FeatureConfigProvider";
import { MapsClientTools } from "./MapsClientTools";

const mount = (namespaces: string[]) =>
  render(
    <StaticFeatureConfigProvider config={{ clientTools: { namespaces } }}>
      <MapsClientTools />
    </StaticFeatureConfigProvider>,
  );

const registered = () =>
  ["show_places", "show_route"].filter((name) => getClientToolExecutor(name));

afterEach(() => {
  removeHostShell();
});

describe("MapsClientTools", () => {
  it("registers both tools where the app offers maps and the server has them", () => {
    installHostShell({ maps: 1 });
    const { unmount } = mount(["maps", "outlook"]);
    expect(registered()).toEqual(["show_places", "show_route"]);
    unmount();
    expect(registered()).toEqual([]);
  });

  it("registers nothing in a browser", () => {
    mount(["maps"]);
    expect(registered()).toEqual([]);
  });

  it("registers nothing for an app without maps", () => {
    installHostShell({ systemMenus: 1 });
    mount(["maps"]);
    expect(registered()).toEqual([]);
  });

  it("registers nothing while the server has no maps tools", () => {
    installHostShell({ maps: 1 });
    mount(["outlook"]);
    expect(registered()).toEqual([]);
  });

  it("answers a call through the app", async () => {
    installHostShell(
      { maps: 1 },
      shellAnswers({
        "maps.findPlaces": {
          places: [{ id: "p1", found: false, reason: "busy" }],
        },
      }),
    );
    mount(["maps"]);
    const execute = getClientToolExecutor("show_places");
    await expect(
      execute?.({ places: [{ name: "Ahoy" }] }),
    ).resolves.toMatchObject({
      ok: true,
      result: { summary: "Not found: Ahoy (busy)." },
    });
  });
});
