/* eslint-disable lingui/no-unlocalized-strings -- picture data, never shown */
import type { DrawnIcon } from "@/lib/shell/icons/shellIcon";

/** A 48 px circle: every icon and picture in the catalogue is drawn as this. */
export const CATALOGUE_ICON_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAAcklEQVR42u2ZsQ0AIAzD+P/pcAISAtoEW8peT5R0DACANLSI5dBtZXQotoOXiOhyrIe/KqHHsR7+uIS1gIrzt4CaBAFLATULAggggAAC/74FrBJspPwH+BObC9jXKhHFVkS1GFHuRtTrMQeOmBMTAMAeE+2N+DKyUB6+AAAAAElFTkSuQmCC";

/** What the catalogue draws every icon as. */
export const catalogueDrawn = (): DrawnIcon => ({ png: CATALOGUE_ICON_PNG });
