import { plural, t } from "@lingui/core/macro";
import clsx from "clsx";
import { useEffect, useState } from "react";

import { Card } from "@/components/ui/Container/Card";
import { Button } from "@/components/ui/Controls/Button";
import {
  Disclosure,
  DisclosureButton,
} from "@/components/ui/Controls/Disclosure";
import { Alert } from "@/components/ui/Feedback/Alert";
import { SpinnerIcon } from "@/components/ui/Feedback/SpinnerIcon";
import { useInDecisionPlace } from "@/components/ui/Message/decisionPlace";
import { SettledInfoPill } from "@/components/ui/Trace/steps/ToolStatusPill";
import { UndoIcon } from "@/components/ui/icons";

import "./wordReview.css";

import { storyLabel, wordNotChangedText } from "./wordPlanLabels";

import type { WordPlanFlag } from "@/lib/wordReview/wordPlanFlags";
import type { WordPlanRisk } from "@/lib/wordReview/wordPlanReview";
import type { WordStoryType } from "@/lib/wordReview/wordStories";
import type { ComponentProps, ReactNode, RefObject } from "react";

/** The set with `key` added or removed, as the reviews keep their open rows. */
export function toggledKeys(
  prev: ReadonlySet<string>,
  key: string,
  open: boolean,
): ReadonlySet<string> {
  const next = new Set(prev);
  if (open) next.add(key);
  else next.delete(key);
  return next;
}

/**
 * Focuses the review row a jump opened once it has rendered, or the review's jump target when the
 * row is drawn inside a preview instead. Returns the setter for the row to focus.
 */
export function useWordReviewJumpFocus(
  containerRef: RefObject<HTMLElement | null>,
): (rowKey: string) => void {
  const [focusKey, setFocusKey] = useState<string | null>(null);
  useEffect(() => {
    if (!focusKey) return;
    const target = Array.from(
      containerRef.current?.querySelectorAll<HTMLElement>("[data-row-key]") ??
        [],
    ).find((item) => item.dataset.rowKey === focusKey);
    const focusable =
      // eslint-disable-next-line lingui/no-unlocalized-strings -- CSS selector
      target?.querySelector<HTMLElement>("button, [tabindex]") ??
      containerRef.current?.querySelector<HTMLElement>("[data-jump-target]");
    focusable?.focus();
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- absent in jsdom
    focusable?.scrollIntoView?.({ block: "nearest" });
    setFocusKey(null);
  }, [focusKey, containerRef]);
  return setFocusKey;
}

export function WordReviewGenerating({ label }: { label: string }) {
  return (
    <Card variant="surface" size="sm">
      <SpinnerIcon label={label} />
    </Card>
  );
}

/** Shared chrome of every Word review card: receipt when collapsed, details, status. */
export function WordReviewCard({
  cardRef,
  label,
  testId,
  footer,
  collapsed,
  receipt,
  detailsId,
  status,
  trailing,
  children,
}: {
  cardRef?: ComponentProps<typeof Card>["ref"];
  label: string;
  testId: string;
  footer: ReactNode;
  collapsed: boolean;
  receipt?: ReactNode;
  detailsId: string;
  /** Status alert, rendered while the card is expanded. */
  status?: ReactNode;
  /** Rendered after the status alert while the card is expanded. */
  trailing?: ReactNode;
  children: ReactNode;
}) {
  const flush = useInDecisionPlace();
  return (
    <Card
      variant="surface"
      size="none"
      bordered={!flush}
      ref={cardRef}
      tabIndex={-1}
      role="region"
      aria-label={label}
      className={clsx("word-review focus-ring", flush && "word-review--flush")}
      data-testid={testId}
      footer={
        footer == null ? undefined : (
          <div className="word-review__footer">{footer}</div>
        )
      }
    >
      {collapsed && receipt}
      <div id={detailsId} hidden={collapsed}>
        {children}
      </div>
      {!collapsed && status}
      {!collapsed && trailing}
    </Card>
  );
}

export function WordReviewHeader({
  chip,
  title,
  scope,
  children,
}: {
  chip?: { label: string; toneClassName?: string };
  title: string;
  scope?: string;
  children?: ReactNode;
}) {
  return (
    <div className="word-review__header">
      {chip && (
        <span className="word-review__chip">
          <SettledInfoPill
            label={chip.label}
            toneClassName={chip.toneClassName}
          />
        </span>
      )}
      <h3>{title}</h3>
      {scope && <p className="word-review__hint">{scope}</p>}
      {children}
    </div>
  );
}

/** The one line naming what a proposal leaves as it was. */
export function WordNotChangedLine({
  names,
  className,
}: {
  names: readonly string[];
  className?: string;
}) {
  if (!names.length) return null;
  return (
    <p
      className={clsx("word-review__hint [overflow-wrap:anywhere]", className)}
      data-testid="word-plan-not-changed"
    >
      {wordNotChangedText(names)}
    </p>
  );
}

export function wordPlanRiskLabel(risk: WordPlanRisk): string {
  const n = risk.count;
  switch (risk.kind) {
    case "headings-lost":
      return t({
        id: "officeAddin.word.checkFirst.headingsLost",
        message: plural(n, {
          one: "# heading is no longer in the document",
          other: "# headings are no longer in the document",
        }),
      });
    case "natives-removed":
      return t({
        id: "officeAddin.word.checkFirst.nativesRemoved",
        message: plural(n, {
          one: "# table, image or object is removed or not carried over",
          other: "# tables, images or objects are removed or not carried over",
        }),
      });
    case "sections-removed":
      return t({
        id: "officeAddin.word.checkFirst.sectionsRemoved",
        message: plural(n, {
          one: "# section break is removed",
          other: "# section breaks are removed",
        }),
      });
    case "parts-changed": {
      const parts = [
        ...new Set(
          risk.items.flatMap((item) =>
            item.storyType ? [storyLabel(item.storyType)] : [],
          ),
        ),
      ].join(", ");
      return t({
        id: "officeAddin.word.checkFirst.partsChanged",
        message: `Document parts change too: ${parts}`,
      });
    }
    case "layout-changed":
      return t({
        id: "officeAddin.word.checkFirst.layoutChanged",
        message: plural(n, {
          one: "Page layout changes in # section",
          other: "Page layout changes in # sections",
        }),
      });
  }
}

/** Lists the risks worth a look before applying; each item jumps to its row. */
export function WordCheckFirst({
  risks,
  onJump,
  jumpable = () => true,
}: {
  risks: readonly WordPlanRisk[];
  onJump: (rowKey: string) => void;
  /** A risk whose row the review does not show reads as plain text. */
  jumpable?: (rowKey: string) => boolean;
}) {
  if (risks.length === 0) return null;
  return (
    // Static review content with controls inside: a polite region, not an alert.
    <Alert
      type="warning"
      role="status"
      title={t({
        id: "officeAddin.word.checkFirst.title",
        message: "Check first",
      })}
      className="word-review__aside my-3 [overflow-wrap:anywhere]"
    >
      <ul className="word-review__risks">
        {risks.map((risk) => (
          <li key={risk.kind}>
            {jumpable(risk.rowKey) ? (
              <Button
                type="button"
                variant="link"
                onClick={() => onJump(risk.rowKey)}
              >
                {wordPlanRiskLabel(risk)}
              </Button>
            ) : (
              wordPlanRiskLabel(risk)
            )}
          </li>
        ))}
      </ul>
    </Alert>
  );
}

const STORY_REF = /^story_(header|footer|footnote|endnote|comment)?/;

/** Where a flag points, in words: what is there now, a story's kind or a generic place, never a ref. */
function wordPlanFlagPlace(flag: WordPlanFlag): string {
  if (flag.excerpt) return `“${flag.excerpt}”`;
  const story = STORY_REF.exec(flag.ref);
  if (story)
    return story[1]
      ? storyLabel(story[1] as WordStoryType)
      : t({
          id: "officeAddin.word.checkThis.place.story",
          message: "A header, footer or note",
        });
  if (flag.change === "layout")
    return t({
      id: "officeAddin.word.checkThis.place.layout",
      message: "Page layout",
    });
  if (flag.change === "insert")
    return t({
      id: "officeAddin.word.checkThis.place.newText",
      message: "New text",
    });
  return t({
    id: "officeAddin.word.checkThis.place.document",
    message: "This document",
  });
}

export function wordPlanFlagLabel(flag: WordPlanFlag): string {
  const where = wordPlanFlagPlace(flag);
  // A table of figures is a TOC field to Word; "TOF" is only the add-in's name for it.
  const field = flag.field === "TOF" ? "TOC" : (flag.field ?? "");
  switch (flag.kind) {
    case "field-result":
      return t({
        id: "officeAddin.word.checkThis.fieldResult",
        message: `${where}: Word works out this ${field} field itself, so the new text was not typed in.`,
      });
    case "field-update":
      return field === "TOC"
        ? t({
            id: "officeAddin.word.checkThis.tableOfContentsUpdate",
            message: `${where}: this table of contents may be out of date. Update it in Word (References > Update Table).`,
          })
        : t({
            id: "officeAddin.word.checkThis.fieldUpdate",
            message: `${where}: this ${field} field may be out of date. Update it in Word (on Windows or Mac: select it and press F9).`,
          });
    case "host-unsupported":
      return t({
        id: "officeAddin.word.checkThis.hostUnsupported",
        message: `${where}: this version of Word cannot make this change without replacing the whole document, so it was left out.`,
      });
    case "chart":
      return t({
        id: "officeAddin.word.checkThis.chart",
        message: `${where}: a chart or a picture of one. Change its data in Word.`,
      });
    case "revision":
      return t({
        id: "officeAddin.word.checkThis.revision",
        message: `${where}: has tracked changes that are not accepted or rejected yet.`,
      });
    case "locked-control":
      return t({
        id: "officeAddin.word.checkThis.lockedControl",
        message: `${where}: a locked content control.`,
      });
    case "embedded-object":
      return t({
        id: "officeAddin.word.checkThis.embeddedObject",
        message: `${where}: SmartArt, an embedded object or text inside a picture.`,
      });
    case "tracked-change":
      return t({
        id: "officeAddin.word.checkThis.trackedChange",
        message: `${where}: Track Changes is on, and this change cannot be recorded as a tracked change.`,
      });
  }
}

function wordPlanFlagProposal(flag: WordPlanFlag): string | undefined {
  const proposed = flag.proposed ?? "";
  switch (flag.change) {
    case "delete":
      return t({
        id: "officeAddin.word.checkThis.proposedDelete",
        message: "Proposed: delete it",
      });
    case "move":
      return t({
        id: "officeAddin.word.checkThis.proposedMove",
        message: "Proposed: move it",
      });
    case "insert":
      return proposed
        ? t({
            id: "officeAddin.word.checkThis.proposedInsert",
            message: `Proposed new text: ${proposed}`,
          })
        : undefined;
    case "layout":
      return t({
        id: "officeAddin.word.checkThis.proposedLayout",
        message: "Proposed: change the page layout",
      });
    default:
      return proposed
        ? t({
            id: "officeAddin.word.checkThis.proposed",
            message: `Proposed: ${proposed}`,
          })
        : undefined;
  }
}

/** Changes the add-in did not stage, with what was proposed, for the user to make in Word. */
export function WordCheckThis({ flags }: { flags: readonly WordPlanFlag[] }) {
  if (flags.length === 0) return null;
  return (
    <Alert
      type="info"
      role="status"
      title={t({
        id: "officeAddin.word.checkThis.title",
        message: "Check this",
      })}
      className="word-review__aside my-3 [overflow-wrap:anywhere]"
      data-testid="word-plan-check-this"
    >
      <ul className="word-review__risks">
        {flags.map((flag, i) => (
          <li key={`${flag.ref}:${flag.target ?? ""}:${i}`}>
            {wordPlanFlagLabel(flag)}
            {wordPlanFlagProposal(flag) && (
              <span className="block text-theme-fg-muted">
                {wordPlanFlagProposal(flag)}
              </span>
            )}
          </li>
        ))}
      </ul>
    </Alert>
  );
}

/** The Word cards' name for the shared disclosure, kept for the add-in and kits. */
export const WordDisclosure = Disclosure;

export function WordReviewDetailsToggle({
  collapsed,
  controls,
  onToggle,
}: {
  collapsed: boolean;
  controls: string;
  onToggle: () => void;
}) {
  return (
    <DisclosureButton open={!collapsed} controls={controls} onToggle={onToggle}>
      {collapsed
        ? t({
            id: "officeAddin.word.review.showDetails",
            message: "Show details",
          })
        : t({
            id: "officeAddin.word.review.hideDetails",
            message: "Hide details",
          })}
    </DisclosureButton>
  );
}

/** The revert slot is a single in-memory snapshot, which is what the line promises. */
export function WordUndoLine({
  canRevert,
  label,
  disabled,
  onUndo,
  testId,
}: {
  canRevert: boolean;
  label: string;
  disabled: boolean;
  onUndo: () => void;
  testId?: string;
}) {
  if (!canRevert) return null;
  return (
    <div className="word-review__undo">
      <UndoIcon className="word-review__undo-icon" />
      <p className="word-review__hint">
        {t({
          id: "officeAddin.word.review.undoAvailable",
          message:
            "Undo available until another change is applied or the pane is closed.",
        })}
      </p>
      <Button
        type="button"
        variant="secondary"
        data-testid={testId}
        disabled={disabled}
        onClick={onUndo}
      >
        {label}
      </Button>
    </div>
  );
}

export function wordUndoLabel(): string {
  return t({ id: "officeAddin.word.review.undo", message: "Undo" });
}

export function wordShowInWordLabel(): string {
  return t({
    id: "officeAddin.word.review.showInWord",
    message: "Show in Word",
  });
}
