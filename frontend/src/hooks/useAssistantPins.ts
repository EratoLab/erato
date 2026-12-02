import { t } from "@lingui/core/macro";
import { skipToken, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";

import { toast } from "@/components/ui/Toast";
import {
  assistantPinsQuery,
  useAssistantPins as usePinsQuery,
  useSetAssistantPin,
} from "@/lib/generated/v1betaApi/v1betaApiComponents";
import { menuEntryDropdownItems } from "@/lib/shell/menus/web/dropdownItems";

import type { MenuEntry } from "@/lib/shell/menus/menuEntry";

export const assistantMenuLabel = (name: string) =>
  t({ id: "assistants.menu.actions", message: `Actions for ${name}` });

const limitMessage = (limit: number) =>
  t({
    id: "assistants.pin.limit",
    message: `You can pin up to ${limit} assistants. Unpin one to pin another.`,
  });

export function useAssistantPins(enabled = true) {
  const client = useQueryClient();
  const { data } = usePinsQuery(enabled ? {} : skipToken);
  const ids = useMemo(() => new Set(data?.assistants.map((a) => a.id)), [data]);
  const hubPins = useMemo(() => {
    const versions = new Map<string, string>();
    for (const pin of data?.assistants ?? []) {
      if (pin.hub_assistant_id) versions.set(pin.hub_assistant_id, pin.id);
    }
    return versions;
  }, [data]);
  const limit = data?.limit ?? 5;
  const { mutate, isPending } = useSetAssistantPin({
    onError: (error) =>
      toast.error({
        title:
          error?.status === 409
            ? limitMessage(limit)
            : t({
                id: "assistants.pin.failed",
                message:
                  "Could not update the assistant pin. Please try again.",
              }),
      }),
    onSettled: () =>
      client.invalidateQueries({ queryKey: assistantPinsQuery({}).queryKey }),
  });

  return useMemo(() => {
    function menu(id: string, hubId?: string) {
      const assistantId = hubId ? (hubPins.get(hubId) ?? id) : id;
      const pinned = ids.has(assistantId);
      const full = !pinned && ids.size >= limit;
      const entry: MenuEntry = {
        id: pinned ? "unpin" : "pin",
        label: pinned
          ? t({ id: "assistants.menu.unpin", message: "Unpin assistant" })
          : t({ id: "assistants.menu.pin", message: "Pin assistant" }),
        icon: { name: pinned ? "unpin" : "pin" },
        disabled: !data || full || isPending,
        ...(full ? { subtitle: limitMessage(limit) } : {}),
      };
      const choose = () => {
        if (!entry.disabled)
          mutate({ body: { assistant_id: assistantId, pinned: !pinned } });
      };
      return {
        entry,
        choose,
        items: menuEntryDropdownItems([entry], {
          onSelect: { [entry.id]: choose },
        }),
      };
    }
    async function open(id: string, select: (id: string) => void) {
      const hubId = data?.assistants.find(
        (pin) => pin.id === id,
      )?.hub_assistant_id;
      if (!hubId) {
        select(id);
        return;
      }
      // A newer publication may have replaced the version since the sidebar loaded.
      try {
        const current = await client.fetchQuery({
          ...assistantPinsQuery({}),
          staleTime: 0,
        });
        const pin = current.assistants.find(
          (assistant) => assistant.hub_assistant_id === hubId,
        );
        if (pin) {
          select(pin.id);
          return;
        }
      } catch {
        // The user can retry in place if the current version could not be resolved.
      }
      toast.error({
        title: t({
          id: "assistants.pin.openFailed",
          message:
            "Could not open this assistant. Check its availability in the Assistant Hub and try again.",
        }),
      });
    }
    return { pins: data?.assistants ?? [], ids, hubPins, menu, open };
  }, [client, data, ids, hubPins, isPending, limit, mutate]);
}

export function sidebarAssistants(
  pins: readonly { id: string; name: string }[],
  frequent: readonly { id: string; name: string }[],
  limit: number,
) {
  const ids = new Set(pins.map((assistant) => assistant.id));
  return [
    ...pins,
    ...frequent.filter((assistant) => !ids.has(assistant.id)).slice(0, limit),
  ];
}
