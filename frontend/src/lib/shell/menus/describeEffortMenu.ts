import { t } from "@lingui/core/macro";

import type { MenuEntry } from "./menuEntry";
import type {
  ChatModel,
  ModelReasoningEffort,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";

const EFFORT_ID_PREFIX = "effort:";
const DEFAULT_EFFORT_ID = `${EFFORT_ID_PREFIX}default`;
export const EFFORT_SECTION_ID = "section:effort";

const EFFORTS: readonly ModelReasoningEffort[] = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
];

export interface EffortMenuState {
  /** The model the effort applies to: the composer's selected one. */
  model: ChatModel;
  /** The chat's explicit choice for that model; null takes the default. */
  value: ModelReasoningEffort | null;
  /**
   * What "Default" resolves to beyond the model's own default: the effort a
   * selected tool sets, which the backend applies before the model's.
   */
  toolDefault?: ModelReasoningEffort | null;
  /** The choice can be changed now (the chat's settings have loaded). */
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

export const effortHeaderLabel = (): string =>
  t({ id: "chatInput.effort.header", message: "Reasoning effort" });

const effortEntryId = (effort: ModelReasoningEffort | null) =>
  effort ? `${EFFORT_ID_PREFIX}${effort}` : DEFAULT_EFFORT_ID;

/**
 * The effort an entry id names (`null` for "Default"), or undefined for an
 * entry this menu never made.
 */
export function effortChoice(
  itemId: string,
): { effort: ModelReasoningEffort | null } | undefined {
  if (itemId === DEFAULT_EFFORT_ID) return { effort: null };
  if (!itemId.startsWith(EFFORT_ID_PREFIX)) return undefined;
  const effort = itemId.slice(EFFORT_ID_PREFIX.length);
  return EFFORTS.includes(effort as ModelReasoningEffort)
    ? { effort: effort as ModelReasoningEffort }
    : undefined;
}

/**
 * The selected model's reasoning efforts as one section: "Default" and the
 * levels the server offers for it. Null when the model offers none.
 */
export function describeEffortMenu({
  model,
  value,
  toolDefault,
  ready,
}: EffortMenuState): MenuEntry | null {
  const options = model.reasoning_effort_options ?? [];
  if (options.length === 0) return null;
  const fallback = toolDefault ?? model.reasoning_effort_default;
  const entry = (
    effort: ModelReasoningEffort | null,
    label: string,
    subtitle?: string,
  ): MenuEntry => ({
    id: effortEntryId(effort),
    label,
    ...(subtitle ? { subtitle } : {}),
    state: value === effort ? "on" : "off",
    ...(!ready ? { disabled: true } : {}),
  });
  return {
    id: EFFORT_SECTION_ID,
    inline: true,
    label: effortHeaderLabel(),
    selection: "single",
    children: [
      entry(
        null,
        t({ id: "chatInput.effort.default", message: "Default" }),
        fallback ? effortLabel(fallback) : undefined,
      ),
      ...options.map((effort) => entry(effort, effortLabel(effort))),
    ],
  };
}
