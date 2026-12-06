import { t } from "@lingui/core/macro";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { clientToolDecisionOf } from "@/lib/clientToolDecisions";
import {
  fetchUpdateProfilePreferences,
  profileQuery,
  useProfile,
} from "@/lib/generated/v1betaApi/v1betaApiComponents";

import { McpToolDecisionControl } from "./McpToolDecisionControl";

import type { McpToolDecision } from "./mcpToolDecisions";

/**
 * The row of the sidecar's tool list for uploading the files its tools
 * retrieve, saved to the profile's `client_tool_file_approval`.
 */
export function ClientToolFileApprovalSetting() {
  const { data: profile } = useProfile({});
  const queryClient = useQueryClient();
  // Shown at once while saving rather than after the profile refetch.
  const [saving, setSaving] = useState<McpToolDecision | null>(null);
  const [failed, setFailed] = useState(false);
  const label = t({
    id: "preferences.dialog.desktopSidecar.tools.fileUploads",
    message: "Upload files from this device",
  });
  const save = async (decision: McpToolDecision) => {
    setSaving(decision);
    setFailed(false);
    try {
      await fetchUpdateProfilePreferences({
        body: { client_tool_file_approval: clientToolDecisionOf(decision) },
      });
      await queryClient.invalidateQueries({
        queryKey: profileQuery({}).queryKey,
      });
    } catch {
      setFailed(true);
    } finally {
      setSaving(null);
    }
  };
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2">
      <span className="text-sm text-theme-fg-secondary">{label}</span>
      <McpToolDecisionControl
        aria-label={label}
        value={
          saving ??
          (profile?.client_tool_file_approval === "never_allow"
            ? "never"
            : profile?.client_tool_file_approval === "always_allow"
              ? "allow"
              : "ask")
        }
        policy="ask"
        availability={{ allowAlways: true, askAvailable: true }}
        disabled={!profile || saving !== null}
        onChange={(decision) => {
          void save(decision);
        }}
        data-testid="sidecar-file-upload-decision"
      />
      {failed && (
        <p role="alert" className="basis-full text-sm text-theme-error-fg">
          {t({
            id: "preferences.dialog.save.error",
            message: "Could not save preferences. Please try again.",
          })}
        </p>
      )}
    </li>
  );
}
