/**
 * Defaults and maxima of `integrations.ms_office.addin.default_settings.powerpoint_limits`; the
 * backend refuses a value outside these ranges at load.
 */
const LIMITS = {
  changes_per_call: { fallback: 50, max: 200 },
  slides_per_inserted_file: { fallback: 40, max: 100 },
  slide_pictures_per_answer: { fallback: 6, max: 20 },
  layouts_per_read: { fallback: 8, max: 50 },
  kb_per_template_picture: { fallback: 256, max: 10240 },
  kb_template_pictures_total: { fallback: 4096, max: 10240 },
  kb_per_inserted_file: { fallback: 5120, max: 51200 },
  kb_per_master_file: { fallback: 30720, max: 102400 },
  template_file_timeout_ms: { fallback: 45000, max: 600000 },
  template_copies_per_pane: { fallback: 32, max: 200 },
  footer_evidence_slides: { fallback: 3, max: 200 },
  footer_majority_percent: { fallback: 50, max: 99 },
  characters_per_footer: { fallback: 200, max: 2000 },
} as const;

export type PowerPointLimit = keyof typeof LIMITS;

/**
 * Defaults and ranges of `integrations.ms_office.addin.default_settings.powerpoint_fit`: floors
 * in points, shares in per mille, spreads and positions in tenths of a point.
 */
const FIT = {
  min_title_pt: { fallback: 20, min: 1, max: 400 },
  min_text_pt: { fallback: 14, min: 1, max: 400 },
  min_small_text_pt: { fallback: 12, min: 1, max: 400 },
  min_size_share_permille: { fallback: 600, min: 1, max: 1000 },
  title_group_min_share_permille: { fallback: 800, min: 1, max: 1000 },
  title_size_spread_tenth_pt: { fallback: 5, min: 0, max: 1000 },
  title_position_tenth_pt: { fallback: 22, min: 0, max: 7200 },
  slack_lines: { fallback: 1, min: 0, max: 20 },
  slides_compared: { fallback: 300, min: 1, max: 5000 },
} as const;

export type PowerPointFitSetting = keyof typeof FIT;

export function powerpointFitSetting(key: PowerPointFitSetting): number {
  const configured =
    typeof window === "undefined"
      ? undefined
      : window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS?.powerpoint_fit?.[key];
  const { fallback, min, max } = FIT[key];
  return typeof configured === "number" &&
    Number.isSafeInteger(configured) &&
    configured >= min &&
    configured <= max
    ? configured
    : fallback;
}

/** A typeface's measures a deployment declares, as factors. */
export interface DeclaredFace {
  regular?: number;
  bold?: number;
  line?: number;
}

const FACE_PERMILLE = {
  width_permille: { min: 500, max: 2000 },
  bold_width_permille: { min: 500, max: 2000 },
  line_height_permille: { min: 800, max: 2500 },
} as const;

let declaredFaces: {
  source: unknown;
  faces: ReadonlyMap<string, DeclaredFace>;
} | null = null;

/** `powerpoint_fit.face_factors` by lower-case face name; values out of range are left out. */
export function powerpointFaceFactors(): ReadonlyMap<string, DeclaredFace> {
  const source =
    typeof window === "undefined"
      ? undefined
      : window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS?.powerpoint_fit?.face_factors;
  if (declaredFaces && declaredFaces.source === source)
    return declaredFaces.faces;
  const faces = new Map<string, DeclaredFace>();
  for (const [name, entry] of Object.entries(source ?? {})) {
    const value = (key: keyof typeof FACE_PERMILLE) => {
      const permille = entry?.[key];
      const { min, max } = FACE_PERMILLE[key];
      return typeof permille === "number" &&
        Number.isSafeInteger(permille) &&
        permille >= min &&
        permille <= max
        ? permille / 1000
        : undefined;
    };
    const face: DeclaredFace = {
      regular: value("width_permille"),
      bold: value("bold_width_permille"),
      line: value("line_height_permille"),
    };
    if (name.trim() && Object.values(face).some((v) => v !== undefined))
      faces.set(name.trim().toLowerCase(), face);
  }
  declaredFaces = { source, faces };
  return faces;
}

/** Created and existing slides' titles and sublines are evened out with the change. */
export function powerpointEvenOut(): boolean {
  const configured =
    typeof window === "undefined"
      ? undefined
      : window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS?.powerpoint_fit?.even_out;
  return configured !== false;
}

const MAX_PICTURES_PER_ANSWER = 50;

/**
 * The pictures the pane's slide picture may make in one answer, and the setting that binds: the
 * answer's budget the server counts every tool's pictures against, or
 * `powerpoint_limits.slide_pictures_per_answer` where the deployment sets it lower.
 */
export function powerpointPictureBudget(): { value: number; key: string } {
  const settings =
    typeof window === "undefined"
      ? undefined
      : window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS;
  const configured = settings?.pictures_per_answer;
  const shared =
    typeof configured === "number" &&
    Number.isSafeInteger(configured) &&
    configured >= 1 &&
    configured <= MAX_PICTURES_PER_ANSWER
      ? configured
      : LIMITS.slide_pictures_per_answer.fallback;
  const own = settings?.powerpoint_limits?.slide_pictures_per_answer;
  return own !== undefined &&
    powerpointLimit("slide_pictures_per_answer") === own &&
    own < shared
    ? { value: own, key: "powerpoint_limits.slide_pictures_per_answer" }
    : { value: shared, key: "generation.pictures_per_message" };
}

/** The deployment's value, read when a call runs, else the pane's default. */
export function powerpointLimit(key: PowerPointLimit): number {
  const configured =
    typeof window === "undefined"
      ? undefined
      : window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS?.powerpoint_limits?.[key];
  const { fallback, max } = LIMITS[key];
  return typeof configured === "number" &&
    Number.isSafeInteger(configured) &&
    configured >= 1 &&
    configured <= max
    ? configured
    : fallback;
}
