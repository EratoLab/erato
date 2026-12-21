## Building with Erato UI — read this first

Erato UI is the component library of the Erato chat app (`@erato/frontend`, `./library` export).
Every component on `window.EratoUI` is the real compiled production code.

### 1. Wrap the whole design in `AppProviders` — once, at the root

```jsx
const { AppProviders } = window.EratoUI;

<AppProviders themeMode="light" locale="en">
  <MyScreen />
</AppProviders>
```

`AppProviders` supplies everything the components read from context: theme tokens
(`ThemeProvider`), translations (Lingui, waits until the locale catalog is active),
feature flags, react-query, a router (`MemoryRouter`), and the app's profile / file-capability /
chat providers. Without it, colors and radii fall back to nothing (the `--theme-*` variables are
set by the provider), labels render as raw message IDs ("dEgA5A"), and connected components
throw ("No QueryClient set"). Props: `themeMode` `"light" | "dark"`, `textSize`
`"small" | "default" | "large" | "x-large"`, `locale` `"en" | "de" | "fr" | "pl" | "es"`,
`featureConfig` (partial feature flags, e.g. `{ chatInput: { showUsageAdvisory: true } }`),
`initialEntries` (router history). For dark mode, pass `themeMode="dark"` — don't hand-paint
dark colors. Paint your page with `bg-theme-bg-primary text-theme-fg-primary` so it follows the theme.

There is no backend in a design: components that fetch (ChatInput's tool list, profile) show
their normal empty/error states ("Failed to load tools for this workspace.") — that is expected.

### 2. Styling idiom: Tailwind utilities + `theme-*` tokens

Components are styled by their own props — don't restyle them with classes. For your own layout
glue use Tailwind utilities (`flex`, `grid`, `gap-2`…`gap-6`, `p-2`…`p-6`, `px-4`, `w-full`,
`max-w-md`, `mx-auto`, `text-sm`, `font-medium`, `rounded-lg`…) and the theme color families,
which follow light/dark automatically:

| Use | Classes |
|---|---|
| Surfaces | `bg-theme-bg-primary` (page), `bg-theme-bg-secondary`, `bg-theme-bg-tertiary`, `bg-theme-bg-hover`, `bg-theme-bg-selected`, `bg-theme-bg-accent` |
| Text | `text-theme-fg-primary`, `text-theme-fg-secondary`, `text-theme-fg-muted`, `text-theme-fg-accent` |
| Borders | `border-theme-border`, `border-theme-border-primary`, `border-theme-border-strong`, `border-theme-border-focus` |
| Status | `bg-theme-{error,warning,info,success}-bg` + `text-theme-{…}-fg` + `border-theme-{…}-border` |

The stylesheet only contains classes the library uses; when a utility isn't there, use an inline
`style` with the CSS variables: `var(--theme-bg-secondary)`, `var(--theme-fg-muted)`,
`var(--theme-radius-card)`, `var(--theme-radius-control)`, `var(--theme-radius-input)`,
`var(--theme-radius-modal)`, `var(--theme-radius-pill)`, `var(--theme-spacing-shell-padding-x)`,
`var(--theme-font-size-sm)`. Never hard-code hex colors. Type is Geist (`Geist Variable`) and
Geist Mono — both ship with the stylesheet.

### 3. Where the truth lives

- `components/<Name>/README.md` — usage and examples per component; `components/index.d.ts` — exact props.
- `tokens.css` / `tokens.json` — every token; `components/bundle.css` — the compiled classes.
- Icons exported: `CheckIcon`, `CloseIcon`, `ChevronLeftIcon`, `ChevronRightIcon`, `SettingsIcon`,
  `DocumentIcon`, `FolderIcon`, `MailIcon`, `PageIcon`, `ChatBubbleIcon`, `WarningIcon`, `SunIcon`,
  `MoonIcon`, `ComputerIcon`, `SidebarToggleIcon`, `OpenNewWindowIcon`.
- Not in this bundle: the PDF/XLSX/DOCX/PPTX file viewers and mermaid diagrams (they error if
  rendered), and brand logos other than Anthropic and MCP (they fall back to a generic tool icon).

### 4. Example

```jsx
const { AppProviders, Card, Alert, FormField, Input, Button } = window.EratoUI;

function Settings() {
  const [name, setName] = React.useState("Research assistant");
  return (
    <AppProviders>
      <div className="min-h-screen bg-theme-bg-primary text-theme-fg-primary p-6">
        <div className="max-w-md mx-auto flex flex-col gap-4">
          <Alert type="info" title="Heads up">Changes apply to new chats only.</Alert>
          <Card variant="surface" size="md">
            <div className="flex flex-col gap-4">
              <FormField label="Assistant name" htmlFor="name" required>
                <Input id="name" value={name} onChange={(e) => setName(e.target.value)} />
              </FormField>
              <div className="flex justify-end gap-2">
                <Button variant="secondary">Cancel</Button>
                <Button variant="primary">Save</Button>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </AppProviders>
  );
}
```
