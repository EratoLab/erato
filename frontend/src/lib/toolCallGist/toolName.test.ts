import { i18n } from "@lingui/core";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { messages as enMessages } from "@/locales/en/messages.json";

import {
  counterSourceOf,
  friendlyToolName,
  rowSourceName,
  tidyToolName,
} from "./toolName";

import type { ToolUse } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { Messages } from "@lingui/core";

beforeAll(() => {
  i18n.load("en", enMessages as unknown as Messages);
  i18n.activate("en");
});

// `load` merges into the catalog, so added entries are blanked again.
const added = new Set<string>();
afterEach(() => {
  i18n.load("en", Object.fromEntries([...added].map((id) => [id, ""])));
  added.clear();
});

const withCatalog = (entries: Record<string, string>) => {
  Object.keys(entries).forEach((id) => added.add(id));
  i18n.load("en", entries);
};

const part = (
  tool_name: string,
  display?: Record<string, unknown>,
): Pick<ToolUse, "tool_name" | "display"> => ({
  tool_name,
  display: display as ToolUse["display"],
});

describe("tidyToolName", () => {
  it.each([
    ["get_sidecar_document", "Get sidecar document"],
    ["crm-eu", "Crm eu"],
    ["  search  records ", "Search records"],
    ["already Nice", "Already Nice"],
    ["___", "___"],
  ])("tidies %j to %j, as the server name rule does", (name, tidy) => {
    expect(tidyToolName(name)).toBe(tidy);
  });
});

describe("friendlyToolName", () => {
  it("prefers the translation of a configured title", () => {
    withCatalog({ "client_tools.desktop/get_x.title": "Open a document" });

    expect(
      friendlyToolName(
        part("get_x", {
          title: "Get document",
          title_translation_id: "client_tools.desktop/get_x.title",
        }),
      ),
    ).toBe("Open a document");
  });

  it("falls back to the configured title without a translation", () => {
    expect(
      friendlyToolName(
        part("get_x", {
          title: "Get document",
          title_translation_id: "client_tools.desktop/get_x.title",
        }),
      ),
    ).toBe("Get document");
  });

  it("tidies the name when the tool's title is only its name", () => {
    expect(friendlyToolName(part("list_notes", { title: "list_notes" }))).toBe(
      "List notes",
    );
    expect(friendlyToolName(part("list_notes"))).toBe("List notes");
  });

  it("is empty for a call that names no tool", () => {
    expect(friendlyToolName(part(""))).toBe("");
  });
});

describe("counterSourceOf", () => {
  it("counts an MCP call under its server", () => {
    const call = part("search", { title: "Search", server_name: "Notes" });
    expect(counterSourceOf(call)).toEqual({ kind: "mcp", name: "Notes" });
    expect(rowSourceName(call)).toBe("Notes");
  });

  it("counts a client call of Erato's own namespace under its host", () => {
    const call = part("get_x", { title: "get_x", client_namespace: "desktop" });
    expect(counterSourceOf(call)).toEqual({
      kind: "client",
      name: "Erato Desktop",
    });
    expect(
      counterSourceOf(
        part("read", { title: "read", client_namespace: "word" }),
      ),
    ).toEqual({ kind: "client", name: "Word" });
  });

  it("counts a client call under This device without any name", () => {
    const call = part("get_x", { title: "get_x", client_namespace: "acme" });
    expect(counterSourceOf(call)).toEqual({
      kind: "client",
      name: "This device",
    });
    expect(rowSourceName(call)).toBeUndefined();
  });

  it("counts a client call under the name content gives its namespace", () => {
    withCatalog({ "client_tools.namespaces.desktop.display_name": "Desktop" });
    const call = part("get_x", { title: "get_x", client_namespace: "desktop" });

    expect(counterSourceOf(call)).toEqual({ kind: "client", name: "Desktop" });
    expect(rowSourceName(call)).toBe("Desktop");
  });

  it("counts a call without a display as other", () => {
    expect(counterSourceOf(part("get_x"))).toEqual({ kind: "other" });
  });
});
