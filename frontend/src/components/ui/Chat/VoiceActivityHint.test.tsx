import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { ThemeProvider } from "@/components/providers/ThemeProvider";

import { VoiceActivityHint } from "./VoiceActivityHint";

const hint = (props: { conversation: boolean; speaking?: boolean }) => (
  <ThemeProvider enableCustomTheme={false}>
    <VoiceActivityHint {...props} />
  </ThemeProvider>
);

describe("the Lock Screen line", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("shows once, at the first conversation, and goes once the voice speaks", () => {
    const { rerender } = render(hint({ conversation: true }));
    expect(screen.getByTestId("voice-activity-hint")).toBeInTheDocument();

    rerender(hint({ conversation: true, speaking: true }));
    expect(screen.queryByTestId("voice-activity-hint")).toBeNull();
    rerender(hint({ conversation: true }));
    expect(screen.queryByTestId("voice-activity-hint")).toBeNull();

    // The next conversation goes without it.
    rerender(hint({ conversation: false }));
    rerender(hint({ conversation: true }));
    expect(screen.queryByTestId("voice-activity-hint")).toBeNull();
  });

  it("waits while the voice already speaks as the conversation starts", () => {
    const { rerender } = render(hint({ conversation: true, speaking: true }));
    expect(screen.queryByTestId("voice-activity-hint")).toBeNull();
    rerender(hint({ conversation: true }));
    expect(screen.getByTestId("voice-activity-hint")).toBeInTheDocument();
  });
});
