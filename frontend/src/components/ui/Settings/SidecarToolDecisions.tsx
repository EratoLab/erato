import { t } from "@lingui/core/macro";

import {
  GET_SIDECAR_DOCUMENT_TOOL,
  READ_SIDECAR_CONVERSATION_TOOL,
  SIDECAR_CHAT_TOOL_METHODS,
  sidecarQualifiedToolName,
  sidecarToolAvailable,
} from "@/lib/desktopSidecar/chatTools";
import { sidecarToolLabel } from "@/lib/desktopSidecar/toolLabels";

import { ClientToolDecisionList } from "./ClientToolDecisionList";
import { ClientToolFileApprovalSetting } from "./ClientToolFileApprovalSetting";

import type { DesktopSidecarClient } from "@erato/desktop-sidecar-protocol";

/** The tools that upload the files they retrieve: documents, and the
 * attachments of an email conversation. */
const FILE_TOOLS = new Set([
  GET_SIDECAR_DOCUMENT_TOOL,
  READ_SIDECAR_CONVERSATION_TOOL,
]);

/**
 * Tools the connected sidecar can run, each with the user's standing
 * decision, and the upload decision for the files they retrieve.
 */
export function SidecarToolDecisions({
  client,
}: {
  client: DesktopSidecarClient;
}) {
  const available = SIDECAR_CHAT_TOOL_METHODS.filter((tool) =>
    sidecarToolAvailable(client, tool),
  );
  const tools = available.map(({ name }) => ({
    qualifiedName: sidecarQualifiedToolName(name),
    label: sidecarToolLabel(name),
    "data-testid": `sidecar-tool-decision-${name}`,
  }));
  return (
    <ClientToolDecisionList
      tools={tools}
      defaultDecision="allow"
      extraRows={
        available.some(({ name }) => FILE_TOOLS.has(name))
          ? [<ClientToolFileApprovalSetting key="file-uploads" />]
          : []
      }
      heading={t({
        id: "preferences.dialog.desktopSidecar.tools.heading",
        message: "Available tools",
      })}
      data-testid="sidecar-tool-decisions"
    />
  );
}
