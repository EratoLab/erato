/* eslint-disable lingui/no-unlocalized-strings -- HTML values and a media type, never shown */
import { useEffect, useMemo } from "react";

import { useOptionalTheme } from "@/components/providers/ThemeProvider";
import { themeColor } from "@/lib/shell/colors";

/** Pixels on a side: the app shows the picture at most at 52 points, 3x. */
const SIDE = 156;
/** A logo keeps a margin inside its square, as an app icon does. */
const LOGO_SHARE = 0.78;

interface PictureSource {
  src: string;
  /** An avatar fills the square; a logo sits inside it on `background`. */
  fit: "cover" | "contain";
  background?: string;
}

/**
 * The picture as a square PNG, base64 without its prefix, or undefined where
 * it does not draw (it fails to load, or another origin refuses the reading).
 */
async function drawPicture({
  src,
  fit,
  background,
}: PictureSource): Promise<string | undefined> {
  try {
    const image = document.createElement("img");
    image.crossOrigin = "anonymous";
    image.src = src;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = SIDE;
    canvas.height = SIDE;
    const context = canvas.getContext("2d");
    if (!context) return undefined;
    if (background) {
      context.fillStyle = background;
      context.fillRect(0, 0, SIDE, SIDE);
    }
    // An SVG without a size of its own takes the square's.
    const width = image.naturalWidth || SIDE;
    const height = image.naturalHeight || SIDE;
    const scale =
      fit === "cover"
        ? Math.max(SIDE / width, SIDE / height)
        : Math.min((SIDE * LOGO_SHARE) / width, (SIDE * LOGO_SHARE) / height);
    const drawnWidth = width * scale;
    const drawnHeight = height * scale;
    context.drawImage(
      image,
      (SIDE - drawnWidth) / 2,
      (SIDE - drawnHeight) / 2,
      drawnWidth,
      drawnHeight,
    );
    return canvas.toDataURL("image/png").split(",")[1];
  } catch {
    return undefined;
  }
}

const drawn = new Map<string, Promise<string | undefined>>();

/** Each source drawn once per page. */
const pictureOf = (source: PictureSource) => {
  const key = JSON.stringify(source);
  let picture = drawn.get(key);
  if (!picture) {
    picture = drawPicture(source);
    drawn.set(key, picture);
  }
  return picture;
};

/**
 * The organisation's picture for the assistant on a host app's activity:
 * the theme's assistant avatar, else (or where the avatar does not draw) its
 * logo on the page's background, as it shows now. Drawn ahead while
 * `wanted`, so it is ready when a conversation starts; resolves to undefined
 * where there is none.
 */
export function useVoiceActivityPicture(
  wanted: boolean,
): () => Promise<string | undefined> {
  const themed = useOptionalTheme();
  const avatar = themed?.assetPaths.assistantAvatar ?? null;
  const logo = themed?.logoPath ?? null;
  const effectiveTheme = themed?.effectiveTheme;
  const sources = useMemo((): PictureSource[] => {
    if (!wanted) return [];
    return [
      ...(avatar ? [{ src: avatar, fit: "cover" as const }] : []),
      ...(logo
        ? [
            {
              src: logo,
              fit: "contain" as const,
              background: themeColor("--theme-bg-primary"),
            },
          ]
        : []),
    ];
    // The background follows the appearance the page shows now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, avatar, logo, effectiveTheme]);
  useEffect(() => {
    if (sources[0]) void pictureOf(sources[0]);
  }, [sources]);
  return useMemo(
    () => async () => {
      for (const source of sources) {
        const picture = await pictureOf(source);
        if (picture) return picture;
      }
      return undefined;
    },
    [sources],
  );
}
