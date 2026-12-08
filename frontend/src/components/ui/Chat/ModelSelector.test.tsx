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
const thinker: ChatModel = {
  chat_provider_id: "c",
  model_display_name: "Thinker",
  reasoning_effort_options: ["none", "high"],
};

const effortWith = (
  values: Record<string, ModelReasoningEffort>,
  choose = vi.fn(),
): ChatReasoningEffort => ({
  levels: { values, ready: true },
  choose,
});

function renderSelector(
  models: ChatModel[],
  selected: ChatModel,
  reasoningEffort?: ChatReasoningEffort,
  onModelChange = vi.fn(),
) {
  return render(
    <I18nProvider i18n={i18n}>
      <ModelSelector
        availableModels={models}
        selectedModel={selected}
        onModelChange={onModelChange}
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

  it("opens a model's levels from its own row, without a row of their own", () => {
    const choose = vi.fn();
    const onModelChange = vi.fn();
    renderSelector(
      [plain, solver, thinker],
      plain,
      effortWith({ c: "high" }, choose),
      onModelChange,
    );
    open();

    // One row per model: no "Reasoning effort" row below them.
    expect(screen.queryByText("Reasoning effort")).toBeNull();
    const solverRow = screen.getByTestId("model-selector-levels-b");
    expect(solverRow).toHaveAttribute("aria-haspopup", "menu");
    expect(solverRow).toHaveTextContent("Default");
    expect(screen.getByTestId("model-selector-levels-c")).toHaveTextContent(
      "High",
    );

    fireEvent.click(solverRow);
    const flyout = screen.getByRole("menu", { name: "Solver" });
    expect(flyout).toHaveAttribute("data-ui", "model-selector-menu-submenu");
    const options = within(flyout).getAllByRole("menuitemradio");
    expect(options.map((option) => option.textContent)).toEqual([
      "DefaultMedium",
      "Low",
      "Medium",
      "High",
    ]);
    expect(options[0]).toHaveAttribute("aria-checked", "true");

    // A level picks the model with it.
    fireEvent.click(within(flyout).getByRole("menuitemradio", { name: "Low" }));
    expect(choose).toHaveBeenCalledWith(solver, "low");
    expect(onModelChange).toHaveBeenCalledWith(solver);
  });

  it("ticks the selected model's row and picks a plain model at once", () => {
    const onModelChange = vi.fn();
    renderSelector(
      [plain, solver],
      solver,
      effortWith({ b: "high" }),
      onModelChange,
    );
    open();

    const solverRow = screen.getByTestId("model-selector-levels-b");
    expect(solverRow.querySelector("svg")).not.toBeNull();
    expect(solverRow).toHaveTextContent("High");
    fireEvent.click(screen.getByRole("menuitem", { name: /Basic/ }));
    expect(onModelChange).toHaveBeenCalledWith(plain);
  });

  it("opens the levels with ArrowRight and goes back with ArrowLeft", () => {
    renderSelector([plain, solver], solver, effortWith({ b: "low" }));
    open();
    const row = screen.getByTestId("model-selector-levels-b");
    row.focus();

    fireEvent.keyDown(row, { key: "ArrowRight" });
    const picked = screen.getByRole("menuitemradio", { name: "Low" });
    expect(picked).toHaveFocus();

    fireEvent.keyDown(picked, { key: "ArrowLeft" });
    expect(screen.queryByTestId("model-selector-levels-submenu")).toBeNull();
    expect(row).toHaveFocus();
  });

  it("names a picked level on the trigger, never the default", () => {
    const { unmount } = renderSelector(
      [plain, solver],
      solver,
      effortWith({ b: "high" }),
    );
    expect(screen.getByTestId("model-selector-effort")).toHaveTextContent(
      "High",
    );
    unmount();

    renderSelector([plain, solver], solver, effortWith({}));
    expect(screen.queryByTestId("model-selector-effort")).toBeNull();
  });

  it("opens a menu for a single model that has levels", () => {
    renderSelector([solver], solver, effortWith({}));
    open();
    expect(screen.getByTestId("model-selector-levels-b")).toBeInTheDocument();
  });

  it("keeps a single model without levels read-only", () => {
    renderSelector([plain], plain);
    expect(screen.queryByRole("button", { name: "Open menu" })).toBeNull();
    expect(screen.getByText("Basic")).toBeInTheDocument();
  });
});
