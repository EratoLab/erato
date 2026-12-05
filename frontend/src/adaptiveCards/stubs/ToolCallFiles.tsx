import { createContext } from "react";

import type { ToolCallFilesValue } from "@/components/ui/ToolCall/ToolCallFiles";

/** A card has no call details with files, so no file tiles are bundled. */
export const ToolCallFiles = () => null;

export const ToolCallFilesContext = createContext<ToolCallFilesValue | null>(
  null,
);
