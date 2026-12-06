import { describe, expect, it } from "vitest";

import { groupRepeatedReads } from "./repeatedReads";

import type { LogicalStep } from "@/components/ui/Trace/types";

type ToolStep = Extract<LogicalStep, { kind: "tool_use" }>;

const read = (
  id: string,
  tool_name = "get_note",
  status: "success" | "error" = "success",
): ToolStep => ({
  kind: "tool_use",
  key: `t-${id}`,
  part: {
    content_type: "tool_use",
    tool_call_id: id,
    tool_name,
    status,
  },
});

const thinking: LogicalStep = {
  kind: "reasoning",
  key: "r-0-0",
  segment: { title: "", body: "Looking" },
};

const byTool = (part: ToolStep["part"]) => part.tool_name ?? undefined;
const kinds = (rows: ReturnType<typeof groupRepeatedReads>) =>
  rows.map((row) => (row.kind === "repeated" ? row.steps.length : row.kind));

describe("groupRepeatedReads", () => {
  it("merges consecutive successes of one tool", () => {
    const rows = groupRepeatedReads([read("a"), read("b"), read("c")], byTool);

    expect(kinds(rows)).toEqual([3]);
    expect(rows[0].key).toBe("x-t-a");
  });

  it("never merges across another tool or a reasoning step", () => {
    expect(
      kinds(
        groupRepeatedReads(
          [read("a"), read("b", "list_notes"), read("c"), thinking, read("d")],
          byTool,
        ),
      ),
    ).toEqual(["tool_use", "tool_use", "tool_use", "reasoning", "tool_use"]);
  });

  it("never merges errors or a call the rule refuses", () => {
    expect(
      kinds(
        groupRepeatedReads(
          [read("a", "get_note", "error"), read("b", "get_note", "error")],
          byTool,
        ),
      ),
    ).toEqual(["tool_use", "tool_use"]);
    expect(
      kinds(
        groupRepeatedReads([read("a"), read("b"), read("c")], (part) =>
          part.tool_call_id === "b" ? undefined : byTool(part),
        ),
      ),
    ).toEqual(["tool_use", "tool_use", "tool_use"]);
  });

  it("keeps its key while the run grows", () => {
    const two = groupRepeatedReads([read("a"), read("b")], byTool);
    const three = groupRepeatedReads([read("a"), read("b"), read("c")], byTool);

    expect(two[0].key).toBe(three[0].key);
  });
});
