/**
 * Defaults and maxima of `integrations.ms_office.addin.default_settings.powerpoint_limits`; the
 * backend refuses a value outside these ranges at load.
 */
const LIMITS = {
  changes_per_call: { fallback: 50, max: 200 },
  slides_per_inserted_file: { fallback: 40, max: 100 },
  slide_pictures_per_answer: { fallback: 6, max: 20 },
  layouts_per_read: { fallback: 8, max: 50 },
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
