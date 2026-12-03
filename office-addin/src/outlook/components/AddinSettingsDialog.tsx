import {
  approvalToolRows,
  ClientToolDecisionList,
  EntityRow,
  MailIcon,
} from "@erato/frontend/library";
import { t } from "@lingui/core/macro";

import { BehaviorTabContent } from "./BehaviorTabContent";
import {
  AddinSettingsDialogCore,
  type AddinSettingsDialogCoreProps,
} from "../../core/AddinSettingsDialogCore";
import { useHostApprovalTools } from "../../core/clientActions/useHostApprovalTools";
import { useOffice } from "../../providers/OfficeProvider";

export function AddinSettingsDialog(props: AddinSettingsDialogCoreProps) {
  const { supportsAudioCapture } = useOffice();
  // Kept with the account, so every device has the same choice.
  const outlookTools = useHostApprovalTools("outlook");
  return (
    <AddinSettingsDialogCore
      {...props}
      supportsDisclaimers
      audioInputSupported={supportsAudioCapture}
      hostContribution={{
        tabLabel: t({
          id: "officeAddin.settings.tabs.outlook",
          message: "Outlook",
        }),
        heading: t({
          id: "officeAddin.settings.outlook.heading",
          message: "Outlook behavior",
        }),
        description: t({
          id: "officeAddin.settings.outlook.description",
          message:
            "Configure how switching between Outlook emails maps to chats.",
        }),
        systemDescription: t({
          id: "officeAddin.settings.appearance.system.description.outlook",
          message: "Follow your Outlook theme.",
        }),
        appearanceNotice: (
          <p className="text-xs text-theme-fg-muted">
            {t({
              id: "officeAddin.settings.appearance.outlook.staleness.note",
              message:
                "Outlook for Windows requires a full restart to pick up theme changes (known Office bug). Pick Light or Dark above to override the host theme.",
            })}
          </p>
        ),
        // Without an Outlook tool on the server, the tab has nothing of Outlook's to show.
        serversToolsEntities:
          outlookTools.length > 0 ? (
            <EntityRow
              icon={<MailIcon className="size-4 text-theme-fg-secondary" />}
              name={t({
                id: "officeAddin.settings.serversTools.outlookActions",
                message: "Outlook actions",
              })}
              caption={t({
                id: "officeAddin.settings.serversTools.outlookActions.everyDevice",
                message: "Built into Outlook · every device",
              })}
              data-testid="servers-tools-outlook-actions-row"
            >
              <ClientToolDecisionList
                tools={approvalToolRows(outlookTools)}
                defaultDecision="ask"
                heading={t({
                  id: "officeAddin.outlook.settings.serverActions",
                  message: "Actions",
                })}
                data-testid="outlook-server-tool-decisions"
              />
            </EntityRow>
          ) : undefined,
        content: (
          <BehaviorTabContent
            emptyStateText={t({
              id: "officeAddin.settings.placeholder.empty",
              message: "No settings available yet.",
            })}
          />
        ),
      }}
    />
  );
}
