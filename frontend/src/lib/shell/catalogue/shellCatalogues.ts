import type { CapabilityCatalogue } from "./capabilityCatalogue";

/* eslint-disable lingui/no-unlocalized-strings -- a source path and an export name */
const modules = import.meta.glob<{
  buildCatalogue?: () => CapabilityCatalogue;
}>("/src/lib/shell/*/catalogue.ts", { eager: true });
/* eslint-enable lingui/no-unlocalized-strings */

/**
 * Every capability's catalogue builder: each folder of `lib/shell` with a
 * `catalogue.ts` exports its `buildCatalogue`.
 */
export function shellCatalogues(): (() => CapabilityCatalogue)[] {
  return Object.entries(modules).map(([source, module]) => {
    if (typeof module.buildCatalogue !== "function") {
      throw new Error(`${source} exports no buildCatalogue.`);
    }
    return module.buildCatalogue;
  });
}
