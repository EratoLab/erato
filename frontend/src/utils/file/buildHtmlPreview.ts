import { find, generate, parse as parseCss } from "css-tree";
import { defaultTreeAdapter, html, parse, serializeOuter } from "parse5";

import type { CssNode } from "css-tree";
import type { DefaultTreeAdapterTypes as Tree } from "parse5";

// Only the generated document goes into the sandbox. Never give the browser
// the original HTML, even for parsing (resource loads can start there).
const HEAD = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">`;
const elements = new Set(
  `html head body style main article section aside header footer nav div span a
  h1 h2 h3 h4 h5 h6 p br hr pre code blockquote q b strong i em u s small mark
  del ins sub sup abbr time address cite kbd samp var wbr bdi bdo
  ul ol li dl dt dd figure figcaption img
  table caption colgroup col thead tbody tfoot tr th td`.split(/\s+/),
);
const attributes = new Set(
  "class id lang dir title alt width height colspan rowspan scope span start reversed".split(
    " ",
  ),
);
const properties = new Set(
  `color background background-color display visibility opacity
  font font-family font-size font-weight font-style line-height letter-spacing
  text-align text-decoration text-transform text-indent vertical-align white-space
  overflow-wrap word-break list-style-type table-layout border-collapse border-spacing
  box-sizing width min-width max-width height min-height max-height
  margin padding border border-radius border-color border-style border-width
  flex flex-direction flex-wrap flex-grow flex-basis align-items justify-content
  gap grid-template-columns grid-template-rows grid-column grid-row`.split(
    /\s+/,
  ),
);
const functions = new Set(
  "rgb rgba hsl hsla calc min max clamp minmax repeat".split(" "),
);

function declarations(nodes: Iterable<CssNode>, onBlocked: () => void) {
  const output: string[] = [];
  for (const node of nodes) {
    if (node.type !== "Declaration") {
      if (node.type !== "Comment") onBlocked();
      continue;
    }
    const property = node.property.toLowerCase();
    if (
      !properties.has(property) &&
      !/^(margin|padding|border)-(left|right|top|bottom)$/.test(property)
    ) {
      onBlocked();
      continue;
    }
    if (
      find(
        node.value,
        (value) =>
          value.type === "Raw" ||
          value.type === "Url" ||
          (value.type === "Function" &&
            !functions.has(value.name.toLowerCase())),
      )
    ) {
      onBlocked();
      continue;
    }
    output.push(generate(node));
  }
  return output.join(";");
}

function stylesheet(text: string, onBlocked: () => void) {
  const sheet = parseCss(text);
  if (sheet.type !== "StyleSheet") return "";
  const rules: string[] = [];
  for (const rule of sheet.children) {
    if (rule.type === "Comment") continue;
    if (
      rule.type !== "Rule" ||
      rule.prelude.type !== "SelectorList" ||
      find(rule.prelude, (node) => node.type === "Raw")
    ) {
      onBlocked();
      continue;
    }
    const body = declarations(rule.block.children, onBlocked);
    if (body) rules.push(`${generate(rule.prelude)}{${body}}`);
  }
  // Style is a raw-text element, so the HTML serializer won't escape it.
  return rules.join("").replaceAll("<", "\\3c ");
}

// Inspect headers without decoding a bitmap or creating a browser resource.
function imagePixels(src: string): number {
  const prefix = /^data:image\/(png|jpeg);base64,/i.exec(src);
  if (!prefix) return 0;
  let bytes: string;
  try {
    bytes = globalThis.atob(src.slice(prefix[0].length));
  } catch {
    return 0;
  }
  const short = (i: number) =>
    bytes.charCodeAt(i) * 256 + bytes.charCodeAt(i + 1);
  if (prefix[1].toLowerCase() === "png") {
    if (!bytes.startsWith("\x89PNG\r\n\x1a\n\0\0\0\rIHDR")) return 0;
    const uint = (i: number) => short(i) * 65536 + short(i + 2);
    return uint(16) * uint(20);
  }
  if (short(0) !== 0xffd8) return 0;
  // Skip length-prefixed JPEG segments to the first supported frame header.
  let offset = 2;
  while (offset + 9 < bytes.length && bytes.charCodeAt(offset) === 0xff) {
    const marker = bytes.charCodeAt(offset + 1);
    const length = short(offset + 2);
    if (length < 2 || offset + 2 + length > bytes.length) break;
    if (marker >= 0xc0 && marker <= 0xc2 && length >= 8) {
      return short(offset + 5) * short(offset + 7);
    }
    offset += 2 + length;
  }
  return 0;
}

export interface HtmlPreviewResult {
  srcDoc: string;
  blockedContent: boolean;
}

export function buildHtmlPreview(
  source: string,
): HtmlPreviewResult | undefined {
  let blockedContent = false;
  function onBlocked() {
    blockedContent = true;
  }

  let remainingElements = 50_000;
  let openElements = 0;
  let remainingPixels = 16_000_000;
  let contentCount = 0;
  const styles: string[] = [];
  const doc = parse(source, {
    treeAdapter: {
      ...defaultTreeAdapter,
      onItemPush() {
        if (++openElements > 100) throw new Error("HTML nested too deeply");
      },
      onItemPop() {
        openElements--;
      },
      createElement(...args) {
        if (--remainingElements < 0) throw new Error("Too many HTML elements");
        return defaultTreeAdapter.createElement(...args);
      },
    },
  });

  function clean(parent: Tree.ParentNode, depth: number) {
    if (depth > 100) throw new Error("HTML nested too deeply");
    parent.childNodes = parent.childNodes.filter((node) => {
      if (node.nodeName === "#text" && "value" in node) {
        if (node.value.trim()) contentCount++;
        return true;
      }
      if (!("tagName" in node)) return false;
      // Doctypes, comments and ordinary head metadata are routinely omitted.
      // Only a refresh directive can navigate away from the document.
      if (node.tagName === "title") return false;
      if (node.tagName === "meta") {
        if (
          node.attrs.some(
            (attr) =>
              attr.name === "http-equiv" &&
              attr.value.trim().toLowerCase() === "refresh",
          )
        )
          onBlocked();
        return false;
      }
      if (node.namespaceURI !== html.NS.HTML || !elements.has(node.tagName)) {
        onBlocked();
        return false;
      }
      if (node.tagName === "style") {
        for (const child of node.childNodes) {
          if ("value" in child) styles.push(stylesheet(child.value, onBlocked));
        }
        return false;
      }
      node.attrs = node.attrs.filter((attr) => {
        if (attr.name === "style") {
          const parsed = parseCss(attr.value, { context: "declarationList" });
          if (parsed.type !== "DeclarationList") return false;
          attr.value = declarations(parsed.children, onBlocked);
          return Boolean(attr.value);
        }
        if (node.tagName === "img" && attr.name === "src") {
          const pixels = imagePixels(attr.value);
          if (!pixels || pixels > remainingPixels) {
            onBlocked();
            return false;
          }
          remainingPixels -= pixels;
          contentCount++;
          return true;
        }
        if (node.tagName === "img" && attr.name === "alt" && attr.value.trim())
          contentCount++;
        // Ignore descriptive attributes such as data-* and aria-*.
        if (
          /^(on.+|href|srcset|background|contenteditable|hidden)$/.test(
            attr.name,
          )
        )
          onBlocked();
        return attributes.has(attr.name);
      });
      // Without a permitted source let the browser display the alt text.
      if (node.tagName === "img") {
        return node.attrs.some(
          (attr) => attr.name === "src" || attr.name === "alt",
        );
      }
      clean(node, depth + 1);
      return true;
    });
  }

  clean(doc, 0);
  const root = doc.childNodes.find((n) => n.nodeName === "html");
  const body =
    root &&
    "childNodes" in root &&
    root.childNodes.find((n) => n.nodeName === "body");
  if (!body || contentCount === 0) return undefined;
  const srcDoc =
    HEAD +
    "<style>" +
    styles.join("\n") +
    "</style></head>" +
    serializeOuter(body) +
    "</html>";
  return { srcDoc, blockedContent };
}
