import { t } from "@lingui/core/macro";

import type { MenuEntry } from "./menuEntry";
import type {
  ChatModel,
  FacetInfo,
  ModelReasoningEffort,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";

export function effortLabel(effort: ModelReasoningEffort) {
  const labels = {
    none: t`None`,
    minimal: t`Minimal`,
    low: t`Low`,
    medium: t`Medium`,
    high: t`High`,
  };
  return labels[effort];
}

export function effortMenuLabel(modelName: string) {
  return t`Reasoning effort for ${modelName}`;
}

export function effortChoices(model: ChatModel, facets: readonly FacetInfo[]) {
  const baseline =
    model.reasoning_effort_default &&
    effortLabel(model.reasoning_effort_default);
  let label = baseline ? t`Model default (${baseline})` : t`Model default`;
  for (const facet of facets) {
    if (facet.reasoning_effort)
      label += ` · ${facet.display_name} (${effortLabel(facet.reasoning_effort)})`;
  }
  return [
    { choice: null, label },
    ...(model.reasoning_effort_options ?? []).map((choice) => ({
      choice,
      label: effortLabel(choice),
    })),
  ];
}

export function effortMenuId(id: string, choice: ModelReasoningEffort | null) {
  return `effort:${choice ?? "default"}:${id}`;
}

export function modelEffortEntry(
  model: ChatModel,
  values: Record<string, ModelReasoningEffort>,
  facets: readonly FacetInfo[],
  ready: boolean,
): MenuEntry | undefined {
  if (!model.reasoning_effort_options?.length) return;
  const id = model.chat_provider_id;
  return {
    id: "effort-menu:" + id,
    label: effortMenuLabel(model.model_display_name),
    selection: "single",
    disabled: !ready,
    children: effortChoices(model, facets).map(({ choice, label }) => ({
      id: effortMenuId(id, choice),
      label,
      disabled: !ready,
      state: (values[id] ?? null) === choice ? "on" : "off",
    })),
  };
}

export function resolveEffortChoice(
  models: readonly ChatModel[],
  itemId: string,
) {
  if (!itemId.startsWith("effort:")) return;
  for (const model of models) {
    if (!model.reasoning_effort_options?.length) continue;
    for (const choice of [null, ...model.reasoning_effort_options]) {
      if (effortMenuId(model.chat_provider_id, choice) === itemId)
        return { model, choice };
    }
  }
}
