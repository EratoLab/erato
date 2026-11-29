import { describe, expect, it } from "vitest";

import { schemaChecks } from "@/lib/shell/catalogue/schemaChecks";
import { menuRuleViolations } from "@/lib/shell/menus/menuRules";

import type { CapabilityCatalogue } from "@/lib/shell/catalogue/capabilityCatalogue";
import type { ShellMenuItem } from "@/lib/shell/contract/systemMenus";

type Schema = Parameters<typeof schemaChecks>[0];

/** Where an array of objects with ids has one twice, as JSON paths. */
function repeatedIds(value: unknown, at = ""): string[] {
  if (Array.isArray(value)) {
    const ids = value.map((element) =>
      typeof element === "object" && element !== null
        ? (element as { id?: unknown }).id
        : undefined,
    );
    const repeated =
      ids.every((id) => typeof id === "string") &&
      new Set(ids).size !== ids.length
        ? [at]
        : [];
    return [
      ...repeated,
      ...value.flatMap((element, index) =>
        repeatedIds(element, `${at}[${index}]`),
      ),
    ];
  }
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, field]) =>
    repeatedIds(field, `${at}.${key}`),
  );
}

/** Every menu a document holds, by where it sits: the lists named `items`. */
function menusIn(value: unknown, at = ""): [string, ShellMenuItem[]][] {
  if (Array.isArray(value)) {
    return value.flatMap((element, index) =>
      menusIn(element, `${at}[${index}]`),
    );
  }
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, field]) => [
    ...(key === "items" && Array.isArray(field)
      ? [[`${at}.items`, field as ShellMenuItem[]] as [string, ShellMenuItem[]]]
      : []),
    ...menusIn(field, `${at}.${key}`),
  ]);
}

/**
 * The properties that break the naming the page and these tests rely on: a
 * field is called `icon` or ends in `Icon` exactly where it holds an icon
 * (`drawIcons` draws by it), and is called `items` exactly where it holds a
 * menu's entries (the menu rules below find menus by it).
 */
function fieldNaming(schema: unknown): string[] {
  const breaks: string[] = [];
  const holds = (property: unknown, shape: string) => {
    const ref = (property as { $ref?: unknown }).$ref;
    return typeof ref === "string" && ref.endsWith(`#/$defs/${shape}`);
  };
  const visit = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (typeof node !== "object" || node === null) return;
    const { properties } = node as { properties?: Record<string, unknown> };
    for (const [key, property] of Object.entries(properties ?? {})) {
      const namedIcon = key === "icon" || key.endsWith("Icon");
      if (holds(property, "Icon") !== namedIcon) breaks.push(key);
      if (holds(property, "Items") !== (key === "items")) breaks.push(key);
    }
    Object.values(node).forEach(visit);
  };
  visit(schema);
  return breaks;
}

/**
 * The tests every capability's catalogue passes: each document fits the
 * schema, the documents use all of it, names are unique, every fixture is
 * described or keeps the web piece, ids are unique among their siblings,
 * icons and menus are named as such, and each menu a document holds keeps
 * the rules the schema cannot say.
 */
export function describeCatalogue<Document>(
  catalogue: CapabilityCatalogue<Document>,
  schema: Schema,
) {
  const checks = schemaChecks(schema);
  const { documents } = catalogue;
  describe(`the ${catalogue.capability} catalogue`, () => {
    it.each(documents.map(({ name, document }) => [name, document]))(
      "%s fits the schema",
      (_name, document) => {
        expect(checks.errors(document)).toEqual([]);
      },
    );

    it("uses every property, value and alternative of the schema", () => {
      expect(checks.unused(documents.map(({ document }) => document))).toEqual(
        [],
      );
    });

    it("names each document once", () => {
      const names = documents.map(({ name }) => name);
      expect(new Set(names).size).toBe(names.length);
    });

    it("gives no id twice among its siblings", () => {
      const repeated = documents.flatMap(({ name, document }) =>
        repeatedIds(document).map((at) => `${name}${at}`),
      );
      expect(repeated).toEqual([]);
    });

    it("names icons and menus as such, exactly where they are", () => {
      expect(fieldNaming(schema)).toEqual([]);
    });

    it("holds each menu in it to the rules the schema cannot say", () => {
      const breaches = documents.flatMap(({ name, document }) =>
        menusIn(document).flatMap(([at, items]) =>
          menuRuleViolations(items).map((v) => `${name}${at}: ${v}`),
        ),
      );
      expect(breaches).toEqual([]);
    });

    const { fixtures } = catalogue.index as {
      fixtures?: Record<string, string | null>;
    };
    if (fixtures) {
      it("describes every fixture, or keeps the web piece", () => {
        expect(Object.keys(fixtures).length).toBeGreaterThan(0);
        const names = new Set(documents.map(({ name }) => name));
        for (const name of Object.values(fixtures)) {
          if (name !== null) expect(names.has(name), name).toBe(true);
        }
      });
    }
  });
}

/**
 * Each field of a piece's state takes two values or more among the
 * fixtures; `keys` comes from `everyValue`, so a new field fails the
 * type-check until it is listed.
 */
export function expectFixturesVary<State>(
  fixtures: Record<string, State>,
  keys: readonly (keyof State & string)[],
) {
  it.each(keys)("vary %s", (key) => {
    const values = new Set(
      Object.values(fixtures).map((state) => JSON.stringify(state[key])),
    );
    expect(values.size).toBeGreaterThan(1);
  });
}
