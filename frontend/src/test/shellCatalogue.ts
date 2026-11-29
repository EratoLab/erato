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

/**
 * The properties that break the icon naming, which the page relies on to
 * draw icons by field (`drawIcons`): one is called `icon` or ends in `Icon`
 * exactly where it holds an icon.
 */
function iconNaming(schema: unknown): string[] {
  const breaks: string[] = [];
  const visit = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (typeof node !== "object" || node === null) return;
    const { properties } = node as { properties?: Record<string, unknown> };
    for (const [key, property] of Object.entries(properties ?? {})) {
      const ref = (property as { $ref?: unknown }).$ref;
      const holdsIcon = typeof ref === "string" && ref.endsWith("#/$defs/Icon");
      const namedIcon = key === "icon" || key.endsWith("Icon");
      if (holdsIcon !== namedIcon) breaks.push(key);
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
 * icon fields are named as icons, and each menu a document holds (found by
 * `menusOf`, by where it sits) keeps the rules the schema cannot say.
 */
export function describeCatalogue<Document>(
  catalogue: CapabilityCatalogue<Document>,
  schema: Schema,
  menusOf?: (document: Document) => [string, ShellMenuItem[]][],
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

    it("names a field as an icon exactly where it holds one", () => {
      expect(iconNaming(schema)).toEqual([]);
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

    if (menusOf) {
      it("holds each menu in it to the rules the schema cannot say", () => {
        const breaches = documents.flatMap(({ name, document }) =>
          menusOf(document).flatMap(([at, items]) =>
            menuRuleViolations(items).map((v) => `${name} ${at}: ${v}`),
          ),
        );
        expect(breaches).toEqual([]);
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
