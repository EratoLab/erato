export const TEXT_PREVIEW_BYTES = 256 * 1024;

export interface TextSource {
  text: string;
  truncated: boolean;
}

export async function readTextPreview(
  response: Response,
  limit = TEXT_PREVIEW_BYTES,
): Promise<TextSource> {
  if (!response.ok || !response.body) throw new Error("Cannot read preview");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let remaining = limit;
  let text = "";
  try {
    // At exactly the limit read once more to distinguish EOF from truncation.
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { text: text + decoder.decode(), truncated: false };
      const part = value.subarray(0, remaining);
      if (part.includes(0)) throw new Error("Binary content");
      text += decoder.decode(part, { stream: true });
      // Don't flush a partial UTF-8 character at the artificial boundary.
      if (value.length > remaining) return { text, truncated: true };
      remaining -= part.length;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}
