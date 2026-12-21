/** `Office.context.requirements.isSetSupported`, passed in so the table needs no Office host. */
export type PowerPointRequirementCheck = (
  name: string,
  minVersion?: string,
) => boolean;

export const POWERPOINT_API_VERSIONS = [
  "1.3",
  "1.4",
  "1.5",
  "1.8",
  "1.10",
] as const;
export type PowerPointApiVersion = (typeof POWERPOINT_API_VERSIONS)[number];

/**
 * "full" needs PowerPointApi 1.10 (Microsoft 365 on Windows, Mac and the web); "basic" is anything
 * from 1.3 below that, in practice Office LTSC 2024 at 1.5; "none" cannot read slides at all.
 */
export type PowerPointReadTier = "full" | "basic" | "none";

/**
 * Each read feature has its own switch, so a host never gets offered a read it cannot do. The 1.8
 * features also wait for 1.10: hosts at 1.8 or 1.9 (Microsoft 365 builds before Version 2601) are
 * outside Microsoft's support, and two tiers leave two host states to describe and test, not three.
 */
export interface PowerPointReadSupport {
  tier: PowerPointReadTier;
  /** The highest of POWERPOINT_API_VERSIONS the host reports, or null below 1.3. */
  highestVersion: PowerPointApiVersion | null;
  /** Slides in order with id, layout and master names; shapes with id, name, type, box and text. */
  slides: boolean;
  /** getSelectedSlides, getSelectedShapes, getSelectedTextRange (1.5). */
  selection: boolean;
  /** slide.exportAsBase64(), a one-slide file (1.8; offered with the full tier). */
  slideExport: boolean;
  /** Office.context.document.getFileAsync, the whole file (Common API, every host). */
  presentationFile: boolean;
  /**
   * The whole file includes edits not saved yet. Measured only on Microsoft 365 for Windows at
   * PowerPointApi 1.10 (16.0.20527, 2026-11-17), so only that host gets it. Office LTSC 2024 and
   * older Microsoft 365 builds on Windows (basic tier), Mac and the web keep the "last saved" label
   * and the save request until they are measured on a real host.
   */
  fileIsCurrent: boolean;
  /**
   * A one-slide export without a notes page means the slide has no notes. Measured on the same
   * host as `fileIsCurrent`; elsewhere a missing notes page in an export is reported as unverified.
   */
  exportKeepsNotes: boolean;
  /** placeholderFormat.type and containedType: title, body, subtitle… */
  placeholderRole: boolean;
  /** shape.getTable().values. */
  tables: boolean;
  /** shape.group.shapes. */
  groups: boolean;
  /** shape.zOrderPosition. */
  zOrder: boolean;
  /** altTextTitle, altTextDescription, isDecorative, rotation, visible (1.10). */
  shapeDetails: boolean;
  /** getTextFrameOrNullObject, so shapes of any type can be asked for text safely (1.10). */
  safeTextFrame: boolean;
  /** Per paragraph indentLevel and bullet type and style (1.10). */
  bulletLevels: boolean;
  /** presentation.pageSetup.slideWidth and slideHeight (1.10). */
  slideSize: boolean;
  /** slide.getImageAsBase64, the picture a user attaches to a message (1.8). */
  slidePicture: boolean;
  /**
   * Changes through powerpoint_submit_changes: the full tier on Windows and Mac, where writes and
   * their undo steps were measured. PowerPoint for the web and the basic tier get none yet.
   */
  writes: boolean;
  /**
   * Speaker notes, chart data and the hidden state, which no Office.js API writes: the pane exports
   * the slide, changes the file and inserts it in place of the original (tags 1.3, export 1.8).
   * Windows and Mac, with the writes; the web and the basic tier keep them as flags.
   */
  roundTrip: boolean;
  /**
   * powerpoint_template_file: PowerPoint for Windows and Mac, where the pane writes and reads the
   * whole file. Not on the web, where a user would insert the slides by hand after a slow file read.
   */
  templateFile: boolean;
  /**
   * apply_master, the deck's master from an uploaded file: PowerPoint for Windows, where it was
   * measured (16.0.20625, 2026-12-18). Off on Mac until measured there, and not on the web.
   */
  applyMaster: boolean;
}

const has = (
  isSetSupported: PowerPointRequirementCheck,
  version: PowerPointApiVersion,
) => {
  try {
    return isSetSupported("PowerPointApi", version) === true;
  } catch {
    return false;
  }
};

export function powerpointReadSupport(
  isSetSupported: PowerPointRequirementCheck,
  { fileApi = false, platform }: { fileApi?: boolean; platform?: string } = {},
): PowerPointReadSupport {
  const supported = new Set(
    POWERPOINT_API_VERSIONS.filter((version) => has(isSetSupported, version)),
  );
  const highestVersion =
    [...POWERPOINT_API_VERSIONS].reverse().find((v) => supported.has(v)) ??
    null;
  // TextFrame and shape types arrived in 1.4; slides with layout names in 1.3.
  const slides = supported.has("1.3") && supported.has("1.4");
  const full =
    slides &&
    supported.has("1.5") &&
    supported.has("1.8") &&
    supported.has("1.10");
  const measuredHost = full && platform === "PC";
  return {
    tier: full ? "full" : slides ? "basic" : "none",
    highestVersion,
    slides,
    selection: slides && supported.has("1.5"),
    slideExport: full,
    presentationFile: slides && fileApi,
    fileIsCurrent: measuredHost && fileApi,
    exportKeepsNotes: measuredHost,
    placeholderRole: full,
    tables: full,
    groups: full,
    zOrder: full,
    shapeDetails: full,
    safeTextFrame: full,
    bulletLevels: full,
    slideSize: full,
    slidePicture: full,
    writes: full && (platform === "PC" || platform === "Mac"),
    roundTrip: full && (platform === "PC" || platform === "Mac"),
    templateFile: full && fileApi && (platform === "PC" || platform === "Mac"),
    applyMaster: full && platform === "PC",
  };
}

export function currentPowerPointReadSupport(): PowerPointReadSupport {
  const { requirements, document, diagnostics } =
    globalThis.Office?.context ?? {};
  const isSetSupported: PowerPointRequirementCheck = (name, version) =>
    requirements?.isSetSupported(name, version) ?? false;
  return powerpointReadSupport(isSetSupported, {
    fileApi:
      typeof document?.getFileAsync === "function" &&
      isSetSupported("CompressedFile", "1.1") &&
      // iPad slices the file at 64 KB at most; the reader asks for 4 MB slices.
      String(diagnostics?.platform) !== "iOS",
    platform: String(diagnostics?.platform),
  });
}

/** PowerPoint's part of the pane-start report: which API set and read tier this host has. */
export function powerpointHostReportDetails(): {
  apiSet: string;
  tier: PowerPointReadTier;
} {
  const support = currentPowerPointReadSupport();
  return { apiSet: support.highestVersion ?? "none", tier: support.tier };
}

let logged = false;

/** Once per pane session, so the console shows which PowerPoint builds people run. */
export function logPowerPointReadSupport(support: PowerPointReadSupport) {
  if (logged) return;
  logged = true;
  const diagnostics = globalThis.Office?.context?.diagnostics;
  console.info("PowerPoint read support", {
    tier: support.tier,
    highestVersion: support.highestVersion,
    host: diagnostics?.host,
    platform: diagnostics?.platform,
    version: diagnostics?.version,
  });
}

export function resetPowerPointReadSupportLogForTests() {
  logged = false;
}
