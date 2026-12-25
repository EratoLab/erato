import type { CapabilityCatalogue } from "./capabilityCatalogue";

/* eslint-disable lingui/no-unlocalized-strings -- a source path and an export name */
const modules = import.meta.glob<{
  buildCatalogue?: () => CapabilityCatalogue;
  buildCatalogues?: (() => CapabilityCatalogue)[];
}>("/src/lib/shell/*/catalogue.ts", { eager: true });
/* eslint-enable lingui/no-unlocalized-strings */

/**
 * Every capability's catalogue builder: each folder of `lib/shell` with a
 * `catalogue.ts` exports its `buildCatalogue`, or `buildCatalogues` for a
 * capability whose versions each have one.
 */
export function shellCatalogues(): (() => CapabilityCatalogue)[] {
  return Object.entries(modules).flatMap(([source, module]) => {
    if (Array.isArray(module.buildCatalogues)) return module.buildCatalogues;
    if (typeof module.buildCatalogue !== "function") {
      throw new Error(`${source} exports no buildCatalogue.`);
    }
    return [module.buildCatalogue];
  });
}
