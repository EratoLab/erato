import {
  approvalToolRows,
  ClientToolDecisionList,
  DocumentIcon,
  EntityRow,
} from "@erato/frontend/library";
import { t } from "@lingui/core/macro";

import {
  AddinSettingsDialogCore,
  type AddinSettingsDialogCoreProps,
} from "../../core/AddinSettingsDialogCore";
import { useHostApprovalTools } from "../../core/clientActions/useHostApprovalTools";
import { POWERPOINT_NAMESPACE } from "../utils/powerpointClientTools";

export function PowerPointSettingsDialog(props: AddinSettingsDialogCoreProps) {
  // Kept with the account, so every device has the same choice.
  const powerpointTools = useHostApprovalTools(POWERPOINT_NAMESPACE);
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
