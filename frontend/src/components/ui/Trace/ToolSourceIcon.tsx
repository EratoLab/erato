import clsx from "clsx";

import { ComputerIcon, ResolvedIcon, ToolsIcon } from "@/components/ui/icons";

import type { ToolSourceKind } from "@/lib/toolCallGist/toolName";

/**
 * The icon for where a tool call ran: an MCP server, a client tool on the
 * device, or one of Erato's own tools.
 */
export const ToolSourceIcon = ({
  kind,
  className,
}: {
  kind: ToolSourceKind;
  className?: string;
}) => {
  // The MCP icon loads after a first frame with its fallback: a sized slot
  // (`className`) keeps the line from shifting when it swaps.
  const iconClass = clsx("shrink-0", className);
  switch (kind) {
    case "mcp":
      return (
        <ResolvedIcon
          iconId="simpleicons-modelcontextprotocol"
          className={iconClass}
        />
      );
    case "client":
      return <ComputerIcon className={iconClass} />;
    case "other":
      return <ToolsIcon className={iconClass} />;
  }
};
