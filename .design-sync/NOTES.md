# design-sync notes — Erato UI (frontend/)

Synced package: `@erato/frontend` (the `./library` export, built into `frontend/dist-library/`),
storybook `frontend/.storybook`, global `window.EratoUI`. Artifact: see `artifact.json`.

## Build pipeline (run from repo root; `buildCmd` in config.json)

- [GENERAL] Install order matters: `pnpm --dir desktop-sidecar-protocol install --frozen-lockfile`
  FIRST (its `prepare` builds the `@erato/desktop-sidecar-protocol` dist), then
  `pnpm --dir frontend install --frozen-lockfile` (its `prepare` runs `build:lib:prepare` ->
  `frontend/dist-library/`). Same order as `frontend/justfile` `install`. Frontend install alone
  fails tsc with "Cannot find module '@erato/desktop-sidecar-protocol'".
- [GENERAL] `pnpm --dir frontend run i18n:compile` before the storybook reference build.
- Reference storybook: from `frontend/`, `npx --no-install storybook build -c .storybook -o <root>/.design-sync/sb-reference`.
- [GENERAL] `node .design-sync/slim-entry.mjs` after the library build, then the converter with
  `--node-modules frontend/node_modules --entry frontend/.ds-sync-entry/library.mjs`. It writes
  two gitignored files:
  - `frontend/index.d.ts` — the converter's types entry. `frontend/package.json` has no top-level
    `types` (only `exports["./library"].types`), so without it the converter found 0 components.
  - `frontend/.ds-sync-entry/library.mjs` — `.design-sync/app-providers.jsx` (library re-exported
    unchanged + extras below) pre-bundled to ONE ESM file. Why: the converter's IIFE inlines
    every lazy `import()` chunk of dist-library -> 50 MB bundle (artifact cap 12 MB/file). The
    pre-bundle replaces these lazy chunks with a module that throws (= a failed lazy load):
    Xlsx/Pdf/Pptx/DocxPreview (~25 MB), mermaid.core (~4 MB), simple-icons brand catalog for
    ResolvedIcon (~5 MB), react-query devtools. Result ~10.3 MB `_ds_bundle.js`.
    Keep: locale catalogs (messages-*.mjs, loaded by `dynamicActivate`) and iconoir catalogs.
- [GENERAL] `.design-sync/app-providers.jsx` adds to the bundle (beyond the library's exports):
  `MemoryRouter`, `QueryClient`, `QueryClientProvider` (the bundle's own copies — the library does
  not export them but connected components need them) and `AppProviders`, which mirrors the
  storybook decorator chain: EratoUiProvider (theme+i18n+feature config) > QueryClientProvider >
  MemoryRouter > ProfileProvider > FileCapabilitiesProvider > ChatProvider. `cfg.provider` =
  `AppProviders`. The storybook decorators themselves can't be bundled (they import `src/`
  providers directly -> duplicate contexts, and Lingui macros).
- [GENERAL] `.design-sync/api-root-default.js` (first import of app-providers.jsx) sets
  `window.API_ROOT_URL = "/api/"` when unset, as `frontend/.storybook/preview-head.html` and the
  app's index.html do. Without it every preview threw "API_ROOT_URL not set".
- [GENERAL] i18n timing: EratoUiProvider activates the locale in an effect AFTER first render;
  components translating with Lingui's non-reactive `t` macro then keep showing raw message IDs
  ("dEgA5A" instead of "Cancel"). `AppProviders` renders children only once
  `dynamicActivate(locale)` resolved (storybook's loader and the app also activate first).
- [GENERAL] Lingui macros (`@lingui/core/macro`, `@lingui/react/macro`) need the Babel transform;
  esbuild fails on `babel-plugin-macros` when a story pulls non-exported `src/` helpers. Fork
  `.design-sync/overrides/story-imports.mjs` (declared in `libOverrides`) resolves them to a
  runtime stand-in (English source text, `<Trans>` renders children). Previews only.
- `cfg.storyImports.loaders` `.po: empty` — `src/lib/bundledLocaleMessages.ts` dynamic-imports
  `.po` catalogs; story previews don't need them.
- Node: repo pins 22.22.2 (.nvmrc); first sync ran on Node 26.13 (no version manager installed).

- Button: `cfg.dtsPropsFor.Button` pins the real props (variant/size/icon/disabled...). The
  extractor emitted another `ButtonProps` from the tree (only children/className/as/...).
  Re-check after Button API changes in `src/components/ui/Controls/Button.tsx`.

## Component scope

- 46 components = storied titles that map to a `./library` export. ~45 storybook titles are
  app-internal (Cloud picker, Sharing, Scheduled pages, Composer context, Assistant form,
  icon gallery, theme token pages ...) and not exported -> `titleMap: null`.
- titleMap: Toast->Toaster, WindowLayout->MasterDetailLayout, DelegatedTaskResult and
  MessageTextActions -> MessageList (MessageList has no story of its own).
- Sub-titles under an exported ancestor merge into it (UI/Button/Tests -> Button,
  UI/ChatInput/AudioModeButton|Waveform|WaveformButton -> ChatInput). The `null` titleMap
  entries for AudioModeButton/Waveform/WaveformButton are therefore ineffective (ancestor wins).

## Verification gotchas

- [GENERAL] Compare sheets scale the full-viewport preview shot down next to the tightly
  cropped storybook shot — things LOOK half-size on the sheet. Judge sizes from `raw/` PNGs.
- [GENERAL] Portal stories (open dialogs/menus) report `sb-error: no storybook root content`:
  they render into document.body, outside #storybook-root. Not a real storybook failure. Grade
  them from full-viewport captures: `node .design-sync/portal-shot.mjs <Component>
  <storyId>:<ExportName> ...` -> `ds-bundle/_screenshots/portal/`, and write the verdict with a
  note. Do not `skip` them.
- [GENERAL] Fork `.design-sync/overrides/preview-gen-storybook.mjs` patches the wrapper's
  `compose()` (storybook semantics the generic template lacked):
  - argTypes declared with `action` get a no-op handler (ChatInput's "+" attach button
    depends on `handleFileAttachments`; ChatHistorySidebar, WaveformButton use it too);
  - story/meta `globals` (theme, textSize) reach ctx and are pushed into the bundle's
    ThemeProvider via `useTheme()` like `.storybook/preview.tsx`'s ThemeSynchronizer
    (Checkbox/DetailFields "Dark" rendered light before);
  - `ctx.name` = story DISPLAY name (ChatHistoryList's decorator branches on
    `context.name !== "No statuses"`; it got the export key before).
- [GENERAL] Story previews bundled their OWN copies of `@tanstack/react-query` (and anything
  stateful from non-exported `src/` modules). Seeded query data / providers then never reach the
  bundle's components (Chat "Centered" stories: tools-error banner, missing starter chips;
  ReminderConfirmationCard "In Chat": "No QueryClient set"). The story-imports fork resolves
  `@tanstack/react-query`, `react-router(-dom)`, `@lingui/core`, `@lingui/react` to
  `window.EratoUI.__dsReactQuery` / `__dsReactRouter` / `__dsLinguiCore` / `__dsLinguiReact`
  (exported by app-providers.jsx for this purpose, not in index.d.ts). The lingui one matters
  because non-exported src modules compiled into a preview (Chat's ChatEmptyStateLayout ->
  ChatUsageAdvisory) otherwise read an EMPTY i18n catalog (advisory line vanished).
- Any NEW context-owning library a story pulls in via a non-exported src module needs the
  same treatment (export the namespace in app-providers.jsx + resolve it in the fork).
- Dark stories: the compose() fork wraps them in a div painted `var(--theme-bg-primary)` /
  `var(--theme-fg-primary)`, like storybook's ThemeBackground decorator.
- Skipped stories (cfg.overrides.*.skip) — they seed app-internal zustand stores that are NOT
  reachable through the shipped library (`useReadAloud`, `useChatHistoryStore`, generation-status
  selectors/seeders are not exported), so a second copy of the store gets seeded and the
  bundle's components never see it. A design can't produce these states via the public API:
  ChatHistoryList "All statuses" + "Compact layout" (status dots/title hint),
  DefaultMessageControls "Read Aloud Loading" / "Playing" / "Failed" (readAloudStory(status) seeds `useReadAloud`), MessageList "Failed With Retry"
  (DelegatedTaskResult story; "Retry task" row).
- Brand icons: ResolvedIcon's `simpleicons-*` ids load lazy simple-icons buckets by first letter.
  slim-entry keeps buckets `a` and `m` only (simpleicons-anthropic,
  simpleicons-modelcontextprotocol = the only ids the product uses). Other brand ids render the
  iconoir `Tools` fallback in designs. If the product adds a simpleicons id with a new first
  letter, extend the `(?![am]-)` exclusion in slim-entry.mjs.
- Framing (not faults): the storybook root is painted with the theme background (gray band);
  the preview page is white with 24px padding and ignores `parameters.layout` (centered /
  fullscreen), so content sits top-left and 100vh layouts lose ~24px at the bottom.
  DropdownMenu's open menu clamps to the left edge for that reason (graded close).
- Unseeded faker data (Chat, ChatMessage stories) differs on every capture on both sides —
  judge structure, not text.
- Portal stories keep reporting `sb-error: no storybook root content` in compare even with
  cardMode "single" (compare shoots #storybook-root only). Grades for ConfirmationDialog
  Open/Danger/Rich Message, ModalBase, McpToolsBrowserModal and DropdownMenu's open-menu
  stories come from portal-shot.mjs. On a re-sync these components re-grade the same way.
- DropdownMenu's OWNED preview carries an old copy of compose() (pre-fork: no globals/theme,
  display-name, argTypes-action handling). Harmless for its current stories; refresh it from
  the generated cache twin if its stories gain globals or name-dependent decorators.
- `layout: "centered"` stories with full-width content (Input Default, TabRail Rail Vertical,
  DefaultMessageControls View Only, SpinnerIcon Retuned) shrink-wrap in storybook and fill the
  preview container - framing. DefaultMessageControls "Hover Controls" is blank on both sides.
- ChatHistoryList centered stories: storybook shrink-wraps the list (skeletons ~60px wide),
  the preview fills its container - framing.
- Avatar "User (With Image)" uses i.pravatar.cc (random face per load) — differs by design.
- DropdownMenu is OWNED: stories open the menu in `play()`; the owned preview's `withPlay()`
  focuses the trigger and dispatches a mouse-style click (detail: 1) after mount (a bare
  `el.click()` reads as keyboard activation and highlights the first item).
- Story cap: compare captures 6 stories per component; Alert(17), ChatInput(33),
  MessageContent(17), Avatar(15), AttachmentTile(19), ToolCallChangeCard(12),
  GroupedFileAttachmentsPreview(11), DropdownMenu(8), Card(8), ActionConfirmationCard(7),
  ComposerContextLane(12), Button(18) have uncaptured tail stories.
- `[ASSETS_BLOCKED] example.invalid, files.example.com` is expected: placeholder hosts in story
  fixtures (e.g. ImageContentDisplay "Load Error Fallback"). Not a sandbox problem.
- Without a backend, connected components show the same API failures on both sides
  ("Failed to load tools for this workspace." banner in ChatInput) — that's faithful.
- Stories with `play()` interactions (focus rings etc.) can't be reproduced in static previews —
  grade `close` with a note.

## Re-sync risks (watch-list for the next sync)

- Bundle size: `_ds_bundle.js` is ~11.0 MB against the 12 MB/file cap. New heavy STATIC imports
  in the library (or new lazy chunks that aren't omitted) can push it over -> extend the OMIT list
  in `.design-sync/slim-entry.mjs` (new lazy viewers) after checking with an esbuild metafile.
- slim-entry OMIT patterns match hashed chunk NAMES (XlsxPreview-*, mermaid.core-*,
  simple-icons-<letter>-*). A vite chunk rename silently stops omitting (bundle grows) or the
  brand-icon bucket letters drift — check the `omitted lazy chunks:` line slim-entry prints.
- `AppProviders` (app-providers.jsx) mirrors `.storybook/preview.tsx`'s decorator chain by hand.
  If the decorators change (new provider), update AppProviders too, or previews drift.
- `__dsReactQuery` / `__dsReactRouter` / `__dsLinguiCore` / `__dsLinguiReact` are exported only
  for preview compiles; a new context-owning dependency imported by stories needs the same.
- Forks `.design-sync/overrides/story-imports.mjs` + `preview-gen-storybook.mjs` are copies of
  the converter's modules (skill 2.1.331) with ERATO FORK blocks. After a skill update, re-copy
  the new bundled module and re-apply only the ERATO FORK blocks (a fork edit re-grades all).
- `cfg.dtsPropsFor.Button` is hand-written; it goes stale when Button's props change.
- Skipped stories (overrides.*.skip) are never verified; accepted `close`: ImageContentDisplay
  "Clickable Preview", Checkbox "Focus Visible", SelectableRow "Focus" (play()-only focus rings),
  DropdownMenu open-menu stories (menu clamps left: harness doesn't center layout:centered).
- Story cap 6: tail stories of ~15 components were never captured (list above).
- Portal stories are graded from portal-shot.mjs, not compare (compare keeps saying sb-error).
- First sync ran on Node 26.13, pnpm 11.8 (repo pins Node 22.22.2).
