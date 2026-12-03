import { useLingui } from "@lingui/react";
import { enUS } from "date-fns/locale/en-US";
import { useEffect, useState } from "react";

import type { Locale } from "date-fns";

/**
 * Hook to get the date-fns locale object based on the current Lingui locale
 * This ensures that date formatting (especially relative times) matches the user's language
 */
export function useDateFnsLocale(): Locale | undefined {
  const { i18n } = useLingui();
  const [dateFnsLocale, setDateFnsLocale] = useState<Locale | undefined>(
    i18n.locale === "en" ? enUS : undefined,
  );

  useEffect(() => {
    let active = true;
    const loadLocale = async () => {
      const currentLocale = i18n.locale;

      try {
        let locale: Locale;

        // Map Lingui locale codes to date-fns locale imports
        // Locale codes and import paths are technical identifiers, not user-facing text
        /* eslint-disable lingui/no-unlocalized-strings */
        switch (currentLocale) {
          case "de":
            locale = (await import("date-fns/locale/de")).de;
            break;
          case "fr":
            locale = (await import("date-fns/locale/fr")).fr;
            break;
          case "pl":
            locale = (await import("date-fns/locale/pl")).pl;
            break;
          case "es":
            locale = (await import("date-fns/locale/es")).es;
            break;
          case "zh":
            locale = (await import("date-fns/locale/zh-CN")).zhCN;
            break;
          case "en":
          default:
            locale = enUS;
            break;
        }
        /* eslint-enable lingui/no-unlocalized-strings */

        if (active) setDateFnsLocale(locale);
      } catch (error) {
        if (!active) return;
        console.error(
          `Failed to load date-fns locale for ${currentLocale}:`,
          error,
        );
        // Fall back to undefined (which uses English)
        setDateFnsLocale(undefined);
      }
    };

    void loadLocale();
    return () => {
      active = false;
    };
  }, [i18n.locale]);

  return dateFnsLocale;
}
