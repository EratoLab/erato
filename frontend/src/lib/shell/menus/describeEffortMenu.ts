import { t } from "@lingui/core/macro";

import type { MenuEntry } from "./menuEntry";
import type {
  ChatModel,
  ModelReasoningEffort,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";

const EFFORT_ID_PREFIX = "effort:";
const DEFAULT_EFFORT = "default";

const EFFORTS: readonly ModelReasoningEffort[] = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
];

/** Every model's reasoning effort in this chat, as the model menu shows it. */
export interface ModelEffortLevels {
  /** The chat's explicit level per model, by chat provider id; absent takes the default. */
  values: Readonly<Partial<Record<string, ModelReasoningEffort>>>;
  /**
   * What "Default" resolves to beyond a model's own default: the effort a
   * selected tool sets, which the backend applies before the model's.
   */
  toolDefault?: ModelReasoningEffort | null;
  /** The levels can be changed now (the chat's settings have loaded). */
  ready: boolean;
}

export const effortLabel = (effort: ModelReasoningEffort): string => {
  switch (effort) {
    case "none":
      return t({ id: "chatInput.effort.none", message: "None" });
    case "minimal":
      return t({ id: "chatInput.effort.minimal", message: "Minimal" });
    case "low":
      return t({ id: "chatInput.effort.low", message: "Low" });
    case "medium":
      return t({ id: "chatInput.effort.medium", message: "Medium" });
    case "high":
      return t({ id: "chatInput.effort.high", message: "High" });
  }
};

const defaultLabel = (): string =>
  t({ id: "chatInput.effort.default", message: "Default" });

/** The selected model's row in a system menu, which cannot tick a sub-menu. */
export const selectedEffortLabel = (level: string): string =>
  t({
    id: "chatInput.effort.selected",
    message: `Selected · ${level}`,
  });

/** A model offers reasoning levels to choose between. */
export const offersEffort = (model: ChatModel): boolean =>
  (model.reasoning_effort_options?.length ?? 0) > 0;

/** The model's level in the chat: an explicit one it still offers, or null. */
export function effortOf(
  model: ChatModel,
  levels: ModelEffortLevels,
): ModelReasoningEffort | null {
  const value = levels.values[model.chat_provider_id];
  return value && model.reasoning_effort_options?.includes(value)
    ? value
    : null;
}

/** "High", or "Default" where the chat takes the model's own. */
export const effortSummary = (
  model: ChatModel,
  levels: ModelEffortLevels,
): string => {
  const value = effortOf(model, levels);
  return value ? effortLabel(value) : defaultLabel();
};

const effortEntryId = (
  chatProviderId: string,
  effort: ModelReasoningEffort | null,
) => `${EFFORT_ID_PREFIX}${effort ?? DEFAULT_EFFORT}:${chatProviderId}`;

/**
 * The level an entry id names (`null` for "Default") and the model it is
 * for, or undefined for an entry these levels never made.
 */
export function effortChoice(
  itemId: string,
): { chatProviderId: string; effort: ModelReasoningEffort | null } | undefined {
  if (!itemId.startsWith(EFFORT_ID_PREFIX)) return undefined;
  const rest = itemId.slice(EFFORT_ID_PREFIX.length);
  const split = rest.indexOf(":");
  if (split <= 0) return undefined;
  const level = rest.slice(0, split);
  const chatProviderId = rest.slice(split + 1);
  if (!chatProviderId) return undefined;
  if (level === DEFAULT_EFFORT) return { chatProviderId, effort: null };
  return EFFORTS.includes(level as ModelReasoningEffort)
    ? { chatProviderId, effort: level as ModelReasoningEffort }
    : undefined;
}

/**
 * A model's levels, the children of its row in the model menu: "Default"
 * (naming the level it stands for) and those the server offers, the chat's
 * current one ticked. Picking one picks the model with that level.
 */
export function effortLevelEntries(
  model: ChatModel,
  levels: ModelEffortLevels,
): MenuEntry[] {
  const value = effortOf(model, levels);
  const fallback = levels.toolDefault ?? model.reasoning_effort_default;
  const entry = (
    effort: ModelReasoningEffort | null,
    label: string,
    subtitle?: string,
  ): MenuEntry => ({
    id: effortEntryId(model.chat_provider_id, effort),
    label,
    ...(subtitle ? { subtitle } : {}),
    state: value === effort ? "on" : "off",
    ...(!levels.ready ? { disabled: true } : {}),
  });
  return [
    entry(null, defaultLabel(), fallback ? effortLabel(fallback) : undefined),
    ...(model.reasoning_effort_options ?? []).map((effort) =>
      entry(effort, effortLabel(effort)),
    ),
  ];
}
