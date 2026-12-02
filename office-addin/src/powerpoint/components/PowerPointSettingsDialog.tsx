import {
  approvalToolRows,
  ClientToolDecisionList,
  DocumentIcon,
  EntityRow,
  useApprovalTools,
} from "@erato/frontend/library";
import { t } from "@lingui/core/macro";
import { useMemo } from "react";

import {
  AddinSettingsDialogCore,
  type AddinSettingsDialogCoreProps,
} from "../../core/AddinSettingsDialogCore";
import { carryOverMappingsFor } from "../../core/clientActions/proposalApply";

/** The pane's PowerPoint namespace, as the server names its tools. */
const POWERPOINT_NAMESPACE = "powerpoint";

export function PowerPointSettingsDialog(props: AddinSettingsDialogCoreProps) {
  const approvalTools = useApprovalTools();
  // Kept with the account, so every device has the same choice.
  const powerpointTools = useMemo(() => {
    const keys = new Set(
      carryOverMappingsFor(approvalTools, POWERPOINT_NAMESPACE).map(
        (mapping) => mapping.serverKey,
      ),
    );
    return approvalTools.filter((tool) => keys.has(tool.qualified_name));
  }, [approvalTools]);
  return (
    <AddinSettingsDialogCore
      {...props}
      supportsDisclaimers
      hostContribution={{
        // Without a PowerPoint tool on the server, there is nothing of PowerPoint's to show.
        serversToolsEntities:
          powerpointTools.length > 0 ? (
            <EntityRow
              icon={<DocumentIcon className="size-4 text-theme-fg-secondary" />}
              name={t({
                id: "officeAddin.settings.serversTools.powerpointActions",
                message: "PowerPoint actions",
              })}
              caption={t({
                id: "officeAddin.settings.serversTools.powerpointActions.everyDevice",
                message: "Built into PowerPoint · every device",
              })}
              data-testid="servers-tools-powerpoint-actions-row"
            >
              <ClientToolDecisionList
                tools={approvalToolRows(powerpointTools)}
                defaultDecision="ask"
                heading={t({
                  id: "officeAddin.powerpoint.settings.serverChanges",
                  message: "Changes",
                })}
                data-testid="powerpoint-server-tool-decisions"
              />
            </EntityRow>
          ) : undefined,
      }}
    />
  );
}
