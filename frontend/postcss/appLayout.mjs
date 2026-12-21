/**
 * In the mobile app the app, not the width, decides the page's arrangement:
 * it sets `data-app-layout` on the root element, "regular" (the phone's
 * layout, at any width) or "wide" (shell contract, `layout`). Every rule
 * behind a width media query follows it:
 *
 * - behind `min-width`, a rule applies only where the root is not "regular";
 * - behind `max-width`, a copy of the rule, without the width condition,
 *   applies where the root is "regular".
 *
 * Both guards are wrapped in :where(), so no rule gains weight. Without the
 * attribute (a browser, an older app) every rule applies as before. Width
 * queries with a comma, or with both bounds, are left alone.
 */

const REGULAR = '[data-app-layout="regular"]';
const NOT_REGULAR = `:not(${REGULAR})`;

/** Splits a selector list at its top-level commas. */
function splitSelectors(list) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < list.length; i += 1) {
    const char = list[i];
    if (char === "(" || char === "[") depth += 1;
    else if (char === ")" || char === "]") depth -= 1;
    else if (char === "," && depth === 0) {
      parts.push(list.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(list.slice(start).trim());
  return parts.filter(Boolean);
}

/** One selector, applying only where the root matches `condition`. */
function guardSelector(selector, condition) {
  const root = /^(:root|html)(?![\w-])/.exec(selector);
  if (root) {
    return `${root[1]}:where(${condition})${selector.slice(root[1].length)}`;
  }
  return `:where(:root${condition}) ${selector}`;
}

function guardRule(rule, condition) {
  rule.selector = splitSelectors(rule.selector)
    .map((selector) => guardSelector(selector, condition))
    .join(", ");
}

/** Guards the rules directly under `container`, through nested at-rules. */
function guardRules(container, condition) {
  container.each((node) => {
    if (node.type === "rule") guardRule(node, condition);
    else if (node.type === "atrule" && !/keyframes$/i.test(node.name)) {
      guardRules(node, condition);
    }
  });
}

const WIDTH = /\((min|max)-width\s*:[^)]*\)/gi;

/** "min", "max" or null for a media query's parameters. */
function widthBound(params) {
  if (params.includes(",")) return null;
  const bounds = new Set(
    [...params.matchAll(WIDTH)].map((m) => m[1].toLowerCase()),
  );
  return bounds.size === 1 ? [...bounds][0] : null;
}

/** The parameters without the width condition; empty when nothing is left. */
function withoutWidth(params) {
  return params
    .split(/\s+and\s+/i)
    .filter((part) => !new RegExp(WIDTH.source, "i").test(part))
    .join(" and ")
    .trim();
}

function insideWidthQuery(node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (
      parent.type === "atrule" &&
      parent.name === "media" &&
      widthBound(parent.params)
    ) {
      return true;
    }
  }
  return false;
}

/** @type {import('postcss').PluginCreator<void>} */
const appLayout = () => ({
  postcssPlugin: "erato-app-layout",
  OnceExit(root) {
    const queries = [];
    root.walkAtRules("media", (rule) => {
      if (widthBound(rule.params) && !insideWidthQuery(rule))
        queries.push(rule);
    });
    for (const query of queries) {
      // A width query inside a rule (CSS nesting) has no selectors of its
      // own; its declarations are the rule's.
      if (query.parent?.type === "rule") continue;
      if (widthBound(query.params) === "min") {
        guardRules(query, NOT_REGULAR);
        continue;
      }
      const copy = query.clone();
      guardRules(copy, REGULAR);
      const rest = withoutWidth(query.params);
      if (rest) {
        copy.params = rest;
        query.after(copy);
      } else {
        query.after(copy.nodes);
      }
    }
  },
});
appLayout.postcss = true;

export default appLayout;
