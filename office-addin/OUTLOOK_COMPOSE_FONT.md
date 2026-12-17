# Testing Insert at Cursor (ERMAIN-1417)

## Local reproduction

From a clean checkout, run these commands from the repository root. Skip the first three commands if the add-in already has its packaged frontend and dependencies.

```sh
(cd frontend && just install)
pnpm --dir frontend pack:lib
(cd office-addin && just install)
cd office-addin
just compose-font
```

[Open the test editor](http://127.0.0.1:3002/office-addin/compose-font.html) in Chromium.
The page uses the add-in's Vite configuration and calls `replaceComposeSelection`.
A small Office stub passes the write to the browser's editable area. No sign-in, backend or generated email is needed.

1. Choose **Empty** and **Two paragraphs**. Click **Reset** and type `Typed ` at the caret.
2. Click **Original** to insert the pre-fix HTML for this sample. Compare the rendered font names and point sizes below the buttons.
3. Reset, type the same reference and click **Current**. Also try inserting before typing anything.
4. Repeat with the formatted text and the reply. Try each sample. Check bold, the link destination, list structure and the unchanged signature and history.

In local Chromium, the original single paragraph matched the reference. Two HTML paragraphs after typing switched from 16 pt Courier New to 12 pt serif. Across the three drafts and five samples, the font and size matched in these runs.

| Insertion point          | Original | Current |
| ------------------------ | -------- | ------- |
| Immediately after Reset  | 12/15    | 14/15   |
| After typing a reference | 4/15     | 14/15   |

Inserting a list inside the Georgia span surrounded by unstyled text still used the editor's base font. This is a browser reproduction. Outlook has its own editing and HTML conversion behavior.

## Live Outlook

Use a test mailbox with disposable drafts. Both buttons write at the current selection. The page never sends mail.

1. Stop the browser-only server. Run `just dev` in `office-addin` with the usual HTTPS Funnel setup. Run `just compose-font-manifest` in a second terminal in the same directory. This uses the generated Funnel manifest and gives the test pane its own add-in ID.
2. [Sideload](https://learn.microsoft.com/en-us/office/dev/add-ins/outlook/sideload-outlook-add-ins-for-testing#sideload-manually) `office-addin/tmp/compose-font.xml` and open **Test compose font** in a message.
3. Pick a distinctive compose font and size. Compare **Original** and **Current** in separate, otherwise identical HTML messages. Check an untouched empty draft, a typed reference, a locally formatted paragraph and a reply with a differently styled signature and quoted history. Put the caret back in the body before each insertion. Check font and size with Outlook's toolbar for each paragraph.
4. Repeat **Current** in plain-text mode. Check line breaks and readable link and list text.

Record the client build, compose format, caret location, expected and actual font and size for each mismatch. Classic Outlook for Windows, new Outlook for Windows and Outlook on the web all still need live verification.

## Client limitations

- [Office.js selection reads](<https://learn.microsoft.com/en-us/javascript/api/outlook/office.messagecompose?view=outlook-js-preview#outlook-office-messagecompose-getselecteddataasync-member(1)>) return empty data at a collapsed caret. They give no exact font or position. Plain content uses text coercion to let the editor supply the typing font.
- Rich content retains HTML. Where all editable runs expose the same explicit family and absolute size, the add-in supplies those two properties as a hint. [Microsoft documents that inline CSS is unsupported for body selection writes](<https://learn.microsoft.com/en-us/javascript/api/outlook/office.body?view=outlook-js-preview#outlook-office-body-setselecteddataasync-member(1)>). Clients can discard the hint. Missing, mixed or stylesheet-only fonts leave formatting to the client. Paragraphs can inherit inline, but lists and tables can still start a new block with the editor's base font.
