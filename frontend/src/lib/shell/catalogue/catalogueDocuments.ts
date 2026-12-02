/* eslint-disable lingui/no-unlocalized-strings -- document names */
import { drawIcons } from "@/lib/shell/icons/namedIcons";

import { catalogueDrawn } from "./catalogueIcon";

import type { Drawn } from "@/lib/shell/icons/namedIcons";

/** A method's or an event's name without its capability. */
const short = (name: string) => name.slice(name.indexOf(".") + 1);

/**
 * The catalogue's document names, the same in every capability's: the
 * app's tests ask for documents by them.
 */
export const documentName = {
  /** `<method>.<case>`, or `<method>`: a call of the page's. */
  request: (method: string, kase?: string) =>
    kase ? `${short(method)}.${kase}` : short(method),
  /** `app.<method>.<case>`: the app's answer to a call. */
  result: (method: string, kase: string) => `app.${short(method)}.${kase}`,
  /** `app.event.<event>`, or with `.<case>`: what the app tells the page. */
  event: (event: string, kase?: string) =>
    `app.event.${short(event)}${kase ? `.${kase}` : ""}`,
};

/**
 * A piece's two answers to `set`: drawn, and what an app that does not draw
 * the field at `unsupportedPath` answers.
 */
export const setResultDocuments = <Method extends string>(
  method: Method,
  unsupportedPath: string,
) => [
  {
    name: documentName.result(method, "set"),
    document: { result: method, value: { set: true as const } },
  },
  {
    name: documentName.result(method, "unsupported"),
    document: {
      result: method,
      value: { set: false as const, unsupported: [unsupportedPath] },
    },
  },
];

/** An event the app sends, named by `kase` where one event has several. */
export const eventDocument = <const Message extends { event: string }>(
  document: Message,
  kase?: string,
) => ({ name: documentName.event(document.event, kase), document });

/** The page's calls that take no parameters. */
export const requestDocuments = <Method extends string>(...methods: Method[]) =>
  methods.map((method) => ({
    name: documentName.request(method),
    document: { method },
  }));

/** A piece's `set`, as the catalogue holds it. */
interface SetDocument<Method extends string, Params> {
  name: string;
  document: { method: Method; params: Params };
}

/**
 * The `set` each fixture describes, with every icon drawn, and `fixtures`
 * naming each fixture's document, or null where the piece stays web. The
 * `undrawn` fixture is also described with no icon drawn yet, as the page
 * sends it before its drawings are ready: the schema test then holds every
 * icon to being one a description may go without.
 */
export function fixtureDocuments<
  Method extends string,
  Fixture extends string,
  State,
  Described,
>({
  method,
  fixtures,
  describe,
  undrawn,
}: {
  method: Method;
  fixtures: Record<Fixture, State>;
  describe: (state: State) => Described | null;
  undrawn: NoInfer<Fixture>;
}): {
  documents: SetDocument<Method, Drawn<Described>>[];
  fixtures: Record<string, string | null>;
} {
  const documents: SetDocument<Method, Drawn<Described>>[] = [];
  const names: Record<string, string | null> = {};
  const add = (name: string, params: Drawn<Described>) =>
    documents.push({ name, document: { method, params } });
  for (const [fixture, state] of Object.entries(fixtures) as [
    Fixture,
    State,
  ][]) {
    const described = describe(state);
    const name = described ? documentName.request(method, fixture) : null;
    names[fixture] = name;
    if (described && name) add(name, drawIcons(described, catalogueDrawn));
  }
  const bare = describe(fixtures[undrawn]);
  if (!bare) throw new Error(`The ${undrawn} fixture keeps the web piece.`);
  add(
    documentName.request(method, "iconsNotDrawn"),
    drawIcons(bare, () => undefined),
  );
  return { documents, fixtures: names };
}
