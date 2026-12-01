import { registerClientToolExecutor } from "@erato/frontend/library";

import { insertSlidesTool } from "./powerpointInsertSlides";
import { addSlideTool, readPowerPointLayouts } from "./powerpointLayouts";
import {
  readPowerPointPresentation,
  readPowerPointSelection,
  readPowerPointSlide,
} from "./powerpointReads";
import { slidePictureTool } from "./powerpointViewSlide";

import type { LayoutAnalyses, LayoutSupport } from "./powerpointLayouts";
import type { PowerPointReadSupport } from "./powerpointReadSupport";
import type { SlidePictureLimits } from "./powerpointViewSlide";
import type {
  ClientToolExecutionResult,
  ClientToolExecutor,
} from "@erato/frontend/library";

/** Model-facing names: frozen once a configuration package references them. */
export const POWERPOINT_READ_PRESENTATION_TOOL = "powerpoint_read_presentation";
export const POWERPOINT_READ_SLIDE_TOOL = "powerpoint_read_slide";
export const POWERPOINT_READ_SELECTION_TOOL = "powerpoint_read_selection";
export const POWERPOINT_VIEW_SLIDE_TOOL = "powerpoint_view_slide";
/** ERMAIN-1372 spike only: no approval card, no undo. */
export const POWERPOINT_INSERT_SLIDES_TOOL = "powerpoint_insert_slides";
export const POWERPOINT_READ_LAYOUTS_TOOL = "powerpoint_read_layouts";
export const POWERPOINT_ADD_SLIDE_TOOL = "powerpoint_add_slide";

const inclusionOff = (): Promise<ClientToolExecutionResult> =>
  Promise.resolve({ ok: false, error: "Presentation inclusion is off." });

/** One per pane, so a turn's picture count and its replays outlive a remount of the composer. */
const viewSlide = slidePictureTool();

/**
 * The PowerPoint pane's tools: three reads and, given `view`, the slide picture. A tool is
 * registered only where the host can do it, and listed to the server only for a send that included
 * the presentation. It stays listed for the rest of that turn, so a call made after the user turned
 * inclusion off is answered that inclusion is off instead of failing as unknown.
 */
export function registerPowerPointClientTools({
  support,
  readEnabled,
  listed,
  view,
  insertSlides = false,
  layouts,
}: {
  support: PowerPointReadSupport;
  /** The presentation is included right now. */
  readEnabled: () => boolean;
  /** The last send included the presentation, or it is included now. */
  listed: () => boolean;
  /**
   * The slide picture, at the full tier only. `listed` is like the reads' and also needs a model
   * that takes pictures and uploads on.
   */
  view?: { listed: () => boolean; limits: () => SlidePictureLimits };
  /** The host has PowerPointApi 1.2's insertSlidesFromBase64. */
  insertSlides?: boolean;
  /** ERMAIN-1372 spike: the host's masters and layouts API. */
  layouts?: LayoutSupport;
}): () => void {
  const tools: [string, boolean, ClientToolExecutor][] = [
    [
      POWERPOINT_READ_PRESENTATION_TOOL,
      support.slides,
      (input) => readPowerPointPresentation(support, input),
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
  ];
  const unregister = tools
    .filter(([, hostCan]) => hostCan)
    .map(([name, , read]) =>
      registerClientToolExecutor(
        name,
        (input) => (readEnabled() ? read(input) : inclusionOff()),
        listed,
      ),
    );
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
  const layoutCache: LayoutAnalyses = new Map();
  if (insertSlides && support.slides) {
    const insert = insertSlidesTool(support, layouts, layoutCache);
    unregister.push(
      registerClientToolExecutor(
        POWERPOINT_INSERT_SLIDES_TOOL,
        (input, context) =>
          readEnabled() ? insert(input, context) : inclusionOff(),
        listed,
      ),
    );
  }
  if (layouts?.layouts)
    unregister.push(
      registerClientToolExecutor(
        POWERPOINT_READ_LAYOUTS_TOOL,
        (input) =>
          readEnabled()
            ? readPowerPointLayouts(layouts, support, input, layoutCache)
            : inclusionOff(),
        listed,
      ),
    );
  if (layouts?.shapes) {
    const add = addSlideTool(layouts, support, layoutCache);
    unregister.push(
      registerClientToolExecutor(
        POWERPOINT_ADD_SLIDE_TOOL,
        (input, context) =>
          readEnabled() ? add(input, context) : inclusionOff(),
        listed,
      ),
    );
  }
  return () => unregister.forEach((stop) => stop());
}
