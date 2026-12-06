import { getOptionalTranslation } from "@/hooks/i18n";

import {
  effortLevelEntries,
  effortSummary,
  offersEffort,
  selectedEffortLabel,
} from "./describeEffortMenu";

import type { ModelEffortLevels } from "./describeEffortMenu";
import type { MenuEntry } from "./menuEntry";
import type { ChatModel } from "@/lib/generated/v1betaApi/v1betaApiSchemas";

const MODEL_ID_PREFIX = "model:";

const modelEntryId = (chatProviderId: string) =>
  `${MODEL_ID_PREFIX}${chatProviderId}`;

/** The chat provider an entry id names, or null for another entry. */
export const modelChoice = (itemId: string): string | null =>
  itemId.startsWith(MODEL_ID_PREFIX)
    ? itemId.slice(MODEL_ID_PREFIX.length)
    : null;

/** A model's description in the person's language, where the server has one. */
export function modelDescription(model: ChatModel): string | null {
  if (!model.model_description) {
    return null;
  }
  // eslint-disable-next-line lingui/no-unlocalized-strings -- Translation key is dynamic by chat provider ID
  const translationId = `chat_models.${model.chat_provider_id}.description`;
  return getOptionalTranslation(translationId) ?? model.model_description;
}

export interface ModelMenuState {
  models: readonly ChatModel[];
  selectedId: string | null;
  /** The choice can be changed now (the chat's settings have loaded). */
  ready: boolean;
  /**
   * Each model's reasoning effort in the chat, where the server offers the
   * picker: a model with levels then opens them instead of being picked at
   * once.
   */
  effort?: ModelEffortLevels;
}

/**
 * The server's models as one choice. The name, the description and the
 * provider's icon stay separate fields, so no drawing has to read a name out
 * of a picture.
 *
 * With `effort`, a model that offers reasoning levels is a sub-menu instead:
 * its row shows the chat's level for it and opens "Default" and the levels,
 * and picking one picks the model with it. A system menu cannot tick a
 * sub-menu row, so the selected one says so in its subtitle; the web draws
 * the tick (`web.ticked`) and keeps the level alone as its subtitle.
 */
export function describeModelMenu(
  { models, selectedId, ready, effort }: ModelMenuState,
  { descriptions }: { descriptions: boolean },
): MenuEntry[] {
  return models.map((model) => {
    const selected = model.chat_provider_id === selectedId;
    const icon = model.model_icon ? { icon: { iconId: model.model_icon } } : {};
    if (effort && offersEffort(model)) {
      const level = effortSummary(model, effort);
      return {
        id: modelEntryId(model.chat_provider_id),
        label: model.model_display_name,
        subtitle: selected ? selectedEffortLabel(level) : level,
        ...icon,
        selection: "single",
        children: effortLevelEntries(model, effort),
        web: { subtitle: level, ...(selected ? { ticked: true } : {}) },
        ...(!ready ? { disabled: true } : {}),
      };
    }
    const description = descriptions ? modelDescription(model) : null;
    return {
      id: modelEntryId(model.chat_provider_id),
      label: model.model_display_name,
      ...(description ? { subtitle: description } : {}),
      ...icon,
      state: selected ? "on" : "off",
      ...(!ready ? { disabled: true } : {}),
    };
  });
}
