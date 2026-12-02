import { plural, t } from "@lingui/core/macro";

export type AddMenuFileSource = "computer" | "sharepoint";

/** The upload rows' labels, in the composer's menu and in its description. */
export const uploadSourceLabel = (source: AddMenuFileSource): string =>
  source === "computer"
    ? t({
        id: "fileSourceSelector.uploadFromComputer",
        message: "Upload from Computer",
      })
    : t({
        id: "fileSourceSelector.uploadFromOneDrive",
        message: "Upload from Sharepoint",
      });

export const compactChatLabel = (): string =>
  t({ id: "chat.compaction.action", message: "Compact chat history" });

export const toolsHeaderLabel = (): string =>
  t({ id: "chatInput.addMenu.toolsHeader", message: "Tools" });

export const modelHeaderLabel = (): string =>
  t({ id: "chatInput.addMenu.modelHeader", message: "Model" });

/** The "+" button's name, with the tools switched on where it shows them. */
export const addMenuTriggerLabel = (selectedToolCount: number): string =>
  selectedToolCount > 0
    ? t({
        id: "chatInput.addMenu.triggerWithTools",
        message: plural(selectedToolCount, {
          one: "Add files and tools, # tool switched on",
          other: "Add files and tools, # tools switched on",
        }),
      })
    : t({ id: "chatInput.addMenu.trigger", message: "Add files and tools" });
