import { useApprovalTools } from "@erato/frontend/library";
import { useMemo } from "react";

import { carryOverMappingsFor } from "./proposalApply";

import type { ApprovalToolInfo } from "@erato/frontend/library";

/** The server's approval tools that carry out the host's actions, as the settings list them. */
export function useHostApprovalTools(
  namespace: string,
): readonly ApprovalToolInfo[] {
  const tools = useApprovalTools();
  return useMemo(() => {
    const keys = new Set(
      carryOverMappingsFor(tools, namespace).map(
        (mapping) => mapping.serverKey,
      ),
    );
    return tools.filter((tool) => keys.has(tool.qualified_name));
  }, [tools, namespace]);
}
