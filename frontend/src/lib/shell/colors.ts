/* eslint-disable lingui/no-unlocalized-strings -- CSS values, never shown */
/**
 * A theme colour as the app takes it: sRGB `#rrggbb` for what the page
 * shows now, from any CSS form the theme writes it in (a variable, `oklch()`,
 * `color-mix()`). Undefined for a see-through colour or one the page does
 * not know; a description then goes without it.
 */
export function themeColor(variable: `--${string}`): string | undefined {
  const probe = document.createElement("span");
  probe.style.display = "none";
  // A background is not inherited: a missing variable takes the fallback, and
  // one that holds no colour the initial value, transparent too; neither
  // takes an ancestor's colour, as `color` would.
  probe.style.backgroundColor = `var(${variable}, transparent)`;
  document.documentElement.append(probe);
  try {
    const color = window.getComputedStyle(probe).backgroundColor;
    return color ? toHex(color) : undefined;
  } finally {
    probe.remove();
  }
}

/**
 * An opaque CSS colour as sRGB `#rrggbb`. The `rgb()` a computed style gives
 * for sRGB is read as it is; any other form is painted into one canvas pixel.
 */
export function toHex(color: string): string | undefined {
  if (/^rgba?\(/.test(color)) return rgbToHex(color);
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;

  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return undefined;
  // An unknown colour leaves the fill style as it was: transparent.
  context.fillStyle = "rgba(0, 0, 0, 0)";
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
  if (alpha < 255) return undefined;
  return hex([red, green, blue]);
}

/** The `rgb()` forms a computed style gives for sRGB. */
function rgbToHex(color: string): string | undefined {
  const channels = rgbChannels(color);
  if (!channels || channels[3] < 1) return undefined;
  return hex(channels.slice(0, 3));
}

/** An `rgb()` colour's channels, 0 to 255, and its alpha, 0 to 1. */
function rgbChannels(color: string): number[] | undefined {
  const match =
    /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*(?:[,/]\s*([\d.]+)(%?)\s*)?\)$/.exec(
      color,
    );
  if (!match) return undefined;
  // Absent when the colour has no alpha part.
  const alpha = match[4] as string | undefined;
  const opacity =
    alpha === undefined ? 1 : Number(alpha) / (match[5] ? 100 : 1);
  return [...[match[1], match[2], match[3]].map(Number), opacity];
}

/** Any CSS colour's channels and alpha; an unknown one is transparent. */
function channelsOf(color: string): number[] | undefined {
  const rgb = rgbChannels(color);
  if (rgb) return rgb;
  const hexColor = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (hexColor) {
    return [...hexColor.slice(1).map((pair) => Number.parseInt(pair, 16)), 1];
  }
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return undefined;
  context.fillStyle = "rgba(0, 0, 0, 0)";
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
  return [red, green, blue, alpha / 255];
}

/**
 * Colours laid one over another, the first opaque, as sRGB `#rrggbb`: what a
 * see-through colour shows over what lies under it, as the page paints it.
 * Undefined when the first is see-through or a colour cannot be read.
 */
export function paintedOver(layers: readonly string[]): string | undefined {
  let under: number[] | undefined;
  for (const layer of layers) {
    const channels = channelsOf(layer);
    if (!channels) return undefined;
    const opacity = channels[3];
    if (!under) {
      if (opacity < 1) return undefined;
      under = channels.slice(0, 3);
      continue;
    }
    const below = under;
    under = channels
      .slice(0, 3)
      .map(
        (channel, index) => channel * opacity + below[index] * (1 - opacity),
      );
  }
  return under ? hex(under) : undefined;
}

function hex(channels: number[]): string {
  return `#${channels
    .map((channel) =>
      Math.min(255, Math.max(0, Math.round(channel)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}
