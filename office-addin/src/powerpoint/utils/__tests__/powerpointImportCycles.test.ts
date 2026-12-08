import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import * as ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * The PowerPoint pane's modules import one another without a cycle. In a cycle, a module that
 * reads an import at its top level (e.g. `const MAX = POWERPOINT_READ_MAX_BYTES - …`) can run
 * before that import is initialised, and the browser's module loader throws a ReferenceError: the
 * pane does not load at all. Vitest's module runner hands over a half-built module instead of
 * throwing, so only the import graph itself shows it.
 */
const SRC = path.resolve(__dirname, "../../..");
const PANE = path.join(SRC, "powerpoint");

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name);
    if (statSync(file).isDirectory()) {
      if (name !== "__tests__" && file !== path.join(SRC, "test"))
        sources(file, out);
    } else if (/\.tsx?$/.test(name) && !name.endsWith(".d.ts")) out.push(file);
  }
  return out;
}

/** The relative imports a module evaluates when it loads: no `import type`, no import(). */
function valueImports(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
  );
  const specifiers: string[] = [];
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      const bindings = clause?.namedBindings;
      const typesOnly =
        !!clause &&
        (clause.isTypeOnly ||
          (!clause.name &&
            !!bindings &&
            ts.isNamedImports(bindings) &&
            bindings.elements.length > 0 &&
            bindings.elements.every((element) => element.isTypeOnly)));
      if (!typesOnly && ts.isStringLiteral(statement.moduleSpecifier))
        specifiers.push(statement.moduleSpecifier.text);
    } else if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier &&
      ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      const clause = statement.exportClause;
      const typesOnly =
        statement.isTypeOnly ||
        (!!clause &&
          ts.isNamedExports(clause) &&
          clause.elements.length > 0 &&
          clause.elements.every((element) => element.isTypeOnly));
      if (!typesOnly) specifiers.push(statement.moduleSpecifier.text);
    }
  }
  return specifiers.filter((specifier) => specifier.startsWith("."));
}

function resolved(from: string, specifier: string, known: Set<string>) {
  const base = path.resolve(path.dirname(from), specifier);
  return [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, "index.ts"),
    path.join(base, "index.tsx"),
  ].find((candidate) => known.has(candidate));
}

/** The modules `roots` load, each with the modules it imports when it loads. */
function importGraph(roots: readonly string[]): Map<string, string[]> {
  const known = new Set(sources(SRC));
  const graph = new Map<string, string[]>();
  const pending = [...roots];
  while (pending.length > 0) {
    const file = pending.pop()!;
    if (graph.has(file)) continue;
    const next = valueImports(file).flatMap(
      (specifier) => resolved(file, specifier, known) ?? [],
    );
    graph.set(file, next);
    pending.push(...next);
  }
  return graph;
}

/** The groups of modules that import one another in a cycle (Tarjan's strongly connected parts). */
function cycles(graph: ReadonlyMap<string, readonly string[]>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const found: string[][] = [];
  let counter = 0;
  const visit = (file: string) => {
    index.set(file, counter);
    low.set(file, counter);
    counter += 1;
    stack.push(file);
    onStack.add(file);
    for (const next of graph.get(file) ?? []) {
      if (!index.has(next)) {
        visit(next);
        low.set(file, Math.min(low.get(file)!, low.get(next)!));
      } else if (onStack.has(next))
        low.set(file, Math.min(low.get(file)!, index.get(next)!));
    }
    if (low.get(file) !== index.get(file)) return;
    const group: string[] = [];
    for (;;) {
      const member = stack.pop()!;
      onStack.delete(member);
      group.push(member);
      if (member === file) break;
    }
    if (group.length > 1 || graph.get(file)?.includes(file))
      found.push(group.sort());
  };
  for (const file of graph.keys()) if (!index.has(file)) visit(file);
  return found;
}

describe("the PowerPoint pane's imports", () => {
  it("form no cycle among the modules the pane loads", () => {
    const graph = importGraph(sources(PANE));
    expect(graph.size).toBeGreaterThan(100);
    expect(
      cycles(graph).map((group) =>
        group.map((file) => path.relative(SRC, file)),
      ),
    ).toEqual([]);
  });

  it("counts imports a module evaluates, not type imports", () => {
    const reads = valueImports(path.join(PANE, "utils", "powerpointReads.ts"));
    // The overview takes the deck read's held file values from a leaf module; it imports the deck
    // read's snapshot for a type only.
    expect(reads).toContain("./powerpointHeldDeckFile");
    expect(reads).not.toContain("./powerpointDeckSnapshot");
  });

  it("finds a cycle, and nothing where the imports only lead on", () => {
    expect(
      cycles(
        new Map([
          ["reads", ["snapshot"]],
          ["snapshot", ["submission"]],
          ["submission", ["layouts"]],
          ["layouts", ["reads", "leaf"]],
          ["leaf", []],
          ["entry", ["reads"]],
        ]),
      ),
    ).toEqual([["layouts", "reads", "snapshot", "submission"]]);
    expect(
      cycles(
        new Map([
          ["a", ["b"]],
          ["b", []],
        ]),
      ),
    ).toEqual([]);
  });
});
