import { formatDistance } from "date-fns";

import type { Locale } from "date-fns";

/** "5 minutes ago", as the page writes a relative time. */
export const relativeTime = (date: Date, now: Date | number, locale?: Locale) =>
  formatDistance(date, now, { addSuffix: true, includeSeconds: true, locale });
