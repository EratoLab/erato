// Writes the TypeScript shape of each shell contract schema in
// src/lib/shell/contract (`x.v1.schema.json` → `x.v1.generated.ts`).
// Only the shape is typed: the schema's rules (conditions, counts) are what
// the catalogue tests check with Ajv. `--check` fails instead of writing
// when a file is out of date.
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { compile } from "json-schema-to-typescript";
import prettier from "prettier";

const contract = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src/lib/shell/contract",
);
const check = process.argv.includes("--check");

const RULES = new Set([
  "allOf",
  "if",
  "then",
  "else",
  "dependentRequired",
  "minItems",
  "maxItems",
  "minProperties",
  "contains",
  "minContains",
  "maxContains",
]);
const shapeOf = (node) => {
  if (Array.isArray(node)) return node.map(shapeOf);
  if (node === null || typeof node !== "object") return node;
  return Object.fromEntries(
    Object.entries(node)
      .filter(([keyword]) => !RULES.has(keyword))
      .map(([keyword, value]) => [keyword, shapeOf(value)]),
  );
};

// A `$ref` into another contract file becomes that file's generated type,
// imported, so each shape is declared once. Only a named definition can be
// imported, by the name its own file gives it.
const DEFINITION = /^\/\$defs\/([A-Z][A-Za-z0-9]*)$/;
// An object that can hold nothing, which `{}` would not say in TypeScript.
const isEmptyObject = (node) =>
  node.type === "object" &&
  node.additionalProperties === false &&
  Object.keys(node.properties ?? {}).length === 0;

const withImports = (schema, file) => {
  const imports = new Map();
  const visit = (node) => {
    if (Array.isArray(node)) return node.map(visit);
    if (node === null || typeof node !== "object") return node;
    const { $ref: ref, ...rest } = node;
    const fields = Object.fromEntries(
      Object.entries(rest).map(([keyword, value]) => [keyword, visit(value)]),
    );
    if (isEmptyObject(fields))
      return { ...fields, tsType: "Record<string, never>" };
    if (typeof ref !== "string") return fields;
    if (ref.startsWith("#")) return { $ref: ref, ...fields };
    const [target, pointer = ""] = ref.split("#");
    const name = DEFINITION.exec(pointer)?.[1];
    if (!name) {
      throw new Error(
        `${file}: ${ref} is not another schema's named definition.`,
      );
    }
    const module = `./${target.replace(/\.schema\.json$/, ".generated")}`;
    imports.set(module, new Set([...(imports.get(module) ?? []), name]));
    return { ...fields, tsType: name };
  };
  return { schema: visit(schema), imports };
};

const importLines = (imports) =>
  [...imports]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(
      ([module, names]) =>
        `import type { ${[...names].sort().join(", ")} } from "${module}";\n`,
    )
    .join("");

const stale = [];
const schemas = (await readdir(contract))
  .filter((file) => file.endsWith(".schema.json"))
  .sort();
for (const file of schemas) {
  const { schema, imports } = withImports(
    shapeOf(JSON.parse(await readFile(path.join(contract, file), "utf8"))),
    file,
  );
  const named = new Set(Object.keys(schema.$defs ?? {}));
  for (const name of [...imports.values()].flatMap((names) => [...names])) {
    if (named.has(name)) {
      throw new Error(
        `${file}: ${name} is its own and another schema's; refer to one of them only.`,
      );
    }
    named.add(name);
  }
  const target = path.join(
    contract,
    file.replace(/\.schema\.json$/, ".generated.ts"),
  );
  const banner = `/* Generated from ${file} by \`pnpm shell:types\`. Do not edit. */`;
  const typed = await compile(schema, file, {
    bannerComment: `${banner}\n\n${importLines(imports)}`,
    declareExternallyReferenced: true,
    enableConstEnums: false,
    format: false,
    strictIndexSignatures: false,
    unknownAny: true,
  });
  const source = await prettier.format(typed, {
    ...(await prettier.resolveConfig(target)),
    filepath: target,
  });
  if (!check) {
    await writeFile(target, source);
    continue;
  }
  const written = await readFile(target, "utf8").catch(() => "");
  if (written !== source) stale.push(path.relative(process.cwd(), target));
}

if (check) {
  const generated = (await readdir(contract)).filter((file) =>
    file.endsWith(".generated.ts"),
  );
  for (const file of generated) {
    const source = file.replace(/\.generated\.ts$/, ".schema.json");
    if (!schemas.includes(source)) stale.push(`${file} (its schema is gone)`);
  }
}

if (stale.length > 0) {
  console.error(`Out of date (run \`pnpm shell:types\`): ${stale.join(", ")}`);
  process.exit(1);
}
