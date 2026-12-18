/**
 * A smaller copy of a picture, in its own format, of at most `maxBytes`; null where the web view
 * cannot decode or encode it, or no size it tries fits.
 */
export type PictureShrinker = (
  bytes: Uint8Array,
  extension: string,
  maxBytes: number,
) => Promise<Uint8Array | null>;

const TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
};
/** Longest edges tried, largest first: a preview needs no more than a screen's width. */
const EDGES = [1920, 1600, 1280, 1024, 800, 640, 480];
const JPEG_QUALITIES = [0.82, 0.7];
/** Decoding more pixels than this could take the pane's memory; such a picture keeps its fill. */
const MAX_PIXELS = 60_000_000;

type Surface = {
  width: number;
  height: number;
  getContext(kind: "2d"): unknown;
};

function surface(width: number, height: number): Surface | null {
  if (typeof OffscreenCanvas !== "undefined")
    return new OffscreenCanvas(width, height);
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

async function encode(
  target: Surface,
  type: string,
  quality?: number,
): Promise<Blob | null> {
  const offscreen = target as unknown as {
    convertToBlob?: (options: {
      type: string;
      quality?: number;
    }) => Promise<Blob>;
  };
  if (typeof offscreen.convertToBlob === "function")
    return offscreen.convertToBlob({ type, quality });
  const canvas = target as unknown as HTMLCanvasElement;
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/** Decodes with the web view's own image codecs and draws smaller copies until one fits. */
export const browserPictureShrinker: PictureShrinker = async (
  bytes,
  extension,
  maxBytes,
) => {
  const type = TYPES[extension.toLowerCase()];
  const decode = globalThis.createImageBitmap;
  if (!type || typeof decode !== "function") return null;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await decode(new Blob([new Uint8Array(bytes)], { type }));
    const { width, height } = bitmap;
    if (!width || !height || width * height > MAX_PIXELS) return null;
    const longest = Math.max(width, height);
    for (const edge of EDGES) {
      if (edge > longest && edge !== EDGES[0]) continue;
      const scale = Math.min(1, edge / longest);
      const w = Math.max(1, Math.round(width * scale));
      const h = Math.max(1, Math.round(height * scale));
      const target = surface(w, h);
      const context = target?.getContext("2d") as
        | CanvasRenderingContext2D
        | null
        | undefined;
      if (!target || !context) return null;
      context.drawImage(bitmap, 0, 0, w, h);
      for (const quality of type === "image/jpeg"
        ? JPEG_QUALITIES
        : [undefined]) {
        const blob = await encode(target, type, quality);
        if (!blob || blob.type !== type) return null;
        if (blob.size <= maxBytes)
          return new Uint8Array(await blob.arrayBuffer());
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
};
