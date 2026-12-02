import stringWidth from "string-width";

// Convert the browser-visible selection. Office also publishes a rendering of
// the entire selection as a file, even when the selection is just text.
interface Resource {
  file?: File;
  label: string;
}

function clipboardFile(bytes: Uint8Array<ArrayBuffer>, mime: string) {
  // Word sometimes labels JPEG data as image/png in its HTML fallback.
  if (bytes[0] === 0xff && bytes[1] === 0xd8) mime = "image/jpeg";
  const extension = mime === "image/jpeg" ? "jpg" : mime.split("/")[1];
  return new File(
    [bytes],
    `${mime.startsWith("image/") ? "image" : "attachment"}.${extension}`,
    { type: mime },
  );
}

function inlineFile(src: string) {
  const match = /^data:([\w.+-]+\/[\w.+-]+);base64,([\s\S]+)$/i.exec(src);
  if (!match) return;
  try {
    return clipboardFile(
      Uint8Array.from(window.atob(match[2]), (c) => c.charCodeAt(0)),
      match[1],
    );
  } catch {
    return undefined;
  }
}

// Word's shppict contains the original PNG/JPEG. The following nonshppict
// group may contain a metafile preview of the same image.
function rtfPictures(rtf: string) {
  const pictures: File[] = [];
  for (const group of rtf.split(/\{\\pict\b/).slice(1)) {
    const data =
      /\\(png|jpeg)blip\b(?:\\[a-z]+-?\d*)*\s*(?:\{\\\*\\blipuid\s+[\da-f\s]+\})?\s*([\da-f\s]+)\}/i.exec(
        group,
      );
    if (!data) continue;
    const hex = data[2].replace(/\s/g, "");
    if (!hex || hex.length % 2) continue;
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    pictures.push(clipboardFile(bytes, `image/${data[1]}`));
  }
  return pictures;
}

function escapeLabel(text: string) {
  return text.replace(/[\\[\]]/g, "\\$&");
}

function renderTable(table: HTMLTableElement, resources: Map<Element, string>) {
  const rows = Array.from(table.rows, (row) =>
    Array.from(row.cells).flatMap((cell) => [
      renderNode(cell, resources)
        .trim()
        .replace(/ *\n+ */g, "<br>")
        // Keep the escapes already emitted for Markdown link labels.
        .replace(/\\[\\[\]]|[\\|]/g, (match) =>
          match.length === 2 ? match : "\\" + match,
        ),
      ...Array<string>(cell.colSpan - 1).fill(""),
    ]),
  );
  if (!rows.length) return "";
  const widths: number[] = [];
  for (const row of rows) {
    row.forEach((cell, column) => {
      widths[column] = Math.max(widths[column] ?? 3, stringWidth(cell));
    });
  }
  const lines = rows.map((row) => {
    const cells = widths.map((width, column) => {
      const cell = row[column] ?? "";
      return cell + " ".repeat(width - stringWidth(cell));
    });
    return `| ${cells.join(" | ")} |`;
  });
  lines.splice(
    1,
    0,
    `| ${widths.map((width) => "-".repeat(width)).join(" | ")} |`,
  );
  return "\n\n" + lines.join("\n") + "\n\n";
}

function renderNode(node: Node, resources: Map<Element, string>): string {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? "";
    if (
      !text.trim() &&
      ((node.parentNode?.nodeType === Node.DOCUMENT_FRAGMENT_NODE &&
        /[\r\n]/.test(text)) ||
        node.parentElement?.matches("ul,ol"))
    )
      return "";
    const normalized = text.replace(/\s+/g, " ");
    return node.previousSibling instanceof HTMLBRElement
      ? normalized.trimStart()
      : normalized;
  }
  if (node.nodeType === Node.COMMENT_NODE) return "";
  const children = () =>
    Array.from(node.childNodes, (child) => renderNode(child, resources)).join(
      "",
    );
  if (!(node instanceof Element)) return children();
  const reference = resources.get(node);
  if (reference !== undefined) return reference;
  const tag = node.tagName.toLowerCase();
  if (["style", "script", "head", "title", "xml", "link", "meta"].includes(tag))
    return "";
  if (tag === "br") return "\n";
  if (node instanceof HTMLTableElement) return renderTable(node, resources);
  const style = node.getAttribute("style") ?? "";
  if (/mso-list:\s*ignore/i.test(style)) return "";
  if (/mso-tab-count:/i.test(style)) return "\t";
  const body = children();
  if (!body.trim()) return body;
  const level = /mso-list:[^;]*?level(\d+)/i.exec(style);
  if (level && tag === "p") {
    const marker =
      node.querySelector('[style*="Ignore" i]')?.textContent?.trim() ?? "";
    return (
      "\n" +
      "    ".repeat(Math.min(9, Math.max(0, Number(level[1]) - 1))) +
      (/^\d+[.)]/.exec(marker)?.[0] ?? "-") +
      " " +
      body.trim() +
      (node.nextElementSibling?.matches('p[style*="mso-list:" i]')
        ? ""
        : "\n\n")
    );
  }
  if (tag === "li") {
    const parent = node.parentElement;
    const marker =
      parent?.tagName === "OL"
        ? `${(Number(parent.getAttribute("start")) || 1) + Array.from(parent.children).indexOf(node)}.`
        : "-";
    let level = 0;
    for (let p = parent?.parentElement; p; p = p.parentElement)
      if (p.tagName === "LI") level++;
    return "\n" + "    ".repeat(level) + marker + " " + body.trim() + "\n";
  }
  if (tag === "p" || tag === "div") return "\n\n" + body.trim() + "\n\n";
  if (/^h[1-6]$/.test(tag))
    return "\n\n" + "#".repeat(Number(tag[1])) + " " + body.trim() + "\n\n";
  if (tag === "a") {
    const href = node.getAttribute("href")?.trim();
    if (href && /^(https?:\/\/|mailto:)/i.test(href))
      return `[${escapeLabel(body)}](${href.replace(/[()\s<>]/g, encodeDestinationChar)})`;
  }
  let marker = "";
  if (
    tag === "b" ||
    tag === "strong" ||
    /(?:^|;)\s*font-weight:\s*(bold|[7-9]00)/i.test(style)
  )
    marker += "**";
  if (
    tag === "i" ||
    tag === "em" ||
    /(?:^|;)\s*font-style:\s*italic/i.test(style)
  )
    marker += "*";
  if (tag === "s" || tag === "del" || tag === "strike") marker += "~~";
  if (marker)
    return body.replace(
      /^(\s*)([\s\S]*?)(\s*)$/,
      (_, before: string, value: string, after: string) =>
        before + marker + value + marker.split("").reverse().join("") + after,
    );
  return body;
}

function encodeDestinationChar(char: string) {
  return "%" + char.charCodeAt(0).toString(16);
}

export function readClipboardSelection(data: DataTransfer) {
  const html = data.getData("text/html");
  const plain = data.getData("text/plain").replace(/\r\n?/g, "\n");
  const hasRtf = Array.from(data.types).includes("text/rtf");
  const files = Array.from(data.items)
    .filter((i) => i.kind === "file")
    .map((i) => i.getAsFile())
    .filter((f): f is File => !!f);
  if (!files.length) files.push(...Array.from(data.files));
  const office =
    /schemas-microsoft-com:office|\bmso-|class=["']?Mso|Microsoft (Word|Excel)/i.test(
      html,
    );
  if (!office && !hasRtf && !files.length && !/<table\b/i.test(html))
    return null;

  // A template keeps imported markup inert, including remote image URLs.
  const template = document.createElement("template");
  const fragment =
    /<!--StartFragment-->([\s\S]*?)<!--EndFragment-->/i.exec(html)?.[1] ?? html;
  // Excel puts the fragment markers inside the table, around the selected rows.
  template.innerHTML = /^\s*<(?:col|thead|tbody|tr)\b/i.test(fragment)
    ? `<table>${fragment}</table>`
    : fragment;
  const elements = Array.from(
    template.content.querySelectorAll("img,object,embed,a[href]"),
  ).filter(
    (el) =>
      el.tagName !== "A" ||
      /^(cid:|file:|data:)/i.test(el.getAttribute("href") ?? ""),
  );
  // A selected Word drawing can carry its editable label only in conditional VML.
  const textBox = /<v:textbox\b[^>]*>([\s\S]*?)<\/v:textbox>/i.exec(html);
  let shapeText = "";
  if (textBox && !plain.trim()) {
    const shape = document.createElement("template");
    shape.innerHTML = textBox[1];
    shapeText = (shape.content.textContent ?? "").replace(/\s+/g, " ").trim();
  }
  const bare = renderNode(template.content, new Map()).trim();
  const objectsOnly = !bare && !plain.trim();
  const resources: Resource[] = [];
  const locations = new Map<Element, number>();
  const bySource = new Map<string, number>();
  const imageCount = elements.filter((el) => el.tagName === "IMG").length;
  const pictures = imageCount ? rtfPictures(data.getData("text/rtf")) : [];
  let imageIndex = 0;
  for (const element of elements) {
    if (element.parentElement?.closest("object")) continue;
    const src =
      element.getAttribute("src") ??
      element.getAttribute("data") ??
      element.getAttribute("href") ??
      "";
    const image = element.tagName === "IMG";
    const original =
      image && pictures.length === imageCount
        ? pictures[imageIndex++]
        : undefined;
    const previous = src ? bySource.get(src) : undefined;
    if (previous !== undefined) {
      locations.set(element, previous);
      continue;
    }
    const filename = src.split(/[/:]/).pop();
    const file =
      original ??
      inlineFile(src) ??
      files.find((f) => f.name === filename) ??
      (objectsOnly && elements.length === 1
        ? (files.find((f) => f.type.startsWith("image/")) ?? files[0])
        : undefined);
    const index =
      resources.push({
        file,
        label:
          element.getAttribute("alt") ?? (element.textContent ?? "").trim(),
      }) - 1;
    locations.set(element, index);
    if (src) bySource.set(src, index);
  }
  if (!elements.length && objectsOnly) {
    // A clipboard image may arrive as image.png, image.jpg and a PDF of
    // the same selection. Keep distinct named files in a multi-file paste.
    const stems = new Set(
      files.map((file) => file.name.replace(/\.[^.]*$/, "")),
    );
    const formats = new Set(files.map((file) => file.type));
    const preferred =
      files.find((file) => file.type === "image/png") ??
      files.find((file) => file.type.startsWith("image/"));
    const alternateFormats =
      preferred &&
      stems.size === 1 &&
      formats.size === files.length &&
      files.every(
        (file) =>
          file.type.startsWith("image/") || file.type === "application/pdf",
      );
    for (const file of alternateFormats ? [preferred] : files) {
      resources.push({ file, label: "" });
    }
  }

  return {
    resources,
    markdown(uploaded: ReadonlyMap<File, { id: string; filename: string }>) {
      const refs = resources.map(({ file, label }) => {
        const item = file && uploaded.get(file);
        if (!item) return label;
        return `${file.type.startsWith("image/") ? "!" : ""}[${escapeLabel(label || item.filename)}](erato-file://${item.id})`;
      });
      const mapped = new Map(Array.from(locations, ([el, i]) => [el, refs[i]]));
      const rendered = renderNode(template.content, mapped)
        .replace(/\n(?: *\n){2,}/g, "\n\n")
        .trim();
      if (!elements.length)
        return [rendered || plain, ...refs].filter(Boolean).join("\n\n");
      // Equations can expose only a picture in HTML and the equation in text.
      return [shapeText || (!bare ? plain.trim() : ""), rendered]
        .filter(Boolean)
        .join("\n\n");
    },
  };
}
