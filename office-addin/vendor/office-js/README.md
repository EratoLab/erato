# Office.js for internal deployments

Erato serves the Microsoft Office.js runtime under the add-in's own origin. The
snapshot dated 2026-12-10 contains Office.js build `16.0.20710.15050`, the
Outlook, Word, Excel and PowerPoint host scripts, locale files and runtime
helpers. The add-in loads Microsoft Ajax locally before Office.js because older
Office builds otherwise request it from the ASP.NET CDN: Office 2016 MSI Word,
Excel and PowerPoint (`*-win32-16.00.js`) and classic Outlook builds that get
`outlook-win32-16.00.js` or `-16.01.js`. Microsoft Ajax replaces the browser's
`startsWith`, `endsWith` and `trim` methods with its own, and its `startsWith`
and `endsWith` ignore a start position. The add-in puts the browser's methods
back once Microsoft Ajax has loaded.

The files in `runtime.tgz` are unmodified Microsoft assets. Their original
names and relative paths matter because Office.js locates its own script tag
and builds sibling URLs from it. The archive is not an npm dependency: the
add-in's Vite config unpacks its `package/dist/` files once
(`runtime.mjs`, into `node_modules/.cache/office-js-runtime/`), serves them in
development and copies them into the build under `office-js/<version>/`,
including the Microsoft license. Nothing outside the add-in bundle, such as the
image build or its generated third-party notices, knows about the runtime.

## Updating the snapshot

`node check-cdn.mjs` in this directory compares the snapshot with Microsoft's
live CDN. It exits with 1 and names the reason when the add-in should refresh:
Microsoft changed a host script the add-in serves, the loader's host/version
table names a newer script (newer Office builds would get the older one), or
the CDN serves a host script the snapshot lacks. A changed loader build alone,
new locales and changed helper files are printed as notes. `--json` prints the
same for automation. Run it before every Erato release.

1. Unpack `runtime.tgz` in a temporary directory. Refresh the files under
   `package/dist/` from Microsoft's production CDN and the license from the
   OfficeDev repository. Check the new loader's host/version table, supported
   locales, and any new filenames requested by the host scripts. Record the
   new loader build here.
   [Microsoft production loader](https://officeapis.public.onecdn.static.microsoft/1/office.js) · [Microsoft license](https://github.com/OfficeDev/office-js/blob/release/LICENSE.md)
2. Update the date-based package version, regenerate `SHA256SUMS` from the
   contents of `package/dist/`, and repack the `package/` directory into
   `runtime.tgz`. The version names the path the add-in serves the files
   under, so browsers never mix two snapshots.
   To verify an extracted copy, run `shasum -a 256 -c /path/to/SHA256SUMS`
   in its `dist/` directory.
3. Test a cold task-pane launch with public script hosts blocked. In classic
   Outlook, open a message and confirm the pane can read its subject. Exercise
   the document hosts as well because they use the same loader.

Microsoft does not maintain, update, or support the Erato add-in. Microsoft
requires its CDN reference for Marketplace submissions. [Office.js distribution guidance](https://learn.microsoft.com/en-us/office/dev/add-ins/develop/referencing-the-javascript-api-for-office-library-from-its-cdn)
