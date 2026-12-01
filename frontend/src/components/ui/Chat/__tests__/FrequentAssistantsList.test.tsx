import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { FrequentAssistantsList } from "../FrequentAssistantsList";

const mockUseFrequentAssistants = vi.fn();

vi.mock("@/hooks/useAssistantPins", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useAssistantPins")>()),
  useAssistantPins: () => ({
    pins: [],
    open: (id: string, select: (id: string) => void) => select(id),
    menu: () => ({ items: [], entry: { id: "pin", label: "Pin assistant" } }),
  }),
}));

vi.mock("@/lib/generated/v1betaApi/v1betaApiComponents", () => ({
  useFrequentAssistants: (args: unknown) => mockUseFrequentAssistants(args),
}));

describe("FrequentAssistantsList", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("does not render divider when there are no recent assistants", () => {
    mockUseFrequentAssistants.mockReturnValue({
      data: { assistants: [] },
      isLoading: false,
      error: null,
    });

    const { container } = render(
      <MemoryRouter
        future={{
          v7_startTransition: true,
          v7_relativeSplatPath: true,
        }}
      >
        <FrequentAssistantsList limit={5} showBottomDivider={true} />
      </MemoryRouter>,
    );

    expect(
      container.querySelectorAll(".border-t.border-theme-border"),
    ).toHaveLength(0);
  });

  it("renders assistants and bottom divider when content is present", () => {
    mockUseFrequentAssistants.mockReturnValue({
      data: {
        assistants: [{ id: "assistant-1", name: "Assistant Alpha" }],
      },
      isLoading: false,
      error: null,
    });

    const { container } = render(
      <MemoryRouter
        future={{
          v7_startTransition: true,
          v7_relativeSplatPath: true,
        }}
      >
        <FrequentAssistantsList limit={5} showBottomDivider={true} />
      </MemoryRouter>,
    );

    expect(screen.getByText("Assistant Alpha")).toBeInTheDocument();
    expect(
      container.querySelectorAll(".border-t.border-theme-border"),
    ).toHaveLength(1);
  });
});
