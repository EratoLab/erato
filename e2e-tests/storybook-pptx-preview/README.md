# PPTX preview geometry harness

Opens the `UI/FilePreviewModal` deck stories in a real browser at several
window sizes and checks that the slide stays inside the preview, that the
wide preview stays within 75% of the window height, that a 16:9 slide takes
the preview's width on a tall window, and that the thumbnail strip scrolls.

The decks in `frontend/.storybook/fixtures/pptx-preview/` (16:9 and 4:3,
eight slides each) have a red outline on each slide's edges, so clipping is
also visible by eye.

Start Storybook from `frontend/`:

```bash
pnpm exec storybook dev -p 6139 --no-open --ci
```

Run the harness from `e2e-tests/`:

```bash
pnpm exec playwright test -c storybook-pptx-preview/playwright.config.ts
```

Set `STORYBOOK_URL` to point at a Storybook on another port.
