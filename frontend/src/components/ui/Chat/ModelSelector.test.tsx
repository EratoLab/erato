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

  it("opens the selected model's levels from a row below the models", () => {
    const choose = vi.fn();
    renderSelector([plain, solver], solver, effortFor(solver, null, choose));
    open();

    // The models, then one row naming the current choice, as the sidebar
    // filter's rows do.
    expect(screen.getAllByRole("menuitem")).toHaveLength(3);
    const row = screen.getByTestId("model-selector-effort-menu");
    expect(row).toHaveAttribute("aria-haspopup", "menu");
    expect(row).toHaveTextContent("Reasoning effort");
    expect(row).toHaveTextContent("Default");

    fireEvent.click(row);
    const flyout = screen.getByRole("menu", { name: "Reasoning effort" });
    expect(flyout).toHaveAttribute("data-ui", "model-selector-menu-submenu");
    expect(row).toHaveAttribute("aria-expanded", "true");
    const options = within(flyout).getAllByRole("menuitemradio");
    expect(options.map((option) => option.textContent)).toEqual([
      "DefaultMedium",
      "Low",
      "Medium",
      "High",
    ]);
    expect(options[0]).toHaveAttribute("aria-checked", "true");

    fireEvent.click(
      within(flyout).getByRole("menuitemradio", { name: "High" }),
    );
    expect(choose).toHaveBeenCalledWith("high");
  });

  it("opens the levels with ArrowRight and goes back with ArrowLeft", () => {
    renderSelector([plain, solver], solver, effortFor(solver, "low"));
    open();
    const row = screen.getByTestId("model-selector-effort-menu");
    row.focus();

    fireEvent.keyDown(row, { key: "ArrowRight" });
    const picked = screen.getByRole("menuitemradio", { name: "Low" });
    expect(picked).toHaveFocus();

    fireEvent.keyDown(picked, { key: "ArrowLeft" });
    expect(screen.queryByTestId("model-selector-effort-submenu")).toBeNull();
    expect(row).toHaveFocus();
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
      screen.getByTestId("model-selector-effort-menu"),
    ).toBeInTheDocument();
  });

  it("keeps a single model without levels read-only", () => {
    renderSelector([plain], plain);
    expect(screen.queryByRole("button", { name: "Open menu" })).toBeNull();
    expect(screen.getByText("Basic")).toBeInTheDocument();
  });
});
