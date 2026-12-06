import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { messages as enMessages } from "@/locales/en/messages.json";

import { ModelSelector } from "./ModelSelector";

import type { ChatReasoningEffort } from "@/hooks/chat/useChatReasoningEffort";
import type {
  ChatModel,
  ModelReasoningEffort,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { Messages } from "@lingui/core";

const plain: ChatModel = { chat_provider_id: "a", model_display_name: "Basic" };
const solver: ChatModel = {
  chat_provider_id: "b",
  model_display_name: "Solver",
  reasoning_effort_default: "medium",
  reasoning_effort_options: ["low", "medium", "high"],
};

const effortFor = (
  model: ChatModel,
  value: ModelReasoningEffort | null,
  choose = vi.fn(),
): ChatReasoningEffort => ({
  menu: { model, value, ready: true },
  choose,
});

function renderSelector(
  models: ChatModel[],
  selected: ChatModel,
  reasoningEffort?: ChatReasoningEffort,
) {
  return render(
    <I18nProvider i18n={i18n}>
      <ModelSelector
        availableModels={models}
        selectedModel={selected}
        onModelChange={vi.fn()}
        reasoningEffort={reasoningEffort}
      />
    </I18nProvider>,
  );
}

const open = () =>
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));

describe("ModelSelector reasoning effort", () => {
  beforeEach(() => {
    i18n.load("en", { ...(enMessages as unknown as Messages) });
    i18n.activate("en");
  });

  it("lists the selected model's levels as a section below the models", () => {
    const choose = vi.fn();
    renderSelector([plain, solver], solver, effortFor(solver, null, choose));
    open();

    const section = screen.getByRole("group", { name: "Reasoning effort" });
    expect(
      within(section)
        .getAllByRole("menuitem")
        .map((row) => row.textContent),
    ).toEqual(["DefaultMedium", "Low", "Medium", "High"]);
    // The models stay their own rows above the section.
    expect(screen.getAllByRole("menuitem")).toHaveLength(6);

    fireEvent.click(within(section).getByRole("menuitem", { name: "High" }));
    expect(choose).toHaveBeenCalledWith("high");
  });

  it("names a picked level on the trigger, never the default", () => {
    const { unmount } = renderSelector(
      [plain, solver],
      solver,
      effortFor(solver, "high"),
    );
    expect(screen.getByTestId("model-selector-effort")).toHaveTextContent(
      "High",
    );
    unmount();

    renderSelector([plain, solver], solver, effortFor(solver, null));
    expect(screen.queryByTestId("model-selector-effort")).toBeNull();
  });

  it("opens a menu for a single model that has levels", () => {
    renderSelector([solver], solver, effortFor(solver, null));
    open();
    expect(
      screen.getByRole("group", { name: "Reasoning effort" }),
    ).toBeInTheDocument();
  });

  it("keeps a single model without levels read-only", () => {
    renderSelector([plain], plain);
    expect(screen.queryByRole("button", { name: "Open menu" })).toBeNull();
    expect(screen.getByText("Basic")).toBeInTheDocument();
  });
});
