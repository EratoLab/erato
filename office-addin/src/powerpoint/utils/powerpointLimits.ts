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
  template_file_timeout_ms: { fallback: 45000, max: 600000 },
  template_copies_per_pane: { fallback: 32, max: 200 },
  footer_evidence_slides: { fallback: 3, max: 200 },
  footer_majority_percent: { fallback: 50, max: 99 },
  characters_per_footer: { fallback: 200, max: 2000 },
} as const;

export type PowerPointLimit = keyof typeof LIMITS;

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
