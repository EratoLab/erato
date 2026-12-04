import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

const rootDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const sourceDir = path.join(rootDir, "src");
const componentsDir = path.join(sourceDir, "components");
const registryPath = path.join(sourceDir, "config", "componentRegistry.ts");
const outputPath = path.join(
  sourceDir,
  "shared",
  "component-registry.generated.ts",
);
const watchMode = process.argv.includes("--watch");
// The build regenerates this file anyway, so a stale commit never reaches a
// deployed surface. It does two other kinds of harm: local type-checking
// disagrees with the build, and — the reason this exists — a component
// silently *leaving* the surface never appears in a diff. A kit is one flat
// named import, so a dropped export is a load-time failure that takes the
// whole kit down.
const checkMode = process.argv.includes("--check");
const sourceExtensions = [".ts", ".tsx"];

const isWithin = (parentPath, childPath) => {
  const relativePath = path.relative(parentPath, childPath);
  return relativePath !== "" && !relativePath.startsWith(`..${path.sep}`);
};

const resolveLocalModule = (importerPath, specifier) => {
  let unresolvedPath;

  if (specifier.startsWith("@/")) {
    unresolvedPath = path.join(sourceDir, specifier.slice(2));
  } else if (specifier.startsWith(".")) {
    unresolvedPath = path.resolve(path.dirname(importerPath), specifier);
  } else {
    return null;
  }

  const candidates = path.extname(unresolvedPath)
    ? [unresolvedPath]
    : [
        ...sourceExtensions.map((extension) => `${unresolvedPath}${extension}`),
        ...sourceExtensions.map((extension) =>
          path.join(unresolvedPath, `index${extension}`),
        ),
      ];

  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
};

const componentSourcePath = (sourceFile) => {
  const filePath = path.resolve(rootDir, sourceFile.fileName);
  return !sourceFile.isDeclarationFile && isWithin(componentsDir, filePath)
    ? filePath
    : null;
};

const aliasedSymbol = (checker, symbol) =>
  symbol.flags & ts.SymbolFlags.Alias
    ? checker.getAliasedSymbol(symbol)
    : symbol;

const addSymbolSources = (checker, symbol, dependencies) => {
  const targetSymbol = aliasedSymbol(checker, symbol);
  for (const declaration of targetSymbol.declarations ?? []) {
    const filePath = componentSourcePath(declaration.getSourceFile());
    if (filePath) {
      dependencies.add(filePath);
    }
  }
};

const addBindingSource = (checker, binding, dependencies) => {
  const symbol = checker.getSymbolAtLocation(binding);
  if (symbol) {
    addSymbolSources(checker, symbol, dependencies);
  }
};

const addModuleExportSources = (checker, moduleSpecifier, dependencies) => {
  const moduleSymbol = checker.getSymbolAtLocation(moduleSpecifier);
  if (!moduleSymbol) {
    return;
  }

  for (const moduleExport of checker.getExportsOfModule(moduleSymbol)) {
    addSymbolSources(checker, moduleExport, dependencies);
  }
};

const localComponentDependencies = (program, checker, filePath) => {
  const sourceFile =
    program.getSourceFile(filePath) ??
    program.getSourceFile(path.relative(rootDir, filePath));
  if (!sourceFile) {
    throw new Error(
      `TypeScript did not load ${path.relative(rootDir, filePath)}`,
    );
  }

  const dependencies = new Set();

  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement)) {
      if (!statement.importClause) {
        const dependencyPath = resolveLocalModule(
          filePath,
          statement.moduleSpecifier.text,
        );
        if (dependencyPath && isWithin(componentsDir, dependencyPath)) {
          dependencies.add(dependencyPath);
        }
        continue;
      }

      if (statement.importClause.name) {
        addBindingSource(checker, statement.importClause.name, dependencies);
      }

      const namedBindings = statement.importClause.namedBindings;
      if (namedBindings && ts.isNamedImports(namedBindings)) {
        for (const importSpecifier of namedBindings.elements) {
          addBindingSource(checker, importSpecifier.name, dependencies);
        }
      } else if (namedBindings && ts.isNamespaceImport(namedBindings)) {
        addModuleExportSources(
          checker,
          statement.moduleSpecifier,
          dependencies,
        );
      }
      continue;
    }

    if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier &&
      ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
        for (const exportSpecifier of statement.exportClause.elements) {
          addBindingSource(checker, exportSpecifier.name, dependencies);
        }
      } else {
        addModuleExportSources(
          checker,
          statement.moduleSpecifier,
          dependencies,
        );
      }
    }
  }

  return [...dependencies];
};

const hasModifier = (node, modifierKind) =>
  node.modifiers?.some((modifier) => modifier.kind === modifierKind) ?? false;

const bindingNames = (bindingName) => {
  if (ts.isIdentifier(bindingName)) {
    return [bindingName.text];
  }

  return bindingName.elements.flatMap((element) =>
    ts.isOmittedExpression(element) ? [] : bindingNames(element.name),
  );
};

const defaultExportName = (filePath) => {
  const basename = path.basename(filePath, path.extname(filePath));
  return basename === "index"
    ? path.basename(path.dirname(filePath))
    : basename;
};

const ownExports = (filePath) => {
  const sourceText = fs.readFileSync(filePath, "utf8");
  const sourceFile = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
  );
  const exports = [];

  for (const statement of sourceFile.statements) {
    if (
      (ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement)) &&
      hasModifier(statement, ts.SyntaxKind.ExportKeyword)
    ) {
      exports.push({ name: statement.name.text, typeOnly: true });
      continue;
    }

    if (
      (ts.isClassDeclaration(statement) ||
        ts.isFunctionDeclaration(statement)) &&
      hasModifier(statement, ts.SyntaxKind.ExportKeyword)
    ) {
      exports.push({
        name: statement.name?.text ?? defaultExportName(filePath),
        typeOnly: false,
        defaultExport: hasModifier(statement, ts.SyntaxKind.DefaultKeyword),
      });
      continue;
    }

    if (
      ts.isEnumDeclaration(statement) &&
      hasModifier(statement, ts.SyntaxKind.ExportKeyword)
    ) {
      exports.push({ name: statement.name.text, typeOnly: false });
      continue;
    }

    if (
      ts.isVariableStatement(statement) &&
      hasModifier(statement, ts.SyntaxKind.ExportKeyword)
    ) {
      for (const declaration of statement.declarationList.declarations) {
        for (const name of bindingNames(declaration.name)) {
          exports.push({ name, typeOnly: false });
        }
      }
      continue;
    }

    if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      exports.push({
        name: ts.isIdentifier(statement.expression)
          ? statement.expression.text
          : defaultExportName(filePath),
        typeOnly: false,
        defaultExport: true,
      });
      continue;
    }

    if (
      ts.isExportDeclaration(statement) &&
      !statement.moduleSpecifier &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause)
    ) {
      for (const exportSpecifier of statement.exportClause.elements) {
        exports.push({
          name: exportSpecifier.name.text,
          typeOnly: statement.isTypeOnly || exportSpecifier.isTypeOnly,
        });
      }
    }
  }

  return exports;
};

// Kit-facing modules that stay on the surface even when no registry component
// imports them any more. A deployed kit links against the surface by name, so
// a module leaving it is a load-time failure for that kit; pinning it here
// beats keeping a dead import alive in a host component.
const pinnedComponentModules = [
  path.join(componentsDir, "ui", "FileUpload", "FilePreviewLoading.tsx"),
  // Approval cards no longer show a tool's description; the tool settings
  // list still does.
  path.join(componentsDir, "ui", "ToolCall", "McpToolDescription.tsx"),
];

// Exports of a registry-reachable module the kit surface withholds on purpose;
// everything else a reachable module exports reaches kits as an import-graph byproduct.
const withheldExports = [
  {
    modulePath: path.join(componentsDir, "ui", "Chat", "ChatHistoryList.tsx"),
    names: [
      "DEFAULT_PINNED_CHATS_LIMIT",
      "ChatHistoryRowMenuHandlers",
      "chatHistoryRowMenuOptions",
      "ChatHistoryRowActions",
    ],
    reason:
      "byproducts of the row module rather than anything a kit was offered: the limit reaches an override as a prop the host has already defaulted, and the handler half of ChatHistoryRowMenuOptions, with the builder that binds it from the list's props, is what the host assembles per row (for the web list and the app's panel alike)",
  },
  {
    modulePath: path.join(
      componentsDir,
      "ui",
      "FileUpload",
      "stagedAttachmentRow.ts",
    ),
    names: [
      "StagedAttachmentRowContext",
      "useStagedAttachmentRow",
      "useStagedRowScroll",
    ],
    reason:
      "the composer's own switch to the phone's sideways row of staged files and the scroll state its stylesheet reads; a kit's preview is never put in that row, so offering them would make an internal layout a contract",
  },
  {
    modulePath: path.join(componentsDir, "providers", "ThemeProvider.tsx"),
    names: ["__resetThemeAssetProbeCache"],
    reason:
      "a test-only reset for a module-global cache; nothing a kit renders has a reason to clear it, and publishing it makes host test scaffolding part of a contract we then owe",
  },
];

const withheldNamesFor = (modulePath) =>
  withheldExports.flatMap((entry) =>
    entry.modulePath === modulePath ? entry.names : [],
  );

const collectRegistryComponentModules = () => {
  const configPath = path.join(rootDir, "tsconfig.json");
  const configFile = ts.readConfigFile(configPath, ts.sys.readFile);
  if (configFile.error) {
    throw new Error(
      ts.flattenDiagnosticMessageText(configFile.error.messageText, "\n"),
    );
  }
  const parsedConfig = ts.parseJsonConfigFileContent(
    configFile.config,
    ts.sys,
    rootDir,
  );
  const program = ts.createProgram(
    parsedConfig.fileNames,
    parsedConfig.options,
  );
  const checker = program.getTypeChecker();
  const registryRoots = localComponentDependencies(
    program,
    checker,
    registryPath,
  );
  const componentModules = new Set();
  const pendingModules = [...registryRoots, ...pinnedComponentModules];

  while (pendingModules.length > 0) {
    const modulePath = pendingModules.pop();
    if (!modulePath || componentModules.has(modulePath)) {
      continue;
    }

    componentModules.add(modulePath);
    pendingModules.push(
      ...localComponentDependencies(program, checker, modulePath),
    );
  }

  return [...componentModules].sort();
};

const moduleSpecifierFor = (filePath) => {
  const relativePath = path.relative(sourceDir, filePath);
  const extension = path.extname(relativePath);
  return `@/${relativePath.slice(0, -extension.length).split(path.sep).join("/")}`;
};

const generatedSource = () => {
  const exportsByName = new Map();
  const withheld = new Set();

  for (const modulePath of collectRegistryComponentModules()) {
    const withheldNames = withheldNamesFor(modulePath);

    for (const moduleExport of ownExports(modulePath)) {
      if (withheldNames.includes(moduleExport.name)) {
        withheld.add(`${modulePath}::${moduleExport.name}`);
        continue;
      }

      const candidate = { ...moduleExport, modulePath };
      const existing = exportsByName.get(moduleExport.name);

      if (!existing || (existing.typeOnly && !candidate.typeOnly)) {
        exportsByName.set(moduleExport.name, candidate);
        continue;
      }

      if (
        existing.modulePath !== candidate.modulePath &&
        existing.typeOnly === candidate.typeOnly
      ) {
        throw new Error(
          `Conflicting export ${moduleExport.name}:\n- ${path.relative(rootDir, existing.modulePath)}\n- ${path.relative(rootDir, candidate.modulePath)}`,
        );
      }
    }
  }

  for (const entry of withheldExports) {
    for (const name of entry.names) {
      if (!withheld.has(`${entry.modulePath}::${name}`)) {
        throw new Error(
          `Withheld export ${name} was not found in ${path.relative(rootDir, entry.modulePath)}. It withholds nothing now: re-decide whether it belongs on the kit surface and drop or repoint the entry.\n  withheld because: ${entry.reason}`,
        );
      }
    }
  }

  const exportsByModule = new Map();
  for (const moduleExport of exportsByName.values()) {
    const moduleExports = exportsByModule.get(moduleExport.modulePath) ?? [];
    moduleExports.push(moduleExport);
    exportsByModule.set(moduleExport.modulePath, moduleExports);
  }

  const exportStatements = [...exportsByModule.entries()]
    .sort(([leftPath], [rightPath]) => leftPath.localeCompare(rightPath))
    .flatMap(([modulePath, moduleExports]) => {
      const moduleSpecifier = moduleSpecifierFor(modulePath);
      const defaultExports = moduleExports.filter(
        (moduleExport) => moduleExport.defaultExport,
      );
      const valueExports = moduleExports.filter(
        (moduleExport) => !moduleExport.typeOnly && !moduleExport.defaultExport,
      );
      const typeExports = moduleExports.filter(
        (moduleExport) => moduleExport.typeOnly,
      );
      const statements = defaultExports.map(
        (moduleExport) =>
          `export { default as ${moduleExport.name} } from "${moduleSpecifier}";`,
      );

      statements.push(
        ...valueExports
          .map((moduleExport) => moduleExport.name)
          .sort()
          .map((name) => `export { ${name} } from "${moduleSpecifier}";`),
        ...typeExports
          .map((moduleExport) => moduleExport.name)
          .sort()
          .map((name) => `export type { ${name} } from "${moduleSpecifier}";`),
      );

      return statements;
    });

  return [
    "// This file is generated by scripts/generate-component-registry-shared-exports.mjs.",
    "// It exposes registry component roots and their transitive component dependencies.",
    "// Do not edit it by hand.",
    "",
    ...exportStatements,
    "",
  ].join("\n");
};

/**
 * Names what changed rather than telling the reader to go diff it. Removals
 * lead: they are the ones that break a kit at load time.
 */
const reportDrift = (currentSource, nextSource) => {
  const exportsOf = (source) =>
    new Set(
      source === null
        ? []
        : [...source.matchAll(/^export (?:type )?\{ (\w+)/gm)].map((m) => m[1]),
    );
  const before = exportsOf(currentSource);
  const after = exportsOf(nextSource);
  const removed = [...before].filter((name) => !after.has(name));
  const added = [...after].filter((name) => !before.has(name));

  return [
    removed.length > 0 ? `  removed: ${removed.join(", ")}` : null,
    added.length > 0 ? `  added:   ${added.join(", ")}` : null,
    removed.length === 0 && added.length === 0
      ? "  the exported names are unchanged; only their order or source paths moved"
      : null,
  ]
    .filter(Boolean)
    .join("\n");
};

const generate = () => {
  const nextSource = generatedSource();
  const currentSource = fs.existsSync(outputPath)
    ? fs.readFileSync(outputPath, "utf8")
    : null;
  const relativeOutput = path.relative(rootDir, outputPath);

  if (currentSource === nextSource) {
    if (checkMode) {
      console.log(`✓ ${relativeOutput} is up-to-date`);
    }
    return;
  }

  if (checkMode) {
    console.error(`✖ ${relativeOutput} is out of date.`);
    console.error(reportDrift(currentSource, nextSource));
    console.error("Run `pnpm generate:component-registry-shared` to update.");
    process.exit(1);
  }

  fs.writeFileSync(outputPath, nextSource);
  console.log(`[component-registry-shared] wrote ${relativeOutput}`);
};

generate();

if (watchMode) {
  let settleTimer;
  const scheduleGenerate = () => {
    clearTimeout(settleTimer);
    settleTimer = setTimeout(generate, 100);
  };

  fs.watch(componentsDir, { recursive: true }, scheduleGenerate);
  fs.watch(registryPath, scheduleGenerate);
  console.log("[component-registry-shared] watching component registry graph");
}
