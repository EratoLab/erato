import { t } from "@lingui/core/macro";
import { useEffect, useId, useRef, useState } from "react";

import { useRovingMenuFocus } from "@/hooks/ui/useRovingMenuFocus";
import {
  describeModelMenu,
  modelChoice,
} from "@/lib/shell/menus/describeModelMenu";
import {
  effortChoices,
  modelEffortEntry,
  resolveEffortChoice,
  effortMenuLabel,
  effortLabel,
} from "@/lib/shell/menus/reasoningEffortChoices";
import { useSystemMenu } from "@/lib/shell/systemMenus/useSystemMenu";

import { ModelSelectorOptionContent } from "./ModelSelector";
import { AnchoredPopover } from "../Controls/AnchoredPopover";
import { Button } from "../Controls/Button";
import { ChevronDownIcon, ChevronRightIcon, CheckIcon } from "../icons";

import type { ReasoningEfforts } from "@/hooks/chat/useReasoningEfforts";
import type {
  ChatModel,
  FacetInfo,
  ModelReasoningEffort,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";

export interface EffortControls {
  values: ReasoningEfforts;
  choose: (model: ChatModel, choice: ModelReasoningEffort | null) => void;
  facets: FacetInfo[];
}

export function ReasoningModelPicker({
  models,
  selected,
  controls,
  select,
  disabled,
  align,
  className,
}: {
  models: ChatModel[];
  selected: ChatModel | null;
  controls: EffortControls;
  select: (model: ChatModel) => void;
  disabled: boolean;
  align: "left" | "right";
  className: string;
}) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  useRovingMenuFocus({
    containerRef: root,
    enabled: open,
    itemSelector: "button",
  });
  function close() {
    setOpen(false);
    setExpanded(null);
    trigger.current?.focus();
  }
  function pick(model: ChatModel, choice?: ModelReasoningEffort | null) {
    if (choice !== undefined) controls.choose(model, choice);
    select(model);
    close();
  }
  const entries = describeModelMenu(
    {
      models,
      selectedId: selected?.chat_provider_id ?? null,
      ready: !disabled,
    },
    { descriptions: true },
  ).flatMap((row, index) => {
    const effort = modelEffortEntry(
      models[index],
      controls.values,
      controls.facets,
      !disabled,
    );
    if (!effort) return [row];
    return models.length === 1 ? (effort.children ?? []) : [row, effort];
  });
  const native = useSystemMenu({
    id,
    mode: "attach",
    entries: disabled ? null : entries,
    onChoose: (key) => {
      const effort = resolveEffortChoice(models, key);
      if (effort) return pick(effort.model, effort.choice);
      const model = models.find((m) => m.chat_provider_id === modelChoice(key));
      if (model) pick(model);
    },
  });
  useEffect(() => {
    if (!open) return;
    const container = root.current;
    if (expanded) {
      container
        ?.querySelector<HTMLButtonElement>('[aria-checked="true"]')
        ?.focus();
      const closeSubmenu = (event: KeyboardEvent) => {
        if (event.key !== "Escape" || models.length === 1) return;
        event.stopPropagation();
        container
          ?.querySelector<HTMLButtonElement>(
            '[data-caret][aria-expanded="true"]',
          )
          ?.focus();
        setExpanded(null);
      };
      container?.addEventListener("keydown", closeSubmenu);
      return () => container?.removeEventListener("keydown", closeSubmenu);
    } else if (!document.activeElement?.hasAttribute("data-caret")) {
      container?.querySelector<HTMLButtonElement>("[data-model]")?.focus();
    }
  }, [open, expanded, models.length]);
  const current = selected && controls.values[selected.chat_provider_id];
  const row =
    "rounded px-2 py-1 text-start hover:bg-theme-bg-secondary focus-visible:outline";
  return (
    <AnchoredPopover
      isOpen={open}
      onOpenChange={(next) => {
        if (!next) {
          close();
          return;
        }
        setExpanded(models.length === 1 ? models[0].chat_provider_id : null);
        setOpen(true);
      }}
      panelRef={root}
      className={className}
      dataUi="model-selector-menu"
      nativeMenu={native}
      manageFocus={false}
      role="dialog"
      ariaHasPopup="dialog"
      ariaLabel={t`Chat model`}
      preferredOrientation={{ vertical: "top", horizontal: align }}
      width="content"
      trigger={(props) => (
        <Button
          {...props}
          ref={(node) => {
            props.ref.current = node;
            trigger.current = node;
          }}
          variant="secondary"
          size="sm"
          aria-disabled={disabled}
          onClick={disabled ? undefined : props.onClick}
          onKeyDown={disabled ? undefined : props.onKeyDown}
        >
          {selected?.model_display_name ?? models[0]?.model_display_name}
          {current && " · " + effortLabel(current)}{" "}
          <ChevronDownIcon className="size-3" aria-hidden="true" />
        </Button>
      )}
    >
      <div
        className="overflow-y-auto p-1 sm:grid sm:grid-cols-[auto_auto]"
        role="group"
        aria-label={t`Chat model`}
      >
        {models.map((model) => {
          const key = model.chat_provider_id;
          const label = effortMenuLabel(model.model_display_name);
          return (
            <div key={key} className="sm:contents">
              {models.length > 1 && (
                <div className="flex items-center justify-between sm:col-start-1">
                  <button
                    type="button"
                    data-model
                    className={row + " flex min-w-0 items-center gap-1"}
                    aria-pressed={selected?.chat_provider_id === key}
                    onClick={() => pick(model)}
                  >
                    <ModelSelectorOptionContent model={model} />
                    {selected?.chat_provider_id === key && (
                      <CheckIcon
                        aria-hidden="true"
                        className="size-4 shrink-0"
                      />
                    )}
                  </button>
                  {!!model.reasoning_effort_options?.length && (
                    <button
                      type="button"
                      data-caret
                      aria-label={label}
                      aria-expanded={expanded === key}
                      className={row}
                      onClick={() => setExpanded(expanded === key ? null : key)}
                    >
                      <ChevronRightIcon aria-hidden="true" className="size-4" />
                    </button>
                  )}
                </div>
              )}
              {expanded === key && (
                <div
                  role="radiogroup"
                  aria-label={label}
                  className="flex flex-col border-s ps-2 sm:col-start-2 sm:row-start-1"
                  style={{ gridRowEnd: "span " + models.length }}
                >
                  <span className="px-2 text-xs">{t`Reasoning effort`}</span>
                  {effortChoices(model, controls.facets).map(
                    ({ choice, label }) => (
                      <button
                        type="button"
                        role="radio"
                        aria-checked={(controls.values[key] ?? null) === choice}
                        className={row + " aria-checked:font-bold"}
                        key={choice ?? "default"}
                        onClick={() => pick(model, choice)}
                      >
                        {label}
                      </button>
                    ),
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </AnchoredPopover>
  );
}
