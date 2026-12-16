import { beforeEach, describe, expect, it } from "vitest";

import {
  addMcpElicitation,
  startMcpElicitationAnswer,
  updateMcpElicitation,
  useMcpElicitationStore,
} from "./mcpElicitationStore";

const ID = "33333333-3333-4333-8333-333333333333";

const add = () => {
  addMcpElicitation(
    {
      message_id: "22222222-2222-4222-8222-222222222222",
      tool_call_id: "call-sign-in",
      elicitation_id: ID,
      server_id: "browser",
      server_name: "Browser",
      message: "Sign in.",
      page: {
        scheme: "http",
        host: "127.0.0.1",
        port: 8765,
        origin: "http://127.0.0.1:8765",
        display_url: "http://127.0.0.1:8765/view/••••",
        masked: true,
      },
      inline_allowed: true,
      answer_timeout_ms: 300_000,
    },
    "11111111-1111-4111-8111-111111111111",
  );
};

describe("startMcpElicitationAnswer", () => {
  beforeEach(() => {
    useMcpElicitationStore.setState({ entries: {} });
  });

  it("lets one answer start, never a second", () => {
    add();
    expect(startMcpElicitationAnswer(ID)).toBe(true);
    expect(startMcpElicitationAnswer(ID)).toBe(false);
    // Done answering, but the page was opened: still no second answer.
    updateMcpElicitation(ID, { answering: false, opened: "inline" });
    expect(startMcpElicitationAnswer(ID)).toBe(false);
  });

  it("refuses a request that is no longer pending, or unknown", () => {
    add();
    updateMcpElicitation(ID, { status: "timed_out" });
    expect(startMcpElicitationAnswer(ID)).toBe(false);
    expect(startMcpElicitationAnswer("unknown")).toBe(false);
  });

  it("lets the person try again after an answer that did not arrive", () => {
    add();
    expect(startMcpElicitationAnswer(ID)).toBe(true);
    updateMcpElicitation(ID, { answering: false, retry: true });
    expect(startMcpElicitationAnswer(ID)).toBe(true);
    expect(useMcpElicitationStore.getState().entries[ID]?.retry).toBe(false);
  });
});
