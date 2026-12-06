/* eslint-disable lingui/no-unlocalized-strings -- fixture data standing in for what a server sends */
import type { EffortMenuState } from "../describeEffortMenu";
import type { ModelMenuState } from "../describeModelMenu";
import type { ChatModel } from "@/lib/generated/v1betaApi/v1betaApiSchemas";

export const MODELS: ChatModel[] = [
  {
    chat_provider_id: "gpt-5-4-mini-eu",
    model_display_name: "GPT-5.4 Mini (EU)",
    model_icon: "openai",
    model_description: "Fast answers, hosted in the EU",
  },
  {
    chat_provider_id: "claude-sonnet",
    model_display_name: "Claude Sonnet 5.5",
    model_icon: "anthropic",
  },
  {
    chat_provider_id: "mistral-large",
    model_display_name: "Mistral Large",
  },
];

/** The picker's state: its models, and the selected one's effort if any. */
export type ModelPickerFixture = ModelMenuState & { effort?: EffortMenuState };

export const MODEL_MENU_FIXTURES: Record<string, ModelPickerFixture> = {
  many: { models: MODELS, selectedId: "claude-sonnet", ready: true },
  // The selected model offers reasoning levels; it takes its default.
  withEffort: {
    models: MODELS,
    selectedId: "gpt-5-4-mini-eu",
    ready: true,
    effort: {
      model: {
        ...MODELS[0],
        reasoning_effort_default: "low",
        reasoning_effort_options: ["none", "low", "high"],
      },
      value: null,
      ready: true,
    },
  },
  noneSelected: { models: MODELS, selectedId: null, ready: true },
  notReady: { models: MODELS, selectedId: "gpt-5-4-mini-eu", ready: false },
};
