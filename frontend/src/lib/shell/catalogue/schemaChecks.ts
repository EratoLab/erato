import Ajv2020 from "ajv/dist/2020";

import { SHARED_SHAPES, schemaFeatures, usedFeatures } from "./schemaCoverage";

import type { JsonSchema } from "./schemaCoverage";
import type { ErrorObject } from "ajv";

type ContractSchema = JsonSchema & { $id: string };

// Every contract schema, for a `$ref` from one capability's into another's.
const contractSchemas = Object.values(
  // eslint-disable-next-line lingui/no-unlocalized-strings -- a source path
  import.meta.glob<ContractSchema>("/src/lib/shell/contract/*.schema.json", {
    eager: true,
    import: "default",
  }),
);

/**
 * A shell contract schema, read the strict way its catalogue and the page's
 * requests are held to it in tests.
 */
export function schemaChecks(schema: ContractSchema) {
  // `if` blocks name properties their parent declares.
  const ajv = new Ajv2020({
    allErrors: true,
    strict: true,
    strictRequired: false,
  });
  ajv.addSchema(schema);
  for (const other of contractSchemas) {
    if (other.$id !== schema.$id) ajv.addSchema(other);
  }
  const validate = ajv.getSchema(schema.$id);
  if (!validate) throw new Error(`${schema.$id} did not compile`);
  const shapes = contractSchemas.find(({ $id }) =>
    $id.endsWith(`/${SHARED_SHAPES}`),
  );

  // `#/…` is in this schema, `shapes.v1.schema.json#/…` in the shapes.
  const schemaAt = (pointer: string) => {
    const at = ajv.getSchema(new URL(pointer, schema.$id).href);
    if (!at) throw new Error(`no schema at ${pointer}`);
    return at;
  };
  const matches = (pointer: string, value: unknown) =>
    schemaAt(pointer)(value) === true;

  return {
    /** Why a document does not fit the schema; empty when it does. */
    errors(document: unknown): ErrorObject[] {
      return validate(document) ? [] : [...(validate.errors ?? [])];
    },
    /** Why a value does not fit the shape at `pointer` (`#/$defs/Color`). */
    errorsAt(pointer: string, value: unknown): ErrorObject[] {
      const at = schemaAt(pointer);
      return at(value) ? [] : [...(at.errors ?? [])];
    },
    /** The properties, values and alternatives none of the documents uses. */
    unused(documents: readonly unknown[]): string[] {
      const used = new Set<string>();
      for (const document of documents) {
        for (const feature of usedFeatures(schema, document, matches, shapes)) {
          used.add(feature);
        }
      }
      return [...schemaFeatures(schema, shapes)].filter((f) => !used.has(f));
    },
  };
}
