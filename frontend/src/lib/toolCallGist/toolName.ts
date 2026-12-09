import { t } from "@lingui/core/macro";

import { getOptionalTranslation } from "@/hooks/i18n";

import { isRecord } from "./serverText";

import type { ToolUse } from "@/lib/generated/v1betaApi/v1betaApiSchemas";

/**
 * The tool a call ran, as its server names it. The model calls an MCP tool
 * by a name qualified with its server when another server or one of Erato's
 * own tools has the same name; the call's display then carries the tool's
 * own name, which is the one to show.
 */
export const shownToolName = (
  part: Pick<ToolUse, "tool_name" | "display">,
): string => {
  const display: unknown = part.display;
  const own =
    isRecord(display) && typeof display.tool_name === "string"
      ? display.tool_name
      : "";
  return own.length > 0 ? own : (part.tool_name ?? "");
};

/** A machine name's words: split on `_`, `-` and whitespace. */
const toolNameWords = (name: string): string =>
  name
    .split(/[_\-\s]+/)
    .filter((word) => word.length > 0)
    .join(" ");

/**
 * A machine name as words with a capital first letter, the rule the backend
 * names an MCP server by when it has no display name (`tidy_mcp_server_id`).
 */
export const tidyToolName = (name: string): string => {
  const words = toolNameWords(name);
  return words.length > 0
    ? words.charAt(0).toUpperCase() + words.slice(1)
    : name;
};

const textOf = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim().length > 0 ? value : undefined;

type TitledDisplay = {
  title?: string;
  title_translation_id?: string | null;
};

/**
 * A display's title, translated when the operator configured it; `fallback`
 * when there is no title.
 */
export const displayTitleOf = <F extends string | undefined = undefined>(
  display: TitledDisplay | null | undefined,
  fallback?: F,
): string | F => {
  const id = display?.title_translation_id;
  return (
    (id ? getOptionalTranslation(id) : null) ??
    display?.title ??
    (fallback as F)
  );
};

type NamedPart = Pick<ToolUse, "tool_name" | "display">;

/** The title a call's tool has of its own, when it says more than its name. */
export const ownToolTitle = (part: NamedPart): string | undefined => {
  const display: unknown = part.display;
  if (!isRecord(display) || typeof display.title !== "string") {
    return undefined;
  }
  const title = textOf(displayTitleOf(display));
  return title !== undefined && title !== shownToolName(part)
    ? title
    : undefined;
};

/** The name a step shows for its tool; empty when the call names none. */
export const friendlyToolName = (part: NamedPart): string => {
  const name = shownToolName(part);
  return ownToolTitle(part) ?? (name ? tidyToolName(name) : "");
};

const clientNamespaceOf = (part: NamedPart): string | undefined => {
  const display: unknown = part.display;
  return isRecord(display) ? textOf(display.client_namespace) : undefined;
};

/** The name content gives a client tool's namespace, if any. */
const clientSourceName = (part: NamedPart): string | undefined => {
  const namespace = clientNamespaceOf(part);
  return namespace === undefined ? undefined : namespaceName(namespace);
};

// The hosts Erato's own client tools run in, named the way their users know
// them; product names, so they stay as they are in every language.
/* eslint-disable lingui/no-unlocalized-strings -- product names */
const BUILT_IN_NAMESPACE_NAMES: Record<string, string> = {
  word: "Word",
  outlook: "Outlook",
  powerpoint: "PowerPoint",
  excel: "Excel",
  desktop: "Erato Desktop",
};
/* eslint-enable lingui/no-unlocalized-strings */

const namespaceName = (namespace: string): string | undefined =>
  getOptionalTranslation(
    // eslint-disable-next-line lingui/no-unlocalized-strings -- catalog id
    `client_tools.namespaces.${namespace}.display_name`,
  ) ??
  (Object.hasOwn(BUILT_IN_NAMESPACE_NAMES, namespace)
    ? BUILT_IN_NAMESPACE_NAMES[namespace]
    : undefined);

/**
 * Where a client tool's calls ran: the name content gives its namespace, the
 * host of one of Erato's own namespaces, else this device.
 */
export const clientNamespaceLabel = (namespace: string | undefined): string =>
  (namespace ? namespaceName(namespace) : undefined) ??
  t({ id: "clientToolApproval.thisDevice", message: "This device" });

const serverNameOf = (part: NamedPart): string | undefined => {
  const display: unknown = part.display;
  return isRecord(display) ? textOf(display.server_name) : undefined;
};

/** The source a step's row names: its MCP server, or its client tools' name. */
export const rowSourceName = (part: NamedPart): string | undefined =>
  serverNameOf(part) ?? clientSourceName(part);

export type ToolSourceKind = "mcp" | "client" | "other";

export type CounterSource =
  | { kind: "mcp" | "client"; name: string }
  | { kind: "other"; name?: undefined };

/**
 * Where a summary counts a call. Erato's own tools, delegations and client
 * calls stored without a display have no source to name.
 */
export const counterSourceOf = (part: NamedPart): CounterSource => {
  const server = serverNameOf(part);
  if (server !== undefined) return { kind: "mcp", name: server };
  const namespace = clientNamespaceOf(part);
  if (namespace !== undefined) {
    return { kind: "client", name: clientNamespaceLabel(namespace) };
  }
  return { kind: "other" };
};
