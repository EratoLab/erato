import { KEPT_HTML_START, KEPT_TEXT_START } from "./outlookDraftBoundaries";

// Only carry concrete family names and absolute sizes. Do not copy a style
// attribute, a CSS variable, a theme rule, or a size relative to the editor.
function fontAt(element: HTMLElement | null) {
  let family = "";
  let size = "";
  for (let el = element; el; el = el.parentElement) {
    family ||= el.style?.fontFamily;
    size ||= el.style?.fontSize;
    if (family && size) break;
  }
  if (
    !family ||
    !/^[\p{L}\p{N} '"_,-]+$/u.test(family) ||
    /^(inherit|initial|revert|revert-layer|unset)$/i.test(family) ||
    !/^\d+(?:\.\d+)?(?:pt|px)$/.test(size) ||
    parseFloat(size) <= 0
  ) {
    return;
  }
  return { family, size };
}

// An empty selection carries no caret position. Only trust an explicit font
// shared by every run (including the blank line Outlook leaves for typing).
function composeFont(bodyHtml: string) {
  const { body } = new DOMParser().parseFromString(bodyHtml, "text/html");
  if (!body.hasChildNodes()) return fontAt(body);
  const boundary = body.querySelector(
    `${KEPT_HTML_START}, blockquote, hr, .signature, [id="signature" i], [id^="x_Signature" i], [id="x_divRplyFwdMsg" i], [style*="border-top: solid" i]`,
  );
  const walker = body.ownerDocument.createTreeWalker(
    body,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
  );
  let font: ReturnType<typeof fontAt>;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node === boundary) break;
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? "";
      if (!text.trim() && !text.includes("\u00a0")) continue;
      if (KEPT_TEXT_START.test(text.trimStart())) break;
    } else if (
      !(node instanceof HTMLElement) ||
      !node.matches("br, p:empty, div:empty, span:empty")
    ) {
      continue;
    }
    const next = fontAt(
      node instanceof HTMLElement ? node : node.parentElement,
    );
    if (
      !next ||
      (font && (next.family !== font.family || next.size !== font.size))
    ) {
      return;
    }
    font = next;
  }
  return font;
}

const BLOCK_TAG_RE = /<(?:p|div|ul|ol|table|blockquote|h[1-6]|pre|hr)\b/i;

/** A single paragraph should never split the paragraph containing the caret.
 * For rich messages, keep consecutive paragraphs in that same run as well. */
export function inlineParagraphs(clean: string, multiple: boolean): string {
  if (!clean.trimStart().startsWith("<p>")) return clean;
  const { body } = new DOMParser().parseFromString(clean, "text/html");
  const paragraphs: string[] = [];
  for (const node of body.childNodes) {
    if (node.nodeType === Node.TEXT_NODE && !node.textContent?.trim()) continue;
    if (
      !(node instanceof HTMLParagraphElement) ||
      (!multiple && paragraphs.length)
    ) {
      return clean;
    }
    paragraphs.push(node.innerHTML);
  }
  return paragraphs.join("<br><br>");
}

/** Some editors drop inline CSS on paste. Keep the fragment usable without
 * this hint and never attach any of Outlook's original DOM to the insertion. */
export function withComposeFont(clean: string, bodyHtml: string): string {
  const font = composeFont(bodyHtml);
  if (!font) return clean;
  const wrapper = document.createElement(
    BLOCK_TAG_RE.test(clean) ? "div" : "span",
  );
  wrapper.style.fontFamily = font.family;
  wrapper.style.fontSize = font.size;
  wrapper.innerHTML = clean;
  return wrapper.outerHTML;
}
