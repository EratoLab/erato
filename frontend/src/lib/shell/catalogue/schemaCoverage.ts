/* eslint-disable lingui/no-unlocalized-strings -- JSON pointers into a schema */
/** The keywords these walks follow; a schema has others besides. */
export type JsonSchema = {
  $ref?: string;
  properties?: Record<string, JsonSchema>;
  /** A map's values, when it is a schema. */
  additionalProperties?: JsonSchema | boolean;
  items?: JsonSchema;
  oneOf?: JsonSchema[];
  enum?: unknown[];
  [keyword: string]: unknown;
};

/**
 * The shared shapes: no catalogue holds them as its own, so a ref into them
 * is followed as if it were the capability's. A ref into another
 * capability's schema is a leaf: that capability's catalogue covers it.
 */
export const SHARED_SHAPES = "shapes.v1.schema.json";

/** The schema a pointer is in: the capability's own (`file` empty) or the shapes. */
interface Place {
  root: JsonSchema;
  file: string;
}

const mapValues = (node: JsonSchema): JsonSchema | undefined =>
  typeof node.additionalProperties === "object"
    ? node.additionalProperties
    : undefined;

/** Where a ref leads, named by its pointer; null for a leaf. */
const follow = (
  ref: string,
  place: Place,
  shapes: JsonSchema | undefined,
): [JsonSchema, string, Place] | null => {
  const [file, pointer = ""] = ref.split("#");
  const at: Place | null =
    file === ""
      ? place
      : file === SHARED_SHAPES && shapes
        ? { root: shapes, file }
        : null;
  if (!at) return null;
  let node: unknown = at.root;
  for (const segment of pointer.replace(/^\//, "").split("/")) {
    node = (node as Record<string, unknown>)[segment];
  }
  return [node as JsonSchema, `${at.file}#${pointer}`, at];
};

/**
 * Everything a schema lets a document hold: each object property, each
 * enum value, and each `oneOf` alternative, named by the JSON pointer of the
 * schema that declares it (`shapes.v1.schema.json#…` for a shared shape).
 */
export function schemaFeatures(
  root: JsonSchema,
  shapes?: JsonSchema,
): Set<string> {
  const features = new Set<string>();
  const seen = new Set<string>();
  const visit = (node: JsonSchema, pointer: string, place: Place) => {
    if (seen.has(pointer)) return;
    seen.add(pointer);
    if (node.$ref) {
      const next = follow(node.$ref, place, shapes);
      if (next) visit(...next);
      return;
    }
    node.enum?.forEach((value) => features.add(`${pointer}=${String(value)}`));
    node.oneOf?.forEach((branch, index) => {
      features.add(`${pointer}/oneOf/${index}`);
      visit(branch, `${pointer}/oneOf/${index}`, place);
    });
    for (const [key, property] of Object.entries(node.properties ?? {})) {
      features.add(`${pointer}.${key}`);
      visit(property, `${pointer}/properties/${key}`, place);
    }
    const values = mapValues(node);
    if (values) visit(values, `${pointer}/additionalProperties`, place);
    if (node.items) visit(node.items, `${pointer}/items`, place);
  };
  visit(root, "#", { root, file: "" });
  return features;
}

/**
 * The features one document uses. `matches(pointer, value)` says whether the
 * value fits the schema at that pointer, to follow the `oneOf` it takes.
 */
export function usedFeatures(
  root: JsonSchema,
  document: unknown,
  matches: (pointer: string, value: unknown) => boolean,
  shapes?: JsonSchema,
): Set<string> {
  const used = new Set<string>();
  const visit = (
    node: JsonSchema,
    pointer: string,
    place: Place,
    value: unknown,
  ) => {
    if (node.$ref) {
      const next = follow(node.$ref, place, shapes);
      if (next) visit(...next, value);
      return;
    }
    if (node.enum) used.add(`${pointer}=${String(value)}`);
    node.oneOf?.forEach((branch, index) => {
      const at = `${pointer}/oneOf/${index}`;
      if (matches(at, value)) {
        used.add(at);
        visit(branch, at, place, value);
      }
    });
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      const values = mapValues(node);
      for (const [key, child] of Object.entries(value)) {
        const property = node.properties?.[key];
        if (property) {
          used.add(`${pointer}.${key}`);
          visit(property, `${pointer}/properties/${key}`, place, child);
        } else if (values) {
          visit(values, `${pointer}/additionalProperties`, place, child);
        }
      }
    }
    if (node.items && Array.isArray(value)) {
      for (const element of value)
        visit(node.items, `${pointer}/items`, place, element);
    }
  };
  visit(root, "#", { root, file: "" }, document);
  return used;
}
