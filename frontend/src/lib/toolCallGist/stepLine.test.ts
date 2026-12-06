import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";

import { messages as enMessages } from "@/locales/en/messages.json";

import { liveStepLine } from "./stepLine";

import type { ToolUse } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { Messages } from "@lingui/core";

beforeAll(() => {
  i18n.load("en", enMessages as unknown as Messages);
  i18n.activate("en");
});

const pageLabel = {
  action: "update",
  object_kind: "page",
  source: "rules",
  items: [
    {
      id: {
        pointer: "/page_id",
        values: [{ path: "/page_id", text: "p-1", resolved: "Northwind" }],
      },
    },
  ],
};

const running = (overrides: Partial<ToolUse> = {}): ToolUse =>
  ({
    tool_call_id: "c",
    tool_name: "update_page",
    status: "in_progress",
    input: { page_id: "p-1" },
    output: null,
    ...overrides,
  }) as ToolUse;

describe("liveStepLine", () => {
  it("says what Erato proposes", () => {
    expect(
      liveStepLine(
        running({
          display: {
            title: "word_submit",
            description_truncated: false,
            label: {
              action: "update",
              object_kind: "document",
              source: "own_mapping",
            },
          },
        }),
      ),
    ).toMatch(/^Propose/);
  });

  it("says the gist once the input is complete", () => {
    const display = {
      title: "Update page",
      description_truncated: false,
      label: pageLabel,
    } as ToolUse["display"];

    expect(liveStepLine(running({ display }))).toMatch(/Northwind/);
    expect(liveStepLine(running({ display, status: "preparing" }))).toBe(
      "Update page",
    );
  });

  it("names a delegated task by its title", () => {
    expect(liveStepLine(running({ tool_name: "delegate_task" }))).toBe(
      "Running a task",
    );
  });

  it("falls back to the tool's friendly name", () => {
    expect(liveStepLine(running({ tool_name: "get_sidecar_document" }))).toBe(
      "Get sidecar document",
    );
  });
});
