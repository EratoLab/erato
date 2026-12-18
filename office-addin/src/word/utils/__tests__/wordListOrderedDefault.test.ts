import { validateWordDocumentPlan } from "@erato/frontend/word-review";
import { describe, expect, it } from "vitest";

import {
  examplePlan,
  readySnapshot,
} from "../../../test/mocks/word/authoringFixtures";

import type {
  WordDocumentPlan,
  WordPlanBlock,
} from "@erato/frontend/word-review";

describe("a new bulleted list whose items leave out ordered", () => {
  it("validates, as the compiler reads a missing value as bulleted", () => {
    const snapshot = readySnapshot();
    const plan = examplePlan(snapshot.token);
    const item = (id: string) =>
      ({ id, type: "list-item", text: id, list: "new-1" }) as WordPlanBlock;
    const withList: WordDocumentPlan = {
      ...plan,
      entries: plan.entries.map((entry, index) =>
        index === 0 && entry.kind === "insert"
          ? { ...entry, blocks: [...entry.blocks, item("l1"), item("l2")] }
          : entry,
      ),
    };
    const issues: { code: string }[] = [];
    expect(
      validateWordDocumentPlan(withList, snapshot, issues as never),
    ).toBeNull();
    expect(issues.map((issue) => issue.code)).not.toContain("list-consistency");
  });
});
