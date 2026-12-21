import { toText } from "hast-util-to-text";

import type { Element, ElementContent, Root, RootContent } from "hast";

/** One source a footnote names: its link, or only its text when it has none. */
export interface CitationSource {
  href: string | null;
  title: string;
}

// eslint-disable-next-line lingui/no-unlocalized-strings
const CITATION_SOURCES_PROPERTY = "dataCitationSources";

const DEFINITION_ID = /^(?:user-content-)*fn-(.+)$/;
const REFERENCE_HREF = /^#?(?:user-content-)*fn-(.+)$/;

type Parent = Root | Element;

const isElement = (node: RootContent | ElementContent): node is Element =>
  node.type === "element";

const isFootnoteSection = (node: Element) =>
  node.tagName === "section" && node.properties.dataFootnotes !== undefined;

const isBackReference = (node: Element) =>
  node.properties.dataFootnoteBackref !== undefined;

const elementsIn = (node: Element): Element[] =>
  node.children
    .filter(isElement)
    .flatMap((child) => [child, ...elementsIn(child)]);

const withoutBackReferences = (node: Element): Element => ({
  ...node,
  children: node.children
    .filter((child) => !isElement(child) || !isBackReference(child))
    .map((child) => (isElement(child) ? withoutBackReferences(child) : child)),
});

const sourcesOfDefinition = (item: Element): CitationSource[] => {
  const links = elementsIn(item).filter(
    (node) =>
      node.tagName === "a" &&
      !isBackReference(node) &&
      typeof node.properties.href === "string",
  );
  if (links.length > 0) {
    return links.map((link) => ({
      href: link.properties.href as string,
      title: toText(link).trim(),
    }));
  }
  const title = toText(withoutBackReferences(item)).trim();
  return title ? [{ href: null, title }] : [];
};

/** The footnote key a `sup` marker points at, or null for any other node. */
const referenceKey = (node: RootContent | ElementContent): string | null => {
  if (!isElement(node) || node.tagName !== "sup") return null;
  const link = node.children.find(isElement);
  if (link?.tagName !== "a" || link.properties.dataFootnoteRef === undefined) {
    return null;
  }
  const href = link.properties.href;
  return typeof href === "string"
    ? (REFERENCE_HREF.exec(href)?.[1] ?? null)
    : null;
};

const isBlank = (node: RootContent | ElementContent) =>
  node.type === "text" && node.value.trim() === "";

const collectDefinitions = (
  parent: Parent,
  definitions: Map<string, CitationSource[]>,
) => {
  parent.children = parent.children.filter((child) => {
    if (!isElement(child)) return true;
    if (isFootnoteSection(child)) {
      for (const item of elementsIn(child)) {
        const key =
          item.tagName === "li" && typeof item.properties.id === "string"
            ? DEFINITION_ID.exec(item.properties.id)?.[1]
            : undefined;
        if (key) definitions.set(key, sourcesOfDefinition(item));
      }
      return false;
    }
    collectDefinitions(child, definitions);
    return true;
  });
};

const chipFor = (sources: CitationSource[]): Element => ({
  type: "element",
  tagName: "span",
  properties: { [CITATION_SOURCES_PROPERTY]: JSON.stringify(sources) },
  children: [],
});

// A chip is an inline box, and a line may break before one: it would start
// the next line, away from the word it cites. A short element such as a bold
// date stays with it too; a longer one may still wrap.
const KEPT_ELEMENT_LENGTH = 30;

const keepWithPrevious = (
  children: (RootContent | ElementContent)[],
  chip: Element,
): RootContent | ElementContent => {
  const previous = children.at(-1);
  let kept: ElementContent | null = null;
  if (previous?.type === "text") {
    const match = /(\S+)\s*$/.exec(previous.value);
    if (match) {
      previous.value = previous.value.slice(0, match.index);
      if (previous.value === "") children.pop();
      kept = { type: "text", value: match[1] };
    }
  } else if (
    previous?.type === "element" &&
    toText(previous).length <= KEPT_ELEMENT_LENGTH
  ) {
    children.pop();
    kept = previous;
  }
  if (!kept) return chip;
  return {
    type: "element",
    tagName: "span",
    properties: { className: ["whitespace-nowrap"] },
    children: [kept, chip],
  };
};

const groupReferences = (
  parent: Parent,
  definitions: Map<string, CitationSource[]>,
) => {
  const children: (RootContent | ElementContent)[] = [];
  let index = 0;
  while (index < parent.children.length) {
    const child = parent.children[index];
    const key = referenceKey(child);
    if (key === null || !definitions.has(key)) {
      if (isElement(child)) groupReferences(child, definitions);
      children.push(child);
      index += 1;
      continue;
    }

    const keys = [key];
    let next = index + 1;
    for (;;) {
      let after = next;
      while (
        after < parent.children.length &&
        isBlank(parent.children[after])
      ) {
        after += 1;
      }
      const nextKey =
        after < parent.children.length
          ? referenceKey(parent.children[after])
          : null;
      if (nextKey === null || !definitions.has(nextKey)) break;
      keys.push(nextKey);
      next = after + 1;
    }

    const seen = new Set<string>();
    const sources = keys
      .flatMap((groupKey) => definitions.get(groupKey) ?? [])
      .filter((source) => {
        const identity = source.href ?? `text:${source.title}`;
        if (seen.has(identity)) return false;
        seen.add(identity);
        return true;
      });
    // Footnotes without text drop their markers, whose list is gone.
    if (sources.length > 0) {
      children.push(keepWithPrevious(children, chipFor(sources)));
    }
    index = next;
  }
  parent.children = children;
};

/**
 * Turns footnote markers into citation chips: markers that follow each other
 * become one chip, and the footnote list under the answer is dropped. Runs
 * after sanitizing, on the footnotes remark-gfm made.
 */
export function rehypeCitationChips() {
  return (tree: Root) => {
    const definitions = new Map<string, CitationSource[]>();
    collectDefinitions(tree, definitions);
    if (definitions.size > 0) groupReferences(tree, definitions);
  };
}

/** The sources a chip placeholder carries, or null for any other element. */
export const citationSourcesOf = (
  properties: Element["properties"] | undefined,
): CitationSource[] | null => {
  const value = properties?.[CITATION_SOURCES_PROPERTY];
  if (typeof value !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? (parsed as CitationSource[]) : null;
  } catch {
    return null;
  }
};
