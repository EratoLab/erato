# Office clipboard fixtures

The Word document in `source/` supplies the selections and instructions for recording new clipboard snapshots. The composer tests replay `browser/` events and check the resulting Markdown and uploaded file bytes. A separate test checks the pass-through formats against the paired native Word captures. Both run without Office or access to the system clipboard.

| Directory  | Contents                                                                                                                                                                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `browser/` | Chrome paste events for the 15 Word selections T01–T12, including the T06 and T10 variants, and two Excel selections. Each JSON file contains the advertised types, ordered item kinds and MIME types, string payloads, and base64-encoded files. |
| `native/`  | The 15 original macOS pasteboard captures attached to ERMAIN-1382. Each contains the native format names and payload bytes keyed by SHA-256. Match a filename with its browser counterpart to investigate format differences.                     |
| `source/`  | The original BADE-133 Word document used to make the selections.                                                                                                                                                                                  |

The Word captures came from Word 16.115.2 on macOS 27.2.1. Replaying those pasteboards into Chrome 158.0.8127.89 produced the Word browser fixtures. The Excel fixtures came from copying the equivalent full table and selected cell range directly from Excel 16.115.2 into Chrome.

## Recording another selection

1. Open the document in Word and copy the selection described by the case. For Excel, recreate the T06 table and copy the desired cells.
2. Open the clipboard verification composer in Storybook. Run the snippet below in the Chrome DevTools console for the story frame, then paste once into the composer. It logs the browser-visible event while the composer handles the same paste.
3. In the console, copy the logged string contents into `browser/<case>.json`. Use a new case name for a different browser or selection and record its provenance here.
4. From `frontend/`, run `pnpm exec vitest run src/components/ui/Chat/ChatInput.test.tsx -t 'pastes the recorded Office selection' --update`. Review the Markdown and uploaded file details in the snapshot diff against the original selection before accepting it.

```js
document.addEventListener(
  "paste",
  async ({ clipboardData }) => {
    const types = Array.from(clipboardData.types);
    const items = Array.from(clipboardData.items, (item) => [
      item.kind,
      item.type,
    ]);
    const data = Object.fromEntries(
      types
        .filter((type) => type !== "Files")
        .map((type) => [type, clipboardData.getData(type)]),
    );
    const files = await Promise.all(
      Array.from(clipboardData.files, async (file) => {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const base64 = btoa(
          Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""),
        );
        return { name: file.name, type: file.type, base64 };
      }),
    );
    console.log(JSON.stringify({ types, items, data, files }));
  },
  { once: true, capture: true },
);
```
