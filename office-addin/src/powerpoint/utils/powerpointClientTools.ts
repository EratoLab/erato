import { registerClientToolExecutor } from "@erato/frontend/library";

import { createPowerPointApplyExecutor } from "./powerpointApplyCall";
import { powerpointCapabilities } from "./powerpointCapabilities";
import { createPowerPointSubmissionExecutor } from "./powerpointChangeSubmission";
import { readPowerPointDeck } from "./powerpointDeckRead";
import { readPowerPointLayouts } from "./powerpointLayouts";
import {
  readPowerPointPresentation,
  readPowerPointSelection,
  readPowerPointSlide,
} from "./powerpointReads";
import { templateFileTool } from "./powerpointTemplateTool";
import { slidePictureTool } from "./powerpointViewSlide";

import type { PowerPointReadSupport } from "./powerpointReadSupport";
import type { TemplateFileUploadLimits } from "./powerpointTemplateTool";
import type { SlidePictureLimits } from "./powerpointViewSlide";
import type {
  ClientToolExecutionResult,
  ClientToolExecutor,
} from "@erato/frontend/library";

/** The pane's namespace, as the server names its tools. */
export const POWERPOINT_NAMESPACE = "powerpoint";

/** Model-facing names: frozen once a configuration package references them. */
export const POWERPOINT_READ_DECK_TOOL = "powerpoint_read_deck";
export const POWERPOINT_READ_PRESENTATION_TOOL = "powerpoint_read_presentation";
export const POWERPOINT_READ_SLIDE_TOOL = "powerpoint_read_slide";
export const POWERPOINT_READ_SELECTION_TOOL = "powerpoint_read_selection";
export const POWERPOINT_VIEW_SLIDE_TOOL = "powerpoint_view_slide";
export const POWERPOINT_READ_LAYOUTS_TOOL = "powerpoint_read_layouts";
export const POWERPOINT_SUBMIT_CHANGES_TOOL = "powerpoint_submit_changes";
export const POWERPOINT_APPLY_CHANGES_TOOL = "powerpoint_apply_changes";
export const POWERPOINT_TEMPLATE_FILE_TOOL = "powerpoint_template_file";

const inclusionOff = (): Promise<ClientToolExecutionResult> =>
  Promise.resolve({ ok: false, error: "Presentation inclusion is off." });

/** One per pane, so a turn's picture count and its replays outlive a remount of the composer. */
const viewSlide = slidePictureTool();

/**
 * The PowerPoint pane's tools: five reads, given `view` the slide picture, and where the host can
 * write the change submission with the server's apply call and, given `template`, the template
 * file. A tool is registered only where the
 * host can do it, and listed to the server only for a send that included the presentation. It
 * stays listed for the rest of that turn, so a call made after the user turned inclusion off is
 * answered that inclusion is off instead of failing as unknown. The submission and its apply are
 * listed together: an accepted submission without its apply would end the answer with nothing
 * written.
 */
export function registerPowerPointClientTools({
  support,
  readEnabled,
  listed,
  view,
  template,
  roundTripOffered = () => false,
}: {
  support: PowerPointReadSupport;
  /**
   * The package offers set_notes, set_chart_data, hide_slide and unhide_slide: it advertises the
   * facet's write_support argument. The reads word notes, charts and the hidden state by the
   * capability matrix of this host and that answer.
   */
  roundTripOffered?: () => boolean;
  /** The presentation is included right now. */
  readEnabled: () => boolean;
  /** The last send included the presentation, or it is included now. */
  listed: () => boolean;
  /**
   * The slide picture, at the full tier only. `listed` is like the reads' and also needs a model
   * that takes pictures and uploads on.
   */
  view?: { listed: () => boolean; limits: () => SlidePictureLimits };
  /**
   * The open deck's master as a template file, where the pane writes and reads the file.
   * `listed` is like the reads' and also needs uploads on.
   */
  template?: {
    listed: () => boolean;
    limits: () => TemplateFileUploadLimits;
  };
}): () => void {
  const capabilities = () =>
    powerpointCapabilities(support, { roundTripOffered: roundTripOffered() });
  const tools: [string, boolean, ClientToolExecutor][] = [
    [
      POWERPOINT_READ_DECK_TOOL,
      support.slides,
      (input, context) =>
        readPowerPointDeck(support, input, context, capabilities()),
    ],
    [
      POWERPOINT_READ_PRESENTATION_TOOL,
      support.slides,
      (input, context) =>
        readPowerPointPresentation(support, input, context, capabilities()),
    ],
    [
      POWERPOINT_READ_SLIDE_TOOL,
      support.slides,
      (input) => readPowerPointSlide(support, input),
    ],
    [
      POWERPOINT_READ_SELECTION_TOOL,
      support.selection,
      () => readPowerPointSelection(support),
    ],
    [
      POWERPOINT_READ_LAYOUTS_TOOL,
      support.slides,
      (input, context) => readPowerPointLayouts(support, input, context),
    ],
  ];
  const unregister = tools
    .filter(([, hostCan]) => hostCan)
    .map(([name, , read]) =>
      registerClientToolExecutor(
        name,
        (input, context) =>
          readEnabled() ? read(input, context) : inclusionOff(),
        listed,
      ),
    );
  if (support.writes) {
    const writesListed = () => support.writes && listed();
    unregister.push(
      registerClientToolExecutor(
        POWERPOINT_SUBMIT_CHANGES_TOOL,
        createPowerPointSubmissionExecutor({
          support,
          readEnabled,
          roundTripOffered,
        }),
        writesListed,
      ),
      registerClientToolExecutor(
        POWERPOINT_APPLY_CHANGES_TOOL,
        createPowerPointApplyExecutor({ readEnabled }),
        writesListed,
      ),
    );
  }
  if (support.templateFile && support.writes && template) {
    const makeTemplate = templateFileTool({ support });
    unregister.push(
      registerClientToolExecutor(
        POWERPOINT_TEMPLATE_FILE_TOOL,
        (input, context) =>
          readEnabled()
            ? makeTemplate(input, context, template.limits())
            : inclusionOff(),
        template.listed,
      ),
    );
  }
  if (support.slidePicture && view)
    unregister.push(
      registerClientToolExecutor(
        POWERPOINT_VIEW_SLIDE_TOOL,
        (input, context) =>
          readEnabled()
            ? viewSlide(input, context, view.limits())
            : inclusionOff(),
        view.listed,
      ),
    );
  return () => unregister.forEach((stop) => stop());
}
