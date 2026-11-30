import { i18n } from "@lingui/core";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, expect, it, vi } from "vitest";

import { ReasoningModelPicker } from "../ReasoningModelPicker";

import type { ChatModel } from "@/lib/generated/v1betaApi/v1betaApiSchemas";

const plain: ChatModel = { chat_provider_id: "a", model_display_name: "Basic" };
const model: ChatModel = {
  chat_provider_id: "b",
  model_display_name: "Solver",
  reasoning_effort_default: "medium",
  reasoning_effort_options: ["none", "high"],
};

beforeAll(() => i18n.loadAndActivate({ locale: "en", messages: {} }));

it("opens choices without selecting a model and restores keyboard focus", () => {
  const choose = vi.fn(),
    select = vi.fn();
  render(
    <ReasoningModelPicker
      models={[plain, model]}
      selected={plain}
      controls={{ choose, values: { b: "high" }, facets: [] }}
      select={select}
      disabled={false}
      align="right"
      className=""
    />,
  );
  const trigger = screen.getByRole("button", { name: /Basic/ });
  fireEvent.click(trigger);
  const caret = screen.getByRole("button", {
    name: "Reasoning effort for Solver",
  });
  fireEvent.click(caret);
  expect(select).not.toHaveBeenCalled();
  expect(screen.getByRole("radio", { name: "High" })).toHaveFocus();
  expect(
    screen.getAllByRole("radio").map((button) => button.textContent),
  ).toEqual(["Model default (Medium)", "None", "High"]);
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(caret).toHaveFocus();
  fireEvent.keyDown(caret, { key: "Escape" });
  expect(trigger).toHaveFocus();
  fireEvent.click(trigger);
  fireEvent.click(
    screen.getByRole("button", { name: "Reasoning effort for Solver" }),
  );
  fireEvent.click(screen.getByRole("radio", { name: "None" }));
  expect(select).toHaveBeenCalledWith(model);
  expect(choose).toHaveBeenCalledWith(model, "none");
  expect(trigger).toHaveFocus();
});

it("opens a single model directly and resets a saved level", () => {
  const choose = vi.fn();
  render(
    <ReasoningModelPicker
      models={[model]}
      selected={model}
      controls={{ choose, values: { b: "high" }, facets: [] }}
      select={vi.fn()}
      disabled={false}
      align="left"
      className=""
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /Solver · High/ }));
  fireEvent.click(
    screen.getByRole("radio", { name: "Model default (Medium)" }),
  );
  expect(choose).toHaveBeenCalledWith(model, null);
});
