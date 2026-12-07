import { plural, t } from "@lingui/core/macro";

import { wordApplyHost } from "./wordApplyPolicy";
import { wordHostPlatform } from "./wordHostPlatform";
import { wordRouteGroup } from "./wordInPlaceRoute";

import type { WordDocumentDiagnostic } from "./wordApplyDocumentPlan";
import type { WordApplyStage } from "./wordApplyProgress";
import type { WordApplyAdjustment } from "./wordFullDocumentComparison";
import type {
  WordPlanRoute,
  WordRouteGroup,
  WordWholeDocumentRefusal,
} from "./wordInPlaceRoute";
import type { WordPlanIssue } from "@erato/frontend/word-review";

/** `proofingPending`: the plan's capture was taken while Word was still tagging languages
 * (WordAuthoringSnapshot.proofingPending). */
export function wordDocumentDiagnosticText(
  diagnostic: WordDocumentDiagnostic,
  restoring = false,
  proofingPending = false,
): string {
  if (diagnostic.reason === "source-changed")
    return restoring
      ? t({
          id: "officeAddin.word.authoring.revertStale",
          message:
            "The document changed after applying. Revert was not run because it could remove later edits.",
        })
      : proofingPending && !diagnostic.details?.urlChanged
        ? t({
            id: "officeAddin.word.authoring.staleProofing",
            message:
              "Word was still checking the document's language when Erato read it. Nothing was applied. Send your request again to use the checked document.",
          })
        : t({
            id: "officeAddin.word.authoring.stale",
            message:
              "The document changed. Nothing was applied. Send a new request to refresh the plan.",
          });
  if (
    diagnostic.reason === "output-mismatch" &&
    restoring &&
    diagnostic.details?.locations?.some((l) => l.endsWith(": style"))
  )
    return t({
      id: "officeAddin.word.authoring.restoreStyleUnverified",
      message:
        "Word did not put the original paragraph style back, so Revert is incomplete. Check that paragraph's style in Word. Your saved original is still available for recovery.",
    });
  if (diagnostic.reason === "output-mismatch")
    return restoring
      ? t({
          id: "officeAddin.word.authoring.restoreUnverified",
          message:
            "Word could not verify the restored document. Your saved original is still available for recovery.",
        })
      : t({
          id: "officeAddin.word.authoring.outputUnverified",
          message:
            "Word wrote changes, but the result could not be verified. Your original is saved for recovery.",
        });
  if (diagnostic.reason === "package-growth")
    return restoring
      ? t({
          id: "officeAddin.word.authoring.restorePackageGrowth",
          message:
            "Word added duplicate document data while restoring. Your saved original is still available for recovery.",
        })
      : t({
          id: "officeAddin.word.authoring.packageGrowth",
          message:
            "Word added duplicate document data while writing. Your original is saved for recovery.",
        });
  if (diagnostic.reason === "compile-failed")
    return t({
      id: "officeAddin.word.authoring.compileFailed",
      message:
        "The proposed Word structure could not be prepared. No changes were made. Ask for a new rewrite.",
    });
  if (diagnostic.reason === "not-allowed") return wordNotAllowedText(restoring);
  if (
    diagnostic.reason === "host-error" &&
    diagnostic.officeCode === "NotAllowed" &&
    ["write", "restore"].includes(diagnostic.stage)
  )
    return t({
      id: "officeAddin.word.authoring.contentRefused.interrupted",
      message:
        "Word stopped because this document contains content it can't edit. The document may be partially changed. Your original is saved for recovery.",
    });
  if (diagnostic.reason === "host-error")
    return ["write", "verify", "restore"].includes(diagnostic.stage)
      ? t({
          id: "officeAddin.word.authoring.writeInterrupted",
          message:
            "Word could not complete the operation. The document may be partially changed. Your original is saved for recovery.",
        })
      : t({
          id: "officeAddin.word.authoring.readFailed",
          message:
            "Word could not read the document for this operation. No changes were made.",
        });
  if (diagnostic.reason === "tracking" && diagnostic.details?.fallbackReasons)
    return wordTrackingNeedsImportText();
  if (
    restoring &&
    (diagnostic.reason === "import-needs-confirmation" ||
      diagnostic.reason === "import-disabled")
  )
    return wordRevertNeedsImportText();
  if (diagnostic.reason === "comment-removals-need-confirmation")
    return t({
      id: "officeAddin.word.authoring.commentRemovalsNeedConfirmation",
      message:
        "This change deletes comment threads, which needs your confirmation first. Nothing was applied.",
    });
  if (diagnostic.reason === "import-needs-confirmation")
    return t({
      id: "officeAddin.word.authoring.importNeedsConfirmation",
      message:
        "This change replaces the whole document, which needs your confirmation first. Nothing was applied.",
    });
  if (diagnostic.reason === "import-disabled")
    return wordApplyHost(wordHostPlatform()) === "web"
      ? t({
          id: "officeAddin.word.authoring.importDisabled.web",
          message:
            "This change needs a full-document rewrite, which Erato can't verify on Word for the web, so nothing was applied. Copy the draft and apply it in Word for Windows or Mac, or ask for a smaller edit.",
        })
      : t({
          id: "officeAddin.word.authoring.importDisabled",
          message:
            "This change needs a full-document rewrite, which is turned off for this version of Word. Nothing was applied. Ask for a smaller edit that can be written in place.",
        });
  if (diagnostic.reason === "placeholders-unverified")
    return t({
      id: "officeAddin.word.authoring.placeholdersUnverified",
      message:
        "This change needs a full-document rewrite, and Erato can't yet check how Word rewrites the placeholder text of this document's content controls. Nothing was applied. Ask for a smaller edit that can be written in place.",
    });
  if (diagnostic.reason === "scoped-needs-in-place")
    return t({
      id: "officeAddin.word.authoring.scopedNeedsInPlace",
      message:
        "This targeted edit can't be written in place, and a targeted edit never replaces the whole document. Nothing was applied.",
    });
  if (
    diagnostic.reason === "host-unavailable" ||
    diagnostic.reason === "wrong-request"
  )
    return wordAuthoringIssueText("no-capture");
  return wordAuthoringIssueText(diagnostic.reason);
}

/** In place of Revert for an unverified in-place write whose only full restore is an unconfirmed import. */
export function wordRevertNeedsImportText(): string {
  return t({
    id: "officeAddin.word.authoring.revertNeedsImport",
    message:
      "Erato can't undo this change here without replacing the whole document. Use Word's Undo to reverse it, or download the original document.",
  });
}

/** Word refused to replace the document and nothing changed; trying again would meet the same refusal. */
function wordNotAllowedText(restoring: boolean): string {
  if (restoring)
    return t({
      id: "officeAddin.word.authoring.contentRefused.restore",
      message:
        "Word can't restore this document because it contains content it can't edit. Nothing was changed. Download the original document instead.",
    });
  return wordApplyHost(wordHostPlatform()) === "web"
    ? t({
        id: "officeAddin.word.authoring.contentRefused.web",
        message:
          "Word for the web can't replace this document because it contains content it can't edit, for example a date picker. Nothing was changed. Copy the draft, open the document in Word for Windows or Mac, or ask for a smaller edit.",
      })
    : t({
        id: "officeAddin.word.authoring.contentRefused.desktop",
        message:
          "Word can't replace this document because it contains content it can't edit. Nothing was changed. Copy the draft or ask for a smaller edit.",
      });
}

/** Before Apply, where the host's policy rules out replacing the whole document for this plan. */
export function wordWholeDocumentRefusalText(
  reason: WordWholeDocumentRefusal,
): string {
  if (reason === "placeholders-unverified")
    return t({
      id: "officeAddin.word.importRefusal.placeholders",
      message:
        "This change needs a full-document rewrite, and Erato can't yet check how Word rewrites the placeholder text of this document's content controls.",
    });
  if (reason === "scoped-needs-in-place")
    return t({
      id: "officeAddin.word.importRefusal.scoped",
      message:
        "This targeted edit can't be written in place in this version of Word, and a targeted edit never replaces the whole document.",
    });
  return wordApplyHost(wordHostPlatform()) === "web"
    ? t({
        id: "officeAddin.word.importRefusal.web",
        message:
          "This change needs a full-document rewrite, which Erato can't verify on Word for the web, so it isn't applied here. Copy the draft and apply it in Word for Windows or Mac, or ask again for edits that can be made in place.",
      })
    : t({
        id: "officeAddin.word.importRefusal.disabled",
        message:
          "This change needs a full-document rewrite, which your organization has turned off for this version of Word.",
      });
}

/** Appended to the restored request when the user asks again for edits that keep the document. */
export function wordInPlaceRequestText(): string {
  return t({
    id: "officeAddin.word.importConfirm.inPlaceRequest",
    message:
      "Please make only changes that can be edited in place, without replacing the whole document.",
  });
}

/** Before Apply on Word for Windows, when Word lists another author or holds their changes unmerged. */
export function wordCoauthorsEditingText(
  route: "import" | "body",
  state: "editing" | "pending",
): string {
  if (state === "pending")
    return route === "body"
      ? t({
          id: "officeAddin.word.coauthors.pendingBody",
          message:
            "Word holds co-authors' changes that are not merged into your copy yet; replacing the document body can discard them.",
        })
      : t({
          id: "officeAddin.word.coauthors.pendingImport",
          message:
            "Word holds co-authors' changes that are not merged into your copy yet; replacing the whole document can discard them.",
        });
  return route === "body"
    ? t({
        id: "officeAddin.word.coauthors.editingBody",
        message:
          "Someone else is editing this document. Replacing the document body can discard the changes they make while it runs.",
      })
    : t({
        id: "officeAddin.word.coauthors.editingImport",
        message:
          "Someone else is editing this document. Replacing the whole document can discard the changes they make while it runs, and their cursor moves to the start.",
      });
}

function wordTrackingNeedsImportText(): string {
  return t({
    id: "officeAddin.word.authoring.trackingNeedsImport",
    message:
      "This change needs a full-document rewrite, which can't run while Track Changes is on. Turn off Track Changes or ask for a smaller edit.",
  });
}

/** One line before Apply on how the plan will be written; Apply decides again with live state. */
export function wordRoutePreviewText(
  route: WordPlanRoute,
  passages: number,
): string | undefined {
  switch (route.route) {
    case "body":
      return t({
        id: "officeAddin.word.route.body",
        message: "Replaces the document body.",
      });
    case "blocked":
      return wordTrackingNeedsImportText();
    case "in-place":
      if (!route.ops.length) return undefined;
      return route.tracked
        ? t({
            id: "officeAddin.word.route.tracked",
            message: plural(passages, {
              one: "Edits # passage in place as tracked changes under your name.",
              other:
                "Edits # passages in place as tracked changes under your name.",
            }),
          })
        : t({
            id: "officeAddin.word.route.inPlace",
            message: plural(passages, {
              one: "Edits # passage in place.",
              other: "Edits # passages in place.",
            }),
          });
    case "import":
      return wordImportRouteText(wordRouteGroup(route.reason));
  }
}

function wordImportRouteText(group: WordRouteGroup): string {
  switch (group) {
    case "sections":
      return t({
        id: "officeAddin.word.route.import.sections",
        message:
          "Replaces the whole document because it changes sections or page layout.",
      });
    case "stories":
      return t({
        id: "officeAddin.word.route.import.stories",
        message:
          "Replaces the whole document because it changes headers, footers, notes or comments.",
      });
    case "moves":
      return t({
        id: "officeAddin.word.route.import.moves",
        message: "Replaces the whole document because it moves content.",
      });
    case "objects":
      return t({
        id: "officeAddin.word.route.import.objects",
        message:
          "Replaces the whole document because it changes tables, images or other objects.",
      });
    case "formatting":
      return t({
        id: "officeAddin.word.route.import.formatting",
        message:
          "Replaces the whole document because it changes formatting or styles.",
      });
    case "lists":
      return t({
        id: "officeAddin.word.route.import.lists",
        message: "Replaces the whole document because it changes lists.",
      });
    case "paragraphs":
      return t({
        id: "officeAddin.word.route.import.paragraphs",
        message:
          "Replaces the whole document because it adds, removes or splits paragraphs.",
      });
    case "setting":
      return t({
        id: "officeAddin.word.route.import.setting",
        message:
          "Replaces the whole document because compatibility mode is on.",
      });
    case "unavailable":
      return t({
        id: "officeAddin.word.route.import.unavailable",
        message: "Replaces the whole document (in-place editing is off).",
      });
    default:
      return t({
        id: "officeAddin.word.route.import.other",
        message:
          "Replaces the whole document because this change can't be written in place.",
      });
  }
}

export function wordPlanVerifiedText(): string {
  return t({
    id: "officeAddin.word.authoring.verified",
    message: "Verified: the document matches the proposal.",
  });
}

export function wordPlanAdjustedHeadline(): string {
  return t({
    id: "officeAddin.word.authoring.appliedAdjusted",
    message: "Applied with Word adjustments",
  });
}

/** The content tier passed; any visible adjustment is listed after this. */
export function wordPlanAdjustedText(): string {
  return t({
    id: "officeAddin.word.authoring.adjusted",
    message:
      "Word adjusted some details on its own while writing; the content matches the proposal.",
  });
}

export function wordUnverifiedPassagesText(count: number): string {
  return t({
    id: "officeAddin.word.authoring.unverifiedPassages",
    message: plural(count, {
      one: "Word wrote the changes, but # passage doesn't match the proposal. Your original is saved for recovery.",
      other:
        "Word wrote the changes, but # passages don't match the proposal. Your original is saved for recovery.",
    }),
  });
}

export function wordPartlyWrittenText(applied: number, total: number): string {
  return t({
    id: "officeAddin.word.authoring.partlyWritten",
    message: `Word stopped after ${applied} of ${total} changes. Your original is saved.`,
  });
}

/** Word attributes tracked changes to the signed-in user; the add-in cannot choose the author. */
export function wordTrackedApplyText(): string {
  return t({
    id: "officeAddin.word.authoring.appliedTracked",
    message: "Applied as tracked changes under your name.",
  });
}

/** What Word recalculated after the write, and which fields the user should still update. */
export function wordFieldUpdateText(fields: {
  updated: number;
  stale: readonly string[];
}): string {
  const updated = fields.updated
    ? t({
        id: "officeAddin.word.authoring.fieldsUpdated",
        message: plural(fields.updated, {
          one: "Word updated # field.",
          other: "Word updated # fields.",
        }),
      })
    : "";
  // A table of figures is a TOC field to Word; "TOF" is only the add-in's name for it.
  const types = [
    ...new Set(fields.stale.map((type) => (type === "TOF" ? "TOC" : type))),
  ].join(", ");
  const stale = types
    ? t({
        id: "officeAddin.word.authoring.fieldsToUpdate",
        message: `Update these fields in Word (on Windows or Mac: select them and press F9): ${types}.`,
      })
    : "";
  return [updated, stale].filter(Boolean).join(" ");
}

/** Only visible adjustments have text; list bookkeeping is not something a reader can see. */
export function wordApplyAdjustmentText(
  adjustment: WordApplyAdjustment,
): string | undefined {
  switch (adjustment) {
    case "first-paragraph-spacing":
      return t({
        id: "officeAddin.word.authoring.adjustment.firstParagraphSpacing",
        message: "Word also changed the spacing before the first paragraph.",
      });
    default:
      return undefined;
  }
}

export function wordAuthoringIssueText(
  issue: WordPlanIssue,
  details: readonly string[] = [],
): string {
  switch (issue) {
    case "incomplete":
      return t({
        id: "officeAddin.word.authoring.incompleteRead",
        message:
          "The complete document has not been read for this plan. Ask for a new rewrite that reads the whole document.",
      });
    case "expired":
      return t({
        id: "officeAddin.word.authoring.expired",
        message:
          "This document snapshot is no longer active. Include the document in a new request.",
      });
    case "unsupported":
      return (
        details.map(wordAuthoringDetailText).join(" ") ||
        t({
          id: "officeAddin.word.authoring.unsupported",
          message:
            "Word did not supply a complete editable structure for this document. No rewrite was applied.",
        })
      );
    case "protected-content":
      return t({
        id: "officeAddin.word.authoring.protectedOperation",
        message:
          "This proposal changes or removes protected native content. Ask for a revised plan that retains these objects and rewrites the surrounding text.",
      });
    case "section-order":
      return t({
        id: "officeAddin.word.authoring.sectionOrder",
        message:
          "This proposal reorders section boundaries without specifying their new layout. Ask for a complete ordered section plan.",
      });
    case "tracking":
      return t({
        id: "officeAddin.word.authoring.tracking",
        message:
          "Document restructuring is unavailable with the current Track Changes state. The add-in has not changed that setting.",
      });
    case "model-budget":
      return t({
        id: "officeAddin.word.authoring.modelBudget",
        message:
          "The complete rewrite cannot fit the selected model’s available context. Start a shorter chat or choose a model with more context.",
      });
    case "budget-unavailable":
      return details.includes("estimate-timeout")
        ? t({
            id: "officeAddin.word.authoring.budgetTimeout",
            message:
              "The model context check timed out. Try sending your request again. No document changes were made.",
          })
        : t({
            id: "officeAddin.word.authoring.budgetUnavailable",
            message:
              "The model context check failed. Try sending your request again. No document changes were made.",
          });
    case "too-large":
      return details.includes("package-too-large")
        ? t({
            id: "officeAddin.word.authoring.packageTooLarge",
            message:
              "This file is too large for Erato to open, so Erato cannot read or edit it.",
          })
        : t({
            id: "officeAddin.word.authoring.tooLarge",
            message:
              "This document is too large to rewrite as a whole. Erato can still read and edit it section by section.",
          });
    case "invalid":
      return t({
        id: "officeAddin.word.authoring.invalid",
        message:
          "The proposed document plan is incomplete or invalid. Ask for a corrected plan; nothing was applied.",
      });
    default:
      return t({
        id: "officeAddin.word.authoring.noCapture",
        message:
          "This pane cannot verify the source document for this rewrite. Include it in a new request.",
      });
  }
}

function wordAuthoringDetailText(detail: string): string {
  switch (detail) {
    case "locked-content-control":
      return t({
        id: "officeAddin.word.authoring.lockedContent",
        message:
          "A locked content control prevents replacing this document body.",
      });
    case "unbalanced-anchors":
      return t({
        id: "officeAddin.word.authoring.unbalancedAnchors",
        message:
          "A bookmark or annotation extends beyond the captured content. Its complete range is needed for restructuring.",
      });
    case "unbalanced-fields":
      return t({
        id: "officeAddin.word.authoring.unbalancedFields",
        message:
          "A document field is incomplete in the captured content. Its complete range is needed for restructuring.",
      });
    case "unreadable-imported-content":
      return t({
        id: "officeAddin.word.authoring.importedContent",
        message:
          "The body contains imported content that Word has not expanded into readable document blocks.",
      });
    case "missing-related-content":
      return t({
        id: "officeAddin.word.authoring.missingContent",
        message:
          "Word did not include all content linked to this body. Restructuring is unavailable because those objects could not be preserved.",
      });
    default:
      return t({
        id: "officeAddin.word.authoring.unverifiedContent",
        message:
          "The captured document structure could not be verified for restructuring.",
      });
  }
}

export function wordApplyStageLabel(stage: WordApplyStage | undefined): string {
  switch (stage) {
    case "backup":
      return t({
        id: "officeAddin.word.apply.stage.backup",
        message: "Saving backup…",
      });
    case "writing":
      return t({
        id: "officeAddin.word.apply.stage.writing",
        message: "Applying…",
      });
    case "verifying":
      return t({
        id: "officeAddin.word.apply.stage.verifying",
        message: "Verifying…",
      });
    default:
      return t({
        id: "officeAddin.word.apply.stage.checking",
        message: "Checking document…",
      });
  }
}

/** Track Changes on the review route: Erato reads the document as accepted and does not edit it. */
export function trackingReadOnlyText(): string {
  return t({
    id: "officeAddin.word.authoring.readOnlyTracking",
    message:
      "Track Changes is on, so Erato reads this document as if every tracked change were accepted, without seeing who changed what, and doesn't edit it.",
  });
}

/** Why the complete file could not be read; with Track Changes on it shows below that notice. */
export function readOnlyText(
  issue: string,
  details: string[] = [],
  trackChanges = false,
): string {
  if (issue === "too-large" && trackChanges)
    return t({
      id: "officeAddin.word.authoring.readOnlyTooLargeTracking",
      message:
        "The file is also too large for Erato to open completely, so Erato receives only the included text.",
    });
  if (issue === "too-large")
    return t({
      id: "officeAddin.word.authoring.readOnlyTooLarge",
      message:
        "This file is too large for Erato to open completely. Erato receives only the included text and can reword it, but not change its structure or formatting.",
    });
  if (details.includes("package-unsupported"))
    return t({
      id: "officeAddin.word.authoring.readOnlyUnsupported",
      message:
        "Erato cannot edit this document's file structure, so it can only read its text.",
    });
  return t({
    id: "officeAddin.word.authoring.readOnlyUnavailable",
    message:
      "Word did not hand over the complete document, so Erato can read its text but not edit it. Send again to retry.",
  });
}
