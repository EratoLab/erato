# Changelog

All notable changes to this project will be documented in this file.

<!--

More docs: see bottom

Typical "Notable changes" categories to copy & paste:

#### Features and enhancements
#### Stability improvements
#### Bug fixes
#### Test coverage
#### Documentation
#### Documentation & Website
#### Security
#### Observability
#### Dependency changes
#### Chores & Developer experience
#### Other

-->

## [Unreleased]

### Notable changes

#### Features and enhancements

**Conditional sections for what an Office pane declares.** An action facet's `template` and the `description` and `parameters` of client tools can hold `{{#key}}…{{/key}}` (kept when `key` is true) and `{{^key}}…{{/key}}` (kept when it is false). A key is true when the facet allows an argument of that name and the request sends it non-empty, or when the facet allows `pane_features` and its comma- or space-separated tokens name the key. A pane that declares nothing gets exactly the text it got before, so a configuration package can add tool fields without waiting for open panes to reload. Startup refuses malformed sections, keys no request can make true, and `parameters` that are not a JSON Schema object in any key combination. Action-facet arguments the facet does not allow are now logged and ignored instead of answered with 400, so a rollback cannot break panes that cached `allowed_args`. Deploy the backend before a package that uses sections.

## [0.11.0] - 2026-12-16

### Notable changes

#### Features and enhancements

**PowerPoint pane: checked, targeted editing.** On Windows and Mac the pane can change the open presentation through a checked change that is approved once: text, formatting, links, alt text, shapes, tables and slide operations, and, by replacing the slide with an updated copy, speaker notes, chart data and hidden slides. Content the pane cannot write is listed under "Check this" instead of failing the change, the outcome stays visible under the answer, and a new `powerpoint_read_deck` read gives the model the whole deck with the author's style profile. The pane's limits are now configurable under `integrations.ms_office.addin.default_settings.powerpoint_limits`, with larger defaults. The tools appear only once the subscription configuration package declares them. [#1775](https://github.com/EratoLab/erato/pull/1775), [#1783](https://github.com/EratoLab/erato/pull/1783), [#1784](https://github.com/EratoLab/erato/pull/1784), [#1791](https://github.com/EratoLab/erato/pull/1791), [#1814](https://github.com/EratoLab/erato/pull/1814), [#1815](https://github.com/EratoLab/erato/pull/1815), [#1820](https://github.com/EratoLab/erato/pull/1820), [#1823](https://github.com/EratoLab/erato/pull/1823), [#1828](https://github.com/EratoLab/erato/pull/1828)

**PowerPoint pane: the master of an uploaded file.** The pane can give the open presentation the slide master of a PPTX or POTX the user uploads, as a step of its own the user approves. The master comes in whole, the slides move onto its layouts, and where its slide size differs the slides are scaled with it. Slides built on that file go on it afterwards, also on a Mac, and slides on another master need the user's word. New limit `powerpoint_limits.kb_per_master_file`. The operation appears only once the subscription configuration package lists it. [#1879](https://github.com/EratoLab/erato/pull/1879) A slide that several of the master's layouts fit, such as one of several cover variants, goes on the master's first of them, named on the card. [#1882](https://github.com/EratoLab/erato/pull/1882) The result lists the keys each new layout's placeholders are filled by, so slides on a layout without a title need no extra read. [#1883](https://github.com/EratoLab/erato/pull/1883)

**Generated slides on the deck's own master.** Design tools can build slides on the open deck's own master and layouts; the pane fits their text before asking, evens out titles, takes the footer from the deck's visible slides and keeps the slides as made. Tool pictures now count against one budget per answer (`generation.pictures_per_message`, default 6). Deploy the matching design tools server before this release. See [`upgrade_guides/0_10_0_to_0_11_0.md`](upgrade_guides/0_10_0_to_0_11_0.md). [#1795](https://github.com/EratoLab/erato/pull/1795), [#1799](https://github.com/EratoLab/erato/pull/1799), [#1803](https://github.com/EratoLab/erato/pull/1803), [#1824](https://github.com/EratoLab/erato/pull/1824)

**Word pane: safer writes and more of the document.** A write guard keeps computed fields, charts, locked content and pending revisions unchanged and lists them under "Check this"; after a change the pane updates fields and can write cross-references; tracked changes can be accepted or rejected (Word for Windows and Mac). The document read now shows footnotes, field results, headers, footers and pictures, reads merged table cells correctly and uses far fewer tokens on tables, and Word for the web tells the model up front what it cannot write. The new tools need the matching configuration package. [#1813](https://github.com/EratoLab/erato/pull/1813), [#1819](https://github.com/EratoLab/erato/pull/1819), [#1829](https://github.com/EratoLab/erato/pull/1829), [#1830](https://github.com/EratoLab/erato/pull/1830), [#1838](https://github.com/EratoLab/erato/pull/1838)

**Outlook pane: change recipients, attachments, categories and appointments.** Through an approved change the pane can set recipients, attach chat files (also to a reply), set categories, and change an appointment's time, location, rooms, series and sensitivity. Nothing is sent. This needs the matching configuration package. [#1812](https://github.com/EratoLab/erato/pull/1812)

**A compact, readable work trace.** Long tool runs fold into one line per stretch with counters per source, step count and duration; the running step is shown underneath, steps have readable names and repeated reads collapse into one row. "Activity while responding" now defaults to Compact. MCP and client tools can be given a `title`, and client tools can be marked `read_only`. See [`upgrade_guides/0_10_0_to_0_11_0.md`](upgrade_guides/0_10_0_to_0_11_0.md). [#1810](https://github.com/EratoLab/erato/pull/1810), [#1816](https://github.com/EratoLab/erato/pull/1816), [#1818](https://github.com/EratoLab/erato/pull/1818), [#1821](https://github.com/EratoLab/erato/pull/1821), [#1825](https://github.com/EratoLab/erato/pull/1825)

**Answers show the files they link.** An answer now offers exactly the files it links, instead of guessing from the tool calls; every other file a tool made or fetched stays in that call's details. [#1862](https://github.com/EratoLab/erato/pull/1862)

**Reasoning effort per model.** In the model picker, each model that offers reasoning levels opens them as a sub-menu (on phones as a page, in the iPhone app as a system sub-menu). The picker remains opt-in through `frontend.enable_reasoning_effort_picker`. Component kits that use `DropdownMenu` items need to follow the new item types. [#1805](https://github.com/EratoLab/erato/pull/1805), [#1806](https://github.com/EratoLab/erato/pull/1806), [#1808](https://github.com/EratoLab/erato/pull/1808)

**Sources as inline chips.** With `frontend.citation_style = "inline_chips"` an answer shows each source as a small chip where it cites it, with a list on hover or tap, instead of the footnote list (beta, default `"footnotes"`). [#1827](https://github.com/EratoLab/erato/pull/1827), [#1855](https://github.com/EratoLab/erato/pull/1855)

**Simplified Chinese.** The web app, the Office add-in and Teams cards are available in Simplified Chinese (`zh`); all Chinese language variants use it. [#1785](https://github.com/EratoLab/erato/pull/1785)

**Conversation mode: interrupting the voice.** Talking over the voice pauses it at once and it goes on after a short "mhm" or "yes"; the next turn knows how much of a stopped reply was heard. Listening words for further languages can be configured (`audio_conversational.listening_words.<language>`, alpha). [#1738](https://github.com/EratoLab/erato/pull/1738), [#1739](https://github.com/EratoLab/erato/pull/1739)

**Phones and the Erato iPhone app.** Staged files sit in one sideways row and the "+" menu shows the model first. The iPhone app gets the composer's "@" assistants in place, a chat-list column and sidebar on wide screens, the chat moving with the keyboard, search shortcuts for server-enabled starts, and Microsoft Intune app protection through the new public `GET /api/v1beta/mobile/description` (`[mobile.intune]`, alpha). See [`upgrade_guides/0_10_0_to_0_11_0.md`](upgrade_guides/0_10_0_to_0_11_0.md). [#1718](https://github.com/EratoLab/erato/pull/1718), [#1789](https://github.com/EratoLab/erato/pull/1789), [#1793](https://github.com/EratoLab/erato/pull/1793), [#1794](https://github.com/EratoLab/erato/pull/1794), [#1801](https://github.com/EratoLab/erato/pull/1801), [#1802](https://github.com/EratoLab/erato/pull/1802), [#1807](https://github.com/EratoLab/erato/pull/1807), [#1811](https://github.com/EratoLab/erato/pull/1811), [#1839](https://github.com/EratoLab/erato/pull/1839), [#1840](https://github.com/EratoLab/erato/pull/1840), [#1843](https://github.com/EratoLab/erato/pull/1843), [#1848](https://github.com/EratoLab/erato/pull/1848), [#1852](https://github.com/EratoLab/erato/pull/1852), [#1861](https://github.com/EratoLab/erato/pull/1861)

Other enhancements: the Office add-in serves Office.js from its own origin, so it works where Microsoft's CDN is blocked [#1826](https://github.com/EratoLab/erato/pull/1826); favicons are generated as ICO, SVG and touch PNG, and changed frontend files can be picked up without a restart (`frontend.asset_revalidation_interval_seconds`) [#1797](https://github.com/EratoLab/erato/pull/1797), [#1804](https://github.com/EratoLab/erato/pull/1804); the desktop upload setting sits with the other tools and can be answered "Always" or "Never" from the upload card [#1809](https://github.com/EratoLab/erato/pull/1809); the configuration reference shows which keys reload at runtime [#1859](https://github.com/EratoLab/erato/pull/1859).

#### Stability improvements

A message lost on a dropped connection is sent again by itself and saved once (migration `0085`). [#1832](https://github.com/EratoLab/erato/pull/1832)

The app starts and responds faster: the first screen appears once its essentials are loaded, the page carries its theme, requests no longer copy the whole configuration, long chats open much faster and API JSON is compressed. [#1833](https://github.com/EratoLab/erato/pull/1833), [#1834](https://github.com/EratoLab/erato/pull/1834), [#1835](https://github.com/EratoLab/erato/pull/1835), [#1837](https://github.com/EratoLab/erato/pull/1837)

Text extraction of a file is attempted at most three times per deployed version, so a file that breaks extraction is no longer retried without end (migration `0086`). [#1860](https://github.com/EratoLab/erato/pull/1860)

#### Bug fixes

- A prompt-injection pattern found in a tool result or file withholds only that content, instead of ending the run and leaving the chat unusable. [#1817](https://github.com/EratoLab/erato/pull/1817)
- References to files in MCP tool arguments are now checked against the user's file access. [#1798](https://github.com/EratoLab/erato/pull/1798)
- Chat answers on OpenAI GPT-5.6 and later use prompt caching again. [#1822](https://github.com/EratoLab/erato/pull/1822)
- Gemini: approving or rejecting tool calls continues correctly, and reasoning effort no longer causes thinking errors. [#1776](https://github.com/EratoLab/erato/pull/1776), [#1777](https://github.com/EratoLab/erato/pull/1777)
- Uploads keep working after one that overlapped the page start. [#1721](https://github.com/EratoLab/erato/pull/1721)
- Starting a new chat no longer silently reopens the answer stream it closed. [#1841](https://github.com/EratoLab/erato/pull/1841)
- A copied PowerPoint or Excel file starts its own pane chat instead of resuming the original's. [#1800](https://github.com/EratoLab/erato/pull/1800)
- Slide previews are no longer taller than wide on large windows. [#1792](https://github.com/EratoLab/erato/pull/1792)

#### Deprecations and upgrade notes

- **Update the subscription configuration package (`erato-subscription-content`) together with this release.** The new PowerPoint, Word and Outlook tools and their wording ship in the package; without it they are not offered. Where design tools build slides, update the design tools server first. [#1775](https://github.com/EratoLab/erato/pull/1775), [#1799](https://github.com/EratoLab/erato/pull/1799), [#1812](https://github.com/EratoLab/erato/pull/1812), [#1813](https://github.com/EratoLab/erato/pull/1813)
- **Apply migrations `0085` and `0086`** before the new version serves traffic. Do not run the new frontend against an older backend: a resent message could be saved twice. [#1832](https://github.com/EratoLab/erato/pull/1832), [#1860](https://github.com/EratoLab/erato/pull/1860)
- **The work trace folds while answering by default.** Users who chose "Detailed" keep it. [#1816](https://github.com/EratoLab/erato/pull/1816)
- **Prompt-injection guardrails** no longer block on matches in tool results and files (they withhold the content), and no longer scan the model's replies or the system prompt. Set `untrusted_content_action = "log"` to only log. [#1817](https://github.com/EratoLab/erato/pull/1817)
- **OpenAI cache writes** on GPT-5.6 and later cost 1.25 times the input price; single-call answers can cost more, multi-step answers much less. [#1822](https://github.com/EratoLab/erato/pull/1822)
- **Office.js** is now served by Erato and updates with Erato releases. Marketplace submissions still require Microsoft's CDN. [#1826](https://github.com/EratoLab/erato/pull/1826)
- **Downgrading:** remove any `mcp_servers.*.tools.*.title` from the configuration first. [#1810](https://github.com/EratoLab/erato/pull/1810)

#### Dependency changes

- Updates the `rust-genai` fork to 0.7.7. [#1777](https://github.com/EratoLab/erato/pull/1777)
- Upgrades the frontend's Storybook to 11 and TypeScript to 5.9 (development only). [#1782](https://github.com/EratoLab/erato/pull/1782)

### Full list of changes

- Tell the phone app when a start may reopen the last chat [#1718](https://github.com/EratoLab/erato/pull/1718)
- Uploads after one that overlapped the page start go out again [#1721](https://github.com/EratoLab/erato/pull/1721)
- Dictation test: wait for the turn to stop after the shell closed for good [#1735](https://github.com/EratoLab/erato/pull/1735)
- Talking over the voice: it pauses at once and goes on after a "mhm" (ERMAIN-1362) [#1738](https://github.com/EratoLab/erato/pull/1738)
- Conversation mode: after a spoken reply is stopped, the next turn knows what was heard (ERMAIN-1361) [#1739](https://github.com/EratoLab/erato/pull/1739)
- Two test races: the keyboard's cover claim, a recorder test's wait [#1770](https://github.com/EratoLab/erato/pull/1770)
- PowerPoint pane: targeted edits through the checked plan and one approval (ERMAIN-1374) [#1775](https://github.com/EratoLab/erato/pull/1775)
- Handle Gemini tool call approval/rejection correctly [#1776](https://github.com/EratoLab/erato/pull/1776)
- Update rust-genai fork and resolve Gemini thinking errors [#1777](https://github.com/EratoLab/erato/pull/1777)
- Stabilize flakey frontend tests [#1779](https://github.com/EratoLab/erato/pull/1779)
- Run storybook as tests in CI [#1780](https://github.com/EratoLab/erato/pull/1780)
- Allow multiple worktree to run instances in parallel [#1781](https://github.com/EratoLab/erato/pull/1781)
- Upgrade frontend Storybook to 11.0.1 (ERMAIN-328) [#1782](https://github.com/EratoLab/erato/pull/1782)
- ERMAIN-1374: Keep a chained change's outcome in the message; PowerPoint table summary and settings row [#1783](https://github.com/EratoLab/erato/pull/1783)
- PowerPoint pane: footer placeholders and the target layout in the frame, no layout applied twice (ERMAIN-1374) [#1784](https://github.com/EratoLab/erato/pull/1784)
- Add zh (Simplified Chinese) as tier 2 supported language [#1785](https://github.com/EratoLab/erato/pull/1785)
- Lock GitHub Actions dependencies for all four workflows [#1786](https://github.com/EratoLab/erato/pull/1786)
- Upgrade CI actions and restrict latest image tags to main [#1787](https://github.com/EratoLab/erato/pull/1787)
- Use Blacksmith persistent builders for Docker layer caching [#1788](https://github.com/EratoLab/erato/pull/1788)
- Public mobile description with Intune app protection settings [#1789](https://github.com/EratoLab/erato/pull/1789)
- Build frontend assets once on AMD64 [#1790](https://github.com/EratoLab/erato/pull/1790)
- PowerPoint pane: configurable limits with generous defaults [#1791](https://github.com/EratoLab/erato/pull/1791)
- PPTX preview in the web modal: size the viewer from the slide (ERMAIN-1394) [#1792](https://github.com/EratoLab/erato/pull/1792)
- Phone app: the "@" list floats above the app's composer bar, keyboard up [#1793](https://github.com/EratoLab/erato/pull/1793)
- Phone composer: staged files in one sideways row [#1794](https://github.com/EratoLab/erato/pull/1794)
- PowerPoint pane: build new slides on the open deck's own master [#1795](https://github.com/EratoLab/erato/pull/1795)
- ci: right-size 8 runners (~$293/month) [#1796](https://github.com/EratoLab/erato/pull/1796)
- Add option to revalidate asset paths during runtime [#1797](https://github.com/EratoLab/erato/pull/1797)
- Check file access for erato-file references in MCP tool arguments [#1798](https://github.com/EratoLab/erato/pull/1798)
- PowerPoint pane: fit created slides' text before the apply, even out titles, one picture budget [#1799](https://github.com/EratoLab/erato/pull/1799)
- Chat offers only final files; a copied Office file starts its own pane chat [#1800](https://github.com/EratoLab/erato/pull/1800)
- Phone: picked assistants show as chips in the app's bar; iOS rows in the assistant lists [#1801](https://github.com/EratoLab/erato/pull/1801)
- Composer: tell the app what a file input takes; the input lies over the + [#1802](https://github.com/EratoLab/erato/pull/1802)
- PowerPoint pane: footers follow the footer source rule [#1803](https://github.com/EratoLab/erato/pull/1803)
- Favicons: serve an .ico unchanged, never answer 500 for an unreadable source [#1804](https://github.com/EratoLab/erato/pull/1804)
- Reasoning effort as a section of the model picker [#1805](https://github.com/EratoLab/erato/pull/1805)
- Reasoning effort as a sub-menu: DropdownMenu draws sub-menus, the history filter uses it [#1806](https://github.com/EratoLab/erato/pull/1806)
- Phone app bar: a picked @Name highlighted in its field, no chip [#1807](https://github.com/EratoLab/erato/pull/1807)
- Each model with reasoning levels opens them; no separate effort row [#1808](https://github.com/EratoLab/erato/pull/1808)
- Sidecar uploads: a row in the tool list and Always/Never allow on the upload card [#1809](https://github.com/EratoLab/erato/pull/1809)
- Compact work trace with source summary and friendly step names [#1810](https://github.com/EratoLab/erato/pull/1810)
- The "+" menu shows the model first [#1811](https://github.com/EratoLab/erato/pull/1811)
- Outlook pane: recipients, attachments, categories and appointment fields through a checked change [#1812](https://github.com/EratoLab/erato/pull/1812)
- Word: write guard, field updates, cross-reference fields, accept/reject tracked changes [#1813](https://github.com/EratoLab/erato/pull/1813)
- PowerPoint: write guard and the missing change operations [#1814](https://github.com/EratoLab/erato/pull/1814)
- PowerPoint: speaker notes, chart data and hidden slides via the slide round trip [#1815](https://github.com/EratoLab/erato/pull/1815)
- Fold the work trace while answering by default [#1816](https://github.com/EratoLab/erato/pull/1816)
- Prompt-injection guardrail: withhold a matching tool result instead of ending the run [#1817](https://github.com/EratoLab/erato/pull/1817)
- Live work trace: name the reasoning section, count the steps so far [#1818](https://github.com/EratoLab/erato/pull/1818)
- Word: the document read shows footnotes, field results, headers, footers and pictures read-only, with the author style profile [#1819](https://github.com/EratoLab/erato/pull/1819)
- PowerPoint: one anchored read of the whole deck, with the author style profile [#1820](https://github.com/EratoLab/erato/pull/1820)
- Live work trace: a reasoning section names itself [#1821](https://github.com/EratoLab/erato/pull/1821)
- Chat answers keep OpenAI prompt caching on GPT-5.6 and later [#1822](https://github.com/EratoLab/erato/pull/1822)
- PowerPoint pane: no card for a change that writes nothing; slide reads take a slide number [#1823](https://github.com/EratoLab/erato/pull/1823)
- PowerPoint pane: slides built on the deck's master stay as made [#1824](https://github.com/EratoLab/erato/pull/1824)
- Live work trace: counts on one line, running step underneath; client steps named by their host [#1825](https://github.com/EratoLab/erato/pull/1825)
- Serve Office.js from the Erato add-in origin [#1826](https://github.com/EratoLab/erato/pull/1826)
- Sources as inline chips (ERMAIN-986) [#1827](https://github.com/EratoLab/erato/pull/1827)
- PowerPoint pane: list the last change's open checks under its outcome [#1828](https://github.com/EratoLab/erato/pull/1828)
- Word for the web: tell the model up front which changes the pane cannot write [#1829](https://github.com/EratoLab/erato/pull/1829)
- Word read: send each table once, without default cell fields [#1830](https://github.com/EratoLab/erato/pull/1830)
- Fix Pages build for the configuration reference [#1831](https://github.com/EratoLab/erato/pull/1831)
- Chat send: a message lost on the way goes again by itself and is saved once [#1832](https://github.com/EratoLab/erato/pull/1832)
- Start: the first screen shows once its essentials are in, and nothing is sent with defaults [#1833](https://github.com/EratoLab/erato/pull/1833)
- A request no longer copies the whole configuration [#1834](https://github.com/EratoLab/erato/pull/1834)
- The web page carries its theme, so the app does not ask for theme.json [#1835](https://github.com/EratoLab/erato/pull/1835)
- Faster long chats: tool JSON mounted on open, compressed API JSON [#1837](https://github.com/EratoLab/erato/pull/1837)
- Word tables: read merged cells by grid column and keep jagged widths [#1838](https://github.com/EratoLab/erato/pull/1838)
- Offer server-enabled starts in the phone's search (spotlightActions) [#1839](https://github.com/EratoLab/erato/pull/1839)
- In an app on a wide screen: sidebar beside the page, left-edge swipe, corner toggle, re-measure on safe-area changes [#1840](https://github.com/EratoLab/erato/pull/1840)
- Leaving for a new chat no longer reopens the answer it closed [#1841](https://github.com/EratoLab/erato/pull/1841)
- In an app: native pieces at every width, the chat list as the app's column on a wide page [#1843](https://github.com/EratoLab/erato/pull/1843)
- E2E many-models: chat with gpt-6-luna instead of the retired gpt-5 [#1844](https://github.com/EratoLab/erato/pull/1844)
- In an app: the column draws the line of the page's sidebar, as the theme shows it [#1848](https://github.com/EratoLab/erato/pull/1848)
- In the app: the chat moves with the keyboard, not after it [#1852](https://github.com/EratoLab/erato/pull/1852)
- Source chips sit on the text line, stay with their word, and use the shared menu rows [#1855](https://github.com/EratoLab/erato/pull/1855)
- Add design-sync state for the Erato UI design system [#1856](https://github.com/EratoLab/erato/pull/1856)
- Optimize E2E runner splits & cluster setup for cost [#1857](https://github.com/EratoLab/erato/pull/1857)
- Reuse unchanged mock LLM and MCP images in CI [#1858](https://github.com/EratoLab/erato/pull/1858)
- Add runtime-reloadable attribute for confiuration reference [#1859](https://github.com/EratoLab/erato/pull/1859)
- Introduce retry limit to file extraction attempts [#1860](https://github.com/EratoLab/erato/pull/1860)
- Mobile app: the page follows the app's arrangement, not its width [#1861](https://github.com/EratoLab/erato/pull/1861)
- Chat shows with an answer exactly the files the answer links [#1862](https://github.com/EratoLab/erato/pull/1862)

## [0.10.0] - 2026-12-02

### Notable changes

#### Features and enhancements

**Assistant pinning, ownership transfer and sharing controls.** Users can pin assistants (their own, shared with them, and published Assistant Hub assistants) from the Assistants page, the Assistant Hub and the sidebar; pinned assistants are listed first in the sidebar, up to `frontend.pinned_assistants_limit` per user (default 5). Assistant ownership can be transferred to another user, and `assistants.allow_editors_to_manage_sharing = true` lets editors manage direct viewer and editor grants (default `false`). The Share dialog and the Assistant Hub can show directory users as `Name <email>` and search by email (`frontend.sharing.user_display_mode = "name_and_email"`), and an optional notice under the dialog title explains which groups an assistant can be shared with (`frontend.sharing.assistant_group_sharing_notice`). The Assistant Hub now keeps an audit history of every submission, new version, accept, reject, withdraw, publish, unpublish, make-current and feature action, shown in a history view (events are recorded from this version on), and can optionally require strict `MAJOR.MINOR.PATCH` versions that increase with every submission (`assistant_hub.validate_version_semver_format = true`). Migrations `0082` to `0084` are additive. See [`upgrade_guides/0_9_0_to_0_10_0.md`](upgrade_guides/0_9_0_to_0_10_0.md). [#1771](https://github.com/EratoLab/erato/pull/1771), [#1765](https://github.com/EratoLab/erato/pull/1765), [#1759](https://github.com/EratoLab/erato/pull/1759), [#1763](https://github.com/EratoLab/erato/pull/1763), [#1761](https://github.com/EratoLab/erato/pull/1761), [#1699](https://github.com/EratoLab/erato/pull/1699)

**Assistant delegation: separate picker and discovery.** Two optional settings extend assistant mentions in the composer: `delegation.assistants.dedicated_picker = true` shows an "Assistants" button that opens the assistant browser instead of a row in the tools menu, and `delegation.assistants.discovery_enabled = true` (requires `delegation.assistants.enabled`) lets the model search the user's accessible assistants through `@Any` and delegate to one or several matches. Both are off by default (beta). The composer's tools menu is simplified: connectors and assistants each get one row that shows state and opens a dialog (search, display names, per-chat checkboxes, "Allow changes"). See [`upgrade_guides/0_9_0_to_0_10_0.md`](upgrade_guides/0_9_0_to_0_10_0.md). [#1743](https://github.com/EratoLab/erato/pull/1743), [#1745](https://github.com/EratoLab/erato/pull/1745), [#1658](https://github.com/EratoLab/erato/pull/1658)

**Personal budgets.** Budget tracking (introduced in 0.9.0) can now show each user their spending in a new read-only Budget tab in Settings (`budget.frontend_tab.enabled`), price cache reads separately from other input tokens (`cost_cached_input_tokens_per_1m`), price models per budget (`budget.model_rates.<model-identifier>.*`), and optionally enforce the limit: with `budget.enforce_limit = true` new generations are refused once spending in the rolling window reaches `budget.max_budget`, and a running request may finish unless `budget.allow_request_to_finish = false`. The composer's budget warning can be dismissed. Spending is now computed from stored per-message usage, and `budget.budget_period_days` is a rolling window; see the upgrade note below. See [`upgrade_guides/0_9_0_to_0_10_0.md`](upgrade_guides/0_9_0_to_0_10_0.md). [#1703](https://github.com/EratoLab/erato/pull/1703), [#1709](https://github.com/EratoLab/erato/pull/1709), [#1711](https://github.com/EratoLab/erato/pull/1711), [#1702](https://github.com/EratoLab/erato/pull/1702)

**Reasoning effort picker.** An optional per-chat control in the model picker lets users choose a reasoning effort (model default, none, low, high or the configured list) per model and chat. The choice is stored per chat, validated against the options the model offers and overrides a facet's reasoning effort (`frontend.enable_reasoning_effort_picker = true`, `chat_providers.providers.<id>.model_settings.reasoning_effort_options`). Off by default (beta); migration `0079` is additive. See [`upgrade_guides/0_9_0_to_0_10_0.md`](upgrade_guides/0_9_0_to_0_10_0.md). [#1744](https://github.com/EratoLab/erato/pull/1744)

**Release notes inbox and Disclaimers.** Operators can publish audience-targeted notes (Markdown, with dismissal stored per user) that appear in the web app's browser inbox (`release_notes.enabled`, `release_notes.entries`; the inbox now also renders other browser-delivered items with a dismiss action), and add notices under a new Disclaimers tab in Settings (`disclaimers.enable_settings_tab`, `disclaimers.<id>.title` and `.content`). The AI usage notice below the chat input renders Markdown, so themes can link a usage policy; it is now opt-in (see the upgrade note below). Both features are off by default (beta); migration `0078` is additive. See [`upgrade_guides/0_9_0_to_0_10_0.md`](upgrade_guides/0_9_0_to_0_10_0.md). [#1740](https://github.com/EratoLab/erato/pull/1740), [#1653](https://github.com/EratoLab/erato/pull/1653), [#1656](https://github.com/EratoLab/erato/pull/1656)

**Office panes decide writes through Erato's approval place.** The Word and Outlook panes no longer decide writes themselves: Outlook reply, reply-all and appointment proposals and Word insert, edit and selection-replace proposals, and Word large changes (document plans, comment changes) are decided in the chat's approval place (Ask / Always / Never, stored with the account and held on every device) and carried out by server-called client tools; Erato continues after the change is applied, and the card is shown on every device (where the pane that prepared the change is not open it shows the title and summary and points to that pane). Approval cards fit the narrow panes in one frame. Where the configuration has no server-called tools the panes keep their own buttons. This needs the matching subscription configuration package (`erato-subscription-content`) and is a breaking change for component kits (`HostArtifact` loses `alwaysAskClientActions`, `clientActionGrantScopes` and `clientActionPresentation`; action-facet `presentation = "auto_prompt"` is no longer read). See [`upgrade_guides/0_9_0_to_0_10_0.md`](upgrade_guides/0_9_0_to_0_10_0.md). [#1659](https://github.com/EratoLab/erato/pull/1659), [#1660](https://github.com/EratoLab/erato/pull/1660), [#1663](https://github.com/EratoLab/erato/pull/1663), [#1668](https://github.com/EratoLab/erato/pull/1668), [#1669](https://github.com/EratoLab/erato/pull/1669), [#1690](https://github.com/EratoLab/erato/pull/1690)

**Outlook and PowerPoint add-ins.** Outlook drafts arrive as formatted HTML (paragraphs, lists, bold, links) and are converted to clean text for plain-text messages; the built-in Outlook facet templates now always ask for an `erato-email-html` block. "Replace draft" rewrites a whole draft while leaving the signature and earlier conversation untouched, and does not overwrite a draft the user changed in the meantime. The Outlook review flow gives better guidance for scheduling an appointment from a draft. The PowerPoint pane can read the deck's masters, layouts, theme and layout frames, and its PPTX preview fits the pane width. Pasting content copied from Word or Excel into the composer keeps its structure as Markdown (tables included) and attaches embedded images. The Replace draft rule requires the new add-in before the package update; see the upgrade note below. [#1694](https://github.com/EratoLab/erato/pull/1694), [#1752](https://github.com/EratoLab/erato/pull/1752), [#1751](https://github.com/EratoLab/erato/pull/1751), [#1764](https://github.com/EratoLab/erato/pull/1764), [#1754](https://github.com/EratoLab/erato/pull/1754), [#1772](https://github.com/EratoLab/erato/pull/1772)

**Conversational audio.** Conversation mode now speaks replies and reads approval cards aloud wherever a speech voice is configured, without extra composer buttons: the "Audio-back", "Stop playback", "Skip", "Read the card aloud" and "Exit audio mode" buttons are removed, whether replies are spoken and cards read aloud become stored preferences in Settings, and the audio button always ends the mode. The voice speaks the language the user spoke in that turn (detected from the recognizer's language and an offline check), users can list up to three languages they speak, and admins can limit the languages and whether the voice follows the speaker (`audio_conversational.spoken_language.*`, alpha; migration `0077`; the backend binary grows by about 65 MB for the language models). Approval cards can be read and decided by voice more reliably: any field behind "more fields" can be asked for by name, the voice says at once that an approval was taken, and a repeated unintelligible approval falls back to the screen. A spoken reply can grow when the user asks to hear more, the transcriber is told the chat's spoken language on every turn, speaking over a reply sends a new message (`audio_conversational.talk_over_voice`), the voice plays as conversation audio so the browser's echo canceller removes it, and a mute button turns the microphone off while the conversation continues. See [`upgrade_guides/0_9_0_to_0_10_0.md`](upgrade_guides/0_9_0_to_0_10_0.md). [#1651](https://github.com/EratoLab/erato/pull/1651), [#1652](https://github.com/EratoLab/erato/pull/1652), [#1654](https://github.com/EratoLab/erato/pull/1654), [#1661](https://github.com/EratoLab/erato/pull/1661), [#1662](https://github.com/EratoLab/erato/pull/1662), [#1666](https://github.com/EratoLab/erato/pull/1666), [#1671](https://github.com/EratoLab/erato/pull/1671), [#1680](https://github.com/EratoLab/erato/pull/1680), [#1725](https://github.com/EratoLab/erato/pull/1725), [#1755](https://github.com/EratoLab/erato/pull/1755), [#1757](https://github.com/EratoLab/erato/pull/1757), [#1758](https://github.com/EratoLab/erato/pull/1758), [#1766](https://github.com/EratoLab/erato/pull/1766), [#1767](https://github.com/EratoLab/erato/pull/1767)

**Phone layout and the Erato iPhone app.** The web app is reworked for phones: it fits the visible height with safe areas and the on-screen keyboard; touch screens get a pressed look instead of a stuck hover, always-visible message actions and iOS-sized buttons, menus and text; the composer is one line with the model list as a sub-menu of the "+" menu; the sidebar drawer follows a finger, pushes the page aside and closes with a tap beside it; settings open as pages with a back button (including in the Office add-in pane); dialogs rise as bottom sheets; sidebar links no longer show a link preview; and app start shows one calm screen in the theme's colour instead of up to seven intermediate screens. The same work lets the separate Erato iPhone app draw native pieces for the page (composer bar, chat list side panel, the iPhone's own menus, top-bar glass buttons, haptics, share sheet, file downloads, Lock Screen conversation with mute, Quote and Explain in the system selection menu, shared items from other apps, a phone that locks mid-conversation); in a browser these pieces do nothing. Custom themes can style the new hooks documented in the theming docs; `:hover` rules in a custom `theme.css` need the media query described in the upgrade guide. See [`upgrade_guides/0_9_0_to_0_10_0.md`](upgrade_guides/0_9_0_to_0_10_0.md). [#1664](https://github.com/EratoLab/erato/pull/1664), [#1673](https://github.com/EratoLab/erato/pull/1673), [#1675](https://github.com/EratoLab/erato/pull/1675), [#1676](https://github.com/EratoLab/erato/pull/1676), [#1678](https://github.com/EratoLab/erato/pull/1678), [#1687](https://github.com/EratoLab/erato/pull/1687), [#1688](https://github.com/EratoLab/erato/pull/1688), [#1692](https://github.com/EratoLab/erato/pull/1692), [#1696](https://github.com/EratoLab/erato/pull/1696), [#1698](https://github.com/EratoLab/erato/pull/1698), [#1704](https://github.com/EratoLab/erato/pull/1704), [#1705](https://github.com/EratoLab/erato/pull/1705), [#1706](https://github.com/EratoLab/erato/pull/1706), [#1708](https://github.com/EratoLab/erato/pull/1708), [#1710](https://github.com/EratoLab/erato/pull/1710), [#1713](https://github.com/EratoLab/erato/pull/1713), [#1716](https://github.com/EratoLab/erato/pull/1716), [#1717](https://github.com/EratoLab/erato/pull/1717), [#1719](https://github.com/EratoLab/erato/pull/1719), [#1722](https://github.com/EratoLab/erato/pull/1722), [#1723](https://github.com/EratoLab/erato/pull/1723), [#1724](https://github.com/EratoLab/erato/pull/1724), [#1684](https://github.com/EratoLab/erato/pull/1684), [#1689](https://github.com/EratoLab/erato/pull/1689), [#1693](https://github.com/EratoLab/erato/pull/1693), [#1715](https://github.com/EratoLab/erato/pull/1715), [#1726](https://github.com/EratoLab/erato/pull/1726), [#1727](https://github.com/EratoLab/erato/pull/1727), [#1728](https://github.com/EratoLab/erato/pull/1728), [#1729](https://github.com/EratoLab/erato/pull/1729), [#1730](https://github.com/EratoLab/erato/pull/1730), [#1731](https://github.com/EratoLab/erato/pull/1731), [#1732](https://github.com/EratoLab/erato/pull/1732), [#1733](https://github.com/EratoLab/erato/pull/1733), [#1734](https://github.com/EratoLab/erato/pull/1734), [#1736](https://github.com/EratoLab/erato/pull/1736), [#1737](https://github.com/EratoLab/erato/pull/1737), [#1746](https://github.com/EratoLab/erato/pull/1746), [#1747](https://github.com/EratoLab/erato/pull/1747), [#1748](https://github.com/EratoLab/erato/pull/1748), [#1753](https://github.com/EratoLab/erato/pull/1753), [#1756](https://github.com/EratoLab/erato/pull/1756), [#1760](https://github.com/EratoLab/erato/pull/1760), [#1768](https://github.com/EratoLab/erato/pull/1768) Inside the app, a start can reopen the chat the person last had open, unless the "Start screen" setting asks for the start page ([#1718](https://github.com/EratoLab/erato/pull/1718)).

Other enhancements: users can choose a compact live activity display ("Activity while responding" in Settings > Appearance; default unchanged) [#1742](https://github.com/EratoLab/erato/pull/1742); inline images in answers open in the preview modal [#1712](https://github.com/EratoLab/erato/pull/1712); an MCP server can return a file as a standard `image` or embedded `resource` content block that names its file through `_meta["chat.erato/file_name"]` (stored as a chat file and handed to the model as an `erato-file://<id>` pointer) [#1720](https://github.com/EratoLab/erato/pull/1720); files of purged chats are now deleted from file storage by the cleanup worker, which needs object-delete permission on the configured storage (migration `0081`; see the upgrade note below) [#1749](https://github.com/EratoLab/erato/pull/1749).

#### Stability improvements

The web app recovers by itself after a server update (one automatic reload per build, or a "A new version is available" notice while an answer streams), shows a Reload panel instead of a blank page, explains network failures in plain language and restores unsent drafts. An answer that finishes during a long network break now shows by itself when the network returns. [#1707](https://github.com/EratoLab/erato/pull/1707), [#1695](https://github.com/EratoLab/erato/pull/1695)

Replicas sharing one PostgreSQL database elect a single owner for the cleanup worker and the scheduled-delivery worker, so several replicas no longer run duplicate cleanup scans or deliveries (migration `0080`; needs PostgreSQL 14 or later and a direct or session-pooled connection). [#1741](https://github.com/EratoLab/erato/pull/1741)

The server now serves frontend files compressed and cacheable itself: fingerprinted files are cached for a year as immutable, everything else revalidates through an ETag. [#1697](https://github.com/EratoLab/erato/pull/1697)

#### Bug fixes

- Files shared into the phone app or added with "+" arrive again after an upload that overlapped the page start; before, every later upload in that page silently did nothing. [#1721](https://github.com/EratoLab/erato/pull/1721)
- A late or duplicate tap on an approval card can no longer decide a different card or run an action twice (a double tap, voice plus tap, two tabs; a late tap on a task's first question no longer approves its second): decisions name their card, and a decision for an earlier card is answered `409 already_continued`. [#1672](https://github.com/EratoLab/erato/pull/1672), [#1679](https://github.com/EratoLab/erato/pull/1679), [#1683](https://github.com/EratoLab/erato/pull/1683)
- The chat follows the answer with one scroll mechanism instead of five, and scrolling near the bottom no longer moves hover above the pointer in Word for Mac. [#1657](https://github.com/EratoLab/erato/pull/1657), [#1667](https://github.com/EratoLab/erato/pull/1667), [#1674](https://github.com/EratoLab/erato/pull/1674)
- Archived assistants can no longer start or continue chats, even through a direct link. [#1762](https://github.com/EratoLab/erato/pull/1762)
- Only PNG, JPEG, GIF and WebP files are sent to models as image input; other files named as images (an SVG, a mislabelled `.png`) are read as text or referenced instead of ending the turn without an answer. [#1750](https://github.com/EratoLab/erato/pull/1750)
- Voice after a phone lock: spoken output plays again and conversation mode listens again instead of showing "The microphone stopped sending audio", and a spoken conversation no longer hears the voice's own wait lines as the user. [#1670](https://github.com/EratoLab/erato/pull/1670), [#1677](https://github.com/EratoLab/erato/pull/1677)
- MCP app views open in the iPhone app instead of the system browser, and the iPhone app's side panel and composer bar keep out of the page's dialogs and take its theme. [#1737](https://github.com/EratoLab/erato/pull/1737), [#1753](https://github.com/EratoLab/erato/pull/1753)

#### Deprecations and upgrade notes

- **Update the subscription configuration package (`erato-subscription-content`) together with this release.** The server-approved Office writes (Word large changes, Outlook and Word selection actions) need the server-called Word and Outlook client tools and action-facet changes from the package; the spoken-reply and spoken-card wording changes ship in the package too. Roll out the new Outlook add-in before applying the package change that enables "Replace draft" (an older add-in cannot send the `kept_tail` argument the new template expects). Without the package update the panes keep their own buttons. [#1663](https://github.com/EratoLab/erato/pull/1663), [#1668](https://github.com/EratoLab/erato/pull/1668), [#1669](https://github.com/EratoLab/erato/pull/1669), [#1662](https://github.com/EratoLab/erato/pull/1662), [#1758](https://github.com/EratoLab/erato/pull/1758), [#1752](https://github.com/EratoLab/erato/pull/1752)
- **The AI usage notice below the chat input is now off by default.** Set `show_usage_advisory = true` under `[frontend]` to keep it; the line about background tasks needing approval is removed. [#1665](https://github.com/EratoLab/erato/pull/1665)
- **Budgets:** `budget.budget_period_days` is now a rolling window of the preceding 24-hour days (spending is recalculated from stored usage on upgrade, which can change displayed spending and warning state), and `model_capabilities.cost_input_tokens_per_1m` / `cost_output_tokens_per_1m` are optional (omitted means "no price"). `budget.enforce_limit` defaults to `false` now; its default will change to `true` in a future release, so set it explicitly. [#1703](https://github.com/EratoLab/erato/pull/1703), [#1711](https://github.com/EratoLab/erato/pull/1711)
- **Conversational audio:** the "Audio-back" toggle and the extra audio buttons are gone (spoken replies and read-aloud approval cards are now user settings, on by default wherever `audio_conversational.speech_provider` is set), and the default of `audio_conversational.talk_over_voice_min_speech_ms` changed from 500 to 300. [#1651](https://github.com/EratoLab/erato/pull/1651), [#1680](https://github.com/EratoLab/erato/pull/1680)
- **Required migrations `0076` to `0084`.** Apply them before rolling out the new version. `0080` and `0081` need attention on large databases and with several replicas; see [`upgrade_guides/0_9_0_to_0_10_0.md`](upgrade_guides/0_9_0_to_0_10_0.md). [#1741](https://github.com/EratoLab/erato/pull/1741), [#1749](https://github.com/EratoLab/erato/pull/1749)
- **Object storage:** the credentials for S3 and Azure Blob storage need permission to delete objects, because purged chats' files are now deleted. [#1749](https://github.com/EratoLab/erato/pull/1749)
- **Custom themes:** `:hover` rules in a custom `theme.css` still apply on touch screens and stay stuck; put them inside `@media (hover: hover) and (pointer: fine)`. [#1673](https://github.com/EratoLab/erato/pull/1673)
- **Operators with a caching reverse proxy:** frontend files now carry `Vary: accept-encoding`, weak ETags and immutable `Cache-Control` on fingerprinted files, and any path with a `.vite` segment answers 404. [#1697](https://github.com/EratoLab/erato/pull/1697)
- **Outlook facet overrides:** if you override `[action_facets.facets.outlook_*]` templates, switch them to ask for an `erato-email-html` block. [#1694](https://github.com/EratoLab/erato/pull/1694)
- **MCP tool results with files** are stored and shown to the model as `{result, files, filesTruncated}`; `resumestream` can answer 503 instead of 404 on a lookup failure; tabs still running an older bundle must be reloaded after the approval decision API change. [#1720](https://github.com/EratoLab/erato/pull/1720), [#1695](https://github.com/EratoLab/erato/pull/1695), [#1679](https://github.com/EratoLab/erato/pull/1679)

#### Dependency changes

- The backend adds the `lingua` language detector for per-turn spoken-language detection. [#1654](https://github.com/EratoLab/erato/pull/1654)

#### Full list of changes

- ERMAIN-1305: Conversational audio without extra composer buttons; spoken replies and cards are settings [#1651](https://github.com/EratoLab/erato/pull/1651)
- ERMAIN-1328: Languages I speak, and admin settings for the language the voice speaks [#1652](https://github.com/EratoLab/erato/pull/1652)
- Add disclaimers pane to settings [#1653](https://github.com/EratoLab/erato/pull/1653)
- ERMAIN-1326: The voice speaks the language the user spoke [#1654](https://github.com/EratoLab/erato/pull/1654)
- CI: install sqitch for the backend lint from its image, not apt [#1655](https://github.com/EratoLab/erato/pull/1655)
- Render Markdown in disclaimer below ChatInput [#1656](https://github.com/EratoLab/erato/pull/1656)
- Chat: scrolling near the bottom no longer moves hover above the pointer [#1657](https://github.com/EratoLab/erato/pull/1657)
- Composer tools menu: connectors and assistants as one row each, opening their dialogs [#1658](https://github.com/EratoLab/erato/pull/1658)
- ERMAIN-1282: Server-called operations that follow an accepted submission, approval settings per tool [#1659](https://github.com/EratoLab/erato/pull/1659)
- ERMAIN-1283: Hosts draw their own card in the decision place [#1660](https://github.com/EratoLab/erato/pull/1660)
- Spoken approval cards: a field behind "more fields" can be asked for by name and is said [#1661](https://github.com/EratoLab/erato/pull/1661)
- Conversational audio: the spoken part before a change says what is being prepared, not the values the card then reads [#1662](https://github.com/EratoLab/erato/pull/1662)
- ERMAIN-1329: Word changes as approvals; Erato goes on after Apply [#1663](https://github.com/EratoLab/erato/pull/1663)
- Fit the app to a phone screen: visible height, safe areas, keyboard [#1664](https://github.com/EratoLab/erato/pull/1664)
- Chat input: remove the task-approval notice; AI notice opt-in and hidden on phones [#1665](https://github.com/EratoLab/erato/pull/1665)
- Approving by voice: the voice says at once that the approval was taken, while the action runs [#1666](https://github.com/EratoLab/erato/pull/1666)
- Chat follows the conversation with one scroll mechanism, typed and audio (ERMAIN-1336) [#1667](https://github.com/EratoLab/erato/pull/1667)
- ERMAIN-1330: Outlook and Word selection actions as server-approved calls [#1668](https://github.com/EratoLab/erato/pull/1668)
- ERMAIN-1330: The add-in decides no write itself any more [#1669](https://github.com/EratoLab/erato/pull/1669)
- Voice after a phone lock: spoken output plays again and conversation mode listens again, without the microphone error [#1670](https://github.com/EratoLab/erato/pull/1670)
- Approving by voice: "please say it again" is asked at most once per card, then the screen [#1671](https://github.com/EratoLab/erato/pull/1671)
- Approvals: a card decided twice runs its action once, on every lease setting [#1672](https://github.com/EratoLab/erato/pull/1672)
- Phone touch: pressed look instead of a stuck hover, drawer closes after a pick, toasts above the keyboard [#1673](https://github.com/EratoLab/erato/pull/1673)
- Chat scroll: three fixes after the one-mechanism change (ERMAIN-1341) [#1674](https://github.com/EratoLab/erato/pull/1674)
- Touch screens: holding a button no longer selects its label [#1675](https://github.com/EratoLab/erato/pull/1675)
- Narrow screen: a tap beside the open sidebar closes it [#1676](https://github.com/EratoLab/erato/pull/1676)
- Voice after a phone lock: a standing playback clock is tried again when the next voice plays [#1677](https://github.com/EratoLab/erato/pull/1677)
- Phone: the composer is one line, floating like the phone's own bottom bars [#1678](https://github.com/EratoLab/erato/pull/1678)
- Approvals: a late tap on an earlier card no longer decides the turn's next card [#1679](https://github.com/EratoLab/erato/pull/1679)
- Conversational audio: speaking over a reply sends a new message; approval cards are not talked over [#1680](https://github.com/EratoLab/erato/pull/1680)
- e2e: sidebar badge and idle-poll tests no longer depend on other workers' chats [#1681](https://github.com/EratoLab/erato/pull/1681)
- E2E: Gemini 2.5-pro chat test runs against the mock's Vertex endpoint [#1682](https://github.com/EratoLab/erato/pull/1682)
- Approvals: a late tap on a task's first question no longer approves its second [#1683](https://github.com/EratoLab/erato/pull/1683)
- Composer: items shared from other apps wait in the composer [#1684](https://github.com/EratoLab/erato/pull/1684)
- Phone composer: audio mode says what it does, shared links stay one line, no keyboard after audio mode [#1687](https://github.com/EratoLab/erato/pull/1687)
- Phone: holding a sidebar link no longer previews the sign-in page; Share chat can open the app's share sheet [#1688](https://github.com/EratoLab/erato/pull/1688)
- Phone app: downloaded files open the app's share sheet instead of Safari [#1689](https://github.com/EratoLab/erato/pull/1689)
- ERMAIN-1346: Approval cards in slim Office panes: one frame, and the draft says where it stands [#1690](https://github.com/EratoLab/erato/pull/1690)
- CI: retry the tesseract package install when the PPA answers 503 [#1691](https://github.com/EratoLab/erato/pull/1691)
- Phone: the sidebar drawer follows a finger, and opens from the left edge in the app [#1692](https://github.com/EratoLab/erato/pull/1692)
- Phone: conversation mode keeps going with the phone locked, when the app allows it [#1693](https://github.com/EratoLab/erato/pull/1693)
- ERMAIN-1348: Outlook drafts come formatted, and a plain-text email gets clean text instead of tags [#1694](https://github.com/EratoLab/erato/pull/1694)
- Chat: an answer that finished during a long network break shows by itself [#1695](https://github.com/EratoLab/erato/pull/1695)
- Phone: say when the page is drawn, so the app can start with one calm screen [#1696](https://github.com/EratoLab/erato/pull/1696)
- Server: send frontend files compressed and cache fingerprinted ones for a year [#1697](https://github.com/EratoLab/erato/pull/1697)
- Start: one calm screen in the theme's colour, then the app [#1698](https://github.com/EratoLab/erato/pull/1698)
- Add option to validate Assistant Hub versions as semver [#1699](https://github.com/EratoLab/erato/pull/1699)
- Make budget warning dismissable [#1702](https://github.com/EratoLab/erato/pull/1702)
- Add optional frontend tab to show users individual budget usage [#1703](https://github.com/EratoLab/erato/pull/1703)
- Phone: iOS-sized buttons, menus and text; menus stay clear of the status bar [#1704](https://github.com/EratoLab/erato/pull/1704)
- Phone app: text follows the phone's own text size [#1705](https://github.com/EratoLab/erato/pull/1705)
- Narrow screens: settings as pages with a back button [#1706](https://github.com/EratoLab/erato/pull/1706)
- Web app recovers by itself after updates, network drops and reloads [#1707](https://github.com/EratoLab/erato/pull/1707)
- Phone: the open sidebar pushes the page aside [#1708](https://github.com/EratoLab/erato/pull/1708)
- Record cached input tokens and different pricing config for it [#1709](https://github.com/EratoLab/erato/pull/1709)
- Glass on the navigation layer inside an app with system glass [#1710](https://github.com/EratoLab/erato/pull/1710)
- Add enforcement of per-user budget limits [#1711](https://github.com/EratoLab/erato/pull/1711)
- Inline images open in preview modal [#1712](https://github.com/EratoLab/erato/pull/1712)
- Phone: the model list opens as a sub-menu of the + menu [#1713](https://github.com/EratoLab/erato/pull/1713)
- Use neutral example names in two test fixtures [#1714](https://github.com/EratoLab/erato/pull/1714)
- Phone app: a light haptic at send, recording and decisions [#1715](https://github.com/EratoLab/erato/pull/1715)
- Phone: page out of reach beside the sidebar, readable hints on the glass, popovers inside safe areas [#1716](https://github.com/EratoLab/erato/pull/1716)
- Phone: dialogs as bottom sheets; iOS settings look in the app [#1717](https://github.com/EratoLab/erato/pull/1717)
- Phone sidebar: the pushed page as a card, a haptic, New Chat at the thumb [#1719](https://github.com/EratoLab/erato/pull/1719)
- MCP tool results: a content block that names its file becomes a file [#1720](https://github.com/EratoLab/erato/pull/1720)
- Phone app: a chat runs up under the status bar; Share as a round glass button [#1722](https://github.com/EratoLab/erato/pull/1722)
- Phone: larger, heavier icons in the composer and under answers; the time stays on one line [#1723](https://github.com/EratoLab/erato/pull/1723)
- Phone app: glass closer to the system's (clearer round buttons, rim light, press swell) [#1724](https://github.com/EratoLab/erato/pull/1724)
- Conversational audio: the voice plays as conversation audio, so the browser's echo canceller removes it (ERMAIN-1359) [#1725](https://github.com/EratoLab/erato/pull/1725)
- Phone app: menus described as data, with a schema a host app tests against [#1726](https://github.com/EratoLab/erato/pull/1726)
- Phone app: the menus are the iPhone's own where the app offers systemMenus [#1727](https://github.com/EratoLab/erato/pull/1727)
- Phone app menus: one description for the web and the app's menus, generated contract types [#1728](https://github.com/EratoLab/erato/pull/1728)
- Conversational audio: the app shell's voice audio carries the conversation when it offers it (ERMAIN-1360) [#1729](https://github.com/EratoLab/erato/pull/1729)
- Phone app contract: one place for what the native pieces share [#1730](https://github.com/EratoLab/erato/pull/1730)
- Phone app composer bar: the chat input described as data (composerBar 1) [#1731](https://github.com/EratoLab/erato/pull/1731)
- Phone app side panel: the chat list described as data [#1732](https://github.com/EratoLab/erato/pull/1732)
- Phone app composer bar: the page uses the app's own bar (composerBar 1) [#1733](https://github.com/EratoLab/erato/pull/1733)
- Phone app side panel: the sidebar's list as the app's own panel [#1734](https://github.com/EratoLab/erato/pull/1734)
- Phone app composer bar: the bar takes the page's composer's place [#1736](https://github.com/EratoLab/erato/pull/1736)
- Phone app pieces: they keep out of the page's dialogs and take its theme [#1737](https://github.com/EratoLab/erato/pull/1737)
- Implement mechanism to display release notes [#1740](https://github.com/EratoLab/erato/pull/1740)
- Add worker registration mechanism to gate background workers [#1741](https://github.com/EratoLab/erato/pull/1741)
- Make activity detail level configurable [#1742](https://github.com/EratoLab/erato/pull/1742)
- Add opt-in separated assistant picker [#1743](https://github.com/EratoLab/erato/pull/1743)
- Add optional reasoning effort control [#1744](https://github.com/EratoLab/erato/pull/1744)
- Enable optional automation assistant discovery via `@Any` [#1745](https://github.com/EratoLab/erato/pull/1745)
- Phone app composer bar: a centered composer stays put while the keyboard is up [#1746](https://github.com/EratoLab/erato/pull/1746)
- Phone app top buttons: the side panel's button and Share as the app's glass buttons (topBarButtons 1) [#1747](https://github.com/EratoLab/erato/pull/1747)
- Phone account: a tap opens Settings, which ends with Sign out [#1748](https://github.com/EratoLab/erato/pull/1748)
- Implement file cleanup as part of cleanup worker [#1749](https://github.com/EratoLab/erato/pull/1749)
- Send only PNG, JPEG, GIF and WebP files to models as image input [#1750](https://github.com/EratoLab/erato/pull/1750)
- Improve guidence for steps in office-addin appointment creation [#1751](https://github.com/EratoLab/erato/pull/1751)
- Replace Outlook drafts with edit-conflict protection [#1752](https://github.com/EratoLab/erato/pull/1752)
- MCP app views: ask a host app to allow the sandbox origin before the frame loads [#1753](https://github.com/EratoLab/erato/pull/1753)
- PPTX preview at task-pane width: the slide alone, fitted to the width (ERMAIN-1370) [#1754](https://github.com/EratoLab/erato/pull/1754)
- Mute in spoken conversations, and the conversation on a host app's Lock Screen (voiceActivity) [#1755](https://github.com/EratoLab/erato/pull/1755)
- A mute button in a host app's composer bar (composerBar 2) [#1756](https://github.com/EratoLab/erato/pull/1756)
- Tell the transcriber the chat's spoken language on every turn [#1757](https://github.com/EratoLab/erato/pull/1757)
- Let a spoken reply grow when the user asks to hear more [#1758](https://github.com/EratoLab/erato/pull/1758)
- Add option to display user email alongside name when sharing [#1759](https://github.com/EratoLab/erato/pull/1759)
- The app's composer bar asks for the audio mode in a menu (composerBar 3) [#1760](https://github.com/EratoLab/erato/pull/1760)
- Add audit log for assistant hub [#1761](https://github.com/EratoLab/erato/pull/1761)
- Block access to archived assistants, even with direct link [#1762](https://github.com/EratoLab/erato/pull/1762)
- Add optional notice to explain restriction of group sharing [#1763](https://github.com/EratoLab/erato/pull/1763)
- PowerPoint pane reads the deck's layouts, theme and layout frames (ERMAIN-1374) [#1764](https://github.com/EratoLab/erato/pull/1764)
- Add assistant ownership transfer [#1765](https://github.com/EratoLab/erato/pull/1765)
- A conversation does not hear the voice's own wait lines as the person [#1766](https://github.com/EratoLab/erato/pull/1766)
- Ending a conversation is the ×, stopping an answer the square [#1767](https://github.com/EratoLab/erato/pull/1767)
- Quote and Explain in a host app's own menu for marked text (selectionActions 1) [#1768](https://github.com/EratoLab/erato/pull/1768)
- Allow users to pin assistants across the sidebar and assistant listings [#1771](https://github.com/EratoLab/erato/pull/1771)
- Improve handling of clipboard contents coming from MS Office [#1772](https://github.com/EratoLab/erato/pull/1772)

## [0.9.0] - 2026-11-23

### Notable changes

#### Features and enhancements

**Assistant Hub and sharing controls.** Deployments can hide the whole-organization option from the direct assistant Share dialog (`assistants.enable_direct_organization_sharing = false`; existing organization grants stay effective and the API still accepts them), limit who may publish, unpublish or make a version current in the Assistant Hub to assistant editors and/or reviewers, per action (`assistant_hub.action_permissions`), and make the whole organization the fixed audience of every Assistant Hub submission (`assistant_hub.force_whole_organization_audience = true`, which hides the audience field). Defaults keep today's behavior. See [`upgrade_guides/0_8_0_to_0_9_0.md`](upgrade_guides/0_8_0_to_0_9_0.md). [#1641](https://github.com/EratoLab/erato/pull/1641), [#1643](https://github.com/EratoLab/erato/pull/1643), [#1647](https://github.com/EratoLab/erato/pull/1647)

**Approval cards and trace rows say what an MCP call does.** Approval cards and trace rows for MCP calls now read as one line on what the call does to what and where ("Create row 'Northwind' in Companies"), with key values, old-to-new changes, recipient counts with outside recipients named, filters in words, what code or SQL found in a command does, and warnings; IDs are resolved to names from earlier tool results in the same chat where possible, and machine IDs are no longer shown. Calls the frontend has no sentence for get a readable generic card, and a card is held back to the generic wording whenever its label disagrees with the tool's name or annotations. Cards read in a fixed order above a decision area with **Allow once** and **Deny** and a smaller "This tool: Always allow · Never allow" row. The trace shows who allowed a call and what happened as two rows, with "Ran without asking" for unprompted writes, and Erato's own Word and Outlook proposals show one summary line. Teams approval cards are now rendered from the same components, so they say what the web card says. Operators can name each MCP server with `mcp_servers.<id>.display_name`; otherwise the server id is shown tidied up. See [`upgrade_guides/0_8_0_to_0_9_0.md`](upgrade_guides/0_8_0_to_0_9_0.md). [#1490](https://github.com/EratoLab/erato/pull/1490), [#1491](https://github.com/EratoLab/erato/pull/1491), [#1492](https://github.com/EratoLab/erato/pull/1492), [#1493](https://github.com/EratoLab/erato/pull/1493), [#1494](https://github.com/EratoLab/erato/pull/1494), [#1495](https://github.com/EratoLab/erato/pull/1495), [#1496](https://github.com/EratoLab/erato/pull/1496), [#1497](https://github.com/EratoLab/erato/pull/1497), [#1530](https://github.com/EratoLab/erato/pull/1530), [#1537](https://github.com/EratoLab/erato/pull/1537), [#1542](https://github.com/EratoLab/erato/pull/1542), [#1554](https://github.com/EratoLab/erato/pull/1554), [#1557](https://github.com/EratoLab/erato/pull/1557), [#1619](https://github.com/EratoLab/erato/pull/1619)

**Model-assisted tool-call labels (alpha).** Where the generic label rules are unsure what an MCP call does, a configured chat provider can pick the label from a skeleton of the call (member names, text lengths and the verb fields and values the tool's schema lists, not free text). Off by default; needs an explicit `tool_labels.chat_provider_id`, and the label never delays an approval card (10 s timeout, no retry). See [`upgrade_guides/0_8_0_to_0_9_0.md`](upgrade_guides/0_8_0_to_0_9_0.md). [#1498](https://github.com/EratoLab/erato/pull/1498), [#1499](https://github.com/EratoLab/erato/pull/1499)

**Quote and Explain on marked text.** Marking text in a finished chat message shows a small toolbar with **Quote** (adds the text to the composer as a quote) and, on assistant messages, **Explain** (a small chat at the passage that is never saved). Both are off by default (`message_text_actions.quote_enabled`, `message_text_actions.explain.enabled`); Explain needs an explicit chat provider that receives the marked text and its message. See [`upgrade_guides/0_8_0_to_0_9_0.md`](upgrade_guides/0_8_0_to_0_9_0.md). [#1566](https://github.com/EratoLab/erato/pull/1566)

**Read aloud (alpha).** An optional speaker button on finished assistant messages reads the answer aloud with a configured voice from the speech-provider registry introduced in 0.8.0. Off by default and independent of the conversational audio modes (`audio_read_aloud.enabled`, `audio_read_aloud.speech_provider`); nothing is stored. See [`upgrade_guides/0_8_0_to_0_9_0.md`](upgrade_guides/0_8_0_to_0_9_0.md). [#1564](https://github.com/EratoLab/erato/pull/1564)

Spoken replies (Audio-back and Read aloud) now clean the copy of the answer sent to the voice: tables and code blocks are replaced by one short sentence in the user's language, footnotes, emoji and unpaired markdown marks are dropped, links are read by their text, and German sentences are split correctly; the chat text is unchanged. [#1572](https://github.com/EratoLab/erato/pull/1572)

**Excel and PowerPoint add-ins (preview).** Excel and PowerPoint get a task pane with the plain Erato chat. The PowerPoint pane can additionally read the presentation and the selection on demand, including a picture of the selected slide, speaker notes, chart data and SmartArt, once the matching `powerpoint_presentation` action facet and `powerpoint_*` client tools from the subscription configuration package are applied. Erato now serves a deployable PowerPoint add-in manifest at `/office-addin/manifest-presentation.xml` (`?distribution=sharepoint` for SharePoint catalogs), configurable under `integrations.ms_office.addin.presentation`; the Excel pane can only be sideloaded from a local manifest for now. The panes are early and only partly verified on real hosts. See [`upgrade_guides/0_8_0_to_0_9_0.md`](upgrade_guides/0_8_0_to_0_9_0.md). [#1559](https://github.com/EratoLab/erato/pull/1559), [#1568](https://github.com/EratoLab/erato/pull/1568), [#1573](https://github.com/EratoLab/erato/pull/1573), [#1574](https://github.com/EratoLab/erato/pull/1574), [#1580](https://github.com/EratoLab/erato/pull/1580), [#1594](https://github.com/EratoLab/erato/pull/1594)

**Word: large changes and long documents.** Editing large Word documents is more reliable. The model is told the real limits of `scoped_edit`, a sparse change is accepted after a complete read instead of resending every unchanged block, harmless slips such as stringified arguments are repaired instead of rejected, and validation errors name the field and limit. Large changes can be written in parts: one proposal card shows a section plan, fills per section while Erato writes (Waiting, Writing, Checking, Ready), and the plan card names sections a smaller retry left out. Earlier cards of large documents show the original text under section titles. These Word improvements need the subscription configuration package (`erato-subscription-content`) to be updated alongside: it carries the Word plan schema (the per-change block cap is lifted and block ids become optional), the prompts that prefer sparse changes after a complete read and section-by-section writing for large changes, and the part tools used by the in-parts flow. Without the update the backend keeps rejecting what its old schema rejected and the in-parts flow stays unused. See the upgrade guide. [#1569](https://github.com/EratoLab/erato/pull/1569), [#1570](https://github.com/EratoLab/erato/pull/1570), [#1571](https://github.com/EratoLab/erato/pull/1571), [#1575](https://github.com/EratoLab/erato/pull/1575), [#1576](https://github.com/EratoLab/erato/pull/1576), [#1581](https://github.com/EratoLab/erato/pull/1581), [#1630](https://github.com/EratoLab/erato/pull/1630), [#1632](https://github.com/EratoLab/erato/pull/1632), [#1634](https://github.com/EratoLab/erato/pull/1634), [#1635](https://github.com/EratoLab/erato/pull/1635), [#1636](https://github.com/EratoLab/erato/pull/1636), [#1637](https://github.com/EratoLab/erato/pull/1637), [#1644](https://github.com/EratoLab/erato/pull/1644)

Teams bot: the bot's own texts are available in German (formal "Sie") from the user's stored language, then the client locale, then the deployment's default language, and generated files and inline images are now delivered in personal chats, group conversations and channels, with images placed in answer order in an Adaptive Card. [#1514](https://github.com/EratoLab/erato/pull/1514), [#1610](https://github.com/EratoLab/erato/pull/1610)

Desktop sidecar: the distribution page offers "Download as .zip" for gateways that block raw `.msi`/`.exe`/`.pkg` downloads, serves macOS `.dmg` and `.pkg` installers (unpersonalized) alongside `.app.zip`, and gained per-file-type icons and correct file sizes; a source whose inventory is still being enumerated but already has searchable documents is now reported and searched as partial coverage instead of as empty. [#1556](https://github.com/EratoLab/erato/pull/1556), [#1558](https://github.com/EratoLab/erato/pull/1558), [#1560](https://github.com/EratoLab/erato/pull/1560), [#1561](https://github.com/EratoLab/erato/pull/1561), [#1587](https://github.com/EratoLab/erato/pull/1587)

Files an assistant message outputs (generated or MCP-created files) now show a download button. [#1602](https://github.com/EratoLab/erato/pull/1602)

System-prompt templates can use `_no_assistant` variants of the four user-profile placeholders (`erato_inject_user_preference_nickname`, `..._job_title`, `..._assistant_custom_instructions`, `..._assistant_additional_information`), which render the saved value only in chats without an assistant; upgrade the backend before editing templates to use them. [#1645](https://github.com/EratoLab/erato/pull/1645)

Language settings (`i18n.language.*` and `frontend.translation_po_compilation_mode`) now reload at runtime from the admin panel without a restart. [#1628](https://github.com/EratoLab/erato/pull/1628)

#### Stability improvements

- Chat survives a dropped connection: the chat shows "Connection lost. Reconnecting…", waits, and re-attaches to the answer with backoff when the server is reachable again, keeping the answer where the user was reading; queries wait while offline and Stop works offline. A reverse proxy that holds back server-sent events for more than 30 seconds causes re-attaches. [#1582](https://github.com/EratoLab/erato/pull/1582)
- Long chats and long thinking stay responsive while streaming: only the streaming answer re-renders, long thinking shows its newest lines in a fixed-height window instead of re-parsing everything, and folding a long trace no longer blanks the screen (in the Word pane a streamed chunk went from 31 ms to 1.5 ms at 64 messages). [#1609](https://github.com/EratoLab/erato/pull/1609), [#1622](https://github.com/EratoLab/erato/pull/1622), [#1624](https://github.com/EratoLab/erato/pull/1624)
- The desktop sidecar's indexing status in Settings is steadier and shows blocked sources; this needs a sidecar release implementing protocol 0.1.45. [#1484](https://github.com/EratoLab/erato/pull/1484)

#### Bug fixes

- MCP results flagged `isError` are now stored and shown as failed calls instead of successes, with the server's content still returned to the model so it can recover. [#1486](https://github.com/EratoLab/erato/pull/1486)
- MCP tools with the same name on two servers no longer shadow each other; colliding tools (and tools colliding with an Erato built-in) are offered to the model as `<server>__<tool>`, and model-visible names change only for colliding tools. [#1626](https://github.com/EratoLab/erato/pull/1626)
- MCP file arguments accept a base64-encoded `erato-file://<UUID>` handle as well as the plain URI, and an argument at a file-content schema path that is not a valid handle now fails the tool call with an error naming the field instead of passing through. [#1601](https://github.com/EratoLab/erato/pull/1601)
- Word reliability fixes: Apply no longer fails with a false "document changed" after Word for Mac's AutoRecovery save or in documents with embedded fonts, Regenerate and Edit re-read the current document, reads no longer fail repeatedly in long chats, and on Word for Windows adding a table in the document's table style no longer ends as interrupted. [#1565](https://github.com/EratoLab/erato/pull/1565), [#1608](https://github.com/EratoLab/erato/pull/1608), [#1631](https://github.com/EratoLab/erato/pull/1631), [#1638](https://github.com/EratoLab/erato/pull/1638)
- The Office add-in renews its sign-in session before it ends and recovers every request from a proxy sign-in answer, so reads no longer time out with "Word didn't respond" after a lapsed session. [#1612](https://github.com/EratoLab/erato/pull/1612)
- Assistant descriptions render Markdown correctly in the Assistant Hub and the assistant welcome screen. [#1642](https://github.com/EratoLab/erato/pull/1642)

#### Deprecations and upgrade notes

See [`upgrade_guides/0_8_0_to_0_9_0.md`](upgrade_guides/0_8_0_to_0_9_0.md) for before/after examples and the new configuration worth adopting.

- **Audio-back is now on by default where a speech provider is configured.** Users who have not chosen otherwise get spoken replies; the choice is stored in the browser. [#1540](https://github.com/EratoLab/erato/pull/1540)
- **Conversational voice replies are no longer stored by default, and the "Spoken" line is hidden.** Set `audio_conversational.keep_reply_audio = true` and `audio_conversational.reply_speech.show_in_chat = true` to restore the previous behavior; recordings stored earlier stay fetchable by chat members. Migration `0075` is additive. [#1648](https://github.com/EratoLab/erato/pull/1648)
- **Update the subscription configuration package (`erato-subscription-content`) for Word large edits and the PowerPoint add-in.** The Word plan schema, prompts and part tools and the PowerPoint action facet and client tools live in that package, not in Erato; the new Word and PowerPoint behavior only takes full effect once it is updated. [#1569](https://github.com/EratoLab/erato/pull/1569), [#1570](https://github.com/EratoLab/erato/pull/1570), [#1571](https://github.com/EratoLab/erato/pull/1571), [#1635](https://github.com/EratoLab/erato/pull/1635), [#1568](https://github.com/EratoLab/erato/pull/1568)
- **Composer tool chips are icon-only in the mobile and Office add-in layouts** unless `facets.facets.<id>.show_indicator_with_display_name` (per facet) or `facets.show_facet_indicator_with_display_name` (global, default `false`) is set. [#1541](https://github.com/EratoLab/erato/pull/1541)

#### Security

- File previews are always served with `X-Content-Type-Options: nosniff`, and previews whose type can carry active content (anything except PDF and the raster images bmp, gif, jpeg, png and webp, so SVG, HTML, XML and similar) get a sandboxing `Content-Security-Policy`; an SVG opened directly in its own tab no longer loads anything it references, including embedded `data:` images. Custom component kits that embed preview URLs in an iframe or object should re-check them. [#1551](https://github.com/EratoLab/erato/pull/1551)
- MCP approval cards no longer let two IDs differ by an invisible emoji selector, give no name to IDs made only of non-ASCII digits, and keep warnings and buttons in view on tall cards. [#1517](https://github.com/EratoLab/erato/pull/1517)

#### Observability

- Each Office add-in pane (Word, Excel, PowerPoint, Outlook) reports once per start to `POST /api/v1beta/me/office-host-report`, counted in the new Prometheus counter `erato_office_addin_pane_starts_total{host, platform, api_set, tier}`; every label is an allowlisted value and no user data is collected. [#1579](https://github.com/EratoLab/erato/pull/1579)

#### Dependency changes

- Updated the Rust toolchain to 1.99.1 and the `jsonschema` validation library to 0.32.1. [#1550](https://github.com/EratoLab/erato/pull/1550), [#1581](https://github.com/EratoLab/erato/pull/1581)

#### Full list of changes


- Run the desktop sidecar tools as jobs and remove the signed local-evidence path: protocol 0.1.44, explicit strict_mode, frontend job path (ERMAIN-1094, ERMAIN-1095, ERMAIN-1096) [#1473](https://github.com/EratoLab/erato/pull/1473)
- Remove unstable durable client tool calls from upgrade guide [#1478](https://github.com/EratoLab/erato/pull/1478)
- Mention Exchange SE Add-In in upgrade guide [#1479](https://github.com/EratoLab/erato/pull/1479)
- Park the turn durably while a strict sidecar review is pending (ERMAIN-1104) [#1480](https://github.com/EratoLab/erato/pull/1480)
- ERMAIN-1107: Scheduled deliveries, one table and executor for timed messages to users [#1481](https://github.com/EratoLab/erato/pull/1481)
- ERMAIN-1108: Teams bot inactivity nudge, a "Did you know…?" tip after N days without activity (PAI-950) [#1482](https://github.com/EratoLab/erato/pull/1482)
- More stable licycle status for sidecar [#1484](https://github.com/EratoLab/erato/pull/1484)
- Store MCP results flagged isError as failed tool calls (ERMAIN-1122) [#1486](https://github.com/EratoLab/erato/pull/1486)
- Fill a server's user-consent argument from Erato's own approval decision (ERMAIN-1123) [#1487](https://github.com/EratoLab/erato/pull/1487)
- Serve a per-deployment desktop UI package to sidecars: ui artifact, assembler, token endpoints, protocol 0.1.46 (ERMAIN-1121) [#1488](https://github.com/EratoLab/erato/pull/1488)
- Use random keys in the desktop UI package token tests (ERMAIN-1121) [#1489](https://github.com/EratoLab/erato/pull/1489)
- Show the MCP server display name on approval cards and in the trace (ERMAIN-1126) [#1490](https://github.com/EratoLab/erato/pull/1490)
- Label every MCP call in the backend and store the label on approval requests, tool rows and child approvals (ERMAIN-1127) [#1491](https://github.com/EratoLab/erato/pull/1491)
- Resolve the IDs in a tool-call label to names and old values from earlier tool results in the chat (ERMAIN-1129) [#1492](https://github.com/EratoLab/erato/pull/1492)
- Label MCP tool calls with generic rules, and show the generic label when the verb disagrees with the tool's name, verb fields or annotations (ERMAIN-1130) [#1493](https://github.com/EratoLab/erato/pull/1493)
- Keep structured results, https links and embedded resources from MCP results on the tool row, out of the model's replay (ERMAIN-1131) [#1494](https://github.com/EratoLab/erato/pull/1494)
- Show approval and result as separate rows in the tool trace, with a "ran without asking" state (ERMAIN-1125) [#1495](https://github.com/EratoLab/erato/pull/1495)
- Show the gist card before approval and after the run, with the readable generic card as fallback (ERMAIN-1128) [#1496](https://github.com/EratoLab/erato/pull/1496)
- Show Erato's own Word and Outlook proposals as one summary line next to their existing cards (ERMAIN-1132) [#1497](https://github.com/EratoLab/erato/pull/1497)
- Keep a model's tool-call label mapping per user, tool and argument shape, and use it where the rules are unsure (ERMAIN-1134) [#1498](https://github.com/EratoLab/erato/pull/1498)
- Label the MCP calls the rules are unsure of with a configured model, on the running row and the parked card (ERMAIN-1133) [#1499](https://github.com/EratoLab/erato/pull/1499)
- Relay the desktop UI package to sidecars when their direct download fails: protocol 0.1.47 (ERDSCAR-100) [#1501](https://github.com/EratoLab/erato/pull/1501)
- Close the shared component gaps for the Scheduled page (ERMAIN-1142) [#1502](https://github.com/EratoLab/erato/pull/1502)
- Store the user's time zone and language from Teams and the web client (ERMAIN-1111) [#1503](https://github.com/EratoLab/erato/pull/1503)
- Add the Scheduled page shell behind a flag (ERMAIN-1139) [#1504](https://github.com/EratoLab/erato/pull/1504)
- Repeating triggers for scheduled items: recurrence rule, next occurrence, DST-safe (ERMAIN-1138) [#1505](https://github.com/EratoLab/erato/pull/1505)
- Scheduled items API: list, create, edit, snooze and cancel the user's reminders (ERMAIN-1137) [#1506](https://github.com/EratoLab/erato/pull/1506)
- Assemble desktop UI packages up to 16 MiB unpacked (ERMAIN-1136) [#1507](https://github.com/EratoLab/erato/pull/1507)
- ERMAIN-1109: Teams nudge settings reload at runtime, so the admin panel can change them without a restart [#1508](https://github.com/EratoLab/erato/pull/1508)
- Scheduled page: data from the scheduled items API, browser time zone to the profile (ERMAIN-1139, ERMAIN-1111) [#1509](https://github.com/EratoLab/erato/pull/1509)
- Scheduled page: delete finished items, templates from config, page flag (ERMAIN-1141) [#1510](https://github.com/EratoLab/erato/pull/1510)
- Scheduled item form and templates: new, edit, schedule again (ERMAIN-1140, ERMAIN-1141) [#1511](https://github.com/EratoLab/erato/pull/1511)
- Review list primitives for the desktop review window (ERDSCAR-101) [#1512](https://github.com/EratoLab/erato/pull/1512)
- ERMAIN-1112: Done, Snooze 30 min and Tomorrow 9:00 on the reminder card [#1513](https://github.com/EratoLab/erato/pull/1513)
- ERMAIN-1144: Teams bot texts in German from the user's stored language [#1514](https://github.com/EratoLab/erato/pull/1514)
- Name the requesting client on the review request: protocol 0.1.48 (ERMAIN-1145) [#1515](https://github.com/EratoLab/erato/pull/1515)
- Bound the desktop UI archive unpack, cover the composition in the digest and drop unused KaTeX fonts (ERMAIN-1136) [#1516](https://github.com/EratoLab/erato/pull/1516)
- Warn about selectors on plain digits, give non-ASCII digit IDs no name, and keep a tall approval card's warnings and buttons in view (ERMAIN-1146) [#1517](https://github.com/EratoLab/erato/pull/1517)
- Reminders by chat: create, list and cancel tools, and the Teams confirmation card (ERMAIN-902) [#1518](https://github.com/EratoLab/erato/pull/1518)
- Reminders by chat: web confirmation card and Scheduled sidebar warning dot (ERMAIN-902) [#1519](https://github.com/EratoLab/erato/pull/1519)
- Library building blocks and component kit slots for the desktop windows (ERMAIN-1149) [#1521](https://github.com/EratoLab/erato/pull/1521)
- Scheduled: name the deployment's Teams app, not Erato (ERMAIN-1148) [#1522](https://github.com/EratoLab/erato/pull/1522)
- Carry dark mode and text size to the review window, offer the UI package from the add-in, report library drift (ERMAIN-1150) [#1523](https://github.com/EratoLab/erato/pull/1523)
- Ask before reminder writes by chat: approval kind for built-in tools (ERMAIN-1147) [#1524](https://github.com/EratoLab/erato/pull/1524)
- Compare the generated component registry with the commit in CI (ERMAIN-1149) [#1525](https://github.com/EratoLab/erato/pull/1525)
- ERMAIN-1006: Outlook delegated tasks check calendar availability through the user's pane [#1527](https://github.com/EratoLab/erato/pull/1527)
- ERMAIN-1003: Word delegated tasks read their part of the document through the user's pane [#1528](https://github.com/EratoLab/erato/pull/1528)
- ERMAIN-1007: Teams delegated tasks behave correctly without a client [#1529](https://github.com/EratoLab/erato/pull/1529)
- Approval cards and trace rows say what an MCP call changes (ERMAIN-1151) [#1530](https://github.com/EratoLab/erato/pull/1530)
- Reminder that carries the chat: context line and Continue here (ERMAIN-1113) [#1531](https://github.com/EratoLab/erato/pull/1531)
- Teams list of upcoming reminders with per-row Cancel, /reminders (ERMAIN-1114) [#1532](https://github.com/EratoLab/erato/pull/1532)
- Create with chat: built-in Schedule facet, open a chat with facets preselected (ERMAIN-1143) [#1533](https://github.com/EratoLab/erato/pull/1533)
- Stop asking about files already shared in the desktop app's review (ERMAIN-1154) [#1534](https://github.com/EratoLab/erato/pull/1534)
- Keep a task's question in the approval slot while the response's own call waits (ERMAIN-1156) [#1535](https://github.com/EratoLab/erato/pull/1535)
- Show a strict review in the approval slot, with Open and Ask again (ERMAIN-1157) [#1536](https://github.com/EratoLab/erato/pull/1536)
- Approval cards say what really changes, fixed from checks on real calls (ERMAIN-1160) [#1537](https://github.com/EratoLab/erato/pull/1537)
- Mark a chat "Action required" only for a real decision and settle an archived task's slot (ERMAIN-1158) [#1538](https://github.com/EratoLab/erato/pull/1538)
- Install the backend test packages directly instead of through the apt cache action (ERMAIN-1163) [#1539](https://github.com/EratoLab/erato/pull/1539)
- Make audio-back the default behaviour if available [#1540](https://github.com/EratoLab/erato/pull/1540)
- Honor icons-only facet display in mobile and add-in layouts [#1541](https://github.com/EratoLab/erato/pull/1541)
- Approval cards hotfix: no lost warnings, no wrong names or places, readable failed rows (ERMAIN-1171) [#1542](https://github.com/EratoLab/erato/pull/1542)
- Show a task's review in the approval slot of the chat it runs for, with Open, and say when it ended (ERMAIN-1167) [#1543](https://github.com/EratoLab/erato/pull/1543)
- A reviewed sidecar tool set to Ask asks only in the strict review (ERMAIN-1155) [#1544](https://github.com/EratoLab/erato/pull/1544)
- The tool-call limit's stop asks the tasks' questions too (ERMAIN-1164) [#1545](https://github.com/EratoLab/erato/pull/1545)
- A task's wait for the device can be stopped from the chat (ERMAIN-1165) [#1546](https://github.com/EratoLab/erato/pull/1546)
- A task's expired review reads as expired, not declined (ERMAIN-1166) [#1547](https://github.com/EratoLab/erato/pull/1547)
- A client tool call the turn waits on shows as waiting on the trace (ERMAIN-1152) [#1548](https://github.com/EratoLab/erato/pull/1548)
- Say an archived task's run was archived and tidy the consent review's helpers (ERMAIN-1168) [#1549](https://github.com/EratoLab/erato/pull/1549)
- Update Rust to 1.99.1 [#1550](https://github.com/EratoLab/erato/pull/1550)
- File previews are served with nosniff, and previews that can carry active content get a sandboxing Content-Security-Policy [#1551](https://github.com/EratoLab/erato/pull/1551)
- Say the strict review's policy check runs while a model can decide it (ERDSCAR-106) [#1552](https://github.com/EratoLab/erato/pull/1552)
- MCP servers that opt in with surface_hints learn which surface a tool call comes from and which content types it accepts [#1553](https://github.com/EratoLab/erato/pull/1553)
- A batch row's plain operation value never lets the card say that no row deletes (ERMAIN-1173) [#1554](https://github.com/EratoLab/erato/pull/1554)
- Build the mock MCP server before waiting for it to start in the backend test setup [#1555](https://github.com/EratoLab/erato/pull/1555)
- Add "Download as .zip" button for desktop-sidecar downloads [#1556](https://github.com/EratoLab/erato/pull/1556)
- An MCP approval card reads in a fixed order above a decision area that asks where the action runs, with Allow once and Deny above the tool's standing answers (ERMAIN-1178) [#1557](https://github.com/EratoLab/erato/pull/1557)
- Fix display of file sizes on distribution page [#1558](https://github.com/EratoLab/erato/pull/1558)
- Excel and PowerPoint get a plain Erato chat task pane, sideloaded from local manifests [#1559](https://github.com/EratoLab/erato/pull/1559)
- Add icons and adjust color for distribution page [#1560](https://github.com/EratoLab/erato/pull/1560)
- Add support for .dmg and .pkg macOS sidecar distribution [#1561](https://github.com/EratoLab/erato/pull/1561)
- A tool's MCP Apps view shows in the web app, render-only, in a sandboxed frame on the server's sandbox origin [#1562](https://github.com/EratoLab/erato/pull/1562)
- Scheduled form: validate at submit against the now prop (fixes red "test frontend") [#1563](https://github.com/EratoLab/erato/pull/1563)
- ERMAIN-1183: Read aloud button on assistant messages [#1564](https://github.com/EratoLab/erato/pull/1564)
- Word: compare embedded fonts alike under any obfuscation key (ERMAIN-1189) [#1565](https://github.com/EratoLab/erato/pull/1565)
- ERMAIN-1184: Actions on marked text in chat messages (Quote, Explain) [#1566](https://github.com/EratoLab/erato/pull/1566)
- ERMAIN-1190: Turn instructions, a per-turn instruction slot with types; first type spoken_reply [#1567](https://github.com/EratoLab/erato/pull/1567)
- ERMAIN-1191: PowerPoint pane reads slides and the selection on demand, by host capability [#1568](https://github.com/EratoLab/erato/pull/1568)
- ERMAIN-1193: Word scoped edits name their limits; no block cap per change [#1569](https://github.com/EratoLab/erato/pull/1569)
- ERMAIN-1195: Word plans accept sparse changes after a complete read [#1570](https://github.com/EratoLab/erato/pull/1570)
- ERMAIN-1194: Word plans: fix harmless slips instead of rejecting them [#1571](https://github.com/EratoLab/erato/pull/1571)
- ERMAIN-1197: Spoken replies: clean the text sent to the voice and split German sentences correctly [#1572](https://github.com/EratoLab/erato/pull/1572)
- ERMAIN-1198: PowerPoint pane attaches a picture of the selected slide to the message [#1573](https://github.com/EratoLab/erato/pull/1573)
- ERMAIN-1200: PowerPoint slide reads take notes, chart data and SmartArt from the presentation file [#1574](https://github.com/EratoLab/erato/pull/1574)
- ERMAIN-1196: Word plans: errors name the change the model sent; a dead turn ends with a plain sentence [#1575](https://github.com/EratoLab/erato/pull/1575)
- ERMAIN-1192: A failed schema check names the field and the limit [#1576](https://github.com/EratoLab/erato/pull/1576)
- ERMAIN-1201: Conversational audio: the silence that ends a turn is a setting [#1577](https://github.com/EratoLab/erato/pull/1577)
- Add custom token exchange for MCP servers [#1578](https://github.com/EratoLab/erato/pull/1578)
- ERMAIN-1205: Count Office add-in pane starts by host, platform and PowerPoint read tier [#1579](https://github.com/EratoLab/erato/pull/1579)
- ERMAIN-1207: Serve a PowerPoint add-in manifest customers can deploy [#1580](https://github.com/EratoLab/erato/pull/1580)
- ERMAIN-1208: A mistake inside an entry or a repair patch names the field [#1581](https://github.com/EratoLab/erato/pull/1581)
- ERMAIN-1185/1210: Chat survives a dropped connection and keeps the answer in place [#1582](https://github.com/EratoLab/erato/pull/1582)
- ERMAIN-1211: Conversational audio speaks approval cards and waits for the decision [#1584](https://github.com/EratoLab/erato/pull/1584)
- ERMAIN-1213: Tool labels: reads get a verb, for the spoken card only [#1585](https://github.com/EratoLab/erato/pull/1585)
- ERMAIN-1212: Understand what the user says while an approval card waits [#1586](https://github.com/EratoLab/erato/pull/1586)
- Show partial coverage sidecar status [#1587](https://github.com/EratoLab/erato/pull/1587)
- ERMAIN-1214: Spoken approval cards: one logic for what is said next, one ranking with the card, sentences in the catalogs [#1589](https://github.com/EratoLab/erato/pull/1589)
- ERMAIN-1215: Tool approvals: ask for a change instead of deciding [#1590](https://github.com/EratoLab/erato/pull/1590)
- ERMAIN-1218: Spoken approval cards: listening and navigation by voice [#1591](https://github.com/EratoLab/erato/pull/1591)
- ERMAIN-1220: Spoken approval cards: change requests by voice [#1592](https://github.com/EratoLab/erato/pull/1592)
- ERMAIN-1219: Spoken approval cards: sentence for reads, SQL reads described [#1593](https://github.com/EratoLab/erato/pull/1593)
- ERMAIN-1221: PowerPoint reads: apply the first run on PowerPoint for Windows [#1594](https://github.com/EratoLab/erato/pull/1594)
- ERMAIN-1223: Spoken approval cards: difference reading follow-ups [#1595](https://github.com/EratoLab/erato/pull/1595)
- ERMAIN-1226: Spoken approval cards: dictated text named as unchanged or changed [#1596](https://github.com/EratoLab/erato/pull/1596)
- ERMAIN-1225: Conversational audio: talking over the voice [#1597](https://github.com/EratoLab/erato/pull/1597)
- MCP Apps views sit in the message like part of the answer, can save files through the host, and read-only MCP tools show as one plain step [#1598](https://github.com/EratoLab/erato/pull/1598)
- ERMAIN-1224: Spoken approval cards: field names a person would say [#1599](https://github.com/EratoLab/erato/pull/1599)
- ERMAIN-1227: Spoken approval cards: how much is said and how it is worded [#1600](https://github.com/EratoLab/erato/pull/1600)
- Handle base64 encoded erato-file:// links in tool call requests [#1601](https://github.com/EratoLab/erato/pull/1601)
- Add download button to file outputs on assistant messages [#1602](https://github.com/EratoLab/erato/pull/1602)
- ERMAIN-1229: Audio-back can be switched on in the Vite dev frontend [#1603](https://github.com/EratoLab/erato/pull/1603)
- ERMAIN-1231: Conversational audio hears short words and transcribes only speech [#1604](https://github.com/EratoLab/erato/pull/1604)
- ERMAIN-1234: Spoken approval cards: correctness around a card listened to [#1605](https://github.com/EratoLab/erato/pull/1605)
- Add `unreviewed` status for config attributes [#1606](https://github.com/EratoLab/erato/pull/1606)
- ERMAIN-1239..1242: fixes from the staging Dynamics voice test [#1607](https://github.com/EratoLab/erato/pull/1607)
- ERMAIN-1248/1251: Word plans survive Word for Mac's AutoRecovery save; replays read the current document [#1608](https://github.com/EratoLab/erato/pull/1608)
- Long thinking no longer slows the chat or blanks the screen when it folds (ERMAIN-1249) [#1609](https://github.com/EratoLab/erato/pull/1609)
- ERMAIN-1250 Deliver generated files and inline images in Teams [#1610](https://github.com/EratoLab/erato/pull/1610)
- ERMAIN-1252: Office add-in renews its session before it ends and recovers every request [#1612](https://github.com/EratoLab/erato/pull/1612)
- ERMAIN-1243: A picture a client tool returns reaches the model and the result says so [#1613](https://github.com/EratoLab/erato/pull/1613)
- ERMAIN-1254: Conversational audio: spoken wait lines while the answer loads [#1614](https://github.com/EratoLab/erato/pull/1614)
- ERMAIN-1255: PowerPoint pane: Erato can look at a slide [#1615](https://github.com/EratoLab/erato/pull/1615)
- ERMAIN-1259: Approving by voice, stage 1: the phrase „Ich bestätige“ / „I confirm“ [#1616](https://github.com/EratoLab/erato/pull/1616)
- MCP Apps: load the view as the sandbox frame's srcdoc [#1617](https://github.com/EratoLab/erato/pull/1617)
- ERMAIN-1236: A reply's voice keeps counting as speaking through a dry spell; a short reply plays at once [#1618](https://github.com/EratoLab/erato/pull/1618)
- Teams approval cards show what the web card shows (ERMAIN-1257) [#1619](https://github.com/EratoLab/erato/pull/1619)
- ERMAIN-1271: Approving by voice: the record must be heard, refusals checked, receipts shared, SQL reads on screen [#1620](https://github.com/EratoLab/erato/pull/1620)
- Streaming in a long chat renders only the streaming answer (ERMAIN-1273) [#1622](https://github.com/EratoLab/erato/pull/1622)
- ERMAIN-1237: Voice language data per language from configuration [#1623](https://github.com/EratoLab/erato/pull/1623)
- ERMAIN-1278: Streaming a chunk no longer walks the whole chat [#1624](https://github.com/EratoLab/erato/pull/1624)
- MCP Apps views receive ui/resource-teardown before their frame is removed [#1625](https://github.com/EratoLab/erato/pull/1625)
- MCP tools with the same name on two servers no longer shadow each other [#1626](https://github.com/EratoLab/erato/pull/1626)
- MCP Apps views ask for their own process, show a placeholder and report failures early [#1627](https://github.com/EratoLab/erato/pull/1627)
- Make internationalization config runtime reloadable [#1628](https://github.com/EratoLab/erato/pull/1628)
- ERMAIN-1286: Replies in conversation keep a complete written answer apart from what the voice says [#1629](https://github.com/EratoLab/erato/pull/1629)
- ERMAIN-1287: Word plans name the sections a smaller retry left out [#1630](https://github.com/EratoLab/erato/pull/1630)
- ERMAIN-1274: Word reads: earlier tool calls replay as real calls [#1631](https://github.com/EratoLab/erato/pull/1631)
- ERMAIN-1288: Earlier Word cards of large documents show the original text and section titles [#1632](https://github.com/EratoLab/erato/pull/1632)
- ERMAIN-1290: Voice switches live, startup re-check of configured words [#1633](https://github.com/EratoLab/erato/pull/1633)
- ERMAIN-1291: A submission's part calls stage its draft inside one turn [#1634](https://github.com/EratoLab/erato/pull/1634)
- ERMAIN-1293: Large Word changes go as a section plan, parts in plain text and a finish [#1635](https://github.com/EratoLab/erato/pull/1635)
- ERMAIN-1298: Word parts and the finish are checked for numbers, terms, scope and references [#1636](https://github.com/EratoLab/erato/pull/1636)
- ERMAIN-1297: Word card rows fill per section while Erato writes, with Leave out per row [#1637](https://github.com/EratoLab/erato/pull/1637)
- ERMAIN-1306: Word PC applies a new table in the document's table style without ending as interrupted [#1638](https://github.com/EratoLab/erato/pull/1638)
- Play the spoken answer after an approval in full [#1639](https://github.com/EratoLab/erato/pull/1639)
- Conversational audio keeps the microphone open across turns [#1640](https://github.com/EratoLab/erato/pull/1640)
- Add option to disable direct sharing with whole organization [#1641](https://github.com/EratoLab/erato/pull/1641)
- Render Markdown of assistant description correctly in hub [#1642](https://github.com/EratoLab/erato/pull/1642)
- Make assistant hubs action access configurable between editors/reviewers [#1643](https://github.com/EratoLab/erato/pull/1643)
- ERMAIN-1308: Word: a large rewrite shows as one calm card and one step in the chat; older cards fold [#1644](https://github.com/EratoLab/erato/pull/1644)
- Add _no_asssistant variants of user preference prompt injections [#1645](https://github.com/EratoLab/erato/pull/1645)
- Keep wait lines going after a spoken part before a tool call [#1646](https://github.com/EratoLab/erato/pull/1646)
- Add config to force whole organization audience for all assistant hub [#1647](https://github.com/EratoLab/erato/pull/1647)
- Voice traces in the chat are optional; reply voice not stored by default [#1648](https://github.com/EratoLab/erato/pull/1648)
- Spoken lookup lines for Dynamics and Business Central reads [#1649](https://github.com/EratoLab/erato/pull/1649)

## [0.8.0] - 2026-11-03

### Notable changes

#### Features and enhancements

**Text-to-speech ("Audio-back") for conversational voice mode.** When enabled, the assistant's reply is now also spoken aloud, streamed sentence-by-sentence as it's generated rather than waiting for the full reply. Configure independently of chat/transcription via a new `[speech_providers.provider.<id>]` registry (kinds: `openai`, `openai_realtime`, `gemini`, `gemini_live`) and switch it on per deployment with `audio_conversational.speech_provider = "<id>"`. Spoken audio is saved as a WAV file attached to the assistant message, so replaying it after a reload doesn't call the provider again; a synthesis failure leaves the text response available. See [`upgrade_guides/0_7_0_to_0_8_0.md`](upgrade_guides/0_7_0_to_0_8_0.md) for configuration examples. [#1431](https://github.com/EratoLab/erato/pull/1431), [#1437](https://github.com/EratoLab/erato/pull/1437), [#1440](https://github.com/EratoLab/erato/pull/1440), [#1442](https://github.com/EratoLab/erato/pull/1442), [#1444](https://github.com/EratoLab/erato/pull/1444)

Operators can archive a retired chat or speech provider while keeping its historical data (display name, historical token prices), and redirect old provider IDs to a successor with `replacement_providers = [{ old = "...", new = "..." }]`; existing permission grants and cost reporting follow the replacement automatically. [#1438](https://github.com/EratoLab/erato/pull/1438)

**Composer context chips.** The composer and sent messages now consistently show what context and tools a send will carry, across Outlook, Word, and Teams: a "sent with" row on sent messages, a locked chip for the facet or transcript a reply carries, and a unified tool-chips row next to the model selector. Includes preview/state-correctness fixes along the way (Outlook draft-row superseded/not-sent states, Word's "Document not included" state, Teams kit attachment removal) and follow-up polish from manual testing (recording-tile cancel/retry wording, shared tile layout, Word's comment picker, Outlook draft re-reading, an i18n catalog-layering bug). [#1406](https://github.com/EratoLab/erato/pull/1406), [#1425](https://github.com/EratoLab/erato/pull/1425), [#1441](https://github.com/EratoLab/erato/pull/1441)

Delegated tasks now run on an explicit, reported model — resolved once at launch from the task facet's configured model or the parent turn's model — instead of silently inheriting whatever the origin assistant's default happened to be; the resolved model is shown on every task envelope/result card and preserved across retries. Configure per facet with `facets.facets.<id>.child_chat_provider`, or a priority list via `child_chat_providers`. [#1407](https://github.com/EratoLab/erato/pull/1407)

**SharePoint/OneDrive filename search.** The upload picker's cloud-file search can now search filenames (and drive/site names) across every configured, delegated-access SharePoint source in one request, instead of only browsing one drive at a time. Disable with `integrations.sharepoint.file_search_enabled = false` if your deployment's forwarded Graph token only grants `Files.Read` — cross-drive search needs the broader `Files.Read.All` or `Sites.Read.All`; see the upgrade guide. [#1432](https://github.com/EratoLab/erato/pull/1432), [#1445](https://github.com/EratoLab/erato/pull/1445)

**Desktop sidecar: Intune distribution, multi-environment installs, and Outlook add-in pinning.** The Windows sidecar installer now packages for Microsoft Intune (`.intunewin`) and supports installing multiple environments (e.g. staging and production) side-by-side via new `desktop_sidecar.launch_suffix`/`product_code`/`upgrade_code` keys. Deployments can opt in to having the sidecar automatically pin the Outlook add-in (and its task panes on classic Outlook for Windows) via three new `desktop_sidecar.organization_configuration` keys. A strict local-evidence sidecar's settings (source selection, indexing speed, status, permissions, connection actions) are now shown in the web Settings tab instead of being hidden, strict local delegation can pin a plaintext `http` backend origin for development setups, and approved local-evidence files from a strict sidecar now carry their source Outlook message's provenance so previews can link back to it. [#1422](https://github.com/EratoLab/erato/pull/1422), [#1430](https://github.com/EratoLab/erato/pull/1430), [#1450](https://github.com/EratoLab/erato/pull/1450), [#1454](https://github.com/EratoLab/erato/pull/1454), [#1462](https://github.com/EratoLab/erato/pull/1462)

Teams transcripts now render as their grouped conversation everywhere they appear in Erato — on sent messages and on sidecar tool output — not only in the Teams add-in's own composer. [#1403](https://github.com/EratoLab/erato/pull/1403)

Teams bot `messaging_endpoint` now accepts a URL with a gateway path prefix, not just a bare origin or the exact messages path, so the bot can sit behind an API gateway. [#1429](https://github.com/EratoLab/erato/pull/1429)

**Word: read large documents section by section.** A document too large to read in one pass can now be read without write access, section by section, guided by an outline that reports each section's size, instead of failing outright. [#1452](https://github.com/EratoLab/erato/pull/1452) (built on a paragraph-mark capture fix, [#1458](https://github.com/EratoLab/erato/pull/1458))

Fixed uploading the Word add-in's manifest to a SharePoint app catalog, which previously triggered a warning for using ribbon commands incompatible with that distribution path; the manifest endpoint now serves a catalog-specific variant on request. [#1434](https://github.com/EratoLab/erato/pull/1434)

The Outlook add-in's Exchange Server/SE manifest is now generated from the same source as the Exchange Online manifest and declares pinning, shared-folder, and no-item-context support — verify these against your specific Exchange SE/Outlook version before relying on them. [#1466](https://github.com/EratoLab/erato/pull/1466)

Assistants can now define a custom welcome message and starter prompts, shown when starting a new chat with that assistant. [#1443](https://github.com/EratoLab/erato/pull/1443)

Chat scrolling: a floating "new messages" indicator appears when new messages arrive while scrolled away from the bottom, and dictated text keeps the input scrolled to the latest chunk. [#1399](https://github.com/EratoLab/erato/pull/1399), [#1400](https://github.com/EratoLab/erato/pull/1400)

Deployments can keep the composer's tools dropdown open after a selection instead of it auto-closing, via `frontend.keep_tools_dropdown_open` (default off); the assistant editor's own selector honors the same setting. [#1469](https://github.com/EratoLab/erato/pull/1469), [#1471](https://github.com/EratoLab/erato/pull/1471)

A new optional `AddinChatAccessProvider` extension point lets a component kit control Outlook Chat availability from the signed-in user's profile or another client-side policy, instead of Chat always being available whenever a kit supplies a start view. [#1470](https://github.com/EratoLab/erato/pull/1470)

#### Stability improvements

- Reduced backend memory overhead: attachment token-counting and file-processing now share one tokenizer instance instead of each allocating its own, and the Linux backend's default memory allocator switched to `tikv-jemallocator` with background purge enabled at startup (new allocated/active/resident/mapped/retained Prometheus gauges; see `backend/README.md` for tuning and rollback). [#1389](https://github.com/EratoLab/erato/pull/1389), [#1391](https://github.com/EratoLab/erato/pull/1391)
- The periodic sweep that cancels interrupted tool-call parts after a crash or restart now uses a database index instead of scanning full message history at scale. Deploying this release runs a one-time index build that briefly blocks writes to the `messages` table — schedule it in a maintenance window on large installations. [#1397](https://github.com/EratoLab/erato/pull/1397)
- If preparing a chat for generation fails (for example, a misconfigured or unreachable Langfuse prompt), Erato now persists a failed assistant message with a sanitized explanation instead of leaving the chat with no record of the error after a reload. [#1398](https://github.com/EratoLab/erato/pull/1398)
- Chat input stays responsive while a reply streams, even in long chats — previously every message re-rendered on every streamed token. [#1435](https://github.com/EratoLab/erato/pull/1435)
- The "Review in desktop app" prompt and completion after a native approval now appear noticeably faster in the desktop-sidecar strict local-delegation flow, instead of lagging by up to 10 seconds. [#1456](https://github.com/EratoLab/erato/pull/1456)

#### Bug fixes

- Chat input no longer misreads IME composition keys (CJK and other input methods) as Enter/Tab/Escape, no longer pulls focus out of open dialogs when a generation turn ends, and no longer reorders keystrokes typed immediately after picking an `@mention`. [#1393](https://github.com/EratoLab/erato/pull/1393), [#1395](https://github.com/EratoLab/erato/pull/1395)
- Save and action flows across assistants, sharing, preferences, and chat actions now stay busy until the operation truly finishes and report success/failure where you acted, instead of ending early or silently. [#1436](https://github.com/EratoLab/erato/pull/1436)
- Word selection-editing fixes: a no-ID paragraph match on legacy (non-M365) Word hosts no longer lands on an identical twin paragraph; plan-card wording is keyed on the actual edit route instead of whether the whole file was read; Word for Mac can open documents that auto-open the Erato pane; Word PC waits for Word's late language tagging after a cold start before capturing, like Mac already did; and Apply/Revert now work on documents using content-control placeholder text. [#1394](https://github.com/EratoLab/erato/pull/1394), [#1396](https://github.com/EratoLab/erato/pull/1396), [#1417](https://github.com/EratoLab/erato/pull/1417), [#1418](https://github.com/EratoLab/erato/pull/1418), [#1419](https://github.com/EratoLab/erato/pull/1419), [#1420](https://github.com/EratoLab/erato/pull/1420)
- Fixed Word PC showing a sentinel 1899 date for some comment replies, and Word for the web mislabeling every comment thread as a point comment. [#1404](https://github.com/EratoLab/erato/pull/1404)
- Fixed MCP-generated file attachments (files an assistant tool creates during a turn) showing as unresolved after reloading chat history. [#1401](https://github.com/EratoLab/erato/pull/1401)
- Extensionless or unsupported-extension file uploads now fall back to a supported MIME type or plain-text extraction instead of staying a reference-only attachment with no text extracted. [#1433](https://github.com/EratoLab/erato/pull/1433)
- Fixed Word for the web's sign-in hanging when Office reports Nested App Authentication support but provides no bridge for it. [#1392](https://github.com/EratoLab/erato/pull/1392)
- Opening a chat by direct link now resumes its last-used model/provider and enabled facets, matching the sidebar's recent-chats list. [#1390](https://github.com/EratoLab/erato/pull/1390)
- Fixed a slow or stalled text-to-speech provider delaying or blocking the text reply from streaming; speech input is now capped at 1 MiB per message, with text delivery unaffected if that cap is hit. [#1448](https://github.com/EratoLab/erato/pull/1448)
- Activating a facet (normal or action) mid-conversation now inserts its instructions after existing history instead of ahead of (and effectively rewriting) the prefix preceding replies the model had already generated, preserving the chat's baseline system prompt and provider prefix-cache stability. [#1475](https://github.com/EratoLab/erato/pull/1475)

#### Deprecations and upgrade notes

See [`upgrade_guides/0_7_0_to_0_8_0.md`](upgrade_guides/0_7_0_to_0_8_0.md) for before/after examples. [#1402](https://github.com/EratoLab/erato/pull/1402), [#1445](https://github.com/EratoLab/erato/pull/1445)
- **Outlook add-in default changed**: users without a saved session preference now get "Ask on conversation change" instead of "Resume last chat" when switching between emails. Deployments that want the old default must set `integrations.ms_office.addin.default_settings.mode = "resume"` explicitly. [#1402](https://github.com/EratoLab/erato/pull/1402)
- Cross-drive SharePoint/OneDrive filename search now defaults on and needs the `Files.Read.All` or `Sites.Read.All` Graph permission; deployments whose forwarded Graph token only grants `Files.Read` should set `integrations.sharepoint.file_search_enabled = false` to keep the previous drive/site-only picker. [#1445](https://github.com/EratoLab/erato/pull/1445)

#### Security

- A delegated task can no longer end up with more MCP tool access than the turn that launched it — facets named in `delegation.tasks.child_facet_ids` are now bounded by the parent turn's tool allowlist instead of additive on top of it. [#1408](https://github.com/EratoLab/erato/pull/1408)

#### Dependency changes

- Bumped Rust TLS root-certificate data crates (RUSTSEC-2026-0382) and other routine backend dependencies, and updated the backend's base container image. [#1426](https://github.com/EratoLab/erato/pull/1426), [#1459](https://github.com/EratoLab/erato/pull/1459), [#1463](https://github.com/EratoLab/erato/pull/1463)

#### Chores & Developer experience

- Removed `windows-aarch64` from the desktop sidecar's distribution contract (unclear whether that target was ever actually built and shipped; confirm before relying on its absence). [#1427](https://github.com/EratoLab/erato/pull/1427)
- Right-sized three CI runners for a small cost saving. [#1428](https://github.com/EratoLab/erato/pull/1428)
- Config-reference metadata groundwork: every generated config key now carries `introduced_in`/`stability` fields and placeholder `security_relevance`/`default_value_security` fields, and the config-reference/schema logic moved into its own `erato-config-schema` crate — not yet surfaced anywhere. [#1464](https://github.com/EratoLab/erato/pull/1464), [#1465](https://github.com/EratoLab/erato/pull/1465), [#1467](https://github.com/EratoLab/erato/pull/1467)

#### Full list of changes


- Use one shared tiktoken tokenizer across application [#1389](https://github.com/EratoLab/erato/pull/1389)
- Split recent-chat queris and bound message history queried from DB [#1390](https://github.com/EratoLab/erato/pull/1390)
- Switch default allocator under linux to tikv-jemallocator [#1391](https://github.com/EratoLab/erato/pull/1391)
- Word add-in: sign in through the oauth2-proxy popup when Office has no NAA bridge (ERMAIN-991) [#1392](https://github.com/EratoLab/erato/pull/1392)
- Hotfix: keep keys typed right after an @mention pick in order (ERMAIN-995) [#1393](https://github.com/EratoLab/erato/pull/1393)
- Word plan card: stop claiming a whole-file reload for in-place edits, and keep the web refusal after a later turn (ERMAIN-998) [#1394](https://github.com/EratoLab/erato/pull/1394)
- Chat input: ignore IME composition keys and stop stealing focus from dialogs (ERMAIN-997) [#1395](https://github.com/EratoLab/erato/pull/1395)
- Word: refuse a no-ID paragraph match that lands on an identical twin (ERMAIN-996) [#1396](https://github.com/EratoLab/erato/pull/1396)
- Optimize interrupted parts cleanup and add index [#1397](https://github.com/EratoLab/erato/pull/1397)
- Persist failures during generation preparation phase [#1398](https://github.com/EratoLab/erato/pull/1398)
- Scroll chat input to bottom while streaming dictation text [#1399](https://github.com/EratoLab/erato/pull/1399)
- feat: show new-message indicator when scrolled away from bottom [#1400](https://github.com/EratoLab/erato/pull/1400)
- Fix resolution of MCP output file references [#1401](https://github.com/EratoLab/erato/pull/1401)
- Default Outlook add-in to ask on conversation changes [#1402](https://github.com/EratoLab/erato/pull/1402)
- Show Teams transcripts as conversations on every surface [#1403](https://github.com/EratoLab/erato/pull/1403)
- Word comment reads: no 1899 reply dates on PC, no false point-comment label on the web [#1404](https://github.com/EratoLab/erato/pull/1404)
- Recompile just-in-time translation catalogs when their .po changes [#1405](https://github.com/EratoLab/erato/pull/1405)
- Composer context: fixes before the lane (ERMAIN-1021) [#1406](https://github.com/EratoLab/erato/pull/1406)
- Delegated tasks run on a chosen model, never an accidental default (ERMAIN-1031) [#1407](https://github.com/EratoLab/erato/pull/1407)
- Delegated runs never get more tools than their parent turn (ERMAIN-999) [#1408](https://github.com/EratoLab/erato/pull/1408)
- Executor stream: push client tool calls from any chat to the pane that serves the binding (ERMAIN-1000) [#1410](https://github.com/EratoLab/erato/pull/1410)
- Word plan card: name Apply and the Undo receipt after the route, not the full-file read (ERMAIN-1012) [#1417](https://github.com/EratoLab/erato/pull/1417)
- Word for Mac: read documents that auto-open the Erato pane (ERMAIN-985) [#1418](https://github.com/EratoLab/erato/pull/1418)
- Word PC: wait for Word's late language tagging after a cold start before capturing (ERMAIN-981) [#1419](https://github.com/EratoLab/erato/pull/1419)
- Word: Apply and Revert work on documents with content-control placeholder text (ERMAIN-980) [#1420](https://github.com/EratoLab/erato/pull/1420)
- Implement .intunewin distribution; Rework MSI to support multi-env [#1422](https://github.com/EratoLab/erato/pull/1422)
- Delegated tasks can call client tools under a server-asserted grant (read-only, live) (ERMAIN-1001) [#1423](https://github.com/EratoLab/erato/pull/1423)
- Host adapter contract and conformance tests for client tools in delegated tasks (ERMAIN-1002) [#1424](https://github.com/EratoLab/erato/pull/1424)
- Composer context parity: sent-with chips, edit composer, tool chips (ERMAIN-1027) [#1425](https://github.com/EratoLab/erato/pull/1425)
- Bump Rust TLS certificate data crates [#1426](https://github.com/EratoLab/erato/pull/1426)
- Remove windows-aarch64 from sidecar distribution contract [#1427](https://github.com/EratoLab/erato/pull/1427)
- ci: right-size 3 runners (~$6/month) [#1428](https://github.com/EratoLab/erato/pull/1428)
- Allow teams bot messaging_endpoint to be configured more freely [#1429](https://github.com/EratoLab/erato/pull/1429)
- Let deployments opt in to desktop sidecar Outlook add-in pinning [#1430](https://github.com/EratoLab/erato/pull/1430)
- Add TTS providers; Audio responses for conversational mode [#1431](https://github.com/EratoLab/erato/pull/1431)
- Extend sharepoint upload with filename search [#1432](https://github.com/EratoLab/erato/pull/1432)
- Extract file uploads with file extensions but mime_type correctly [#1433](https://github.com/EratoLab/erato/pull/1433)
- Fix warning for Word Addin-in manifest uploaded to Sharepoint [#1434](https://github.com/EratoLab/erato/pull/1434)
- Keep typing responsive while a reply streams: re-render only the streamed message and keep markdown elements [#1435](https://github.com/EratoLab/erato/pull/1435)
- Hotfix: save and action flows stay busy until done and report their outcome where the user acted [#1436](https://github.com/EratoLab/erato/pull/1436)
- Add support for speech via OpenAI /v1/realtime API [#1437](https://github.com/EratoLab/erato/pull/1437)
- Add provider replacement mechanism [#1438](https://github.com/EratoLab/erato/pull/1438)
- Add support for decision providers [#1439](https://github.com/EratoLab/erato/pull/1439)
- Added new gemini_live speech provider [#1440](https://github.com/EratoLab/erato/pull/1440)
- Composer chips follow-ups from manual testing: recording tile, chip anatomy, add-in fixes (ERMAIN-1072) [#1441](https://github.com/EratoLab/erato/pull/1441)
- Fix support for api_key for gemini_live speech_provider [#1442](https://github.com/EratoLab/erato/pull/1442)
- Add per-assistant welcome message and starter prompts [#1443](https://github.com/EratoLab/erato/pull/1443)
- Improve voice continuity for gemini_live providers [#1444](https://github.com/EratoLab/erato/pull/1444)
- Search sharepoint files with single request [#1445](https://github.com/EratoLab/erato/pull/1445)
- Add general mechanism for policy guides [#1446](https://github.com/EratoLab/erato/pull/1446)
- Restore the rand dependency the .intunewin build still uses [#1447](https://github.com/EratoLab/erato/pull/1447)
- Fix audio-back synthesis blocking text streaming [#1448](https://github.com/EratoLab/erato/pull/1448)
- Show the desktop sidecar settings for a strict sidecar (ERMAIN-1077) [#1450](https://github.com/EratoLab/erato/pull/1450)
- Add gen file [#1451](https://github.com/EratoLab/erato/pull/1451)
- Read large Word documents in read-only section pages, guided by an outline with sizes (ERMAIN-1009) [#1452](https://github.com/EratoLab/erato/pull/1452)
- Accept plaintext backend origins for strict local delegation [#1454](https://github.com/EratoLab/erato/pull/1454)
- Delegated client calls wait durably for a client and for approvals on the device (ERMAIN-1032) [#1455](https://github.com/EratoLab/erato/pull/1455)
- Poll local tasks faster while a native job is about to change state [#1456](https://github.com/EratoLab/erato/pull/1456)
- Draw a delegated task's result as a step in the assistant's turn, not as a user bubble [#1457](https://github.com/EratoLab/erato/pull/1457)
- Number and locate captured Word paragraphs without the paragraph mark Word for Windows and Mac end getText with (ERMAIN-1078) [#1458](https://github.com/EratoLab/erato/pull/1458)
- Update backend dependencies [#1459](https://github.com/EratoLab/erato/pull/1459)
- Tasks read a document or a response under one approval until it changes from outside (ERMAIN-1033) [#1460](https://github.com/EratoLab/erato/pull/1460)
- Delegated tasks search local mail, files and Teams messages through the desktop sidecar (ERMAIN-1034) [#1461](https://github.com/EratoLab/erato/pull/1461)
- Store the sidecar's Outlook provenance on approved local evidence files [#1462](https://github.com/EratoLab/erato/pull/1462)
- Update chainguard-glibc-dynamic base image [#1463](https://github.com/EratoLab/erato/pull/1463)
- Add introduced_in and stability metadata in config reference [#1464](https://github.com/EratoLab/erato/pull/1464)
- Extract config schema logic into erato-config-schema crate [#1465](https://github.com/EratoLab/erato/pull/1465)
- Adjust Outlook Addi-in Exchange SE manifest to support pinning [#1466](https://github.com/EratoLab/erato/pull/1466)
- Add config attributes `security_relevance` and `default_value_security` [#1467](https://github.com/EratoLab/erato/pull/1467)
- One installation id for the Erato desktop app: any Erato window on the computer continues a waiting sidecar call (ERMAIN-1086) [#1468](https://github.com/EratoLab/erato/pull/1468)
- Add option to keep tools drop down open [#1469](https://github.com/EratoLab/erato/pull/1469)
- Allow component kits to control Outlook Chat availability [#1470](https://github.com/EratoLab/erato/pull/1470)
- Assistant editor honors `frontend.keep_tools_dropdown_open` [#1471](https://github.com/EratoLab/erato/pull/1471)
- Refactor prompt composition to inject activated facet at history tip (ERMAIN-1101) [#1475](https://github.com/EratoLab/erato/pull/1475)
- Add regression test that ensures that facet activation keeps prompt (ERMAIN-1099) [#1476](https://github.com/EratoLab/erato/pull/1476)

## [0.7.0] - 2026-10-15

### Notable changes

#### Features and enhancements

- **Teams bot: guided first-time setup without a second deploy.** Enabling `[integrations.ms_office.teams.bot]` now needs only `enabled = true` and the app's client secret: `app_id`/`sso_app_id` default to the add-in's `msal_client_id`, `tenant_id` to a tenant-specific `msal_authority`, `oauth_connection_name` to `graph-sso`, and the manifest derives `sso_resource` (`api://<host>/botid-<app_id>`). The new `messaging_endpoint` names a public hostname in front of an internal-only deployment. The setup page reads `/office-addin/teams/bot-setup.json`, lists the prerequisites (public endpoint, admin roles, outbound hosts), prefills the tenant, and shows whether a Teams message reached Erato (from the database, so on any replica) and whether Entra accepts the bot credential (checked on demand, at most once a minute, before any Azure Bot exists). The bot greets people with a welcome card when it is installed for them. Single sign-on is on by default; `sso_enabled = false` keeps an existing bot without it, and its Teams package, unchanged. Cloud Shell helper 1.1.0 creates or adopts the single-tenant Azure Bot (registering `Microsoft.BotService` if needed), sets its endpoint and Teams channel, and grants consent; it reads the tenant's app management policies first (secret lifetime caps, blocked secrets, the Application ID URI restriction), saves v2 tokens before the URI, and names the failing step. Customer IT needs one command and one package upload. Helm: `msTeamsBot.appPassword.existingSecret` passes an existing secret (typically oauth2-proxy's) as the bot's `app_password`, and `msTeamsBot.publicIngress` publishes only the messaging path on a separate public hostname. [#1303](https://github.com/EratoLab/erato/pull/1303), [#1318](https://github.com/EratoLab/erato/pull/1318)

- Added a disabled foundation for durable client-operation attempts. Registered kinds can retain timed-out or disconnected client work and resume the same assistant message through the existing continuation pipeline on any replica. No production kinds are enabled yet. Migration `0051_add_client_operation_attempts` adds the logged account inbox; `[client_tools].durable_operations_enabled` defaults to `false`. Approval continuations also retain the original client-tool selection and consumed submission allowances. [#1249](https://github.com/EratoLab/erato/pull/1249)

**Delegated assistants and model planned tasks.** Users can mention assistants for work in a separate conversation, and deployments can enable the model to plan bounded sub-tasks. Results, progress, approvals, and retries now flow back to the originating chat; delegated runs can also be dispatched in the background. Model planned tasks remain off by default and require both `[delegation.tasks].enabled = true` and an offered facet that allows `erato/delegate_task`. Runs are bounded by per-task budgets and concurrency settings. A tracked `@mention` now stays visually highlighted once the message is sent, and the delegated-runs list, its trace, and the generation lifecycle underneath it received a long tail of reliability fixes (keyboard-reachable open-in-new-window hints, in-app origin navigation, correct per-call status for several tool calls in flight at once, and database indexing for the delivery/polling queries so they scale with conversation length). A Word turn's own action facet can now set its own delegated-task limits and approval policy instead of only inheriting the global `[delegation.tasks]` configuration. [#978](https://github.com/EratoLab/erato/pull/978), [#979](https://github.com/EratoLab/erato/pull/979), [#980](https://github.com/EratoLab/erato/pull/980), [#981](https://github.com/EratoLab/erato/pull/981), [#982](https://github.com/EratoLab/erato/pull/982), [#984](https://github.com/EratoLab/erato/pull/984), [#985](https://github.com/EratoLab/erato/pull/985), [#986](https://github.com/EratoLab/erato/pull/986), [#987](https://github.com/EratoLab/erato/pull/987), [#992](https://github.com/EratoLab/erato/pull/992), [#993](https://github.com/EratoLab/erato/pull/993), [#994](https://github.com/EratoLab/erato/pull/994), [#998](https://github.com/EratoLab/erato/pull/998), [#1000](https://github.com/EratoLab/erato/pull/1000), [#1004](https://github.com/EratoLab/erato/pull/1004), [#1005](https://github.com/EratoLab/erato/pull/1005), [#1006](https://github.com/EratoLab/erato/pull/1006), [#1007](https://github.com/EratoLab/erato/pull/1007), [#1008](https://github.com/EratoLab/erato/pull/1008), [#1009](https://github.com/EratoLab/erato/pull/1009), [#1011](https://github.com/EratoLab/erato/pull/1011), [#1012](https://github.com/EratoLab/erato/pull/1012), [#1013](https://github.com/EratoLab/erato/pull/1013), [#1014](https://github.com/EratoLab/erato/pull/1014), [#1020](https://github.com/EratoLab/erato/pull/1020), [#1021](https://github.com/EratoLab/erato/pull/1021), [#1022](https://github.com/EratoLab/erato/pull/1022), [#1023](https://github.com/EratoLab/erato/pull/1023), [#1025](https://github.com/EratoLab/erato/pull/1025), [#1026](https://github.com/EratoLab/erato/pull/1026), [#1045](https://github.com/EratoLab/erato/pull/1045), [#1108](https://github.com/EratoLab/erato/pull/1108), [#1109](https://github.com/EratoLab/erato/pull/1109), [#1163](https://github.com/EratoLab/erato/pull/1163), [#1164](https://github.com/EratoLab/erato/pull/1164), [#1165](https://github.com/EratoLab/erato/pull/1165), [#1166](https://github.com/EratoLab/erato/pull/1166), [#1176](https://github.com/EratoLab/erato/pull/1176), [#1179](https://github.com/EratoLab/erato/pull/1179), [#1180](https://github.com/EratoLab/erato/pull/1180), [#1181](https://github.com/EratoLab/erato/pull/1181), [#1188](https://github.com/EratoLab/erato/pull/1188), [#1189](https://github.com/EratoLab/erato/pull/1189), [#1190](https://github.com/EratoLab/erato/pull/1190), [#1191](https://github.com/EratoLab/erato/pull/1191), [#1192](https://github.com/EratoLab/erato/pull/1192), [#1196](https://github.com/EratoLab/erato/pull/1196), [#1197](https://github.com/EratoLab/erato/pull/1197), [#1199](https://github.com/EratoLab/erato/pull/1199), [#1200](https://github.com/EratoLab/erato/pull/1200), [#1201](https://github.com/EratoLab/erato/pull/1201), [#1202](https://github.com/EratoLab/erato/pull/1202), [#1230](https://github.com/EratoLab/erato/pull/1230), [#1238](https://github.com/EratoLab/erato/pull/1238), [#1245](https://github.com/EratoLab/erato/pull/1245), [#1315](https://github.com/EratoLab/erato/pull/1315), [#1354](https://github.com/EratoLab/erato/pull/1354)

**Structured document authoring in Word.** A new Word add-in can read an open document, propose structured edits or rewrites, let users review them, and apply or recover the result. Large proposals can be repaired with targeted changes and show progress while applying. Edits are scoped to their target range, applied in place, and apply errors are now reportable. Document plans are displayed as structured building-block cards that users can scan before approving. Table cells can be edited directly with bounded document reads. The add-in now includes the open document by default and keeps one chat per document, and can read and edit documents beyond the previous size limit section by section instead of refusing the whole read. Selected-text rewrites go through a review-and-confirm step that only writes onto content proven unchanged since the request was sent: an ambiguous match lets the user pick among identical passages, a rewrite that would flatten formatting or destroy bookmarks, fields, notes, comments, or pictures is refused with an explanation instead, and bold/italic/underline/strikethrough are preserved through a rewrite. Word for the web asks before replacing the whole document and writes in place where possible; Word for Windows and Mac now write document edits in place by default too (see Deprecations and upgrade notes). Reading comment threads never changes the document and preserves comment anchors in legacy files. A disabled foundation lets the add-in add, reply to, resolve, reopen, edit, and delete comments behind a user-confirmation card, posted as the user or as Erato, inert until a deployment's action-facet configuration offers the new `word.*` comment actions. [#1232](https://github.com/EratoLab/erato/pull/1232), [#1233](https://github.com/EratoLab/erato/pull/1233), [#1234](https://github.com/EratoLab/erato/pull/1234), [#1235](https://github.com/EratoLab/erato/pull/1235), [#1236](https://github.com/EratoLab/erato/pull/1236), [#1237](https://github.com/EratoLab/erato/pull/1237), [#1239](https://github.com/EratoLab/erato/pull/1239), [#1240](https://github.com/EratoLab/erato/pull/1240), [#1241](https://github.com/EratoLab/erato/pull/1241), [#1257](https://github.com/EratoLab/erato/pull/1257), [#1258](https://github.com/EratoLab/erato/pull/1258), [#1259](https://github.com/EratoLab/erato/pull/1259), [#1265](https://github.com/EratoLab/erato/pull/1265), [#1270](https://github.com/EratoLab/erato/pull/1270), [#1278](https://github.com/EratoLab/erato/pull/1278), [#1281](https://github.com/EratoLab/erato/pull/1281), [#1295](https://github.com/EratoLab/erato/pull/1295), [#1319](https://github.com/EratoLab/erato/pull/1319), [#1327](https://github.com/EratoLab/erato/pull/1327), [#1334](https://github.com/EratoLab/erato/pull/1334), [#1336](https://github.com/EratoLab/erato/pull/1336), [#1337](https://github.com/EratoLab/erato/pull/1337), [#1338](https://github.com/EratoLab/erato/pull/1338), [#1340](https://github.com/EratoLab/erato/pull/1340), [#1342](https://github.com/EratoLab/erato/pull/1342), [#1344](https://github.com/EratoLab/erato/pull/1344), [#1345](https://github.com/EratoLab/erato/pull/1345), [#1346](https://github.com/EratoLab/erato/pull/1346), [#1347](https://github.com/EratoLab/erato/pull/1347), [#1348](https://github.com/EratoLab/erato/pull/1348), [#1352](https://github.com/EratoLab/erato/pull/1352), [#1353](https://github.com/EratoLab/erato/pull/1353), [#1361](https://github.com/EratoLab/erato/pull/1361), [#1362](https://github.com/EratoLab/erato/pull/1362), [#1364](https://github.com/EratoLab/erato/pull/1364), [#1371](https://github.com/EratoLab/erato/pull/1371), [#1377](https://github.com/EratoLab/erato/pull/1377), [#1380](https://github.com/EratoLab/erato/pull/1380), [#1381](https://github.com/EratoLab/erato/pull/1381), [#1383](https://github.com/EratoLab/erato/pull/1383), [#1384](https://github.com/EratoLab/erato/pull/1384)

**Microsoft Teams conversations and bot.** Teams messages and channels can be attached as readable, navigable chat context, including shared files and images. Transcript citations link back to messages, and deployments can distribute a standalone Teams app and configure its bot. Chat history can filter by where a chat was created. The Teams bot now shows streaming progress, supports Stop/Retry/regeneration controls, and renders file citations natively. A guided PowerShell SSO setup script helps administrators configure the bot. Bot package manifests are validated before upload to meet Teams platform requirements. Deployments can specify custom app package versions for the Teams distribution. [#930](https://github.com/EratoLab/erato/pull/930), [#931](https://github.com/EratoLab/erato/pull/931), [#932](https://github.com/EratoLab/erato/pull/932), [#939](https://github.com/EratoLab/erato/pull/939), [#940](https://github.com/EratoLab/erato/pull/940), [#948](https://github.com/EratoLab/erato/pull/948), [#949](https://github.com/EratoLab/erato/pull/949), [#950](https://github.com/EratoLab/erato/pull/950), [#953](https://github.com/EratoLab/erato/pull/953), [#956](https://github.com/EratoLab/erato/pull/956), [#957](https://github.com/EratoLab/erato/pull/957), [#958](https://github.com/EratoLab/erato/pull/958), [#966](https://github.com/EratoLab/erato/pull/966), [#967](https://github.com/EratoLab/erato/pull/967), [#969](https://github.com/EratoLab/erato/pull/969), [#1248](https://github.com/EratoLab/erato/pull/1248), [#1253](https://github.com/EratoLab/erato/pull/1253), [#1254](https://github.com/EratoLab/erato/pull/1254), [#1260](https://github.com/EratoLab/erato/pull/1260), [#1275](https://github.com/EratoLab/erato/pull/1275), [#1277](https://github.com/EratoLab/erato/pull/1277), [#1283](https://github.com/EratoLab/erato/pull/1283), [#1293](https://github.com/EratoLab/erato/pull/1293), [#1294](https://github.com/EratoLab/erato/pull/1294), [#1296](https://github.com/EratoLab/erato/pull/1296), [#1297](https://github.com/EratoLab/erato/pull/1297), [#1299](https://github.com/EratoLab/erato/pull/1299)

**Outlook scheduling and shared mailboxes.** Calendar availability can be read on Exchange Online and Exchange Server to find and rank meeting times, and a proposed appointment renders as a readable summary card in the web app and shared chat links, not only inside the Outlook add-in. The Outlook add-in also supports shared mailboxes where its data access path is supported, can open source emails from file previews, and shows a dismissible hint on Mac before pinning the task pane (otherwise navigation-tracking could silently freeze the chat on the first opened message). Appointment actions remain user confirmed. Default settings for the add-in can be controlled from configuration, launch events are configurable, and the add-in UI renders in the host application's display language. [#784](https://github.com/EratoLab/erato/pull/784), [#786](https://github.com/EratoLab/erato/pull/786), [#795](https://github.com/EratoLab/erato/pull/795), [#798](https://github.com/EratoLab/erato/pull/798), [#799](https://github.com/EratoLab/erato/pull/799), [#801](https://github.com/EratoLab/erato/pull/801), [#802](https://github.com/EratoLab/erato/pull/802), [#804](https://github.com/EratoLab/erato/pull/804), [#818](https://github.com/EratoLab/erato/pull/818), [#819](https://github.com/EratoLab/erato/pull/819), [#887](https://github.com/EratoLab/erato/pull/887), [#892](https://github.com/EratoLab/erato/pull/892), [#896](https://github.com/EratoLab/erato/pull/896), [#923](https://github.com/EratoLab/erato/pull/923), [#926](https://github.com/EratoLab/erato/pull/926), [#929](https://github.com/EratoLab/erato/pull/929), [#1065](https://github.com/EratoLab/erato/pull/1065), [#1083](https://github.com/EratoLab/erato/pull/1083), [#1104](https://github.com/EratoLab/erato/pull/1104), [#1126](https://github.com/EratoLab/erato/pull/1126), [#1139](https://github.com/EratoLab/erato/pull/1139), [#1243](https://github.com/EratoLab/erato/pull/1243), [#1251](https://github.com/EratoLab/erato/pull/1251), [#1256](https://github.com/EratoLab/erato/pull/1256)

**Desktop Sidecar for local sources.** The desktop protocol and add-in support optional access to local mailboxes, folders, documents, and search. Users can find local material and pass selected files into chat through controlled client tools. Indexing sources are grouped by application, Teams accounts appear as separate per-account rows, and search results include display names, sender email, edit times, and self-notes. The signed-in user is passed as the Sidecar's work account, and its listener port, directory, tray icon, and display name are all configurable for white-labeled or side-by-side deployments. Indexing settings now show each source's actual effective priority and indexed date range instead of a raw count, and a chat reply that used local search notes which period was actually searched and flags when results might be incomplete. The sidecar protocol gained a settings panel for OS-level permissions (starting with macOS Full Disk Access), foundational reporting of what a given mailbox can actually do so the model and UI don't promise undeliverable content, and groundwork for new Outlook on Mac/Windows parity. Apple Silicon Macs are now offered the native Apple Silicon build. This requires a configured and connected Sidecar; capabilities and tools remain individually gated. [#857](https://github.com/EratoLab/erato/pull/857), [#860](https://github.com/EratoLab/erato/pull/860), [#864](https://github.com/EratoLab/erato/pull/864), [#867](https://github.com/EratoLab/erato/pull/867), [#869](https://github.com/EratoLab/erato/pull/869), [#871](https://github.com/EratoLab/erato/pull/871), [#872](https://github.com/EratoLab/erato/pull/872), [#892](https://github.com/EratoLab/erato/pull/892), [#910](https://github.com/EratoLab/erato/pull/910), [#916](https://github.com/EratoLab/erato/pull/916), [#917](https://github.com/EratoLab/erato/pull/917), [#976](https://github.com/EratoLab/erato/pull/976), [#1025](https://github.com/EratoLab/erato/pull/1025), [#1032](https://github.com/EratoLab/erato/pull/1032), [#1104](https://github.com/EratoLab/erato/pull/1104), [#1118](https://github.com/EratoLab/erato/pull/1118), [#1119](https://github.com/EratoLab/erato/pull/1119), [#1121](https://github.com/EratoLab/erato/pull/1121), [#1122](https://github.com/EratoLab/erato/pull/1122), [#1142](https://github.com/EratoLab/erato/pull/1142), [#1143](https://github.com/EratoLab/erato/pull/1143), [#1144](https://github.com/EratoLab/erato/pull/1144), [#1159](https://github.com/EratoLab/erato/pull/1159), [#1160](https://github.com/EratoLab/erato/pull/1160), [#1184](https://github.com/EratoLab/erato/pull/1184), [#1185](https://github.com/EratoLab/erato/pull/1185), [#1186](https://github.com/EratoLab/erato/pull/1186), [#1210](https://github.com/EratoLab/erato/pull/1210), [#1211](https://github.com/EratoLab/erato/pull/1211), [#1213](https://github.com/EratoLab/erato/pull/1213), [#1215](https://github.com/EratoLab/erato/pull/1215), [#1216](https://github.com/EratoLab/erato/pull/1216), [#1218](https://github.com/EratoLab/erato/pull/1218), [#1219](https://github.com/EratoLab/erato/pull/1219), [#1225](https://github.com/EratoLab/erato/pull/1225), [#1229](https://github.com/EratoLab/erato/pull/1229), [#1233](https://github.com/EratoLab/erato/pull/1233), [#1234](https://github.com/EratoLab/erato/pull/1234), [#1242](https://github.com/EratoLab/erato/pull/1242), [#1243](https://github.com/EratoLab/erato/pull/1243), [#1271](https://github.com/EratoLab/erato/pull/1271), [#1282](https://github.com/EratoLab/erato/pull/1282), [#1305](https://github.com/EratoLab/erato/pull/1305), [#1306](https://github.com/EratoLab/erato/pull/1306), [#1307](https://github.com/EratoLab/erato/pull/1307), [#1308](https://github.com/EratoLab/erato/pull/1308), [#1311](https://github.com/EratoLab/erato/pull/1311), [#1316](https://github.com/EratoLab/erato/pull/1316), [#1317](https://github.com/EratoLab/erato/pull/1317), [#1320](https://github.com/EratoLab/erato/pull/1320), [#1322](https://github.com/EratoLab/erato/pull/1322), [#1324](https://github.com/EratoLab/erato/pull/1324), [#1333](https://github.com/EratoLab/erato/pull/1333), [#1335](https://github.com/EratoLab/erato/pull/1335), [#1341](https://github.com/EratoLab/erato/pull/1341), [#1343](https://github.com/EratoLab/erato/pull/1343), [#1350](https://github.com/EratoLab/erato/pull/1350), [#1355](https://github.com/EratoLab/erato/pull/1355)

**Assistant Hub and assistant sharing.** Reviewers get improved version, audience, feedback, and review queue views; administrators can tune categories and rating behavior. Assistant access can be granted to the whole organization or selected people, with optional edit sharing. [#785](https://github.com/EratoLab/erato/pull/785), [#790](https://github.com/EratoLab/erato/pull/790), [#884](https://github.com/EratoLab/erato/pull/884), [#886](https://github.com/EratoLab/erato/pull/886), [#902](https://github.com/EratoLab/erato/pull/902), [#903](https://github.com/EratoLab/erato/pull/903), [#904](https://github.com/EratoLab/erato/pull/904), [#906](https://github.com/EratoLab/erato/pull/906), [#907](https://github.com/EratoLab/erato/pull/907), [#908](https://github.com/EratoLab/erato/pull/908), [#909](https://github.com/EratoLab/erato/pull/909), [#937](https://github.com/EratoLab/erato/pull/937), [#947](https://github.com/EratoLab/erato/pull/947), [#960](https://github.com/EratoLab/erato/pull/960), [#961](https://github.com/EratoLab/erato/pull/961), [#962](https://github.com/EratoLab/erato/pull/962), [#990](https://github.com/EratoLab/erato/pull/990), [#1070](https://github.com/EratoLab/erato/pull/1070), [#1093](https://github.com/EratoLab/erato/pull/1093), [#1245](https://github.com/EratoLab/erato/pull/1245)

**Customer themes and component kits.** The frontend exposes a shared, versioned runtime and reusable component surfaces so custom kits can share more of the host's message, attachment, trace, and theme behavior, including the Outlook add-in's client-action stack becoming host-neutral groundwork for future non-Outlook hosts. More UI styling now follows theme tokens. [#822](https://github.com/EratoLab/erato/pull/822), [#825](https://github.com/EratoLab/erato/pull/825), [#826](https://github.com/EratoLab/erato/pull/826), [#827](https://github.com/EratoLab/erato/pull/827), [#830](https://github.com/EratoLab/erato/pull/830), [#831](https://github.com/EratoLab/erato/pull/831), [#839](https://github.com/EratoLab/erato/pull/839), [#848](https://github.com/EratoLab/erato/pull/848), [#851](https://github.com/EratoLab/erato/pull/851), [#852](https://github.com/EratoLab/erato/pull/852), [#854](https://github.com/EratoLab/erato/pull/854), [#856](https://github.com/EratoLab/erato/pull/856), [#1027](https://github.com/EratoLab/erato/pull/1027), [#1033](https://github.com/EratoLab/erato/pull/1033), [#1055](https://github.com/EratoLab/erato/pull/1055), [#1066](https://github.com/EratoLab/erato/pull/1066), [#1067](https://github.com/EratoLab/erato/pull/1067), [#1091](https://github.com/EratoLab/erato/pull/1091), [#1092](https://github.com/EratoLab/erato/pull/1092), [#1096](https://github.com/EratoLab/erato/pull/1096), [#1100](https://github.com/EratoLab/erato/pull/1100), [#1101](https://github.com/EratoLab/erato/pull/1101), [#1105](https://github.com/EratoLab/erato/pull/1105), [#1114](https://github.com/EratoLab/erato/pull/1114), [#1115](https://github.com/EratoLab/erato/pull/1115), [#1120](https://github.com/EratoLab/erato/pull/1120), [#1129](https://github.com/EratoLab/erato/pull/1129), [#1133](https://github.com/EratoLab/erato/pull/1133), [#1138](https://github.com/EratoLab/erato/pull/1138), [#1145](https://github.com/EratoLab/erato/pull/1145), [#1161](https://github.com/EratoLab/erato/pull/1161), [#1168](https://github.com/EratoLab/erato/pull/1168), [#1173](https://github.com/EratoLab/erato/pull/1173), [#1174](https://github.com/EratoLab/erato/pull/1174), [#1178](https://github.com/EratoLab/erato/pull/1178), [#1183](https://github.com/EratoLab/erato/pull/1183), [#1329](https://github.com/EratoLab/erato/pull/1329)
  - **Breaking change**: Component kits referencing the `ChatAttachmentsPreview` shared-registry key must switch to `ChatInputAttachmentPreview`. [#1059](https://github.com/EratoLab/erato/pull/1059)

**MCP controls.** People can see authorization state and choose whether individual servers and tools are enabled, denied, or require approval. A per-chat switch controls write operations, and settings now expose effective tool state. MCP servers can declare accepted MIME types for file inputs, and visibility can be configured separately for the chat dropdown and settings sidebar. A chat parked awaiting an approval decision shows a durable "Action required" indicator across navigation, reload, and devices, and MCP, Desktop Sidecar, and (in the Outlook add-in) Outlook-action settings are consolidated into one "MCP & Apps" pane. Approval display metadata is shared across the web UI and Teams bot. Per-tool Ask/Never decisions are available for both MCP and client tools. Tool call limits per message are configurable, and a continuation workflow handles limit encounters, including an MCP tool with a deferred/pollable result instructing the model to wait via a synthetic `wait` tool. MCP server configuration can be reloaded at runtime, and non-image file outputs from MCP servers are supported. OAuth2-authenticated MCP servers can set literal `authorization_params` for provider-specific query parameters, tool-behavior hints (read-only, destructive, idempotent, open-world) can be set or overridden globally, per server, or per tool, and a tool call's JSON argument/result preview now preserves newlines and wraps long values. Streamable HTTP MCP servers can use the newer stateless protocol spec for lower per-request overhead, with automatic detection and fallback to legacy initialization for older servers (`mcp_servers.<id>.protocol_mode`, default `auto`). [#888](https://github.com/EratoLab/erato/pull/888), [#889](https://github.com/EratoLab/erato/pull/889), [#915](https://github.com/EratoLab/erato/pull/915), [#918](https://github.com/EratoLab/erato/pull/918), [#919](https://github.com/EratoLab/erato/pull/919), [#1016](https://github.com/EratoLab/erato/pull/1016), [#1017](https://github.com/EratoLab/erato/pull/1017), [#1018](https://github.com/EratoLab/erato/pull/1018), [#1040](https://github.com/EratoLab/erato/pull/1040), [#1080](https://github.com/EratoLab/erato/pull/1080), [#1094](https://github.com/EratoLab/erato/pull/1094), [#1099](https://github.com/EratoLab/erato/pull/1099), [#1146](https://github.com/EratoLab/erato/pull/1146), [#1147](https://github.com/EratoLab/erato/pull/1147), [#1148](https://github.com/EratoLab/erato/pull/1148), [#1149](https://github.com/EratoLab/erato/pull/1149), [#1150](https://github.com/EratoLab/erato/pull/1150), [#1152](https://github.com/EratoLab/erato/pull/1152), [#1157](https://github.com/EratoLab/erato/pull/1157), [#1187](https://github.com/EratoLab/erato/pull/1187), [#1193](https://github.com/EratoLab/erato/pull/1193), [#1194](https://github.com/EratoLab/erato/pull/1194), [#1195](https://github.com/EratoLab/erato/pull/1195), [#1231](https://github.com/EratoLab/erato/pull/1231), [#1261](https://github.com/EratoLab/erato/pull/1261), [#1268](https://github.com/EratoLab/erato/pull/1268), [#1280](https://github.com/EratoLab/erato/pull/1280), [#1289](https://github.com/EratoLab/erato/pull/1289), [#1298](https://github.com/EratoLab/erato/pull/1298), [#1356](https://github.com/EratoLab/erato/pull/1356), [#1357](https://github.com/EratoLab/erato/pull/1357), [#1360](https://github.com/EratoLab/erato/pull/1360), [#1374](https://github.com/EratoLab/erato/pull/1374)

**More configurable assistant discovery and content.** Administrators can define experience policies, pin starting assistants for audiences, and let people override their own start screen. Chat also gains source/type filters, sorting, and an appearance text-size preference. Users can preview spreadsheets, presentations, PDFs, diagrams, and equations, with improvements to email and attachment handling. File upload supports arbitrary file types on configured deployments, and per-file token budgets let large files be sent as context-efficient previews with an optional tool to retrieve full contents, including a model-opt-in tool to retrieve images embedded in attached PDFs. Audio messages now include playback and transcript display. Microphone features in the Office add-in request device permission before capture. File count limits are configurable per chat and per assistant, and the default attachment limit was raised from 5 to 10 files per message with a single uniform 50MB size cap replacing per-type caps. Tool budget approval state is shown in the trace view. [#744](https://github.com/EratoLab/erato/pull/744), [#783](https://github.com/EratoLab/erato/pull/783), [#838](https://github.com/EratoLab/erato/pull/838), [#934](https://github.com/EratoLab/erato/pull/934), [#936](https://github.com/EratoLab/erato/pull/936), [#938](https://github.com/EratoLab/erato/pull/938), [#941](https://github.com/EratoLab/erato/pull/941), [#942](https://github.com/EratoLab/erato/pull/942), [#964](https://github.com/EratoLab/erato/pull/964), [#970](https://github.com/EratoLab/erato/pull/970), [#1044](https://github.com/EratoLab/erato/pull/1044), [#1071](https://github.com/EratoLab/erato/pull/1071), [#1072](https://github.com/EratoLab/erato/pull/1072), [#1073](https://github.com/EratoLab/erato/pull/1073), [#1077](https://github.com/EratoLab/erato/pull/1077), [#1081](https://github.com/EratoLab/erato/pull/1081), [#1086](https://github.com/EratoLab/erato/pull/1086), [#1087](https://github.com/EratoLab/erato/pull/1087), [#1089](https://github.com/EratoLab/erato/pull/1089), [#1095](https://github.com/EratoLab/erato/pull/1095), [#1113](https://github.com/EratoLab/erato/pull/1113), [#1116](https://github.com/EratoLab/erato/pull/1116), [#1255](https://github.com/EratoLab/erato/pull/1255), [#1260](https://github.com/EratoLab/erato/pull/1260), [#1276](https://github.com/EratoLab/erato/pull/1276), [#1287](https://github.com/EratoLab/erato/pull/1287), [#1290](https://github.com/EratoLab/erato/pull/1290), [#1291](https://github.com/EratoLab/erato/pull/1291), [#1304](https://github.com/EratoLab/erato/pull/1304), [#1309](https://github.com/EratoLab/erato/pull/1309), [#1314](https://github.com/EratoLab/erato/pull/1314)

- Facets can be marked hidden to apply as an always-on, non-selectable baseline system prompt, optionally scoped to a specific client platform. [#796](https://github.com/EratoLab/erato/pull/796)
- The message composer stays usable while a response is still streaming, and sending a message while one is already streaming now queues it to send automatically once the current response finishes, with an option to cancel or replace the queued draft first. [#837](https://github.com/EratoLab/erato/pull/837), [#840](https://github.com/EratoLab/erato/pull/840), [#841](https://github.com/EratoLab/erato/pull/841), [#842](https://github.com/EratoLab/erato/pull/842)
- Editing a previous message now happens directly in place in the message list instead of loading it into the bottom composer. [#850](https://github.com/EratoLab/erato/pull/850), [#853](https://github.com/EratoLab/erato/pull/853)
- Users can retract previously given thumbs up/down feedback on a message. [#865](https://github.com/EratoLab/erato/pull/865)
- Chats can optionally be pinned to keep them at the top of the sidebar. [#943](https://github.com/EratoLab/erato/pull/943)
- Users can set a default chat model in their preferences, and the transcript shows a marker when the model used for a conversation changes mid-stream, including in the Outlook add-in and Teams. [#1036](https://github.com/EratoLab/erato/pull/1036), [#1041](https://github.com/EratoLab/erato/pull/1041), [#1043](https://github.com/EratoLab/erato/pull/1043)
- Chat providers can optionally validate model availability against the provider's own listing endpoint before showing them to users. [#1039](https://github.com/EratoLab/erato/pull/1039)
- The sidebar can be resized by dragging its edge, with a refreshed app icon and visual polish. [#973](https://github.com/EratoLab/erato/pull/973)
- Staged, sent, and grouped (Outlook/Teams) file attachments now share one compact tile presentation across the composer and message views, with file sizes restored and in-place expansion for both attached and generated images. [#1046](https://github.com/EratoLab/erato/pull/1046), [#1047](https://github.com/EratoLab/erato/pull/1047), [#1049](https://github.com/EratoLab/erato/pull/1049), [#1050](https://github.com/EratoLab/erato/pull/1050), [#1051](https://github.com/EratoLab/erato/pull/1051), [#1052](https://github.com/EratoLab/erato/pull/1052), [#1053](https://github.com/EratoLab/erato/pull/1053), [#1057](https://github.com/EratoLab/erato/pull/1057), [#1058](https://github.com/EratoLab/erato/pull/1058)
- Long code blocks in chat messages now clamp to a readable height with a "Show all N lines" control. [#1056](https://github.com/EratoLab/erato/pull/1056), [#1061](https://github.com/EratoLab/erato/pull/1061)
- Deployments can deselect individual prompt-injection guardrails instead of all-or-nothing. [#789](https://github.com/EratoLab/erato/pull/789)
- A new `/api/licenses` endpoint exposes combined third-party open-source license notices for the backend, frontend, and Outlook add-in. [#963](https://github.com/EratoLab/erato/pull/963)
- Helm chart: optional Gateway API `HTTPRoute` support, a configurable oauth2-proxy replica count, automatically configured oauth2-proxy upstreams, and configmap-hash-triggered pod restarts on upgrade. [#900](https://github.com/EratoLab/erato/pull/900), [#1002](https://github.com/EratoLab/erato/pull/1002), [#1078](https://github.com/EratoLab/erato/pull/1078), [#1137](https://github.com/EratoLab/erato/pull/1137)
- Translations and other configuration can be authored externally (for example, via an admin panel) and are mirrored into the backend and served live, without a restart, when `runtime_configuration.enabled` is set. [#893](https://github.com/EratoLab/erato/pull/893), [#897](https://github.com/EratoLab/erato/pull/897), [#914](https://github.com/EratoLab/erato/pull/914), [#991](https://github.com/EratoLab/erato/pull/991)
- Users can manually compact a long chat's context into a summary when running low on context budget, with the original transcript still available behind an expandable marker. [#1328](https://github.com/EratoLab/erato/pull/1328)
- Deployments can configure branding assets (browser logo, assistant avatar, Office/Teams add-in icons, favicon) without rebuilding, with a branding overview page to preview the active configuration. [#1370](https://github.com/EratoLab/erato/pull/1370), [#1375](https://github.com/EratoLab/erato/pull/1375)
- Deployments can opt individual composer features (message editing, message regeneration, chat history filters) back out to keep a reduced interface across upgrades. [#1323](https://github.com/EratoLab/erato/pull/1323)
- A new `openai_audio_transcriptions` provider kind lets audio transcription, dictation, and conversational modes point at a dedicated OpenAI-compatible transcription API instead of a general chat-completion provider. [#1325](https://github.com/EratoLab/erato/pull/1325)
- Chat provider request-header templates can reference `{{chat.id}}` (the stable conversation UUID), letting deployments route repeated calls for the same chat to the same upstream session. [#1378](https://github.com/EratoLab/erato/pull/1378)
- Administrators can configure how much of an assistant's description shows in the Tools/add menu (hidden, truncated, or shown in full). [#1368](https://github.com/EratoLab/erato/pull/1368)
- Ctrl/Cmd-clicking or middle-clicking "New Chat" in the sidebar now opens it in a new browser tab. [#1382](https://github.com/EratoLab/erato/pull/1382)

#### Stability improvements

- Delegated work can run concurrently within configured limits; failures and abandoned tasks are surfaced, recoverable runs can be retried, and completed background results return to the conversation that started them. [#992](https://github.com/EratoLab/erato/pull/992), [#1006](https://github.com/EratoLab/erato/pull/1006), [#1008](https://github.com/EratoLab/erato/pull/1008), [#1009](https://github.com/EratoLab/erato/pull/1009), [#1014](https://github.com/EratoLab/erato/pull/1014), [#1181](https://github.com/EratoLab/erato/pull/1181), [#1188](https://github.com/EratoLab/erato/pull/1188), [#1190](https://github.com/EratoLab/erato/pull/1190), [#1192](https://github.com/EratoLab/erato/pull/1192), [#1196](https://github.com/EratoLab/erato/pull/1196), [#1201](https://github.com/EratoLab/erato/pull/1201), [#1315](https://github.com/EratoLab/erato/pull/1315)
- Durable client-operation parking (still behind `client_tools.durable_operations_enabled`) now extends to configured client tools surviving a dropped stream (starting with Outlook's `fetch_availability`), a durably-parked call resuming live over an actively connected device instead of always falling back to asynchronous delivery, and Word document reads resuming in their original pane after a dropped connection. [#1249](https://github.com/EratoLab/erato/pull/1249), [#1358](https://github.com/EratoLab/erato/pull/1358), [#1363](https://github.com/EratoLab/erato/pull/1363), [#1366](https://github.com/EratoLab/erato/pull/1366)
- New Prometheus gauges expose memory usage by internal component/owner, with a deeper per-allocation-site breakdown available via an opt-in Linux profiling build. [#1379](https://github.com/EratoLab/erato/pull/1379)
- Long running or disconnected turns recover more cleanly. Chats expose generation status, silent providers time out after configurable inactivity, the generation loop recovers from unoffered tools and client disconnects, and a failed MCP tool call or its output processing no longer aborts the whole response — the model now sees the failure and can continue. [#794](https://github.com/EratoLab/erato/pull/794), [#816](https://github.com/EratoLab/erato/pull/816), [#820](https://github.com/EratoLab/erato/pull/820), [#821](https://github.com/EratoLab/erato/pull/821), [#828](https://github.com/EratoLab/erato/pull/828), [#868](https://github.com/EratoLab/erato/pull/868), [#876](https://github.com/EratoLab/erato/pull/876), [#877](https://github.com/EratoLab/erato/pull/877), [#995](https://github.com/EratoLab/erato/pull/995), [#1085](https://github.com/EratoLab/erato/pull/1085), [#1179](https://github.com/EratoLab/erato/pull/1179), [#1236](https://github.com/EratoLab/erato/pull/1236)
- MCP calls no longer hold shared configuration locks while a server responds, and slow server probes are bounded. [#1099](https://github.com/EratoLab/erato/pull/1099), [#1177](https://github.com/EratoLab/erato/pull/1177), [#1193](https://github.com/EratoLab/erato/pull/1193)
- Outlook and Teams source handling better preserves message identity, shared mailbox context, attachment relationships, and file previews. [#928](https://github.com/EratoLab/erato/pull/928), [#939](https://github.com/EratoLab/erato/pull/939), [#940](https://github.com/EratoLab/erato/pull/940), [#948](https://github.com/EratoLab/erato/pull/948), [#953](https://github.com/EratoLab/erato/pull/953), [#957](https://github.com/EratoLab/erato/pull/957), [#1095](https://github.com/EratoLab/erato/pull/1095), [#1104](https://github.com/EratoLab/erato/pull/1104), [#1118](https://github.com/EratoLab/erato/pull/1118), [#1119](https://github.com/EratoLab/erato/pull/1119), [#1121](https://github.com/EratoLab/erato/pull/1121), [#1126](https://github.com/EratoLab/erato/pull/1126), [#1241](https://github.com/EratoLab/erato/pull/1241), [#1243](https://github.com/EratoLab/erato/pull/1243)
- Chat generation state is now shared across backend replicas via Postgres, so a request landing on a different replica than the one that started generation can still observe and interact with it; an optional backend load balancer is available in the Helm chart for multi-replica deployments. [#898](https://github.com/EratoLab/erato/pull/898), [#901](https://github.com/EratoLab/erato/pull/901), [#911](https://github.com/EratoLab/erato/pull/911)
- Authorization checks now invalidate only the specific data a change affects instead of periodically rebuilding the whole permission dataset, and policy evaluation runs with a bounded concurrency limit off the async runtime, improving throughput and resilience under load. The frontend's shared component registry is also cloned instead of recompiled on each access, and the initial page load downloads substantially less JavaScript since icons and heavy file-preview dependencies now load on demand. [#1076](https://github.com/EratoLab/erato/pull/1076), [#1124](https://github.com/EratoLab/erato/pull/1124), [#1128](https://github.com/EratoLab/erato/pull/1128), [#1132](https://github.com/EratoLab/erato/pull/1132)

#### Bug fixes

- Fixed chat history, streaming, and composer issues, including archived chat behavior, edits, navigation, and the sidebar while the first response is running. [#803](https://github.com/EratoLab/erato/pull/803), [#809](https://github.com/EratoLab/erato/pull/809), [#810](https://github.com/EratoLab/erato/pull/810), [#811](https://github.com/EratoLab/erato/pull/811), [#833](https://github.com/EratoLab/erato/pull/833), [#834](https://github.com/EratoLab/erato/pull/834), [#835](https://github.com/EratoLab/erato/pull/835), [#849](https://github.com/EratoLab/erato/pull/849), [#855](https://github.com/EratoLab/erato/pull/855), [#858](https://github.com/EratoLab/erato/pull/858), [#859](https://github.com/EratoLab/erato/pull/859), [#861](https://github.com/EratoLab/erato/pull/861), [#863](https://github.com/EratoLab/erato/pull/863), [#881](https://github.com/EratoLab/erato/pull/881), [#1086](https://github.com/EratoLab/erato/pull/1086), [#1087](https://github.com/EratoLab/erato/pull/1087), [#1098](https://github.com/EratoLab/erato/pull/1098), [#1125](https://github.com/EratoLab/erato/pull/1125), [#1130](https://github.com/EratoLab/erato/pull/1130), [#1131](https://github.com/EratoLab/erato/pull/1131), [#1134](https://github.com/EratoLab/erato/pull/1134), [#1135](https://github.com/EratoLab/erato/pull/1135), [#1136](https://github.com/EratoLab/erato/pull/1136), [#1262](https://github.com/EratoLab/erato/pull/1262)
- Improved add-in, authentication, provider, and file handling across Outlook and the desktop clients. [#787](https://github.com/EratoLab/erato/pull/787), [#793](https://github.com/EratoLab/erato/pull/793), [#800](https://github.com/EratoLab/erato/pull/800), [#806](https://github.com/EratoLab/erato/pull/806), [#814](https://github.com/EratoLab/erato/pull/814), [#815](https://github.com/EratoLab/erato/pull/815), [#823](https://github.com/EratoLab/erato/pull/823), [#832](https://github.com/EratoLab/erato/pull/832), [#890](https://github.com/EratoLab/erato/pull/890), [#899](https://github.com/EratoLab/erato/pull/899), [#905](https://github.com/EratoLab/erato/pull/905), [#927](https://github.com/EratoLab/erato/pull/927), [#945](https://github.com/EratoLab/erato/pull/945), [#968](https://github.com/EratoLab/erato/pull/968), [#1032](https://github.com/EratoLab/erato/pull/1032), [#1112](https://github.com/EratoLab/erato/pull/1112), [#1139](https://github.com/EratoLab/erato/pull/1139), [#1244](https://github.com/EratoLab/erato/pull/1244), [#1247](https://github.com/EratoLab/erato/pull/1247), [#1252](https://github.com/EratoLab/erato/pull/1252), [#1263](https://github.com/EratoLab/erato/pull/1263)
- Fixed Gemini provider tool call ID reuse, trace section duplication, client-operation cursor cleanup, Outlook selection rewrite placement, Teams bot package validation, Teams upload blocking, and Teams indexing status reporting. [#1272](https://github.com/EratoLab/erato/pull/1272), [#1273](https://github.com/EratoLab/erato/pull/1273), [#1274](https://github.com/EratoLab/erato/pull/1274), [#1277](https://github.com/EratoLab/erato/pull/1277), [#1279](https://github.com/EratoLab/erato/pull/1279), [#1284](https://github.com/EratoLab/erato/pull/1284), [#1285](https://github.com/EratoLab/erato/pull/1285), [#1286](https://github.com/EratoLab/erato/pull/1286), [#1288](https://github.com/EratoLab/erato/pull/1288), [#1310](https://github.com/EratoLab/erato/pull/1310), [#1312](https://github.com/EratoLab/erato/pull/1312), [#1313](https://github.com/EratoLab/erato/pull/1313)
- UI and theming consistency: dropdown, button, and tooltip geometry now reliably follows theme tokens; several custom-theme rendering defects are fixed (a misconfigured theme now logs a visible warning instead of silently loading a fallback, setting only a brand body font no longer leaves headings on the default font, and various Tailwind specificity/token-namespace gaps in themed surfaces are closed); dropdown/menu row highlights now align concentrically with their panel's corners; and a sent message's file attachments now render above the message text to match attachment order. [#824](https://github.com/EratoLab/erato/pull/824), [#836](https://github.com/EratoLab/erato/pull/836), [#843](https://github.com/EratoLab/erato/pull/843), [#844](https://github.com/EratoLab/erato/pull/844), [#845](https://github.com/EratoLab/erato/pull/845), [#847](https://github.com/EratoLab/erato/pull/847), [#972](https://github.com/EratoLab/erato/pull/972), [#974](https://github.com/EratoLab/erato/pull/974), [#975](https://github.com/EratoLab/erato/pull/975), [#1051](https://github.com/EratoLab/erato/pull/1051), [#1068](https://github.com/EratoLab/erato/pull/1068), [#1069](https://github.com/EratoLab/erato/pull/1069), [#1075](https://github.com/EratoLab/erato/pull/1075), [#1088](https://github.com/EratoLab/erato/pull/1088), [#1102](https://github.com/EratoLab/erato/pull/1102)
- Accessibility: segmented controls, the markdown/preview tab switcher, and info tooltips are now fully keyboard-navigable (arrow keys, Home, End), closing gaps that previously left some options unreachable without a mouse. [#1063](https://github.com/EratoLab/erato/pull/1063), [#1064](https://github.com/EratoLab/erato/pull/1064)
- Fixed a sent Teams transcript and its shared files not grouping together in the message view, a pasted image's filename reading as an internal hash instead of "Image.png", copying an HTML table or fenced code block garbling its structure, and the composer's file-upload button staying stuck disabled after a rejected upload. [#955](https://github.com/EratoLab/erato/pull/955), [#958](https://github.com/EratoLab/erato/pull/958), [#1062](https://github.com/EratoLab/erato/pull/1062)
- Multiple pasted screenshots in one chat now get distinct filenames instead of colliding, and UI text missing a translation in a non-default language now falls back to the deployment's default language instead of rendering blank. [#935](https://github.com/EratoLab/erato/pull/935), [#959](https://github.com/EratoLab/erato/pull/959)
- The microphone selected in Preferences → Audio no longer silently reverts to the system default. [#1117](https://github.com/EratoLab/erato/pull/1117)
- A tool call with large or slow-to-generate arguments (for example, drafting a long document) now appears in the trace immediately with a live, bounded preview of its arguments as they're generated, instead of leaving the user watching "Thinking…" until the whole call completes. [#1217](https://github.com/EratoLab/erato/pull/1217)
- Fixed feedback-to-trace correlation in Langfuse when OTEL tracing is enabled, and a stale "last N Teams messages" context window occasionally including an edited/reacted-to message instead of a genuinely recent one. [#791](https://github.com/EratoLab/erato/pull/791), [#971](https://github.com/EratoLab/erato/pull/971)
- A tool-call progress observer can no longer break the request it is observing, and a desktop-sidecar protocol schema change can no longer break against an Erato-release-pinned backend. [#912](https://github.com/EratoLab/erato/pull/912), [#1266](https://github.com/EratoLab/erato/pull/1266)
- Added a compatibility setting for Anthropic models proxied through gateways (such as Bifrost) that reject unsigned reasoning-summary replay, and fixed a translation-cache correctness issue affecting deployments that JIT-compile `.po` files across multiple backend replicas behind a shared cache. [#792](https://github.com/EratoLab/erato/pull/792), [#813](https://github.com/EratoLab/erato/pull/813)
- Prompt-injection guardrail errors now show the specific offending text and clearer guidance instead of a generic content-filter message, and the composer stays disabled until the flagged message is edited. [#1037](https://github.com/EratoLab/erato/pull/1037), [#1038](https://github.com/EratoLab/erato/pull/1038)
- The Outlook add-in no longer incorrectly blocks microphone access on hosts (notably Classic Outlook) where Office's own device-permission capability check under-reports support; it now relies on the browser's own microphone consent prompt instead. [#1367](https://github.com/EratoLab/erato/pull/1367)

#### Deprecations and upgrade notes

Several configuration keys are renamed, deprecated, or removed this release; see [`upgrade_guides/0_6_2_to_0_7_0.md`](upgrade_guides/0_6_2_to_0_7_0.md) for a before/after example of each. Deploy the matching frontend with the backend for delegated-run status and approval wire changes. New optional features, including planned delegation and durable client operations, remain disabled unless configured. [#829](https://github.com/EratoLab/erato/pull/829), [#978](https://github.com/EratoLab/erato/pull/978), [#1107](https://github.com/EratoLab/erato/pull/1107), [#1110](https://github.com/EratoLab/erato/pull/1110), [#1158](https://github.com/EratoLab/erato/pull/1158), [#1162](https://github.com/EratoLab/erato/pull/1162), [#1230](https://github.com/EratoLab/erato/pull/1230), [#1237](https://github.com/EratoLab/erato/pull/1237), [#1249](https://github.com/EratoLab/erato/pull/1249), [#1250](https://github.com/EratoLab/erato/pull/1250)
- `[assistants.delegation]` is deprecated in favor of `[delegation]` and `[delegation.assistants]`; the old table is migrated automatically with a startup warning and remains supported through 0.8.0. Configuring both the old and new tables with non-default values at the same time is rejected at startup. [#1107](https://github.com/EratoLab/erato/pull/1107)
- The `erato` MCP server id, the `erato` client-tool namespace, and the four reserved built-in tool names (`propose_client_action`, `delegate_to_assistant`, `delegate_task`, `collect_tasks`) can no longer be assigned to custom MCP servers or client tools — enforced immediately at startup, with no grace period, for any deployment that happens to already use one of them. [#1107](https://github.com/EratoLab/erato/pull/1107)
- **Breaking change**: `chat_providers.providers.<provider-id>.model_settings.generate_images` has been removed outright, with no replacement and no startup warning — a deployment that still sets it will have the setting silently ignored. [#829](https://github.com/EratoLab/erato/pull/829)
- `experimental_facets`, `integrations.experimental_sharepoint`, and `integrations.experimental_entra_id` are stabilized and renamed to `facets`, `integrations.sharepoint`, and `integrations.entra_id` respectively. The old names keep working via a compatibility alias, but — unlike the `[assistants.delegation]` deprecation above — there is no startup warning and no planned removal version yet; migrate proactively. [#1158](https://github.com/EratoLab/erato/pull/1158)
- **Word add-in default behavior change**: Word for Windows and Mac now write document edits in place by default instead of via a whole-document import (`integrations.ms_office.addin.default_settings.word_apply.pc.in_place` / `.mac.in_place` default `false` → `true`; set explicitly to restore the old behavior), and Word for the web's whole-document-import fallback is now off by default instead of offered with a confirmation prompt (`...word_apply.web.whole_document_import` default `"confirm"` → `"off"`; set explicitly to `"confirm"` to restore the prompt), since the web client can't verify such a rewrite is faithful. [#1377](https://github.com/EratoLab/erato/pull/1377), [#1380](https://github.com/EratoLab/erato/pull/1380)

#### Documentation

- Added deployment and user guidance for Teams (including the guided PowerShell SSO setup), desktop Sidecar, and related configuration. [#860](https://github.com/EratoLab/erato/pull/860), [#872](https://github.com/EratoLab/erato/pull/872), [#1254](https://github.com/EratoLab/erato/pull/1254), [#1283](https://github.com/EratoLab/erato/pull/1283)

#### Security

- **Teams bot messaging endpoint hardening** for deployments that expose it to the internet. The Bot Connector token is verified before the request body is read, `nbf` is now enforced, the body is limited to 256 KB, and activities must come from the `msteams` channel (Web Chat and Direct Line clients write activity fields themselves). Signing-key refreshes are single-flight, at most once a minute, and keep the cached keys when Microsoft is unreachable, so forged tokens no longer trigger requests to Microsoft. Attachment downloads only reach Teams and SharePoint hosts over HTTPS, including every redirect, and the bot token is only attached for an exact `smba.trafficmanager.net` host. [#1303](https://github.com/EratoLab/erato/pull/1303)
- MCP server URLs are sanitized before logging to prevent credential leakage. [#1227](https://github.com/EratoLab/erato/pull/1227)
- Entra ID group membership exceeding the access token's overage threshold is now resolved via Microsoft Graph for permission evaluation, instead of being silently treated as having no groups at all. [#1359](https://github.com/EratoLab/erato/pull/1359)
- Shared chat links now only ever show the conversation's current active thread and never expose the owner's own private message feedback — previously a recipient could see discarded edit/regeneration branches, and thumbs up/down comments, that the owner never intended to share. [#866](https://github.com/EratoLab/erato/pull/866), [#879](https://github.com/EratoLab/erato/pull/879)
- Added the frontend shared API/client and component-kit distribution surfaces for consumers. [#822](https://github.com/EratoLab/erato/pull/822), [#826](https://github.com/EratoLab/erato/pull/826), [#999](https://github.com/EratoLab/erato/pull/999), [#1079](https://github.com/EratoLab/erato/pull/1079), [#1138](https://github.com/EratoLab/erato/pull/1138)

#### Dependency changes

- Updated the file extraction library, Rust crates (including rust-genai fork with Gemini tool call ID fix), MSAL, and other application dependencies. [#781](https://github.com/EratoLab/erato/pull/781), [#787](https://github.com/EratoLab/erato/pull/787), [#788](https://github.com/EratoLab/erato/pull/788), [#830](https://github.com/EratoLab/erato/pull/830), [#885](https://github.com/EratoLab/erato/pull/885), [#891](https://github.com/EratoLab/erato/pull/891), [#1097](https://github.com/EratoLab/erato/pull/1097), [#1106](https://github.com/EratoLab/erato/pull/1106), [#1292](https://github.com/EratoLab/erato/pull/1292), [#1331](https://github.com/EratoLab/erato/pull/1331)
- Bumped oauth2-proxy to v7.15.2-erato.4. [#965](https://github.com/EratoLab/erato/pull/965)
- Updated Vite to 8.3.4. [#1376](https://github.com/EratoLab/erato/pull/1376)
- Reduced release binary link time. [#1302](https://github.com/EratoLab/erato/pull/1302)

#### Chores & Developer experience

- Split the sqitch migration system into its own Docker image and switched the backend's base image to chainguard/glibc-dynamic, reducing image size and attack surface. [#780](https://github.com/EratoLab/erato/pull/780), [#782](https://github.com/EratoLab/erato/pull/782)
- Cleaned up license metadata for `cargo-deny`. [#797](https://github.com/EratoLab/erato/pull/797), [#895](https://github.com/EratoLab/erato/pull/895)
- Hardened and parallelized end-to-end CI: sharding, a worker-count knob, more backend memory, a deactivated flaky test, and observable waits in place of fixed sleeps (enforced via eslint). [#817](https://github.com/EratoLab/erato/pull/817), [#846](https://github.com/EratoLab/erato/pull/846), [#870](https://github.com/EratoLab/erato/pull/870), [#873](https://github.com/EratoLab/erato/pull/873), [#875](https://github.com/EratoLab/erato/pull/875)
- Reduced CI build/cache overhead: branch-aware cache tags, faster frontend build-layer caching, SBOM/license-artifact generation moved earlier in the build, a split lint job, and the profiling image's publishing cadence changed from automatic to manual. [#874](https://github.com/EratoLab/erato/pull/874), [#996](https://github.com/EratoLab/erato/pull/996), [#997](https://github.com/EratoLab/erato/pull/997), [#1003](https://github.com/EratoLab/erato/pull/1003), [#1010](https://github.com/EratoLab/erato/pull/1010), [#1060](https://github.com/EratoLab/erato/pull/1060)
- Re-enabled Kubescape CI via an internal fork, and added a chaos-testing server for resilience testing. [#946](https://github.com/EratoLab/erato/pull/946), [#1084](https://github.com/EratoLab/erato/pull/1084)
- Extracted backend configuration into its own `erato_config` crate, gave translation IDs stable identifiers, and laid groundwork for configuration hot-reload and the database-mirrored runtime-configuration mechanism. [#812](https://github.com/EratoLab/erato/pull/812), [#894](https://github.com/EratoLab/erato/pull/894), [#913](https://github.com/EratoLab/erato/pull/913), [#988](https://github.com/EratoLab/erato/pull/988), [#989](https://github.com/EratoLab/erato/pull/989)
- Extracted a host-neutral Outlook add-in core as groundwork for future non-Outlook hosts. [#922](https://github.com/EratoLab/erato/pull/922)
- Local developer tooling: routed the local admin panel through auth proxies, refreshed the apt index before installing sqitch in backend lint, and fixed the sidebar test's logo path. [#1042](https://github.com/EratoLab/erato/pull/1042), [#1141](https://github.com/EratoLab/erato/pull/1141), [#1269](https://github.com/EratoLab/erato/pull/1269)
- Migrated CI workflows to Blacksmith runners. [#1372](https://github.com/EratoLab/erato/pull/1372)

#### Full list of changes


- Add XLSX file preview [#744](https://github.com/EratoLab/erato/pull/744)
- Split out sqitch migration system into separate Docker image [#780](https://github.com/EratoLab/erato/pull/780)
- Switch from native-tls to rustls [#781](https://github.com/EratoLab/erato/pull/781)
- Switch base image from trixie to chainguard/glibc-dynamic:dev [#782](https://github.com/EratoLab/erato/pull/782)
- Mobile model selector placement and alignment [#783](https://github.com/EratoLab/erato/pull/783)
- ERMAIN-411: Mac 'pin the add-in' hint for the unpinned/frozen task pane [#784](https://github.com/EratoLab/erato/pull/784)
- Add assistant hub reviews [#785](https://github.com/EratoLab/erato/pull/785)
- Client-executed tool round-trip for action facets (client_tools) [#786](https://github.com/EratoLab/erato/pull/786)
- Fix lint error due to new msal versions [#787](https://github.com/EratoLab/erato/pull/787)
- Updated various backend dependencies [#788](https://github.com/EratoLab/erato/pull/788)
- Add option to deselect individual guardrails [#789](https://github.com/EratoLab/erato/pull/789)
- Publishing assistant in assistant store also marks as current [#790](https://github.com/EratoLab/erato/pull/790)
- Fix feedback <-> trace correlation in Langfuse OTEL [#791](https://github.com/EratoLab/erato/pull/791)
- Add per-process cache key for theme translations [#792](https://github.com/EratoLab/erato/pull/792)
- Fix transient "Error loading file" during generation [#793](https://github.com/EratoLab/erato/pull/793)
- Fix "SSE connection error" on navigation during streaming [#794](https://github.com/EratoLab/erato/pull/794)
- Honor global tool_call_allowlist for client tools (globally-active) [#795](https://github.com/EratoLab/erato/pull/795)
- Hidden facets: platform-scoped, always-on system-prompt injection [#796](https://github.com/EratoLab/erato/pull/796)
- Clean up license information for cargo-deny [#797](https://github.com/EratoLab/erato/pull/797)
- Client-side Outlook calendar/free-busy data sourcing (EXO Graph + SE EWS) [#798](https://github.com/EratoLab/erato/pull/798)
- Client-tool round-trip — frontend (executor registry + result handler) [#799](https://github.com/EratoLab/erato/pull/799)
- fix: write text/html to clipboard when copying HTML email drafts (ERMAIN-417) [#800](https://github.com/EratoLab/erato/pull/800)
- Outlook appointment scheduling seam: fetch_availability client tool + outlook_schedule facet [#801](https://github.com/EratoLab/erato/pull/801)
- Client tools: portable-name hygiene + offering-loop hardening [#802](https://github.com/EratoLab/erato/pull/802)
- fix(edit): mirror regenerate action-facet fallback in edit_message_sse [#803](https://github.com/EratoLab/erato/pull/803)
- ERMAIN-387: create-appointment confirm path (outlook.create_appointment + erato-appointment fence) [#804](https://github.com/EratoLab/erato/pull/804)
- Fix shared chat not using profile picture of chat creator [#806](https://github.com/EratoLab/erato/pull/806)
- Add apple-touch-icon [#807](https://github.com/EratoLab/erato/pull/807)
- Added compact variant of page headers [#808](https://github.com/EratoLab/erato/pull/808)
- Remember collapsed state of recent chats in localStorage [#809](https://github.com/EratoLab/erato/pull/809)
- Show less details about assistants by default on new chat page [#810](https://github.com/EratoLab/erato/pull/810)
- Adjust assistant create/edit pages to also use compact header [#811](https://github.com/EratoLab/erato/pull/811)
- Ensure stable translation ids for assistant/assistant-hub pages [#812](https://github.com/EratoLab/erato/pull/812)
- Add compat flag to make Anthropic + Bifrost + reasoning replay work [#813](https://github.com/EratoLab/erato/pull/813)
- Adjust compat_no_replay_summary behaviour [#814](https://github.com/EratoLab/erato/pull/814)
- Make copy error button available for frontend errors [#815](https://github.com/EratoLab/erato/pull/815)
- Persist traces more often to Langfuse during generation including errors [#816](https://github.com/EratoLab/erato/pull/816)
- Deactivate flaky autoscroll test [#817](https://github.com/EratoLab/erato/pull/817)
- Multi-attendee availability & deterministic slot ranking (ERMAIN-434/388) [#818](https://github.com/EratoLab/erato/pull/818)
- Slot→appointment loop: copy-exact ISO slots + resilient scheduling stickiness [#819](https://github.com/EratoLab/erato/pull/819)
- Improve handling and persistence of errors during generation task [#820](https://github.com/EratoLab/erato/pull/820)
- Upgrade to rust-genai fork to handle missing response.status [#821](https://github.com/EratoLab/erato/pull/821)
- Export message-rendering surface for component kits + stable i18n ids [#822](https://github.com/EratoLab/erato/pull/822)
- Force interactive login on sign-in button [#823](https://github.com/EratoLab/erato/pull/823)
- Add hash suffix to react runtime module [#824](https://github.com/EratoLab/erato/pull/824)
- Pass host MessageContent to ChatMessageRenderer overrides [#825](https://github.com/EratoLab/erato/pull/825)
- Versioned ERATO_KIT_RUNTIME host surface for component kits [#826](https://github.com/EratoLab/erato/pull/826)
- Share host modules with component kits via import maps [#827](https://github.com/EratoLab/erato/pull/827)
- Recover the turn when the model calls an unoffered tool (no more empty assistant message) [#828](https://github.com/EratoLab/erato/pull/828)
- Remove outdated image-generation chat mode [#829](https://github.com/EratoLab/erato/pull/829)
- Upgrade from kreuzberg to xberg [#830](https://github.com/EratoLab/erato/pull/830)
- Composer UX consistency: token-driven styling, attachment tree restructure, first-message consent fix [#831](https://github.com/EratoLab/erato/pull/831)
- Adjust local-auth dex to consistently use 127.0.0.1 [#832](https://github.com/EratoLab/erato/pull/832)
- Fix chat-history dropdown overflow and double scrollbar (ERMAIN-464) [#833](https://github.com/EratoLab/erato/pull/833)
- Dropdown: pointerdown outside-close for touch tap-outside dismiss (ERMAIN-465) [#834](https://github.com/EratoLab/erato/pull/834)
- Make sidebar Assistants section collapsible [#835](https://github.com/EratoLab/erato/pull/835)
- Dropdown menus: soft active highlight + arrow-key roving navigation [#836](https://github.com/EratoLab/erato/pull/836)
- Chat input stays usable while a response is generating (ERMAIN-466) [#837](https://github.com/EratoLab/erato/pull/837)
- Add PPTX file preview [#838](https://github.com/EratoLab/erato/pull/838)
- Storybook stories for confirm/consent components [#839](https://github.com/EratoLab/erato/pull/839)
- Keep chat composer usable while a response streams (ERMAIN-466) [#840](https://github.com/EratoLab/erato/pull/840)
- E2E: streaming composer + message queue (ERMAIN-466/470) [#841](https://github.com/EratoLab/erato/pull/841)
- Fix queued-message chip theming and narrow-pane layout (ERMAIN-470) [#842](https://github.com/EratoLab/erato/pull/842)
- Separate button geometry from colour variant (theming contract) [#843](https://github.com/EratoLab/erato/pull/843)
- Reuse the shared Button for the add-menu trigger [#844](https://github.com/EratoLab/erato/pull/844)
- Put the file-upload button on the shared Button and tokenise its styles [#845](https://github.com/EratoLab/erato/pull/845)
- E2E: harden the queue/streaming spec + cover the mid-stream error path [#846](https://github.com/EratoLab/erato/pull/846)
- Take dropdown trigger geometry from the control token [#847](https://github.com/EratoLab/erato/pull/847)
- Take button radii from theme tokens (frontend + add-in) [#848](https://github.com/EratoLab/erato/pull/848)
- Drop the whole superseded tail when editing or regenerating a non-last message (ERMAIN-469) [#849](https://github.com/EratoLab/erato/pull/849)
- Cover the message-edit path before the in-place editor lands [#850](https://github.com/EratoLab/erato/pull/850)
- Move popover and sidebar-row surfaces out of inline styles [#851](https://github.com/EratoLab/erato/pull/851)
- Move the remaining documented hooks' surfaces out of inline styles [#852](https://github.com/EratoLab/erato/pull/852)
- Edit user messages in place instead of in the composer (ERMAIN-471) [#853](https://github.com/EratoLab/erato/pull/853)
- Pin a type scale per button size [#854](https://github.com/EratoLab/erato/pull/854)
- Drop redundant recent-chats refetches on rename [#855](https://github.com/EratoLab/erato/pull/855)
- Make sm the default button size [#856](https://github.com/EratoLab/erato/pull/856)
- Define protocol for desktop-sidecar [#857](https://github.com/EratoLab/erato/pull/857)
- Show the user message when returning to a streaming chat [#858](https://github.com/EratoLab/erato/pull/858)
- Fix sidebar dropping an unrelated chat when archiving [#859](https://github.com/EratoLab/erato/pull/859)
- Add desktop-sidecar distribution contract [#860](https://github.com/EratoLab/erato/pull/860)
- Show a new chat in the sidebar while its first turn runs [#861](https://github.com/EratoLab/erato/pull/861)
- Map invalid and archived chat ids to 404/409 instead of 500 [#863](https://github.com/EratoLab/erato/pull/863)
- Add sidecar restart command to sidecar protocol spec [#864](https://github.com/EratoLab/erato/pull/864)
- Allow users to retract message feedback [#865](https://github.com/EratoLab/erato/pull/865)
- Serve shared chats via a dedicated active-thread-only messages route [#866](https://github.com/EratoLab/erato/pull/866)
- Extend MCP file mechanism with metadata marker for filenames [#867](https://github.com/EratoLab/erato/pull/867)
- Show per-chat generation status in the history sidebar [#868](https://github.com/EratoLab/erato/pull/868)
- Extend sidecar protocol with mailbox listing and email listing [#869](https://github.com/EratoLab/erato/pull/869)
- Parallelize e2e CI: shard many-models, worker knob, raise e2e backend memory [#870](https://github.com/EratoLab/erato/pull/870)
- Add configuration method for desktop sidecar [#871](https://github.com/EratoLab/erato/pull/871)
- Add desktop-sidecar distribution page [#872](https://github.com/EratoLab/erato/pull/872)
- Run basic e2e with 2 workers; record traces only on first retry [#873](https://github.com/EratoLab/erato/pull/873)
- Move profiling image build into manual triggered job [#874](https://github.com/EratoLab/erato/pull/874)
- Replace e2e settle sleeps with observable waits; enforce via eslint [#875](https://github.com/EratoLab/erato/pull/875)
- Layer sendFirstMessage failure diagnosis; widen mcp-auth first-response margin [#876](https://github.com/EratoLab/erato/pull/876)
- Run every e2e test in CI by default; port token-warning coverage [#877](https://github.com/EratoLab/erato/pull/877)
- Withhold owner feedback from share-link viewers [#879](https://github.com/EratoLab/erato/pull/879)
- Emit chat_created before the policy rebuild (ERMAIN-494) [#881](https://github.com/EratoLab/erato/pull/881)
- Restructure assistant hub and assistants pages to share structure [#884](https://github.com/EratoLab/erato/pull/884)
- Update k3d to v5.9.0 [#885](https://github.com/EratoLab/erato/pull/885)
- Integrate assistants hub and existing assistants pages [#886](https://github.com/EratoLab/erato/pull/886)
- Add outlook.get_conversation.v1 (ERMAIN-501) [#887](https://github.com/EratoLab/erato/pull/887)
- Add config option - generation.max_tool_calls_per_message [#888](https://github.com/EratoLab/erato/pull/888)
- Add MCP server allow/exclude tool filtering [#889](https://github.com/EratoLab/erato/pull/889)
- Fix outlook addin import map injection [#890](https://github.com/EratoLab/erato/pull/890)
- Add optional file scanning with magika [#891](https://github.com/EratoLab/erato/pull/891)
- Add-in: sidecar-backed thread fetcher (ERMAIN-503) [#892](https://github.com/EratoLab/erato/pull/892)
- Add runtime_configuration table and startup mirroring [#893](https://github.com/EratoLab/erato/pull/893)
- Extract config modules into erato_config crate [#894](https://github.com/EratoLab/erato/pull/894)
- Fix cargo-deny for erato_config first-party crate [#895](https://github.com/EratoLab/erato/pull/895)
- Fix on-prem detection for hybrid mailboxes; record Windows sidecar qualification [#896](https://github.com/EratoLab/erato/pull/896)
- Extend config mirroring to .po translation files [#897](https://github.com/EratoLab/erato/pull/897)
- Enable cross-replica sharing of generation state [#898](https://github.com/EratoLab/erato/pull/898)
- Authorization retry with throttling for cross-replica staleness [#899](https://github.com/EratoLab/erato/pull/899)
- Add support for Gateway API in Helm chart [#900](https://github.com/EratoLab/erato/pull/900)
- Add optional backend service load balancer to Helm chart [#901](https://github.com/EratoLab/erato/pull/901)
- Add description for reviewer and version comment in assistant hub [#902](https://github.com/EratoLab/erato/pull/902)
- Add special share grant to share with whole organization [#903](https://github.com/EratoLab/erato/pull/903)
- Collapse more than two assistant versions into "Show more" [#904](https://github.com/EratoLab/erato/pull/904)
- Generate serve.json maps; Enforce via E2E tests [#905](https://github.com/EratoLab/erato/pull/905)
- Unpublish de-reviewed assistants in assistants hub [#906](https://github.com/EratoLab/erato/pull/906)
- On "my submission" assistant hub page, order by most recent [#907](https://github.com/EratoLab/erato/pull/907)
- Order review queue by status, then oldest first [#908](https://github.com/EratoLab/erato/pull/908)
- Add alternative 5 star rating system for assistant hub [#909](https://github.com/EratoLab/erato/pull/909)
- Add sidecar.progress.v1: poll-based incremental progress delivery (ERMAIN-534) [#910](https://github.com/EratoLab/erato/pull/910)
- Adjust intermediate load balancer network policy [#911](https://github.com/EratoLab/erato/pull/911)
- Never let a progress observer break the observed request [#912](https://github.com/EratoLab/erato/pull/912)
- Add configuration change listener [#913](https://github.com/EratoLab/erato/pull/913)
- Extend mirroring of .po files to more directories [#914](https://github.com/EratoLab/erato/pull/914)
- Add tool call approval interaction [#915](https://github.com/EratoLab/erato/pull/915)
- Add optional settings tab for desktop sidecar [#916](https://github.com/EratoLab/erato/pull/916)
- Implement distribution customization for desktop-sidecar [#917](https://github.com/EratoLab/erato/pull/917)
- MCP tool approval UX follow-ups [#918](https://github.com/EratoLab/erato/pull/918)
- Merge settings into an entity-first MCP & Apps pane [#919](https://github.com/EratoLab/erato/pull/919)
- MCP approval follow-up fixes [#921](https://github.com/EratoLab/erato/pull/921)
- Extract host-neutral add-in core, isolate Outlook composition [#922](https://github.com/EratoLab/erato/pull/922)
- Default appointment card and sidecar client identity [#923](https://github.com/EratoLab/erato/pull/923)
- Treat cloud.microsoft endpoints as Exchange Online [#926](https://github.com/EratoLab/erato/pull/926)
- fix(office-addin): fix background color inconsistency in add-in chat view [#927](https://github.com/EratoLab/erato/pull/927)
- fix(eml-preview): recover PDF MIME type from extension when email declares octet-stream (ERMAIN-550) [#928](https://github.com/EratoLab/erato/pull/928)
- Expose Erato in Outlook organizer appointment compose [#929](https://github.com/EratoLab/erato/pull/929)
- feat(office-addin): generate a local unified app package [#930](https://github.com/EratoLab/erato/pull/930)
- feat(office-addin): add the Teams personal app route [#931](https://github.com/EratoLab/erato/pull/931)
- fix(office-addin): correct the app icons and give the ribbon its own assets [#932](https://github.com/EratoLab/erato/pull/932)
- feat: enforce configured file-size limits across all local upload paths [#934](https://github.com/EratoLab/erato/pull/934)
- Add numbering of pasted screenshots [#935](https://github.com/EratoLab/erato/pull/935)
- Add support for rendering Mermaid diagrams [#936](https://github.com/EratoLab/erato/pull/936)
- Add edit sharing for assistants [#937](https://github.com/EratoLab/erato/pull/937)
- Add support for rendering math equations in Markdown [#938](https://github.com/EratoLab/erato/pull/938)
- feat(office-addin): add Teams chats as a context source in the chat composer [#939](https://github.com/EratoLab/erato/pull/939)
- feat(office-addin): attach files and images shared in Teams conversations [#940](https://github.com/EratoLab/erato/pull/940)
- feat(frontend): client-side PDF preview (ERMAIN-566) [#941](https://github.com/EratoLab/erato/pull/941)
- feat(frontend): restore PDF text selection and copy (ERMAIN-570) [#942](https://github.com/EratoLab/erato/pull/942)
- Add optional pinned chats [#943](https://github.com/EratoLab/erato/pull/943)
- Fix missing fallback for empty translation strings in JIT-compiled mode [#945](https://github.com/EratoLab/erato/pull/945)
- Reactivate Kubescape CI by switching to our fork [#946](https://github.com/EratoLab/erato/pull/946)
- Add pin/unpin icon; Add enforcement of pin limit [#947](https://github.com/EratoLab/erato/pull/947)
- fix(office-addin): upload the Teams transcript as text/plain [#948](https://github.com/EratoLab/erato/pull/948)
- Carry Graph's message subject into the Teams transcript [#949](https://github.com/EratoLab/erato/pull/949)
- Name the viewer in Teams chat transcripts [#950](https://github.com/EratoLab/erato/pull/950)
- Add a chat-input seam for grouped attachment previews [#951](https://github.com/EratoLab/erato/pull/951)
- Preview attached Teams chats as a conversation [#953](https://github.com/EratoLab/erato/pull/953)
- fix: keep table cells and fenced code intact in html-to-text [#955](https://github.com/EratoLab/erato/pull/955)
- Cite Teams transcript messages by ordinal [#956](https://github.com/EratoLab/erato/pull/956)
- Index the Teams transcript's identifiers and strip them before the model [#957](https://github.com/EratoLab/erato/pull/957)
- Render the Teams composer preview from the transcript's index block [#958](https://github.com/EratoLab/erato/pull/958)
- Fix JIT translation to correctly integrate fallback [#959](https://github.com/EratoLab/erato/pull/959)
- Show target audience on assistant hub review page [#960](https://github.com/EratoLab/erato/pull/960)
- Force "whole organization" option to be at top of share grants [#961](https://github.com/EratoLab/erato/pull/961)
- Add Markdown preview to assistant hub description edit field [#962](https://github.com/EratoLab/erato/pull/962)
- Add licenses notice generation to build process [#963](https://github.com/EratoLab/erato/pull/963)
- Add config settings for max_files in normal chat and assistants [#964](https://github.com/EratoLab/erato/pull/964)
- Bump oauth2-proxy to v7.15.2-erato.4 [#965](https://github.com/EratoLab/erato/pull/965)
- Show an attached Teams transcript as a conversation before sending [#966](https://github.com/EratoLab/erato/pull/966)
- Open a stored Teams transcript as its conversation [#967](https://github.com/EratoLab/erato/pull/967)
- fix(dev): gate linked add-in reloads on library build completion (ERMAIN-565) [#968](https://github.com/EratoLab/erato/pull/968)
- Teach and resolve Teams transcript message citations [#969](https://github.com/EratoLab/erato/pull/969)
- Add sort by for chats [#970](https://github.com/EratoLab/erato/pull/970)
- Pin Teams message windows to creation time, pace chat reads, gate add-menu rows on the file limit [#971](https://github.com/EratoLab/erato/pull/971)
- Align chat add menu with the dropdown theme-token channel [#972](https://github.com/EratoLab/erato/pull/972)
- Sidebar geometry: alignment contract, slim centering, resizable width (ERMAIN-608) [#973](https://github.com/EratoLab/erato/pull/973)
- Sidebar & search UI polish: default icons, collapse animation, aligned search input (ERMAIN-612) [#974](https://github.com/EratoLab/erato/pull/974)
- Focus rings: keyboard-only, inset on sidebar rows, aligned trailing controls [#975](https://github.com/EratoLab/erato/pull/975)
- On-device search part 1: sidecar search protocol, nested trace rendering, client-tool abort plumbing (ERMAIN-616) [#976](https://github.com/EratoLab/erato/pull/976)
- Delegation config & server-side gating (ERMAIN-619) [#978](https://github.com/EratoLab/erato/pull/978)
- Chat provenance envelope, seed_chat_lineage, ContextRebase (ERMAIN-620) [#979](https://github.com/EratoLab/erato/pull/979)
- Mention validation & persistence on submit/edit/regenerate (ERMAIN-621) [#980](https://github.com/EratoLab/erato/pull/980)
- delegate_to_assistant: tool offer, dispatch branch, awaited child run (ERMAIN-622) [#981](https://github.com/EratoLab/erato/pull/981)
- Listing surface: hide delegated runs by default, provenance on RecentChat (ERMAIN-623) [#982](https://github.com/EratoLab/erato/pull/982)
- Composer assistant mentions: @-picker, add-menu and Tools sections (ERMAIN-618) [#984](https://github.com/EratoLab/erato/pull/984)
- Delegation trace: nested child steps in the tool call, open-run link (ERMAIN-624) [#985](https://github.com/EratoLab/erato/pull/985)
- Assistant space: delegated runs segment, origin hint, attention passthrough (ERMAIN-625) [#986](https://github.com/EratoLab/erato/pull/986)
- Highlight tracked assistant mentions behind the composer text (ERMAIN-629) [#987](https://github.com/EratoLab/erato/pull/987)
- Refactor to establish clear distribution structure [#988](https://github.com/EratoLab/erato/pull/988)
- Skip check for sibling .json files before mirroring .po files [#989](https://github.com/EratoLab/erato/pull/989)
- Add pin dropdown actions to more places [#990](https://github.com/EratoLab/erato/pull/990)
- Add ability to consome translation authored via admin-panel [#991](https://github.com/EratoLab/erato/pull/991)
- Delegated chat lifecycle: archive cascade, age reaping, orphan cleanup, in-flight guard (ERMAIN-627) [#992](https://github.com/EratoLab/erato/pull/992)
- Contain third-party assistant metadata in the delegation tool offer (ERMAIN-626) [#993](https://github.com/EratoLab/erato/pull/993)
- Pin continuestream tool scope, share the generation task lifecycle (ERMAIN-628) [#994](https://github.com/EratoLab/erato/pull/994)
- Make MCP call and output processing errors recoverable [#995](https://github.com/EratoLab/erato/pull/995)
- Split up lint GH Actions job [#996](https://github.com/EratoLab/erato/pull/996)
- Reduce build cache thrash by using branch-aware cache tags [#997](https://github.com/EratoLab/erato/pull/997)
- Compose the delegation preamble instead of storing it in the child's message (ERMAIN-630) [#998](https://github.com/EratoLab/erato/pull/998)
- Prepare frontend library for Git consumers [#999](https://github.com/EratoLab/erato/pull/999)
- Delegated chats open on a run header, not a machine-written message (ERMAIN-631) [#1000](https://github.com/EratoLab/erato/pull/1000)
- Make replicaCount for oauth2Proxy configureable in Helm chart [#1002](https://github.com/EratoLab/erato/pull/1002)
- Improve frontend build layer caching [#1003](https://github.com/EratoLab/erato/pull/1003)
- Carry a per-request delegation run mode through submit, edit and regenerate (ERMAIN-634) [#1004](https://github.com/EratoLab/erato/pull/1004)
- Detached delegation dispatch: background runs return at launch (ERMAIN-635) [#1005](https://github.com/EratoLab/erato/pull/1005)
- Bound delegated runs: in-task deadline, reaper backstop, background concurrency cap (ERMAIN-636) [#1006](https://github.com/EratoLab/erato/pull/1006)
- Recent chats: optional origin_chat_id filter (ERMAIN-637) [#1007](https://github.com/EratoLab/erato/pull/1007)
- Derive a delegated run's outcome from its chat so completion survives retention (ERMAIN-638) [#1008](https://github.com/EratoLab/erato/pull/1008)
- Drain in-flight generations on shutdown so their fate is recorded (ERMAIN-639) [#1009](https://github.com/EratoLab/erato/pull/1009)
- Generate SBOM and license artifacts before the source copy (ERMAIN-656) [#1010](https://github.com/EratoLab/erato/pull/1010)
- Ask wait-or-background when sending a message with tracked mentions (ERMAIN-640) [#1011](https://github.com/EratoLab/erato/pull/1011)
- Delegation trace: settled background presentation for detached runs (ERMAIN-641) [#1012](https://github.com/EratoLab/erato/pull/1012)
- Delegated background runs of the open chat above the composer (ERMAIN-642) [#1013](https://github.com/EratoLab/erato/pull/1013)
- Delegated runs list: dismiss finished background runs (ERMAIN-643) [#1014](https://github.com/EratoLab/erato/pull/1014)
- Record MCP servers skipped for missing OAuth authorization in generation metadata (ERMAIN-657) [#1016](https://github.com/EratoLab/erato/pull/1016)
- Assistant editor: attach MCP servers with per-user connection affordance (ERMAIN-657) [#1017](https://github.com/EratoLab/erato/pull/1017)
- Chat: point at unconnected MCP servers instead of silently dropping their tools (ERMAIN-657) [#1018](https://github.com/EratoLab/erato/pull/1018)
- Render tracked assistant mentions in sent user messages (ERMAIN-661) [#1020](https://github.com/EratoLab/erato/pull/1020)
- Delegation surfaces: kit-aligned badges and chevrons, keyboard reveal, SPA origin link (ERMAIN-665) [#1021](https://github.com/EratoLab/erato/pull/1021)
- Delegated runs list: surface a background run the moment it is dispatched (ERMAIN-664) [#1022](https://github.com/EratoLab/erato/pull/1022)
- Do not seed a pending sidebar chat from replayed chat_created frames (ERMAIN-666) [#1023](https://github.com/EratoLab/erato/pull/1023)
- feat: show loading spinner on save button in assistant create/edit form [#1024](https://github.com/EratoLab/erato/pull/1024)
- Surface delegated background runs in the add-in pane (ERMAIN-644) [#1025](https://github.com/EratoLab/erato/pull/1025)
- Do not clear a still-unlisted chat's placeholder on turn completion (ERMAIN-666) [#1026](https://github.com/EratoLab/erato/pull/1026)
- Extract router-free chat-history primitives for host reuse (ERMAIN-614) [#1027](https://github.com/EratoLab/erato/pull/1027)
- Add-in: skip the oauth2-proxy session warm for custom-audience tokens [#1032](https://github.com/EratoLab/erato/pull/1032)
- Add-in: AddinStartView extension point with start/chat view switcher [#1033](https://github.com/EratoLab/erato/pull/1033)
- Access dynamic translation IDs without causing console warnings [#1035](https://github.com/EratoLab/erato/pull/1035)
- Add option for configure model preference [#1036](https://github.com/EratoLab/erato/pull/1036)
- Improve error message for prompt injection guardrail [#1037](https://github.com/EratoLab/erato/pull/1037)
- Block chat composer after encountering guardrail [#1038](https://github.com/EratoLab/erato/pull/1038)
- Add chat_providers.providers.<id>.validate_availability [#1039](https://github.com/EratoLab/erato/pull/1039)
- Add wait tool for actions that require it [#1040](https://github.com/EratoLab/erato/pull/1040)
- Add model switching indicator [#1041](https://github.com/EratoLab/erato/pull/1041)
- Route local admin panel through auth proxies [#1042](https://github.com/EratoLab/erato/pull/1042)
- Model switch marker: add-in parity and shared transcript notice [#1043](https://github.com/EratoLab/erato/pull/1043)
- Increase the default file limits to 10 files with 50MB each [#1044](https://github.com/EratoLab/erato/pull/1044)
- Add a delegated-runs filter and pane attention badge [#1045](https://github.com/EratoLab/erato/pull/1045)
- Unify staged attachment previews into a shared tile [#1046](https://github.com/EratoLab/erato/pull/1046)
- Draw sent-message attachments with the shared tile [#1047](https://github.com/EratoLab/erato/pull/1047)
- Move staged attachments inside the composer shell [#1049](https://github.com/EratoLab/erato/pull/1049)
- Draw grouped attachment items with the shared tile [#1050](https://github.com/EratoLab/erato/pull/1050)
- Promote attachment tile geometry to theme tokens [#1051](https://github.com/EratoLab/erato/pull/1051)
- Keep the picked file size on staged attachments [#1052](https://github.com/EratoLab/erato/pull/1052)
- Let images grow in place before the full preview [#1053](https://github.com/EratoLab/erato/pull/1053)
- Pin the kit-facing shared surface [#1055](https://github.com/EratoLab/erato/pull/1055)
- Clamp long code blocks with a reveal control [#1056](https://github.com/EratoLab/erato/pull/1056)
- Share the growth control between attached and generated images [#1057](https://github.com/EratoLab/erato/pull/1057)
- Group a sent Teams conversation and name its shared files [#1058](https://github.com/EratoLab/erato/pull/1058)
- Fold the redundant attachments seam into one registry key [#1059](https://github.com/EratoLab/erato/pull/1059)
- Fail CI when the kit shared surface drifts [#1060](https://github.com/EratoLab/erato/pull/1060)
- Paint the code block surface on the element that clips [#1061](https://github.com/EratoLab/erato/pull/1061)
- Keep the composer upload button usable after a file error (ERMAIN-163) [#1062](https://github.com/EratoLab/erato/pull/1062)
- Let keyboard users move through the segmented control tabs [#1063](https://github.com/EratoLab/erato/pull/1063)
- Make the info tooltip reachable by keyboard [#1064](https://github.com/EratoLab/erato/pull/1064)
- Let deployments declare Office add-in launch events in config [#1065](https://github.com/EratoLab/erato/pull/1065)
- new hook useChatHistoryRowPresentation [#1066](https://github.com/EratoLab/erato/pull/1066)
- Pin FilePreviewButton and ChatAttentionStatusDot to the kit-facing shared surface [#1067](https://github.com/EratoLab/erato/pull/1067)
- Make theming fail loudly instead of silently, and hoist user attachments above the message body [#1068](https://github.com/EratoLab/erato/pull/1068)
- Resolve dropdown and media borders through the merged theme [#1069](https://github.com/EratoLab/erato/pull/1069)
- Add option to disable categories in Assistant Hub [#1070](https://github.com/EratoLab/erato/pull/1070)
- Add experience policy document as a runtime configuration source type (ERMAIN-694) [#1071](https://github.com/EratoLab/erato/pull/1071)
- Serve the per-user starting assistant on GET /me/starting-assistant (ERMAIN-695) [#1072](https://github.com/EratoLab/erato/pull/1072)
- Let a person override or clear their start screen, and land them there (ERMAIN-696) [#1073](https://github.com/EratoLab/erato/pull/1073)
- Highlight selected item in SegmentControl [#1075](https://github.com/EratoLab/erato/pull/1075)
- Improve frontend bundle spliting; Bucket icon catalogs [#1076](https://github.com/EratoLab/erato/pull/1076)
- Let an audience expire: read-time expires_at in the starting-assistant resolver [#1077](https://github.com/EratoLab/erato/pull/1077)
- Extend Helm chart to allow for automatic building of upstreams [#1078](https://github.com/EratoLab/erato/pull/1078)
- Expose complete generated API client in frontend library [#1079](https://github.com/EratoLab/erato/pull/1079)
- Make MCP server configuration reloadable [#1080](https://github.com/EratoLab/erato/pull/1080)
- erato: per-setting resolution orders + stable audience ids on the wire (dual-written, invisible at one setting) [#1081](https://github.com/EratoLab/erato/pull/1081)
- Audience snapshot provenance, and the gate for re-keying the audiences map by id (ERMAIN-721) [#1082](https://github.com/EratoLab/erato/pull/1082)
- Allow controlling Outlook default settings from config [#1083](https://github.com/EratoLab/erato/pull/1083)
- Add chaos creator server for chaos testing [#1084](https://github.com/EratoLab/erato/pull/1084)
- Improve robustness of generation when dropping client connection [#1085](https://github.com/EratoLab/erato/pull/1085)
- Make the centered new-chat composer layout the default (ERMAIN-736) [#1086](https://github.com/EratoLab/erato/pull/1086)
- Reduce and reorganize the new-chat welcome content (ERMAIN-737) [#1087](https://github.com/EratoLab/erato/pull/1087)
- Derive dropdown row radius from a panel radius token and four-sided inset [#1088](https://github.com/EratoLab/erato/pull/1088)
- Add a user text-size setting to the Appearance tab (ERMAIN-739) [#1089](https://github.com/EratoLab/erato/pull/1089)
- Give customer themes hooks and tokens for cards, tab rails, attachments, and the add-in header [#1091](https://github.com/EratoLab/erato/pull/1091)
- Move every loading ring onto one themable spinner primitive [#1092](https://github.com/EratoLab/erato/pull/1092)
- Add assistant usage view [#1093](https://github.com/EratoLab/erato/pull/1093)
- Support MCP server file output of non-image files [#1094](https://github.com/EratoLab/erato/pull/1094)
- Resolve dropped .msg emails that ANSI-encode the Message-ID, and attach ones the mailbox cannot find [#1095](https://github.com/EratoLab/erato/pull/1095)
- Move the capsule dialect, the alert frame and selected state onto themable channels [#1096](https://github.com/EratoLab/erato/pull/1096)
- Upgrade to rmcp 3.2.0; Support OAuth2 resource override [#1097](https://github.com/EratoLab/erato/pull/1097)
- Fix edit action and other state differences in pinned chats [#1098](https://github.com/EratoLab/erato/pull/1098)
- Fully wire up tool progress updates and show progress message [#1099](https://github.com/EratoLab/erato/pull/1099)
- Move the popover family onto a shared panel primitive and themable shape channels [#1100](https://github.com/EratoLab/erato/pull/1100)
- Move menu and sidebar rows onto one Row primitive [#1101](https://github.com/EratoLab/erato/pull/1101)
- Let theme packs declare optional assets instead of 404ing on them [#1102](https://github.com/EratoLab/erato/pull/1102)
- Anchor the pane to the conversation when a thread header is selected (ERMAIN-753) [#1103](https://github.com/EratoLab/erato/pull/1103)
- Support shared mailboxes in the Outlook add-in (ERMAIN-752) [#1104](https://github.com/EratoLab/erato/pull/1104)
- Move the card family onto one Card primitive and themable geometry and skin channels [#1105](https://github.com/EratoLab/erato/pull/1105)
- Update Kubescape and pin controls version [#1106](https://github.com/EratoLab/erato/pull/1106)
- Lift delegation config to `[delegation]` and reserve the `erato` tool namespace (ERMAIN-754) [#1107](https://github.com/EratoLab/erato/pull/1107)
- Rename `AssistantConfiguration` to `ChatConfiguration` with an optional assistant and a task spec (ERMAIN-755) [#1108](https://github.com/EratoLab/erato/pull/1108)
- Split `dispatch_delegate_tool_call` into launch and await (ERMAIN-756) [#1109](https://github.com/EratoLab/erato/pull/1109)
- Select reserved `erato/*` tools with the client-tool collector (ERMAIN-758) [#1110](https://github.com/EratoLab/erato/pull/1110)
- Fix to use the Application root URL as OAuth2 callback URL [#1112](https://github.com/EratoLab/erato/pull/1112)
- Fix Gemini 3 thinking level for audio transcription [#1113](https://github.com/EratoLab/erato/pull/1113)
- Align host i18n ids with the component kit [#1114](https://github.com/EratoLab/erato/pull/1114)
- Move the attachment chip family onto one tile primitive and themable corner and tint channels [#1115](https://github.com/EratoLab/erato/pull/1115)
- Surface provider content blocks in audio transcription as a user-facing error [#1116](https://github.com/EratoLab/erato/pull/1116)
- Keep the selected microphone across device-list churn (ERMAIN-795) [#1117](https://github.com/EratoLab/erato/pull/1117)
- Give every dropped file feedback and stage drops through a visible pipeline [#1118](https://github.com/EratoLab/erato/pull/1118)
- Stage emails before send: eager resolution, per-part verdicts and a composer size gate [#1119](https://github.com/EratoLab/erato/pull/1119)
- Seat the share button in one chat top bar with the kit accessory [#1120](https://github.com/EratoLab/erato/pull/1120)
- Reach the files inside forwarded emails [#1121](https://github.com/EratoLab/erato/pull/1121)
- Add sidecar TLS bootstrapping [#1122](https://github.com/EratoLab/erato/pull/1122)
- Set up dial9 profiling [#1124](https://github.com/EratoLab/erato/pull/1124)
- Blink a pending dot on the tab favicon for the open chat [#1125](https://github.com/EratoLab/erato/pull/1125)
- Shared-mailbox follow-ups: row routing, scope binding, sign-in retry, manifest checks [#1126](https://github.com/EratoLab/erato/pull/1126)
- Implement more granular policy data rebuild [#1128](https://github.com/EratoLab/erato/pull/1128)
- Move the tab family onto one TabRail primitive and themable rail and track channels [#1129](https://github.com/EratoLab/erato/pull/1129)
- Match the Markdown field's focus highlight to its frame [#1130](https://github.com/EratoLab/erato/pull/1130)
- Add an unarchive endpoint for chats (ERMAIN-794) [#1131](https://github.com/EratoLab/erato/pull/1131)
- Clone FrontendRegistry to avoid recompilation [#1132](https://github.com/EratoLab/erato/pull/1132)
- Move the sidebar bands and toggles onto SidebarBand and SidebarToggle [#1133](https://github.com/EratoLab/erato/pull/1133)
- Share an unarchive action across both chat hosts (ERMAIN-794) [#1134](https://github.com/EratoLab/erato/pull/1134)
- Mark archived chats in history and offer unarchive (ERMAIN-794) [#1135](https://github.com/EratoLab/erato/pull/1135)
- Close the composer on an archived chat and explain it (ERMAIN-794) [#1136](https://github.com/EratoLab/erato/pull/1136)
- Add configmap hash based redeployment to Helm chart [#1137](https://github.com/EratoLab/erato/pull/1137)
- Declare the component-kit surface and the themable host class names [#1138](https://github.com/EratoLab/erato/pull/1138)
- Request email scope explicitly for Outlook sign-in [#1139](https://github.com/EratoLab/erato/pull/1139)
- Let the sidebar test's logo path reach the theme mock [#1141](https://github.com/EratoLab/erato/pull/1141)
- Make port, directory, icon, name for sidecar configurable [#1142](https://github.com/EratoLab/erato/pull/1142)
- Protocol adjustments for sidecar indexing [#1143](https://github.com/EratoLab/erato/pull/1143)
- Protocol adjustments for sidecar indexing [#1144](https://github.com/EratoLab/erato/pull/1144)
- Stop a component kit silently dropping host behaviour from the chat history row [#1145](https://github.com/EratoLab/erato/pull/1145)
- Enumerate an MCP server's tools for the user with the effective projection [#1146](https://github.com/EratoLab/erato/pull/1146)
- Let a user deny an MCP tool for themselves and enforce it at both generation sites [#1147](https://github.com/EratoLab/erato/pull/1147)
- Add a per-chat write-operations switch and the composer Connectors section [#1148](https://github.com/EratoLab/erato/pull/1148)
- Switch MCP servers off per chat from the composer connectors [#1149](https://github.com/EratoLab/erato/pull/1149)
- Switch single MCP tools off per chat from the tool browser [#1150](https://github.com/EratoLab/erato/pull/1150)
- Add a per-tool Ask decision, the effective state on the wire and bulk tool decisions [#1152](https://github.com/EratoLab/erato/pull/1152)
- Release the MCP consent card when the decision is accepted and stream the continuation [#1157](https://github.com/EratoLab/erato/pull/1157)
- Stabilize all experimental config keys [#1158](https://github.com/EratoLab/erato/pull/1158)
- Add controls for sidecar mailbox activation and priority [#1159](https://github.com/EratoLab/erato/pull/1159)
- Extend sidecar RPC for benchmarking [#1160](https://github.com/EratoLab/erato/pull/1160)
- Hand a message renderer the MCP notices and the action-facet context [#1161](https://github.com/EratoLab/erato/pull/1161)
- Accept the delegation status vocabulary and the `delegate_task` tool name (ERMAIN-763) [#1162](https://github.com/EratoLab/erato/pull/1162)
- Report why a delegated run ended and frame the child's answer (ERMAIN-767) [#1163](https://github.com/EratoLab/erato/pull/1163)
- Offer and dispatch `delegate_task` awaited and serial (ERMAIN-770) [#1164](https://github.com/EratoLab/erato/pull/1164)
- Bound a task run with two independent tool-call budgets (ERMAIN-774) [#1165](https://github.com/EratoLab/erato/pull/1165)
- Render what a delegated task actually ran (ERMAIN-775) [#1166](https://github.com/EratoLab/erato/pull/1166)
- Make the add-in client-action stack host-neutral (ERMAIN-543, ERMAIN-546) [#1168](https://github.com/EratoLab/erato/pull/1168)
- Let a message renderer consume host behaviour instead of copying it [#1173](https://github.com/EratoLab/erato/pull/1173)
- Share grouped attachment behavior and rendering with component kits [#1174](https://github.com/EratoLab/erato/pull/1174)
- Show a trace step as running from its own status, not its position (ERMAIN-771) [#1176](https://github.com/EratoLab/erato/pull/1176)
- Keep the MCP session map and configuration free while a server is slow (ERMAIN-760) [#1177](https://github.com/EratoLab/erato/pull/1177)
- Share attachment tile and composer rendering with component kits [#1178](https://github.com/EratoLab/erato/pull/1178)
- Bound how long a turn waits on a silent chat provider (ERMAIN-824) [#1179](https://github.com/EratoLab/erato/pull/1179)
- Put a delegated task on disk at the slot it will settle into (ERMAIN-764) [#1180](https://github.com/EratoLab/erato/pull/1180)
- Run a turn's delegated tasks side by side, bounded (ERMAIN-768) [#1181](https://github.com/EratoLab/erato/pull/1181)
- Share assistant welcome configuration with component kits [#1183](https://github.com/EratoLab/erato/pull/1183)
- Extend sidecar RPC with generalized source listing and folders [#1184](https://github.com/EratoLab/erato/pull/1184)
- Extend sidebar protocol with generic metadata filter [#1185](https://github.com/EratoLab/erato/pull/1185)
- Extend RPC search.query response with external identifiers [#1186](https://github.com/EratoLab/erato/pull/1186)
- Show MCP authorization progress across web and add-in [#1187](https://github.com/EratoLab/erato/pull/1187)
- Refuse a second write into a generating chat instead of taking it over (ERMAIN-776) [#1188](https://github.com/EratoLab/erato/pull/1188)
- Carry a delegated task's result back into the chat that started it (ERMAIN-777) [#1189](https://github.com/EratoLab/erato/pull/1189)
- Keep a delivered task result on the thread when a stale client replies (ERMAIN-778) [#1190](https://github.com/EratoLab/erato/pull/1190)
- Render a delivered task result in the conversation (ERMAIN-779-A) [#1191](https://github.com/EratoLab/erato/pull/1191)
- Dispatch and deliver async delegated tasks (ERMAIN-780) [#1192](https://github.com/EratoLab/erato/pull/1192)
- Speed up MCP server listing with bounded parallel probes [#1193](https://github.com/EratoLab/erato/pull/1193)
- Report MCP authorization through the house feedback components [#1194](https://github.com/EratoLab/erato/pull/1194)
- Make the two MCP approval surfaces agree [#1195](https://github.com/EratoLab/erato/pull/1195)
- Recover a stranded async task result without a user request (ERMAIN-781-A) [#1196](https://github.com/EratoLab/erato/pull/1196)
- Let a client ask for the reaction a delivered task result never got (ERMAIN-781-B) [#1197](https://github.com/EratoLab/erato/pull/1197)
- Tell the sidebar a delegated run is still in flight (ERMAIN-782) [#1199](https://github.com/EratoLab/erato/pull/1199)
- React to a delivered task result without a reload (ERMAIN-779-B) [#1200](https://github.com/EratoLab/erato/pull/1200)
- Retry a failed delegated task from the origin chat (ERMAIN-783) [#1201](https://github.com/EratoLab/erato/pull/1201)
- Index the async delivery lookups and the latest-generation probe (ERMAIN perf follow-up) [#1202](https://github.com/EratoLab/erato/pull/1202)
- Fix Teams document kinds in desktop sidecar protocol [#1210](https://github.com/EratoLab/erato/pull/1210)
- Fix sidecar mailbox IDs and keep indexing status in settings [#1211](https://github.com/EratoLab/erato/pull/1211)
- Add optional sidecar search and Outlook read tools to web and add-ins [#1213](https://github.com/EratoLab/erato/pull/1213)
- Add validated client submissions with bounded corrections [#1215](https://github.com/EratoLab/erato/pull/1215)
- Expose sidecar search metadata discovery to chat clients [#1216](https://github.com/EratoLab/erato/pull/1216)
- fix: stream tool argument preparation into the chat trace [#1217](https://github.com/EratoLab/erato/pull/1217)
- Allow client tool calls to attach files to response [#1218](https://github.com/EratoLab/erato/pull/1218)
- Add optional sidecar mailbox and folder browsing tools [#1219](https://github.com/EratoLab/erato/pull/1219)
- Extend sidecar protocol for full document retrieval [#1225](https://github.com/EratoLab/erato/pull/1225)
- Add global log filter that sanitizes URLs [#1227](https://github.com/EratoLab/erato/pull/1227)
- Extend client tools with document retrieval [#1229](https://github.com/EratoLab/erato/pull/1229)
- Delegation Level D: approvals for delegated tasks, with end-to-end coverage [#1230](https://github.com/EratoLab/erato/pull/1230)
- Rework MCP settings pane [#1231](https://github.com/EratoLab/erato/pull/1231)
- Add Word add-in with structured document authoring [#1232](https://github.com/EratoLab/erato/pull/1232)
- Extend sidecar protocol for deep linking [#1233](https://github.com/EratoLab/erato/pull/1233)
- Add approval flow for file uploads from client tools [#1234](https://github.com/EratoLab/erato/pull/1234)
- Track EWS IDs on sidecar file uploads [#1235](https://github.com/EratoLab/erato/pull/1235)
- Settle crash-orphaned tool calls, and stop calling them done [#1236](https://github.com/EratoLab/erato/pull/1236)
- ERMAIN-862: Native local evidence as a durable client operation [#1237](https://github.com/EratoLab/erato/pull/1237)
- Composer: say in advance when delegated work needs approving [#1238](https://github.com/EratoLab/erato/pull/1238)
- Define Outlook source references for uploaded files [#1239](https://github.com/EratoLab/erato/pull/1239)
- Settle an origin slot its own turn will never come back for [#1240](https://github.com/EratoLab/erato/pull/1240)
- Persist Outlook source references on uploaded files [#1241](https://github.com/EratoLab/erato/pull/1241)
- Extend sidecar protocol with "open data directory" command [#1242](https://github.com/EratoLab/erato/pull/1242)
- feat: open source emails from previews and upload consent [#1243](https://github.com/EratoLab/erato/pull/1243)
- Allow rendering of inline HTML in Markdown; For table line breaks [#1244](https://github.com/EratoLab/erato/pull/1244)
- Allow assistant hub assistants to be selected in delegation window [#1245](https://github.com/EratoLab/erato/pull/1245)
- Precompile prompt injection patterns at startup and reuse [#1247](https://github.com/EratoLab/erato/pull/1247)
- Implement standalone distribution for MS Teams [#1248](https://github.com/EratoLab/erato/pull/1248)
- Add disabled durable client-operation foundation [#1249](https://github.com/EratoLab/erato/pull/1249)
- feat(prompt-composition): replay earlier-turn client tool calls as receipts; count tool parts in token estimate (ERMAIN-868) [#1250](https://github.com/EratoLab/erato/pull/1250)
- Show add-in UI in the host application's display language [#1251](https://github.com/EratoLab/erato/pull/1251)
- fix(frontend): build local sidecar protocol before dev startup [#1252](https://github.com/EratoLab/erato/pull/1252)
- Add Teams bot tables and user Entra object ID [#1253](https://github.com/EratoLab/erato/pull/1253)
- Show Teams bot setup steps and add the Teams bot guide [#1254](https://github.com/EratoLab/erato/pull/1254)
- Add optional tool for retrieval of embedded images [#1255](https://github.com/EratoLab/erato/pull/1255)
- Add recipients as context for outlook actions [#1256](https://github.com/EratoLab/erato/pull/1256)
- Precise Word plan diagnostics and normalize misplaced built-in styles [#1257](https://github.com/EratoLab/erato/pull/1257)
- Show Word apply progress on the Apply button and read documents less often [#1258](https://github.com/EratoLab/erato/pull/1258)
- Show Word messages immediately while the document is prepared [#1259](https://github.com/EratoLab/erato/pull/1259)
- Record where chats were created and filter the chat list by source [#1260](https://github.com/EratoLab/erato/pull/1260)
- Implement tool call limit continuation approval workflow [#1261](https://github.com/EratoLab/erato/pull/1261)
- Returning to assistant landing page clears active chat [#1262](https://github.com/EratoLab/erato/pull/1262)
- Sanitize NUL chracters in tool request/response before storing [#1263](https://github.com/EratoLab/erato/pull/1263)
- Repair rejected Word plans with small patches [#1265](https://github.com/EratoLab/erato/pull/1265)
- Enforce sidecar protocol schema compatibility through integration tests [#1266](https://github.com/EratoLab/erato/pull/1266)
- Per-tool Ask/Never decisions for client tools, enforced in the backend like MCP [#1268](https://github.com/EratoLab/erato/pull/1268)
- Refresh apt index before installing sqitch in backend lint [#1269](https://github.com/EratoLab/erato/pull/1269)
- Edit Word table cells with bounded document reads [#1270](https://github.com/EratoLab/erato/pull/1270)
- Extend sources list v1 with display names and effective sources [#1271](https://github.com/EratoLab/erato/pull/1271)
- Fix trace sections separated by file pointers repeating full pointer content [#1272](https://github.com/EratoLab/erato/pull/1272)
- Fix Gemini tool call ID reuse in feature branch iteration 2 [#1273](https://github.com/EratoLab/erato/pull/1273)
- Fix undefined client-operation cursors and button timer cleanup [#1274](https://github.com/EratoLab/erato/pull/1274)
- Allow deployment-specific Teams app package versions [#1275](https://github.com/EratoLab/erato/pull/1275)
- Fix Teams bot package upload validation [#1277](https://github.com/EratoLab/erato/pull/1277)
- Add support for uploading arbitrary file types [#1276](https://github.com/EratoLab/erato/pull/1276)
- Scope Word edits, write them in place and make apply errors reportable [#1278](https://github.com/EratoLab/erato/pull/1278)
- Handle empty MCP file output arrays without losing tool results [#1279](https://github.com/EratoLab/erato/pull/1279)
- Declare accepted MIME types for MCP file inputs and expose metadata [#1280](https://github.com/EratoLab/erato/pull/1280)
- Word review: building-blocks card for document plans [#1281](https://github.com/EratoLab/erato/pull/1281)
- Fix Outlook and Teams indexing status and organize sidecar settings [#1282](https://github.com/EratoLab/erato/pull/1282)
- Guide Teams SSO setup with verified PowerShell Cloud Shell commands [#1283](https://github.com/EratoLab/erato/pull/1283)
- Fix Gemini tool call ID reuse overwriting prior Python calls [#1284](https://github.com/EratoLab/erato/pull/1284)
- Fix rename option for pinned chats in sidebar [#1285](https://github.com/EratoLab/erato/pull/1285)
- Take organization user editor grants into account for assistant edit sharing [#1286](https://github.com/EratoLab/erato/pull/1286)
- Gate Office add-in microphone features on device permission [#1287](https://github.com/EratoLab/erato/pull/1287)
- Accept MCP results with omitted optional file outputs [#1288](https://github.com/EratoLab/erato/pull/1288)
- Add separate MCP visibility settings for chat dropdown and sidebar [#1289](https://github.com/EratoLab/erato/pull/1289)
- Add real PDF integration coverage for embedded image retrieval [#1290](https://github.com/EratoLab/erato/pull/1290)
- Render indicator for tool budget approval as part of traces [#1291](https://github.com/EratoLab/erato/pull/1291)
- Update rust-genai fork to latest and incorporate fixes [#1292](https://github.com/EratoLab/erato/pull/1292)
- Fix Teams bot sign-in and resume the original message [#1293](https://github.com/EratoLab/erato/pull/1293)
- Fix Teams SSO resource generation and repair legacy OAuth connections [#1294](https://github.com/EratoLab/erato/pull/1294)
- Pad Word review rows and compile Word's closing paragraph after a final table [#1295](https://github.com/EratoLab/erato/pull/1295)
- Show Teams generation progress and separate the final answer [#1296](https://github.com/EratoLab/erato/pull/1296)
- Add Teams Stop, Retry, and edited-question regeneration [#1297](https://github.com/EratoLab/erato/pull/1297)
- Share MCP approval display metadata across Web and Teams [#1298](https://github.com/EratoLab/erato/pull/1298)
- Render existing file references as native Teams citations [#1299](https://github.com/EratoLab/erato/pull/1299)
- Improve final Erato binary buildlink time [#1302](https://github.com/EratoLab/erato/pull/1302)
- Play back recorded audio and show its transcript on sent messages [#1304](https://github.com/EratoLab/erato/pull/1304)
- Add Teams account, sender email and edit time to the sidecar protocol [#1305](https://github.com/EratoLab/erato/pull/1305)
- Show each Teams account as its own row in sidecar indexing settings [#1306](https://github.com/EratoLab/erato/pull/1306)
- Add selfNote to sidecar search hits in the protocol [#1307](https://github.com/EratoLab/erato/pull/1307)
- Group sidecar indexing sources by application [#1308](https://github.com/EratoLab/erato/pull/1308)
- Add configurable file context budgets and MCP previews with truncated content [#1309](https://github.com/EratoLab/erato/pull/1309)
- Fix MCP file outputs bypassing conversion after approval [#1310](https://github.com/EratoLab/erato/pull/1310)
- Pass the signed-in user to the desktop sidecar as its work account [#1311](https://github.com/EratoLab/erato/pull/1311)
- Keep Outlook selection rewrites on the rewritten passage and out of the body [#1312](https://github.com/EratoLab/erato/pull/1312)
- Fix Teams chat upload blocking when unrestricted upload is configured [#1313](https://github.com/EratoLab/erato/pull/1313)
- Add optional retrieve_file_contents backend tool and read truncated file content [#1314](https://github.com/EratoLab/erato/pull/1314)
- Guide first-time Teams bot setup and harden its public endpoint [#1303](https://github.com/EratoLab/erato/pull/1303)
- Fix missing page title on delegated run pages [#1315](https://github.com/EratoLab/erato/pull/1315)
- Add indexed range and search coverage to the sidecar protocol [#1316](https://github.com/EratoLab/erato/pull/1316)
- Align with increased sidecar bootstrap slot size of 512KB [#1317](https://github.com/EratoLab/erato/pull/1317)
- docs: document Teams setup PowerShell functions [#1318](https://github.com/EratoLab/erato/pull/1318)
- Locate Word paragraphs by exact text when Word gives no paragraph IDs [#1319](https://github.com/EratoLab/erato/pull/1319)
- Show and keep the desktop sidecar's effective source priority [#1320](https://github.com/EratoLab/erato/pull/1320)
- Match the composer's attachment chip in mock-flow e2e tests [#1321](https://github.com/EratoLab/erato/pull/1321)
- Show the indexed time range instead of document counts in indexing settings [#1322](https://github.com/EratoLab/erato/pull/1322)
- Add deployment controls for reduced customer chat interfaces [#1323](https://github.com/EratoLab/erato/pull/1323)
- Report the searched period of local searches to the model and under replies [#1324](https://github.com/EratoLab/erato/pull/1324)
- Implement audio transcription via OpenAI interface [#1325](https://github.com/EratoLab/erato/pull/1325)
- Add the selection foundations for Word selection editing (wave A) [#1326](https://github.com/EratoLab/erato/pull/1326)
- Select only the first paragraph for Show in Word on Word for the web [#1327](https://github.com/EratoLab/erato/pull/1327)
- Implement chat history compaction [#1328](https://github.com/EratoLab/erato/pull/1328)
- Make favicon path configurable [#1329](https://github.com/EratoLab/erato/pull/1329)
- Send the Word selection to the model as context (block 1) [#1330](https://github.com/EratoLab/erato/pull/1330)
- Update rust-genai fork to fork-2026-10-09 [#1331](https://github.com/EratoLab/erato/pull/1331)
- Don't display marker for file reference expansion level [#1332](https://github.com/EratoLab/erato/pull/1332)
- Report sidecar source capabilities and degrade honestly in chat [#1333](https://github.com/EratoLab/erato/pull/1333)
- Replace a selected whole paragraph on its proven target (block 2) [#1334](https://github.com/EratoLab/erato/pull/1334)
- Document preview-marked exports and pass export warnings to chat [#1335](https://github.com/EratoLab/erato/pull/1335)
- Replace inline, multi-paragraph and table-cell selections (block 3) [#1336](https://github.com/EratoLab/erato/pull/1336)
- Refuse a Word replace when a copy of the passage could take its place [#1337](https://github.com/EratoLab/erato/pull/1337)
- Let the user pick among identical passages and point to Word's Undo on the web [#1338](https://github.com/EratoLab/erato/pull/1338)
- Show a sent selection while the answer streams, and say what "Ask again" does [#1340](https://github.com/EratoLab/erato/pull/1340)
- Document partial Hx attachment exports in the sidecar protocol [#1341](https://github.com/EratoLab/erato/pull/1341)
- Keep fields, links, notes, comments and pictures when Word Replace rewrites a selection [#1342](https://github.com/EratoLab/erato/pull/1342)
- Offer Apple Silicon Macs the Apple Silicon sidecar build [#1343](https://github.com/EratoLab/erato/pull/1343)
- Refuse Word selection rewrites that would flatten formatting, and explain bookmarks [#1344](https://github.com/EratoLab/erato/pull/1344)
- Let the user choose between several Word Replace versions [#1345](https://github.com/EratoLab/erato/pull/1345)
- Keep bookmarks, such as table-of-contents targets, when Word Replace rewrites a selection [#1346](https://github.com/EratoLab/erato/pull/1346)
- Show Word selection replies in the Erato web app [#1347](https://github.com/EratoLab/erato/pull/1347)
- Keep bold, italic, underline and strikethrough through a Word selection rewrite [#1348](https://github.com/EratoLab/erato/pull/1348)
- Tell users which Outlook setting limits how far back mail is indexed [#1350](https://github.com/EratoLab/erato/pull/1350)
- Correct the add-in's EWS size-cap comments: a client cap of 1 or 5 MB [#1351](https://github.com/EratoLab/erato/pull/1351)
- Include the open Word document by default and keep one chat per document [#1352](https://github.com/EratoLab/erato/pull/1352)
- Read and edit large Word documents section by section instead of refusing every read [#1353](https://github.com/EratoLab/erato/pull/1353)
- Let Word turns offer delegated tasks under their action facet's own limits [#1354](https://github.com/EratoLab/erato/pull/1354)
- Extend sidecar protocol for permission request flows [#1355](https://github.com/EratoLab/erato/pull/1355)
- Add support for `authorization_params` for MCP server Oauth2 flow [#1356](https://github.com/EratoLab/erato/pull/1356)
- Preserve newline in JSON preview of e.g. tool calls [#1357](https://github.com/EratoLab/erato/pull/1357)
- Let configured client tools survive a dropped stream through durable operations [#1358](https://github.com/EratoLab/erato/pull/1358)
- Resolve EntraID groups on overages [#1359](https://github.com/EratoLab/erato/pull/1359)
- Add configurable MCP tool_annotations defaults/overrides [#1360](https://github.com/EratoLab/erato/pull/1360)
- Reserve validated submission attempts beyond tool budgets [#1361](https://github.com/EratoLab/erato/pull/1361)
- Keep comments that span several paragraphs intact when Word Replace rewrites a selection [#1362](https://github.com/EratoLab/erato/pull/1362)
- Attach durable client-operation continuations (Part 1) [#1363](https://github.com/EratoLab/erato/pull/1363)
- Ask before replacing the whole document in Word for the web, and edit in place there [#1364](https://github.com/EratoLab/erato/pull/1364)
- Read Word comment threads as context, with a comment map, picker and precedence setting [#1365](https://github.com/EratoLab/erato/pull/1365)
- Durable Word reads in the owning pane (Part 2) [#1366](https://github.com/EratoLab/erato/pull/1366)
- Deactivate Outlook microphone gate permission check [#1367](https://github.com/EratoLab/erato/pull/1367)
- Add config to truncate assistant description in Tools menu [#1368](https://github.com/EratoLab/erato/pull/1368)
- Add support for stateless MCP (reverted by #1373, reimplemented in #1374) [#1369](https://github.com/EratoLab/erato/pull/1369)
- Make all branding paths configurable [#1370](https://github.com/EratoLab/erato/pull/1370)
- Word for the web: Revert of a restyle puts the paragraph style back and never claims it did when it didn't [#1371](https://github.com/EratoLab/erato/pull/1371)
- Migrate workflows to Blacksmith [#1372](https://github.com/EratoLab/erato/pull/1372)
- Revert "Add support for stateless MCP" [#1373](https://github.com/EratoLab/erato/pull/1373)
- Re-add support for stateless MCP, with compatibility for older MCP protocol specs [#1374](https://github.com/EratoLab/erato/pull/1374)
- Add branding overview page [#1375](https://github.com/EratoLab/erato/pull/1375)
- Update vite to 8.3.4 [#1376](https://github.com/EratoLab/erato/pull/1376)
- Word: Revert and writes no longer refuse over Word's own housekeeping; whole-document import off on Word for the web [#1377](https://github.com/EratoLab/erato/pull/1377)
- Add support for request template variable `{{chat.id}}` [#1378](https://github.com/EratoLab/erato/pull/1378)
- Add more extensive memory usage metrics [#1379](https://github.com/EratoLab/erato/pull/1379)
- Word for Windows and Mac write changes in place by default; heading restyles and table-cell Revert work there [#1380](https://github.com/EratoLab/erato/pull/1380)
- Word for Mac: Apply and Revert no longer refuse over Word's own language tagging after opening a document [#1381](https://github.com/EratoLab/erato/pull/1381)
- Support CTRL-click on "New Chat" [#1382](https://github.com/EratoLab/erato/pull/1382)
- Word for the web: reading comments never changes the document, and legacy files keep their anchors [#1383](https://github.com/EratoLab/erato/pull/1383)
- Word: add, reply to, resolve and edit comments behind consent, as you or as Erato [#1384](https://github.com/EratoLab/erato/pull/1384)

Direct commit without a PR: unify the generated chat-title field with the shared input component (`030f0c965e03`).

## [0.6.2] - 2026-06-26

### Notable changes

#### Features and enhancements

**Assistant Hub**: Add Assistant Hub system that allows for controlled review, publish and highlighting of assistants
in an organization ([#770][repo-pr-770], [#764][repo-pr-764], [#730][repo-pr-730])

**Outlook addin + Exchange Server**: Built out support for using the Outlook addin in an environment that uses
Exchange Server (in contrast to Exchange Online) ([#722][repo-pr-722], [#723][repo-pr-723], [#768][repo-pr-768], [#727][repo-pr-727], [#728][repo-pr-728], [#720][repo-pr-720])

**Component Kits**: Add mechanism of "component kit"s that allow for runtime loading of custom components ([#746][repo-pr-746], [#747][repo-pr-747], [#749][repo-pr-749], [#773][repo-pr-773], [#767][repo-pr-767])
  - **Breaking change**: If you previously used custom components via the `componentRegistry.ts`, you have to transition to use a component kit instead.

**JIT-compiled translation files**: .po files can now be ingested at runtime, allowing a whole custom-theme including translations to be mounted without a required build step. ([#756][repo-pr-756], [#745][repo-pr-745])

**Guided microphone quality check**: Add guided microphone quality check in Audio settings tab ([#765][repo-pr-765])

**Improved error reporting**: Add "copy error report" button for errors, as well as option to display more verbose errors ([#759][repo-pr-759])

- Added search and endless scrolling over all historic chats ([#757][repo-pr-757])
- Add language-file-driven hover titles to audio dictation and conversational mode buttons ([#683][repo-pr-683])
- Improved parsing and preview of `.eml` files ([#713][repo-pr-713], [#716][repo-pr-716])
- Add preview of `.docx` files ([#733][repo-pr-733])
- Add copy button to markdown code snippets ([#724][repo-pr-724])
- Mobile chat: unified "+" add/tools menu ([#771][repo-pr-771])
- Don't render generated image twice if mentioned in output text ([#774][repo-pr-774])
- Retrieve profile picture from Graph API [#777][repo-pr-777]
- Also pass additional headers for audio & summary generation [#743][repo-pr-743]
- Make all strings and asset paths for office manifest configurable [#748][repo-pr-748]
- Make assistant system prompt character limit configurable via erato.toml [#729][repo-pr-729]
- Outlook read-mode reply via client-action proposals [#725][repo-pr-725]
- Add backend-configured toggle for displaying Settings > Data tab [#735][repo-pr-735]
- Add optional config to mask reasoning trace text in chat UI [#739][repo-pr-739]

#### Stability improvements

- Improved audio input handling: RMS speech-onset cue + WebKit/iOS; WebKit/iOS device loss ([#753][repo-pr-753], [#734][repo-pr-734], [#761][repo-pr-761])
- Improve auto-scroll interruption and resumption ([#731][repo-pr-731])
- Proxy preview URLs via backend to fix file previews in certain file provider scenarios [#740][repo-pr-740]
- Email token-leak hardening: data-URI images, nested forwards, malformed MIME [#715][repo-pr-715]

#### Bug fixes

- Fixed loading of Outlook addin in web version of Outlook ([#755][repo-pr-755], [#776][repo-pr-776])
- Fix persisted EML MIME detection [#711][repo-pr-711]
- Fix .eml extraction special case; Use ical crate for ical/vcard parsing [#721][repo-pr-721]
- Fix Outlook thread content loss; add attachment-byte dedup [#712][repo-pr-712]
- Fix .eml token-estimate bloat from unstripped HTML/CSS [#714][repo-pr-714]
- Fix loading of audio worklet 404 in office-addin [#772][repo-pr-772]
- Fix Langfuse prompts IDs that are in folders not resolving [#758][repo-pr-758]
- Fix mount time outlook addin reload loop with stale token [#778][repo-pr-778]
- Fix generation of AZBlob download URL with Content-Disposition [#738][repo-pr-738]
- Fix read-mode reply card gating [#736][repo-pr-736]
- Fix stale newlyCreatedChatId redirect undoing New chat in add-in [#737][repo-pr-737]
- Fix rendering of  dictation/stop mic icons on mobile Safari [#742][repo-pr-742]
- Supress spurious audio dictation error toast on Safari after successful completion [#751][repo-pr-751]

#### Dependency changes

- Update Redis in Helm chart to version 8.8.0 [#718][repo-pr-718]
- Update `kreuzberg` to 5.0.0-rc.18 [#726][repo-pr-726]
- Update backend dependencies; Reduce optional features [#752][repo-pr-752]
- Update React 19.0.0 -> 19.2.7 (frontend + office-addin) [#762][repo-pr-762]
- JS toolchain & version hygiene — Storybook 8.6.18, faker v10, pnpm 11.8.0, office-addin dep pins [#763][repo-pr-763]
 
 
#### Chores & Developer experience

- Adjust usage to new registry `registry.eratolabs.com` [#760][repo-pr-760]
- Set up storybook for component-kit-example 
- Adjust component-kit-example to use busybox as base image 
- Promote config keys `experimental_assistants` -> `assistants` [#750][repo-pr-750]
- Add dev-only console forwarding + dev_logged recipe [#741][repo-pr-741]
 
#### Other

- Add option to use extraInitContainers for backend / oauth2-proxy [#754][repo-pr-754]

### Full list of changes

- feat: add language-file-driven hover titles to audio dictation and conversational mode buttons [#683][repo-pr-683]
- Fix persisted EML MIME detection [#711][repo-pr-711]
- Fix Outlook thread content loss; add attachment-byte dedup [#712][repo-pr-712]
- Defer thread .eml synthesis off the render path [#713][repo-pr-713]
- Fix .eml token-estimate bloat from unstripped HTML/CSS [#714][repo-pr-714]
- Email token-leak hardening: data-URI images, nested forwards, malformed MIME [#715][repo-pr-715]
- Recover calendar (ICS) + vCard content and filter email noise [#716][repo-pr-716]
- Update Redis in Helm chart to version 8.8.0 [#718][repo-pr-718]
- Improve add-in email context loading [#720][repo-pr-720]
- Fix .eml extraction special case; Use ical crate for ical/vcard parsing [#721][repo-pr-721]
- Extract host-agnostic auth seam from MsalNaaProvider [#722][repo-pr-722]
- Extract host-agnostic auth seam from MsalNaaProvider [#723][repo-pr-723]
- feat: add copy button to markdown code snippets (ERMAIN-340) [#724][repo-pr-724]
- Outlook read-mode reply via client-action proposals [#725][repo-pr-725]
- Kreuzberg update to 5.0.0-rc.18 [#726][repo-pr-726]
- Add Exchange server proxy for office addin [#727][repo-pr-727]
- ERMAIN-350: Emit on-prem (≤1.5) funnel manifest for Exchange SE [#728][repo-pr-728]
- feat: make assistant system prompt character limit configurable via erato.toml [#729][repo-pr-729]
- Veto NAA for on-prem mailboxes despite host support [#730][repo-pr-730]
- Improve auto-scroll interruption and resumption [#731][repo-pr-731]
- Update changelog for version 0.6.1, 0.6.0, 0.5.2 [#732][repo-pr-732]
- Add support for previewing DOCX files [#733][repo-pr-733]
- Fix start/end-of-speech truncation in audio recorders (ERMAIN-334) [#734][repo-pr-734]
- Add backend-configured toggle for Settings data tab [#735][repo-pr-735]
- Fix read-mode reply card gating (ERMAIN-364) [#736][repo-pr-736]
- Fix stale newlyCreatedChatId redirect undoing New chat in add-in [#737][repo-pr-737]
- Fix generation of AZBlob download URL with Content-Disposition [#738][repo-pr-738]
- Add optional config to mask reasoning trace text in chat UI [#739][repo-pr-739]
- Proxy preview URLs via backend to resolve CORS incompatibilities [#740][repo-pr-740]
- feat(frontend): dev-only console forwarding + dev_logged recipe [#741][repo-pr-741]
- fix(frontend): render dictation/stop mic icons on mobile Safari [#742][repo-pr-742]
- Also pass additional headers for audio & summary generation [#743][repo-pr-743]
- Add dumping of i18n_keys.json [#745][repo-pr-745]
- Set up component kit mechanism [#746][repo-pr-746]
- Make lingui i18n mechansim work with component kits [#747][repo-pr-747]
- Make all strings and asset paths for office manifest configurable [#748][repo-pr-748]
- Build component-kit-example image in seperate CI job [#749][repo-pr-749]
- Promote config keys `experimental_assistants` -> `assistants` [#750][repo-pr-750]
- fix(frontend): suppress spurious audio dictation error toast on Safari after successful completion [#751][repo-pr-751]
- Update dependencies; Reduce optional features [#752][repo-pr-752]
- ERMAIN-379: RMS speech-onset cue + WebKit/iOS audio hardening [#753][repo-pr-753]
- Add option to use extraInitContaines for backend / oauth2-proxy [#754][repo-pr-754]
- Add usage of frame-ancestors CSP directive [#755][repo-pr-755]
- Add ability to JIT compile .po files for translations [#756][repo-pr-756]
- Add backend-based search for chats [#757][repo-pr-757]
- Fix Langfuse prompts IDs that are in folders not resolving [#758][repo-pr-758]
- Add `show_verbose_assistant_errors` option; Add "copy error report" button [#759][repo-pr-759]
- Adjust usage to new registry `registry.eratolabs.com` [#760][repo-pr-760]
- ERMAIN-390: capture-track device-loss watchdog (ended/mute/unmute) [#761][repo-pr-761]
- ERMAIN-394: upgrade React 19.0.0 -> 19.2.7 (frontend + addin) [#762][repo-pr-762]
- chore: JS toolchain & version hygiene — Storybook 8.6.18, faker v10, pnpm 11.8.0, office-addin dep pins [#763][repo-pr-763]
- Add Assistant Store system [#764][repo-pr-764]
- ERMAIN-380: guided microphone-quality check (replay + transcript proof) [#765][repo-pr-765]
- Polish some assistant store interactions [#766][repo-pr-766]
- Adjust component-kit-example to use busybox as base image [#767][repo-pr-767]
- Extend office-addin setup page for Exchange server [#768][repo-pr-768]
- Rename Assistant Store -> Assistant Hub [#770][repo-pr-770]
- Mobile chat: unified "+" add/tools menu [#771][repo-pr-771]
- fix(office-addin): fix audio worklet 404 in production (ERMAIN-399) [#772][repo-pr-772]
- Set up storbyook for component-kit-example [#773][repo-pr-773]
- Don't render generated image twice if mentioned in output text [#774][repo-pr-774]
- Add https://outlook.cloud.microsoft as default frame-ancestor [#776][repo-pr-776]
- Retrieve profile picture from Graph API [#777][repo-pr-777]
- Fix mount time outlook addin reload loop with stale token [#778][repo-pr-778]

## [0.6.1] - 2026-06-08

### Notable changes

#### Features and enhancements

- Add input guardrails against prompt injection [#709][repo-pr-709]
- Make summary prompt configurable [#687][repo-pr-687]
- Feature/ermain 316 stage full outlook conversation thread for chat upload [#690][repo-pr-690]
- Make office addin ID configurable [#691][repo-pr-691]
- feat: show explicit empty state label for missing default model (ERMAIN-326) [#696][repo-pr-696]
- Add microphone settings tab and gate audio to supported Outlook hosts [#698][repo-pr-698]
- Add option to show Sharepoint disclaimer regarding unexpected sites [#699][repo-pr-699]
- Integrate oauth2-proxy session redemption in add-in [#702][repo-pr-702]
- Update default oauth2-proxy to latest version of our fork [#700][repo-pr-700]
- Add rustLog and logJson config keys to Helm chart [#708][repo-pr-708]
 
#### Bug fixes

- Fix persistence of image pointers for proper preview/download [#689][repo-pr-689]
- Fix rendering of Markdown inline image [#692][repo-pr-692]
- Fix office-addin manifest taskPaneUrl [#704][repo-pr-704]
- Wrap AddinSetupPage in I18NProvider [#693][repo-pr-693]

#### Documentation

- Add docs for audio modes [#688][repo-pr-688]
- Add script to check that all config options are documented [#694][repo-pr-694]
- Add some more docs about how to configure prompts [#695][repo-pr-695]
- Adjust docs page to rebranding [#703][repo-pr-703]
- Add README header and clean up outdated requirements instructions [#707][repo-pr-707]
 
#### Dependency changes

- Update frontend dependencies with open CVEs [#697][repo-pr-697]
- Update backend crates with open CVEs [#701][repo-pr-701]
- Update Rust toolchain to 1.96.0 and build tools [#705][repo-pr-705]
- Update sqlx to 0.9.0; sea-orm to 2.0.0-rc.40 [#706][repo-pr-706]

#### Chores & Developer experience

- fix: resolve `import.meta` CJS warning in frontend and addin dev builds (ERMAIN-312) [#684][repo-pr-684]
- Prepare release 0.6.1 [#710][repo-pr-710]


### Full list of changes (same as above; uncategorized)

- fix: resolve `import.meta` CJS warning in frontend and addin dev builds (ERMAIN-312) [#684][repo-pr-684]
- Make summary prompt configurable [#687][repo-pr-687]
- Add docs for audio modes [#688][repo-pr-688]
- Fix persistence of image pointers for proper preview/download [#689][repo-pr-689]
- Feature/ermain 316 stage full outlook conversation thread for chat upload [#690][repo-pr-690]
- Make office addin ID configurable [#691][repo-pr-691]
- Fix rendering of Markdown inline image [#692][repo-pr-692]
- Wrap AddinSetupPage in I18NProvider [#693][repo-pr-693]
- Add script to check that all config options are documented [#694][repo-pr-694]
- Add some more docs about how to configure prompts [#695][repo-pr-695]
- feat: show explicit empty state label for missing default model (ERMAIN-326) [#696][repo-pr-696]
- Update frontend dependencies with open CVEs [#697][repo-pr-697]
- Add microphone settings tab and gate audio to supported Outlook hosts [#698][repo-pr-698]
- Add option to show Sharepoint disclaimer regarding unexpected sites [#699][repo-pr-699]
- Update default oauth2-proxy to latest version of our fork [#700][repo-pr-700]
- Update backend crates with open CVEs [#701][repo-pr-701]
- Integrate oauth2-proxy session redemption in add-in [#702][repo-pr-702]
- Adjust docs page to rebranding [#703][repo-pr-703]
- Fix office-addin manifest taskPaneUrl [#704][repo-pr-704]
- Update Rust toolchain to 1.96.0 and build tools [#705][repo-pr-705]
- Update sqlx to 0.9.0; sea-orm to 2.0.0-rc.40 [#706][repo-pr-706]
- Add README header and clean up outdated requirements instructions [#707][repo-pr-707]
- Add rustLog and logJson config keys to Helm chart [#708][repo-pr-708]
- Add input guardrails against prompt injection [#709][repo-pr-709]
- Prepare release 0.6.1 [#710][repo-pr-710]

## [0.6.0] - 2026-05-19

`0.6.0` is the first release after almost 3 months, with many new features & improvements.
We highly recommend to upgrade.

### Notable changes

#### Features and enhancements

**Starter prompts**: Add starter prompts that help users kickstart a conversation ([#530][repo-pr-530], [#550][repo-pr-550]); translateable ([#553][repo-pr-553]), and overridable via custom component registry ([#566][repo-pr-566])

**.eml support**: Add support for parsing and previewing `.eml` (Email) files ([#624][repo-pr-624], [#633][repo-pr-633], [#685][repo-pr-685], [#677][repo-pr-677])
 
**Theming system improvements**: Reworked theming system, to switch from JSON-based tokens to a CSS-based approach with more consistency and flexibility to override styles via theme
([#510][repo-pr-510], [#512][repo-pr-512], [#513][repo-pr-513], [#514][repo-pr-514], [#515][repo-pr-515],
[#516][repo-pr-516], [#523][repo-pr-523], [#526][repo-pr-526], [#527][repo-pr-527], [#528][repo-pr-528],
[#536][repo-pr-536], [#556][repo-pr-556], [#545][repo-pr-545], [#563][repo-pr-563]).
Also reworked how themes are served to work with multiple platforms (web, office-addin and beyond)
([#618][repo-pr-618]).

 **Action facets**: Add "action facet" system to complement existing facet system with one-off actions requested by the user with fixed contracts
 ([#573][repo-pr-573], [#575][repo-pr-575], [#584][repo-pr-584], [#576][repo-pr-576], [#577][repo-pr-577],
[#579][repo-pr-579], [#605][repo-pr-605], [#638][repo-pr-638])

**MCP authentication**: Add multiple modes of MCP authentication: `forwarded`, `fixed` ([#595][repo-pr-595], [#602][repo-pr-602]) and support for OAuth2 ([#601][repo-pr-601]) with encrypted secret handling ([#600][repo-pr-600])

**OpenAI Responses API**: Add support for OpenAI Responses API (and compatible providers) ([#641][repo-pr-641], [#640][repo-pr-640])

**Thinking trace support**: Add general support for displaying thinking traces from reasoning models
([#649][repo-pr-649], [#637][repo-pr-637], [#642][repo-pr-642], [#650][repo-pr-650], [#679][repo-pr-679])
and improve display of tool call progress by using a unified timeline for thinking & tool calls with tracked timings
( [#659][repo-pr-659], [#657][repo-pr-657], [#681][repo-pr-681], [#658][repo-pr-658])

**Shared chats**: Add optional feature to share chats between logged-in users via link ([#565][repo-pr-565], [#615][repo-pr-615], [#503][repo-pr-503])

**Sharepoint drive listing**: Extend support OneDrive/Sharepoint support to list all available Sharepoint sites,
with search and configureable discovery sources ([#639][repo-pr-639], [#616][repo-pr-616], [#628][repo-pr-628], [#660][repo-pr-660], [#665][repo-pr-665], [#675][repo-pr-675])

**Image editing**: Enhance tool calling inputs to support image editing via MCP servers [#625][repo-pr-625]

**Outlook addin**:
- Provide frontend as library; Initial Outlook addin version [#537][repo-pr-537]
- Stabilize office-addin/frontend dev watchers [#539][repo-pr-539]
- Harden office-addin packaged dev cache invalidation [#540][repo-pr-540]
- Add add-in auth to frontend API transports [#541][repo-pr-541]
- Outlook add-in: scope email suggestions to new chats and add email picker [#543][repo-pr-543]
- Improve Outlook add-in task pane sizing and file picker popover [#544][repo-pr-544]
- Add office-addin setup page [#603][repo-pr-603]
- Serve office-adding from backend [#591][repo-pr-591]
- Expose compose selection reading via useComposeSelection hook [#580][repo-pr-580]
- Add compose body write operations for Outlook [#585][repo-pr-585]
- Handle HTML vs plain text body format for compose insertions [#589][repo-pr-589]
- Hide chat advisory in Outlook add-in [#609][repo-pr-609]
- Build EratoEmailSuggestion component for erato-email code blocks [#586][repo-pr-586]
- Selection preview chip and action facet injection on send [#587][repo-pr-587]
- Register Office-aware erato-email renderer via componentRegistry [#588][repo-pr-588]
- Dynamic insert button labels based on compose selection state [#590][repo-pr-590]
- Full body context mode for general compose writing assistance [#592][repo-pr-592]
- Fix Outlook action-facet HTML preview and insertion [#610][repo-pr-610]
- Add officeTheme utils module (ERMAIN-265) [#619][repo-pr-619]
- Add useOfficeTheme hook (ERMAIN-266) [#620][repo-pr-620]
- Add redirect-uri instruction to office-addin setup page [#604][repo-pr-604]
- Add ephemeral token estimate + add-in attachment improvements [#634][repo-pr-634]
- Wire OfficeThemeProvider into App (ERMAIN-267) [#621][repo-pr-621]
- Fix linked add-in linked-dev asset rebuilds and startup flow [#622][repo-pr-622]
- Add fallback for Outlook hosts missing body.getTypeAsync [#614][repo-pr-614]
- Fix oversized-draft errors in Outlook compose-mode chat [#635][repo-pr-635]
- Show reply-context chip when composing a reply in Outlook [#643][repo-pr-643]
- Add-in settings dialog and Outlook session policy [#647][repo-pr-647]
- Extended mail utilities support [#626][repo-pr-626]

 
- Add namespaceOverride to erato Helm chart [#481][repo-pr-481]
- Add network policies to Helm chart [#484][repo-pr-484]
- Make user preferences dialog disableable [#483][repo-pr-483]
- Add estimation of tokens in assistant form [#485][repo-pr-485]
- Add button to stop message generation/streaming [#506][repo-pr-506]
- Re-focus chat input after response streaming completes [#507][repo-pr-507]
- Turn budget warning translation strings into explicit IDs [#509][repo-pr-509]
- Adjust file upload preview to show longer filename parts [#520][repo-pr-520]
- Allow for configuring default/locked facets for assistants [#521][repo-pr-521]
- Improve Preferences dialog accessibility and reuse [#525][repo-pr-525]
- Increase size of dropzone to whole center page [#531][repo-pr-531]
- Make budget i18n strings reference "personal budget" [#533][repo-pr-533]
- Preferences -> Settings; Move theme switcher into settings [#546][repo-pr-546]
- Allow for configuring assistant form context estimate thresholds [#552][repo-pr-552]
- Add ability to add description and icon for chat_provider [#558][repo-pr-558]
- Add regenerate message action [#562][repo-pr-562]
- Center empty chat input layout [#564][repo-pr-564]
- Adjust favicon to Erato logo [#607][repo-pr-607]
- Expand drive listing to Sharepoint sites/Teams channels [#606][repo-pr-606]
- Add hallucination loop suppression [#664][repo-pr-664]
- Make priority of language preferences configurable [#627][repo-pr-627]
- Refactor templating system on top of handlebars [#629][repo-pr-629]
- Show warnings when sharing Sharepoint files regarding permissions [#676][repo-pr-676]
- Add support for `facet_permissions`, `mcp_server_permissions`; Switch all config-based permissions to be evaluated via OPA policy [#561][repo-pr-561]


**Audio input modes**:

- Add audio-mode button with shared Waveform primitives [#666][repo-pr-666]
- Add dedicated audio chat mode to ChatInput [#667][repo-pr-667]
- Add microphone test panel to audio settings [#668][repo-pr-668]
- fix: resolve audio transcripts before generating chat summary (fixes "Untitled Chat" on audio sessions) [#670][repo-pr-670]
- Add shared voice runtime asset resolver [#671][repo-pr-671]
- Add Ricky VAD engine adapter [#672][repo-pr-672]
- Add conversational audio backend config [#673][repo-pr-673]
- Add support for audio transcription [#644][repo-pr-644]
- Add non-persistent audio dictation socket [#654][repo-pr-654]
 
#### Stability improvements

- Add limit for parallelism of file processing [#496][repo-pr-496]
- Add mechanism to ensure minimum tokio worker threads [#497][repo-pr-497]
- Adopt latest genai reqwest client settings [#651][repo-pr-651]
- Replace slow messages sibling constraing validation query [#611][repo-pr-611]
- Make tool listing resilient against MCP server unavailability [#613][repo-pr-613]
- Add compat_omit_strict flag as workaround for Bifrost bug [#648][repo-pr-648]

#### Bug fixes

- Fail gracefully if unshared files are attached to assistant [#492][repo-pr-492]
- Fix page number extraction regression by pinning kreuzberg version [#478][repo-pr-478]
- Fix opaque file too big upload error by draining file upload [#479][repo-pr-479]
- Fix/assistant icon collapse [#486][repo-pr-486]
- Fix file getting lost in edit; Use file picker duringe edits [#488][repo-pr-488]
- Fix token estimation not working with custom components [#489][repo-pr-489]
- Fix file upload error persisting between chats; Make input sticky [#490][repo-pr-490]
- Prevent copying of theme colors in Chromium-based browsers [#491][repo-pr-491]
- Only inject OTEL layer if OTEL is enabled [#493][repo-pr-493]
- Fix tool responses getting lost on subsequent messages [#494][repo-pr-494]
- Fix metrics: rename cache count to imply gauge, fix ratio range [#499][repo-pr-499]
- Fix anchor links of footnote citations [#500][repo-pr-500]
- Generate download links with correct filename [#501][repo-pr-501]
- Always open erato-file:// links in preview dialog [#502][repo-pr-502]
- Re-ingest OneDrive files on ETag change [#504][repo-pr-504]
- Fix preview URL generation for azblob file storage [#508][repo-pr-508]
- Fix broken image icon in slim navbar when no sidebar logo exists [#511][repo-pr-511]
- Refresh token estimate in assistant editor on file delete [#517][repo-pr-517]
- Make user prefrences dialog more consistent [#518][repo-pr-518]
- Fix textarea auto-resize and preferences spacing [#524][repo-pr-524]
- Fix broken history reconstruction with tool results [#529][repo-pr-529]
- Reload chats and then page after delete all chats [#532][repo-pr-532]
- Use correct hook when uploading via drag & drop [#534][repo-pr-534]
- Handle removal of shared assistant better in reliant chats [#535][repo-pr-535]
- Fix file uploads be shown twice in upload preview [#554][repo-pr-554]
- Fix preferences textarea sizing on first open [#559][repo-pr-559]
- Fix assistant welcome layout sizing [#560][repo-pr-560]
- Fix token estimate when entering assistant edit form [#567][repo-pr-567]
- Fix search page header/body background color mismatch [#568][repo-pr-568]
- Fix preferences textarea auto-resize on tab switch [#569][repo-pr-569]
- Default assistant model option to None [#617][repo-pr-617]
- Fix repeating start of text for Gemini calls with tools [#598][repo-pr-598]
- Skip caching of locales files [#682][repo-pr-682]
- Make settings dialog tabs scroll horizontally on small viewports [#645][repo-pr-645]
- Fix summary generation missing user input message [#662][repo-pr-662]
- Portal CloudFilePicker to document.body (ERMAIN-254) [#674][repo-pr-674]
- Fix user message soft line breaks [#655][repo-pr-655]
 
#### Test coverage

- Add mock-llm-server mock to check smooth streaming [#480][repo-pr-480]
- Add tests and fix triggeres for chat token estimates [#487][repo-pr-487]
- Improvements for accessibility and test coverage UI components [#557][repo-pr-557]
- Testing: Action-Facet integration tests [#578][repo-pr-578]
- Add Vitest test infrastructure for office-addin [#582][repo-pr-582]
 
#### Documentation

- Remove README from Helm chart gitignore; Add metadata [#482][repo-pr-482]
- Extend auth documentation [#597][repo-pr-597]
- Document MCP server access and overview of auth methods [#612][repo-pr-612]

#### Security

- Set up basic Helm chart scanning with Kubescan [#477][repo-pr-477]
- Use cargo-auditable for dependency SBOM [#505][repo-pr-505]
- Generate CycloneDX SBOMs for frontend [#680][repo-pr-680]
- Add secrecy for preventing leakage in log messages [#630][repo-pr-630]
 
#### Observability

- Trace Langfuse tool calls and tag summaries [#652][repo-pr-652]
- Add optional tracing of summary generation with Langfuse [#646][repo-pr-646]
- Add support for OTEL-based Langfuse ingestion [#653][repo-pr-653]
- Add tags on Langfuse traces for better filterability [#519][repo-pr-519]
- Add support for X-Erato-Platform header to track request platform [#551][repo-pr-551]
- Add prometheus metrics for active MCP sessions [#547][repo-pr-547]
- Add metrics for time to first/last token [#548][repo-pr-548]
- Add prometheus metrics for postgres query histograms [#549][repo-pr-549]
- Add logging config; Add json logging mode [#572][repo-pr-572]
- Fix X-Erato-Platform to send host name instead of runtime platform [#593][repo-pr-593]
- Wire X-Erato-Platform header in SSE client and office-addin [#574][repo-pr-574]
- Fix top-level langfuse trace name [#656][repo-pr-656]
- Fix tags missing in Langfuse OTEL-based tracing [#663][repo-pr-663]
- Add image variant with continous memory profiling [#495][repo-pr-495]
 
#### Dependency changes

##### Frontend

- Update Node.js from 22.10.0 to 22.22.2 LTS [#583][repo-pr-583]
- Update pnpm to 11.1.3 [#678][repo-pr-678]
- Update Vite from v5 to v6 [#581][repo-pr-581]
- Update `@tanstack/` frontend libraries [#669][repo-pr-669]
 
##### Backend

- Update to rmcp 1.3.0; Inline removed SSE transport [#599][repo-pr-599]
- Upgrade Kreuzberg to 4.9.4; Process attachments in Email files [#632][repo-pr-632]
- Upgrade to genai fork rev 102f18cb1f558fc1975bc413abc1bf206c75944a [#636][repo-pr-636]
- Update genai to version that skips tool rewriting [#661][repo-pr-661]
 
#### Chores & Developer experience

- Adjust Storybook to also use tooltip for facets in AssistantForm [#522][repo-pr-522]
- Add Geist font imports to Storybook preview [#555][repo-pr-555]
- Support `extra` field in lingui extraction [#571][repo-pr-571]
- Generate config reference file from config structs via facet [#570][repo-pr-570]
- Fix missing dev env config loading [#608][repo-pr-608]
- Fix test suite; Switch to seaweed fully [#631][repo-pr-631]
- Add input_parameters column for user message context [#596][repo-pr-596]
- Add direct owner of files to replace implied owner via linked chat [#498][repo-pr-498]
- Prepare release 0.6.0 [#686][repo-pr-686]

### Full list of changes (same as above; uncategorized)

- Set up basic Helm chart scanning with Kubescan [#477][repo-pr-477]
- Fix page number extraction regression by pinning kreuzberg version [#478][repo-pr-478]
- Fix opaque file too big upload error by draining file upload [#479][repo-pr-479]
- Add mock-llm-server mock to check smooth streaming [#480][repo-pr-480]
- Add namespaceOverride to erato Helm chart [#481][repo-pr-481]
- Remove README from Helm chart gitignore; Add metadata [#482][repo-pr-482]
- Make user preferences dialog disableable [#483][repo-pr-483]
- Add network policies to Helm chart [#484][repo-pr-484]
- Add estimation of tokens in assistant form [#485][repo-pr-485]
- Fix/assistant icon collapse [#486][repo-pr-486]
- Add tests and fix triggeres for chat token estimates [#487][repo-pr-487]
- Fix file getting lost in edit; Use file picker duringe edits [#488][repo-pr-488]
- Fix token estimation not working with custom components [#489][repo-pr-489]
- Fix file upload error persisting between chats; Make input sticky [#490][repo-pr-490]
- Prevent copying of theme colors in Chromium-based browsers [#491][repo-pr-491]
- Fail gracefully if unshared files are attached to assistant [#492][repo-pr-492]
- Only inject OTEL layer if OTEL is enabled [#493][repo-pr-493]
- Fix tool responses getting lost on subsequent messages [#494][repo-pr-494]
- Add image variant with continous memory profiling [#495][repo-pr-495]
- Add limit for parallelism of file processing [#496][repo-pr-496]
- Add mechanism to ensure minimum tokio worker threads [#497][repo-pr-497]
- Add direct owner of files to replace implied owner via linked chat [#498][repo-pr-498]
- Fix metrics: rename cache count to imply gauge, fix ratio range [#499][repo-pr-499]
- Fix anchor links of footnote citations [#500][repo-pr-500]
- Generate download links with correct filename [#501][repo-pr-501]
- Always open erato-file:// links in preview dialog [#502][repo-pr-502]
- Adjust assistant card layout to be consistent between own/shared [#503][repo-pr-503]
- Re-ingest OneDrive files on ETag change [#504][repo-pr-504]
- Use cargo-auditable for dependency SBOM [#505][repo-pr-505]
- Add button to stop message generation/streaming [#506][repo-pr-506]
- Re-focus chat input after response streaming completes [#507][repo-pr-507]
- Fix preview URL generation for azblob file storage [#508][repo-pr-508]
- Turn budget warning translation strings into explicit IDs [#509][repo-pr-509]
- feat(theme): load optional runtime theme.css support [#510][repo-pr-510]
- Fix broken image icon in slim navbar when no sidebar logo exists [#511][repo-pr-511]
- feat(theme): add stable styling hooks [#512][repo-pr-512]
- feat(theme): add typed shell token contract [#513][repo-pr-513]
- feat(theme): bridge legacy theme values [#514][repo-pr-514]
- refactor(theme): remove legacy theme applier [#515][repo-pr-515]
- feat(theme): consume token surface in core UI [#516][repo-pr-516]
- Refresh token estimate in assistant editor on file delete [#517][repo-pr-517]
- Make user prefrences dialog more consistent [#518][repo-pr-518]
- Add tags on Langfuse traces for better filterability [#519][repo-pr-519]
- Adjust file upload preview to show longer filename parts [#520][repo-pr-520]
- Allow for configuring default/locked facets for assistants [#521][repo-pr-521]
- Adjust Storybook to also use tooltip for facets in AssistantForm [#522][repo-pr-522]
- Repair foundation theme contracts and input geometry [#523][repo-pr-523]
- Fix textarea auto-resize and preferences spacing [#524][repo-pr-524]
- Improve Preferences dialog accessibility and reuse [#525][repo-pr-525]
- feat(frontend): theme primary button semantics [#526][repo-pr-526]
- Focus normalization and error-ring tokenization [#527][repo-pr-527]
- Typography contract expansion and audited consumer adoption [#528][repo-pr-528]
- Fix broken history reconstruction with tool results [#529][repo-pr-529]
- Add starter prompts [#530][repo-pr-530]
- Increase size of dropzone to whole center page [#531][repo-pr-531]
- Reload chats and then page after delete all chats [#532][repo-pr-532]
- Make budget i18n strings reference "personal budget" [#533][repo-pr-533]
- Use correct hook when uploading via drag & drop [#534][repo-pr-534]
- Handle removal of shared assistant better in reliant chats [#535][repo-pr-535]
- Expand foundation geometry and configurable code themes [#536][repo-pr-536]
- Provide frontend as library; Initial Outlook addin version [#537][repo-pr-537]
- Stabilize office-addin/frontend dev watchers [#539][repo-pr-539]
- Harden office-addin packaged dev cache invalidation [#540][repo-pr-540]
- Add add-in auth to frontend API transports [#541][repo-pr-541]
- Outlook add-in: scope email suggestions to new chats and add email picker [#543][repo-pr-543]
- Improve Outlook add-in task pane sizing and file picker popover [#544][repo-pr-544]
- Wire shell app page surfaces [#545][repo-pr-545]
- Preferences -> Settings; Move theme switcher into settings [#546][repo-pr-546]
- Add prometheus metrics for active MCP sessions [#547][repo-pr-547]
- Add metrics for time to first/last token [#548][repo-pr-548]
- Add prometheus metrics for postgres query histograms [#549][repo-pr-549]
- Remove starter prompts from assistants [#550][repo-pr-550]
- Add support for X-Erato-Platform header to track request platform [#551][repo-pr-551]
- Allow for configuring assistant form context estimate thresholds [#552][repo-pr-552]
- Make starter prompts translateable [#553][repo-pr-553]
- Fix file uploads be shown twice in upload preview [#554][repo-pr-554]
- Add Geist font imports to Storybook preview [#555][repo-pr-555]
- Normalize nested chat surface frame styling [#556][repo-pr-556]
- Improvements for accessibility and test coverage UI components [#557][repo-pr-557]
- Add ability to add description and icon for chat_provider [#558][repo-pr-558]
- Fix preferences textarea sizing on first open [#559][repo-pr-559]
- Fix assistant welcome layout sizing [#560][repo-pr-560]
- Refactor provider, MCP server, and facet permissions [#561][repo-pr-561]
- Add regenerate message action [#562][repo-pr-562]
- Interface refactor [#563][repo-pr-563]
- Center empty chat input layout [#564][repo-pr-564]
- Add ability to share chats [#565][repo-pr-565]
- Prompt suggestion harness [#566][repo-pr-566]
- Fix token estimate when entering assistant edit form [#567][repo-pr-567]
- Fix search page header/body background color mismatch [#568][repo-pr-568]
- Fix preferences textarea auto-resize on tab switch [#569][repo-pr-569]
- Generate config reference file from config structs via facet [#570][repo-pr-570]
- Support `extra` field in lingui extraction [#571][repo-pr-571]
- Add logging config; Add json logging mode [#572][repo-pr-572]
- Config: Add action_facets definitions to erato.toml [#573][repo-pr-573]
- Wire X-Erato-Platform header in SSE client and office-addin [#574][repo-pr-574]
- Backend API: action_facet request field, persistence, and plumbing [#575][repo-pr-575]
- Prompt composition: Action-Facet validation, rendering, and injection [#576][repo-pr-576]
- Frontend: codegen and hook updates for action_facet payload [#577][repo-pr-577]
- Testing: Action-Facet integration tests [#578][repo-pr-578]
- Docs: Add action_facets configuration reference [#579][repo-pr-579]
- Expose compose selection reading via useComposeSelection hook [#580][repo-pr-580]
- Upgrade Vite from v5 to v6 [#581][repo-pr-581]
- Add Vitest test infrastructure for office-addin [#582][repo-pr-582]
- Upgrade Node.js from 22.10.0 to 22.22.2 LTS [#583][repo-pr-583]
- Define Outlook compose Action-Facet template examples [#584][repo-pr-584]
- Add compose body write operations for Outlook [#585][repo-pr-585]
- Build EratoEmailSuggestion component for erato-email code blocks [#586][repo-pr-586]
- Selection preview chip and action facet injection on send [#587][repo-pr-587]
- Register Office-aware erato-email renderer via componentRegistry [#588][repo-pr-588]
- Handle HTML vs plain text body format for compose insertions [#589][repo-pr-589]
- Dynamic insert button labels based on compose selection state [#590][repo-pr-590]
- Serve office-adding from backend [#591][repo-pr-591]
- Full body context mode for general compose writing assistance [#592][repo-pr-592]
- Fix X-Erato-Platform to send host name instead of runtime platform [#593][repo-pr-593]
- Set up none/forwarded/fixed authentication for MCP servers [#595][repo-pr-595]
- Add input_parameters column for user message context [#596][repo-pr-596]
- Extend auth documentation [#597][repo-pr-597]
- Fix repeating start of text for Gemini calls with tools [#598][repo-pr-598]
- Update to rmcp 1.3.0; Inline removed SSE transport [#599][repo-pr-599]
- Add encryption key to config [#600][repo-pr-600]
- Add backend interactions for oauth2 MCP support [#601][repo-pr-601]
- Reduce logging for MCP oauth [#602][repo-pr-602]
- Add office-addin setup page [#603][repo-pr-603]
- Add redirect-uri instruction to office-addin setup page [#604][repo-pr-604]
- Adjust action_facets config structure; Add builtin outlook facets [#605][repo-pr-605]
- Expand drive listing to Sharepoint sites/Teams channels [#606][repo-pr-606]
- Adjust favicon to Erato logo [#607][repo-pr-607]
- Fix missing dev env config loading [#608][repo-pr-608]
- Hide chat advisory in Outlook add-in [#609][repo-pr-609]
- Fix Outlook action-facet HTML preview and insertion [#610][repo-pr-610]
- Replace slow messages sibling constraing validation query [#611][repo-pr-611]
- Document MCP server access and overview of auth methods [#612][repo-pr-612]
- Make tool listing resilient against MCP server unavailability [#613][repo-pr-613]
- Add fallback for Outlook hosts missing body.getTypeAsync [#614][repo-pr-614]
- Correctly display unavailable file preview in shared chat [#615][repo-pr-615]
- Add config option to allow limit OneDrive drive listing [#616][repo-pr-616]
- Default assistant model option to None [#617][repo-pr-617]
- Adjust platform i18n/theme system to have more structure [#618][repo-pr-618]
- Add officeTheme utils module (ERMAIN-265) [#619][repo-pr-619]
- Add useOfficeTheme hook (ERMAIN-266) [#620][repo-pr-620]
- Wire OfficeThemeProvider into App (ERMAIN-267) [#621][repo-pr-621]
- Fix linked add-in linked-dev asset rebuilds and startup flow [#622][repo-pr-622]
- Add backend .eml support and tests [#624][repo-pr-624]
- Enhance tool calling inputs to support image editing [#625][repo-pr-625]
- Extended mail utilities support [#626][repo-pr-626]
- Make priority of language preferences configurable [#627][repo-pr-627]
- Extend sharepoint with backend search and ordering [#628][repo-pr-628]
- Refactor templating system on top of handlebars [#629][repo-pr-629]
- Add secrecy for preventing leakage in log messages [#630][repo-pr-630]
- Fix test suite; Switch to seaweed fully [#631][repo-pr-631]
- Upgrade Kreuzberg to 4.9.4; Process attachments in Email files [#632][repo-pr-632]
- Register email FileType for .eml / message/rfc822 [#633][repo-pr-633]
- Add ephemeral token estimate + add-in attachment improvements [#634][repo-pr-634]
- Fix oversized-draft errors in Outlook compose-mode chat [#635][repo-pr-635]
- Upgrade to genai fork rev 102f18cb1f558fc1975bc413abc1bf206c75944a [#636][repo-pr-636]
- Add support for storing / replaying thought signatures [#637][repo-pr-637]
- Persist action facets as markers; render in user turn with sentinel [#638][repo-pr-638]
- Adjust default naming from "OneDrive" to "Sharepoint" [#639][repo-pr-639]
- Add chat provider recorder helper; Add Reponses API mock endpoint [#640][repo-pr-640]
- Fix replay of reasoning items [#641][repo-pr-641]
- Add streaming event/content part for reasoning [#642][repo-pr-642]
- Show reply-context chip when composing a reply in Outlook [#643][repo-pr-643]
- Add support for audio transcription [#644][repo-pr-644]
- Make settings dialog tabs scroll horizontally on small viewports [#645][repo-pr-645]
- Add optional tracing of summary generation with Langfuse [#646][repo-pr-646]
- Add-in settings dialog and Outlook session policy [#647][repo-pr-647]
- Add compat_omit_strict flag as workaround for Bifrost bug [#648][repo-pr-648]
- Workaround on .summary issue [#649][repo-pr-649]
- Turn reasoning encrypted_content and summary into separate configs [#650][repo-pr-650]
- Adopt latest genai reqwest client settings [#651][repo-pr-651]
- Trace Langfuse tool calls and tag summaries [#652][repo-pr-652]
- Add support for OTEL-based Langfuse ingestion [#653][repo-pr-653]
- Add non-persistent audio dictation socket [#654][repo-pr-654]
- Fix user message soft line breaks [#655][repo-pr-655]
- Fix top-level langfuse trace name [#656][repo-pr-656]
- Feature/inline tool call rendering [#657][repo-pr-657]
- Split multi-header reasoning into per-header trace steps [#658][repo-pr-658]
- Collapse trace timeline behind a 'Thought for X' summary on cold load [#659][repo-pr-659]
- Adjust sharepoint "Teams library" drive discovery with filter [#660][repo-pr-660]
- Update genai to version that skips tool rewriting [#661][repo-pr-661]
- Fix summary generation missing user input message [#662][repo-pr-662]
- Fix tags missing in Langfuse OTEL-based tracing [#663][repo-pr-663]
- Add hallucination loop suppression [#664][repo-pr-664]
- Adjust sharepoint group drive search: default public filter [#665][repo-pr-665]
- Add audio-mode button with shared Waveform primitives [#666][repo-pr-666]
- Add dedicated audio chat mode to ChatInput [#667][repo-pr-667]
- Add microphone test panel to audio settings [#668][repo-pr-668]
- Upgrade versions [#669][repo-pr-669]
- fix: resolve audio transcripts before generating chat summary (fixes "Untitled Chat" on audio sessions) [#670][repo-pr-670]
- Add shared voice runtime asset resolver [#671][repo-pr-671]
- Add Ricky VAD engine adapter [#672][repo-pr-672]
- Add conversational audio backend config [#673][repo-pr-673]
- Portal CloudFilePicker to document.body (ERMAIN-254) [#674][repo-pr-674]
- Fix Sharepoint filtering to not paginate internally and filter [#675][repo-pr-675]
- Show warnings when sharing Sharepoint files regarding permissions [#676][repo-pr-676]
- Add ParsedEmail shape and refactor parseEmlFile (ERMAIN-275) [#677][repo-pr-677]
- Update pnpm to 11.1.3 [#678][repo-pr-678]
- Discard reasoning items when switching chat providers [#679][repo-pr-679]
- Generate CycloneDX SBOMs for frontend [#680][repo-pr-680]
- Track timing per ContentPart for reasoning and tool calls [#681][repo-pr-681]
- Skip caching of locales files [#682][repo-pr-682]
- Add EmlPreview component for .eml file preview (ERMAIN-308) [#685][repo-pr-685]
- Prepare release 0.6.0 [#686][repo-pr-686]

## [0.5.2] - 2026-02-20

### Full list of changes

- Seed e2e test secrets from single file [#375][repo-pr-375]
- Set up Entra ID test scenario [#376][repo-pr-376]
- Set up initial CHANGELOG.md [#377][repo-pr-377]
- Set up nginx-auth test scenario [#379][repo-pr-379]
- Add tests for simple chat completion with slowdown [#380][repo-pr-380]
- Optimize navigation and state transition [#381][repo-pr-381]
- Add option to automatically use latest main commit for setup-dev [#382][repo-pr-382]
- Fix outdated policy data when trying to share assistant [#383][repo-pr-383]
- Extend infrastructure with architecture charts [#384][repo-pr-384]
- Add message lifecycle diagrams [#385][repo-pr-385]
- Filter sharing users/groups to ones user is a member of [#386][repo-pr-386]
- Add filter for sharing-relation to assistants list route [#387][repo-pr-387]
- Add endpoint and extend file model to show available capabilities [#388][repo-pr-388]
- Use content of last user-supplied message for Langfuse trace name [#389][repo-pr-389]
- Fix chatIsReadyToChat test helper expecting enabled chatbox [#390][repo-pr-390]
- Fix feedback sentiment not being changeable on edit [#391][repo-pr-391]
- Fix wrong `download_url`s being generated for assistant files [#392][repo-pr-392]
- Allow overriding the feedback placeholder by sentiment [#393][repo-pr-393]
- Fix broken OneDrive assistant files download_urls being generated [#394][repo-pr-394]
- Update to Ubuntu 24.04 and Debian Trixie [#395][repo-pr-395]
- Update GHA docker login action to 3.6.0 [#396][repo-pr-396]
- Add `query` option to groups/users endpoints for Graph API search [#397][repo-pr-397]
- Allow for more model settings (e.g. temprature) to be set [#398][repo-pr-398]
- Add scripts to create EntraID bulk import spam users [#399][repo-pr-399]
- Handle general generation errors and content_filter error [#400][repo-pr-400]
- Add prompt template variable to inject current date/time [#401][repo-pr-401]
- Inject file error message instead of omitting file message [#402][repo-pr-402]
- Add `kreuzberg` as alternative file processor with page-awareness [#403][repo-pr-403]
- Add tabs to differentiate assistant sharing [#404][repo-pr-404]
- Replace list with search on sharing [#405][repo-pr-405]
- Only query first page for empty users/groups query [#406][repo-pr-406]
- Check session status on window focus and redirect if expired [#407][repo-pr-407]
- Add file validation handling [#408][repo-pr-408]
- Add tooltip based on language file translations [#409][repo-pr-409]
- Fix checks on test [#410][repo-pr-410]
- Component registry + Assistant sample [#411][repo-pr-411]
- Resolve erato-file:// links in generated messages [#412][repo-pr-412]
- Add system prompt injection of user language preferences [#413][repo-pr-413]
- Refactor message composition [#414][repo-pr-414]
- Add docs for stream buffering [#415][repo-pr-415]
- Remove dbg! statements [#416][repo-pr-416]
- Add config/routes for experimental facets [#417][repo-pr-417]
- Add facet prompt injection logic [#418][repo-pr-418]
- Add facet MCP filter logic [#419][repo-pr-419]
- Add logic for applying model settings via settings [#420][repo-pr-420]
- Fix display of display_name of user/group in share grants [#421][repo-pr-421]
- Add config/route for prompt optimizer [#422][repo-pr-422]
- Add prompt-optimizer button to assistant creation dialog [#423][repo-pr-423]
- Add support for file generation in mcp servers [#424][repo-pr-424]
- Add slim navbar variant, optimize animations and performance [#425][repo-pr-425]
- Add facet selector to chat input [#426][repo-pr-426]
- Autolink erato-file:// URLs correctly [#427][repo-pr-427]
- Extend customization options [#428][repo-pr-428]
- Optimize layout and distances [#429][repo-pr-429]
- Add tests for pptx and docx [#430][repo-pr-430]
- Only build erato binary in backend Dockerfile [#431][repo-pr-431]
- Add helm-docs for automatic README generation [#432][repo-pr-432]
- Setup Entra ID assistant flow chats with multiple users [#433][repo-pr-433]
- Refactor e2e test scenario grouping [#434][repo-pr-434]
- Add images API to mock-llm-server [#435][repo-pr-435]
- Add default builtin facet system prompt template [#436][repo-pr-436]
- Set up many-models e2e test scenario [#437][repo-pr-437]
- Add docs FE architecture [#438][repo-pr-438]
- Missing frontend architecture docs [#439][repo-pr-439]
- Unify handling of static + langfuse prompt specs [#440][repo-pr-440]
- Fix assistant tooltip placement [#441][repo-pr-441]
- Add optional image advisory [#442][repo-pr-442]
- Add missing assistant_id on file uploads [#443][repo-pr-443]
- Fix navigation bug on assistant [#444][repo-pr-444]
- Add optional AI advisory below chat input [#445][repo-pr-445]
- Add handling of 429 rate limit error [#446][repo-pr-446]
- Improve accuracy of token usage estimate [#447][repo-pr-447]
- Fix broken download URLs for sharepoint [#448][repo-pr-448]
- Extend custom icon, Toggle display metadata [#449][repo-pr-449]
- Add more custom components samples, improve e2e pre checks [#450][repo-pr-450]
- Add Gemini/Vertex AI providers [#451][repo-pr-451]
- Fix race condition in assistant model selection [#452][repo-pr-452]
- Add e2e tests that verifies that chatting with different models works [#453][repo-pr-453]
- Set up CI build of docker image for mock-llm-server [#454][repo-pr-454]
- Add mock-llm-server to erato-local setup [#455][repo-pr-455]
- Add tests for error messages with mock-llm [#456][repo-pr-456]
- Add mock MCP server [#457][repo-pr-457]
- Add reproduction test for broken assistant file links [#458][repo-pr-458]
- Allow for configuring MCP session idle time [#459][repo-pr-459]
- Optimize MCP server listing; Fix tool patterns rendering in facets [#460][repo-pr-460]
- Add prometheus integration [#461][repo-pr-461]
- Add Prometheus metrics service for backend to Helm chart [#462][repo-pr-462]
- Add backend support for editing chat name [#463][repo-pr-463]
- Add support for pasting images from clipboard [#464][repo-pr-464]
- Add user preferences [#465][repo-pr-465]
- Add archive all button [#466][repo-pr-466]
- Add support for parsing/forwarding content filter error from MCP [#467][repo-pr-467]
- Update imprint page [#468][repo-pr-468]
- Refactor message streaming and include resume [#469][repo-pr-469]
- Fix regression in handleUserMessageSaved [#470][repo-pr-470]
- Add streaming resumption after network interruption [#471][repo-pr-471]
- Add cache metrics to metrics endpoint [#472][repo-pr-472]
- Add CI test to test MCP tool call [#473][repo-pr-473]
- Add prometheus info metrics for chat_providers [#474][repo-pr-474]
- Re-add $schema filtering [#475][repo-pr-475]
- Prepare release 0.5.2 [#476][repo-pr-476]

## [0.5.1] - 2026-01-14

### Full list of changes

- Prepare release 0.5.1 [#373][repo-pr-373]
- Adjust release script to work with cargo workspace for backend [#372][repo-pr-372]
- Fix optimistic ordering [#371][repo-pr-371]
- Add translatable section [#370][repo-pr-370]
- Fix parallel tool call panic [#369][repo-pr-369]
- Mock LLM server more [#367][repo-pr-367]
- Switch back to GHA runners [#368][repo-pr-368]
- Langfuse assistant ID [#360][repo-pr-360]
- Remove backrefs [#359][repo-pr-359]
- Latest test updates [#357][repo-pr-357]
- Fix archived assistant chats [#358][repo-pr-358]
- Fix assistants 404 errors [#356][repo-pr-356]
- Assistants scenario test [#354][repo-pr-354]
- Fix regenerated expired image contentparts [#353][repo-pr-353]
- Mock LLM server [#352][repo-pr-352]
- Playwright 1.57.0 [#351][repo-pr-351]
- GHA test backend cache apt [#350][repo-pr-350]
- Optimize setup dev chart update [#349][repo-pr-349]
- GHA playwright cache deps [#348][repo-pr-348]
- Optimize workflows [#346][repo-pr-346]
- Pin backend dockerfile [#345][repo-pr-345]
- E2E matrix [#344][repo-pr-344]
- Blacksmith migration [#343][repo-pr-343]
- Cargo workspace [#342][repo-pr-342]
- Langfuse update trace output [#341][repo-pr-341]
- Langfuse custom model name [#340][repo-pr-340]
- Add optional feedback edit time restriction [#363][repo-pr-363]
- Add toggle for user / group options [#364][repo-pr-364]
- Improve error handling on file upload v1 [#361][repo-pr-361]
- Add preview to assistant on files [#362][repo-pr-362]
- Fix mouse down event [#355][repo-pr-355]

## [0.5.0] - 2025-12-16

### Full list of changes

- Fix navigation [#281][repo-pr-281]
- Add imprint page [#288][repo-pr-288]
- Setup cargo-deny for license checking [#289][repo-pr-289]
- Switch from Azurite to SeaweedFS for erato-local chart [#290][repo-pr-290]
- Add support for E2E test scenarios [#291][repo-pr-291]
- Split up tests and enforce message role order for generation [#292][repo-pr-292]
- Add config for experimental assistants feature [#293][repo-pr-293]
- Fix deletion of archived chats with associated file uploads [#294][repo-pr-294]
- Set up CRUD endpoints for assistants [#295][repo-pr-295]
- Add paramter for chat creation to base it on assistant [#296][repo-pr-296]
- Add endpoint to list frequent assistants for a user [#297][repo-pr-297]
- Use mocked LLM for all integration tests [#298][repo-pr-298]
- Update to Rust edition 2024 [#299][repo-pr-299]
- Basic Assistant UI [#300][repo-pr-300]
- Refactor integration tests [#301][repo-pr-301]
- Fix missing attachment feature on assistants [#302][repo-pr-302]
- Add assistant avatar support in environment and UI components [#303][repo-pr-303]
- Set up OTEL tracing infrastructure [#304][repo-pr-304]
- Use a shared global PolicyEngine state for less data reloads [#305][repo-pr-305]
- Fix current broken translations [#306][repo-pr-306]
- Add custom .po file formatter + CI check [#307][repo-pr-307]
- Experimental Sharepoint integration [#308][repo-pr-308]
- Extend Helm ouauth2-proxy setup with Redis [#309][repo-pr-309]
- Add resumestream endpoint [#310][repo-pr-310]
- Add base components, storybook additions [#311][repo-pr-311]
- Add share grant system for sharing access to assistants [#312][repo-pr-312]
- Offload file parsing to worker threads [#313][repo-pr-313]
- Don't use chats_latest_message view due to bad performance [#314][repo-pr-314]
- Use file pointers in `generation_input_messages` [#315][repo-pr-315]
- Fix determining default file storage with sharepoint integration [#316][repo-pr-316]
- Extend to assistant [#317][repo-pr-317]
- Add optimistic update cycle [#318][repo-pr-318]
- Add ability to pass image contents to LLM [#319][repo-pr-319]
- Add local setup for tokio-console [#320][repo-pr-320]
- Remove delay for background task cleanup [#321][repo-pr-321]
- Supply environemnt to Langfuse; Fix Langfuse timestamp [#322][repo-pr-322]
- Fix sharing based on user_organization_id not being correctly evaluated [#323][repo-pr-323]
- Fix usage of shared assistant [#324][repo-pr-324]
- Assistant Sharing [#325][repo-pr-325]
- Add support for generating images [#326][repo-pr-326]
- Image gen support [#327][repo-pr-327]
- Update Rust version to 1.91.1 [#328][repo-pr-328]
- Simplify file references provided in recent-chats route [#329][repo-pr-329]
- Add .services.ai.azure.com to allowlist of domains [#330][repo-pr-330]
- Fix image generation randomly breaking if Sharepoint enabled [#331][repo-pr-331]
- Skip OCR on images since we are using image comprehension [#332][repo-pr-332]
- Add table and routes for message feedback [#333][repo-pr-333]
- Add table and routes for message feedback [#334][repo-pr-334]
- Allow forwarding the feedback to Langfuse [#335][repo-pr-335]
- Set deployment version in Helm chart and use for cache invalidation [#336][repo-pr-336]
- Fix issue with keyboard shortcuts [#337][repo-pr-337]
- Fix excessive estimate calls [#338][repo-pr-338]
- Prepare release 0.5.0 [#339][repo-pr-339]

## [0.4.0] - 2025-11-06

### Full list of changes

- Enable edit and rerun in FE [#241][repo-pr-241]
- Add unittests for Helm + extraVolumes/extraVolumeMounts [#245][repo-pr-245]
- Allow chart to provide erato.toml via plaintext + .auto.erato.toml [#246][repo-pr-246]
- Validate helm test suite files JSON schema [#247][repo-pr-247]
- Move sentry config key to integrations [#248][repo-pr-248]
- Add favicon to docs site [#249][repo-pr-249]
- Use shared login state in tests to speed them up [#250][repo-pr-250]
- Support annotations on most resources in Helm chart [#251][repo-pr-251]
- Extend documentation around MCP servers [#252][repo-pr-252]
- Enable telepresence workflow for local cluster [#253][repo-pr-253]
- Add local-auth variant based on Keycloak [#254][repo-pr-254]
- Adjust Helm chart publishing to use proper versioning [#255][repo-pr-255]
- Add local-auth setup using request params + nginx [#256][repo-pr-256]
- Extend config structure to allow for configuring multiple chat providers [#257][repo-pr-257]
- Track used generation_parameters for message [#258][repo-pr-258]
- Extend endpoints to support multiple models/model selection [#259][repo-pr-259]
- Allow for specifying specific model for chat summaries [#260][repo-pr-260]
- Allow to configure model capabilities [#261][repo-pr-261]
- Add support for model_permissions.rules [#262][repo-pr-262]
- Add budget config and endpoint [#263][repo-pr-263]
- Add model selector [#264][repo-pr-264]
- Fix using correct system_prompt according to chat_provider [#265][repo-pr-265]
- Order me/models according to configured priority_order [#266][repo-pr-266]
- Fix token usage not being reported for Azure OpenAI [#267][repo-pr-267]
- Make top and bottom padding on Chat history list item symetrical [#268][repo-pr-268]
- Update Rust to 1.90.0 and cargo-chef to 0.1.73 [#269][repo-pr-269]
- Switch to rmcp as MCP crate [#270][repo-pr-270]
- Refactor setup-dev script to Python [#271][repo-pr-271]
- Add docs for file_storage_providers keys [#272][repo-pr-272]
- Prepare frontend toggles for some features [#273][repo-pr-273]
- Usage indicator [#274][repo-pr-274]
- Remove static limit on ChatInput component [#275][repo-pr-275]
- Add title attribute, adjust language files [#276][repo-pr-276]
- Add mocktail to mock LLM responses [#277][repo-pr-277]
- Add locale i18n mechanism and add German main page [#279][repo-pr-279]
- Add Github button with CTA [#280][repo-pr-280]
- Fix missing language default on relative time information [#282][repo-pr-282]
- Add feature sections to website [#283][repo-pr-283]
- Implement FeatureConfigProvider with Context API [#284][repo-pr-284]
- Add about page to website [#285][repo-pr-285]
- Adjust footnotes style to square brackets [#286][repo-pr-286]
- Add German translations of website pages [#287][repo-pr-287]

## [0.3.1] - 2025-08-27

### Notable changes

#### Features and enhancements

- **Background worker**: Add background worker for deleting old archived chats [#230][repo-pr-230]
- **Chat providers**: Prepare support for multiple chat providers [#236][repo-pr-236]
- **Chat providers**: Add dedicated Azure OpenAI chat provider kind [#232][repo-pr-232]
- **Observability**: Add Langfuse tracing support including user and session metadata [#240][repo-pr-240], [#242][repo-pr-242], [#243][repo-pr-243]
- **Configuration**: Standardize frontend configuration with dedicated `frontend` config section [#231][repo-pr-231]
- **Security**: Add support for TLS connections to PostgreSQL database [#229][repo-pr-229]

#### Bug fixes

- **LLM**: Fix reasoning models not working due to max_completion_tokens parameter [#235][repo-pr-235]

#### Documentation

- **Website**: Add documentation website with basic landing page [#237][repo-pr-237]
- **Configuration**: Add Helm deployment documentation and configuration reference [#238][repo-pr-238], [#239][repo-pr-239]

#### Dependency changes

- **Backend**: Clean up unused backend dependencies [#226][repo-pr-226]
- **Backend**: Upgrade Axum to 0.8.x [#228][repo-pr-228]
- **Backend**: Update genai dependencies to official 0.4.0-alpha.3 release [#233][repo-pr-233], [#234][repo-pr-234]

### Full list of changes

- Clean up unused backend dependencies [#226][repo-pr-226]
- Upgrade Axum to 0.8.x [#228][repo-pr-228]
- Add support for postgres tls [#229][repo-pr-229]
- Add cleanup background worker [#230][repo-pr-230]
- Standardize frontend config [#231][repo-pr-231]
- Add azure_openai chatprovider kind [#232][repo-pr-232]
- Update to less forked version of genai [#233][repo-pr-233]
- Update genai to 0.4.0-alpha.3 [#234][repo-pr-234]
- Fix reasoning models not working due to max_completion_tokens [#235][repo-pr-235]
- Prepare support for multiple chat providers [#236][repo-pr-236]
- Add docs/website with basic landing page [#237][repo-pr-237]
- Add prettier; Basic config docs [#238][repo-pr-238]
- Fill out more documentation [#239][repo-pr-239]
- Add basic Langfuse tracing support [#240][repo-pr-240]
- Add support for specifying a system_prompt via Langfuse [#242][repo-pr-242]
- Add user_id + session_id metadata to Langfuse traces [#243][repo-pr-243]
- Prepare release 0.3.1 [#244][repo-pr-244]

## [0.3.0] - 2025-06-27

### Full list of changes

- Prepare release 0.3.0 [#225][repo-pr-225]

## [0.3.0-rc.2] - 2025-06-27

### Full list of changes

- Set up Github Release as part of release process [#224][repo-pr-224]

## [0.3.0-rc.1] - 2025-06-27

First tagged release

### Full list of changes

- Try to fix ollama-smol build [#23][repo-pr-23]
- Adjust Dockerfile cargo-chef usage to get faster builds [#25][repo-pr-25]
- Add pre-push hook to ask for testing/linting [#26][repo-pr-26]
- Fix tests; Set up backend CLI tool install to be more reproducible [#27][repo-pr-27]
- Do arm64 builds for main docker images [#28][repo-pr-28]
- Adjust local dev Helm setup [#30][repo-pr-30]
- Adjusted frontend build; Added pnpm [#32][repo-pr-32]
- Implement serving of frontend via backend [#33][repo-pr-33]
- Integrate rough outline of SSE message submit route [#34][repo-pr-34]
- Add CI job for linting [#35][repo-pr-35]
- Set up Rust integration tests with per-test DB setup [#36][repo-pr-36]
- Update ChatMessage component with unified controls [#37][repo-pr-37]
- Add prettier check lint step [#38][repo-pr-38]
- Set up OpenAPI codegen for frontend [#39][repo-pr-39]
- Enhance MessageTimestamp component and add tests [#40][repo-pr-40]
- Add basic local development OIDC setup [#41][repo-pr-41]
- Adjust frontend just dev command to start OIDC proxy proxy [#42][repo-pr-42]
- Add /me/profile route that returns back email of authenticated user [#43][repo-pr-43]
- Add configurable local Entra ID setup [#44][repo-pr-44]
- Add chat history [#45][repo-pr-45]
- Implement normalized user profiles on /me/profile endpoint [#46][repo-pr-46]
- Rename backend crate to erato [#47][repo-pr-47]
- Add users table; Add implicit user creation on first request [#48][repo-pr-48]
- Refactor chat types and extend API interfaces [#49][repo-pr-49]
- Update API endpoints from v1 to v1beta [#50][repo-pr-50]
- Chore/db dploy cmd [#52][repo-pr-52]
- Type adjustments / api alignment [#54][repo-pr-54]
- Use hadolint for linting Dockerfiles [#55][repo-pr-55]
- Adjust Helm chart and local k3d setup to use oauth2-proxy [#56][repo-pr-56]
- Use non-namespace service name in erato-local chart [#59][repo-pr-59]
- Add init container for migrations to Helm chart [#60][repo-pr-60]
- Fix all cargo clippy warnings; Add cargo clippy to CI [#61][repo-pr-61]
- Extract user profile upsert into middleware for /me routes [#62][repo-pr-62]
- Add logic to create chat on message submit [#63][repo-pr-63]
- Implement general submit message flow that creates chat and messages [#64][repo-pr-64]
- Integrate LLM for response generation [#65][repo-pr-65]
- Adjust ollama-smol GH actions workflow to also build for arm64 [#66][repo-pr-66]
- Add `just run_local_services` command [#67][repo-pr-67]
- Add check on startup to verify that we are on the latest migration [#68][repo-pr-68]
- Add a backend test step in CI [#69][repo-pr-69]
- Add support for additional headers/request params to support Azure [#70][repo-pr-70]
- Allow for specifying ingress annotations and TLS secret [#71][repo-pr-71]
- Extend Helm chart to allow for specifying backend env/secrets [#72][repo-pr-72]
- Add OpenAPI generation up-to-date check [#73][repo-pr-73]
- Fixes on chat [#74][repo-pr-74]
- Theme adjustments/ File upload preview [#75][repo-pr-75]
- Add recent_chats endpoint [#76][repo-pr-76]
- Extend messages lineage with previous and sibling messages [#77][repo-pr-77]
- Use --retries 2 for flaky db tests [#79][repo-pr-79]
- Add endpoint to get chat messages for chat [#80][repo-pr-80]
- Add regenerate message endpoint [#81][repo-pr-81]
- Enhance ESLint Configuration and Improve Code Quality [#82][repo-pr-82]
- Add one-off chat topic summary at start of chat [#83][repo-pr-83]
- Update chat functionality and improve session management [#85][repo-pr-85]
- Add statistics and load more options [#86][repo-pr-86]
- Switch to latest git version of sqlx [#87][repo-pr-87]
- Check whether DB schema is up-to-date in CI [#88][repo-pr-88]
- Use 10 last messages as message history and save the used input [#89][repo-pr-89]
- Add non-persistent file upload endpoint [#90][repo-pr-90]
- Refactor component structure [#92][repo-pr-92]
- Fix refactor issues [#93][repo-pr-93]
- Eslint tailwind, mobile friendly buttons [#94][repo-pr-94]
- Navigation persistence, performance optimization [#95][repo-pr-95]
- File uploads [#96][repo-pr-96]
- Toggle sidebar on mobile [#97][repo-pr-97]
- Add support for specifying imagePullSecrets in Helm chart [#98][repo-pr-98]
- Add script to publish dev release of erato Helm chart [#100][repo-pr-100]
- Use standard recommended labels in Helm chart [#101][repo-pr-101]
- Set up optional sentry integration [#102][repo-pr-102]
- Capture errors produced in streaming routes [#103][repo-pr-103]
- Add SENTRY_DEBUG envvar [#104][repo-pr-104]
- Add bitnami common chart as dependency [#105][repo-pr-105]
- Add script to run MinIO for local object storage [#106][repo-pr-106]
- Add ENVIRONMENT envvar [#108][repo-pr-108]
- Adjust clippy to check multiple feature flag configurations [#109][repo-pr-109]
- Add support for configuring and using S3 compatible file/Azure blob storage [#110][repo-pr-110]
- Add file_uploads table to persist file metadata [#111][repo-pr-111]
- Turn file_upload test back on [#112][repo-pr-112]
- Bump docker/build-push-action to v6.15.0 [#113][repo-pr-113]
- Attempt to switch from gha to registry docker build cache [#114][repo-pr-114]
- Use attached files in generation of messages [#115][repo-pr-115]
- Add possibility to provide erato.toml via secret [#116][repo-pr-116]
- Fix missing libtesseract dependency in app Dockerfile [#117][repo-pr-117]
- Add ability to edit existing messages [#118][repo-pr-118]
- Add manual chat creation endpoint [#119][repo-pr-119]
- Add files GET endpoint [#120][repo-pr-120]
- Refactor/recreate hook system [#121][repo-pr-121]
- Add custom theming support and welcome screen [#122][repo-pr-122]
- Try serving static-dynamic next.js pages [#123][repo-pr-123]
- Deactivate presign capability check [#124][repo-pr-124]
- Add basic e2e test setup with playwright [#125][repo-pr-125]
- Fix default dark/light mode [#126][repo-pr-126]
- Feat/#127 more theme modes [#127][repo-pr-127]
- Add endpoint to archive a chat [#129][repo-pr-129]
- Add endpoint for estimating token usage [#130][repo-pr-130]
- Replace usage of process.env. with window. injectable vars [#131][repo-pr-131]
- Fix wrong OpenAPI route for archive endpoint; archived_at in response [#135][repo-pr-135]
- Implement chat archiving functionality [#138][repo-pr-138]
- Add context size warning [#141][repo-pr-141]
- Strip null character from messages submitted to postgres [#146][repo-pr-146]
- Add support for configuring a system prompt [#147][repo-pr-147]
- Enhance theme system with system mode and UI improvements [#148][repo-pr-148]
- Upgrade sqlx to 0.8.5 [#149][repo-pr-149]
- Keep chat component mounted across page reloads [#150][repo-pr-150]
- Save assistant message before starting generation [#151][repo-pr-151]
- Add mechanism to set additional frontend environment [#152][repo-pr-152]
- Add markown rendering of theme description [#153][repo-pr-153]
- Refactor Logo component and improve logo path logic [#154][repo-pr-154]
- Also trigger summary generation for pre-created chat [#157][repo-pr-157]
- Add general support for tool calling via MCP servers [#159][repo-pr-159]
- Enhance UI and improve scrolling functionality [#161][repo-pr-161]
- Switch to native SSE implementation instead of mcp-proxy [#162][repo-pr-162]
- Add tool call display functionality [#163][repo-pr-163]
- Enhance chat navigation and debugging [#165][repo-pr-165]
- General refactor from Next.js to vite + react-router [#167][repo-pr-167]
- Fix JSON cast errror in down migration 0008 [#168][repo-pr-168]
- Don't submit empty tool list to prevent halucinations [#171][repo-pr-171]
- Fix mixed up display of Avatar between user and assistant [#172][repo-pr-172]
- Fix missing @storybook/addon-actions dep breaking local lint [#173][repo-pr-173]
- Serve no-cache headers for HTML responses [#174][repo-pr-174]
- Revert local frontend dev setup to correct variant [#175][repo-pr-175]
- Prepare e2e test suite for running it nightly [#176][repo-pr-176]
- Remove old peknow naming in /infrastructure; Clean up README [#177][repo-pr-177]
- Make k3d cluster easier to upgrade; Add --build-local;--wait flags [#178][repo-pr-178]
- Bump olllama to 0.9.0; Switch to qwen3:0.6b for ollama-smol [#179][repo-pr-179]
- Add i18n support with Lingui [#181][repo-pr-181]
- Fix bundling of lingui message catalogues [#182][repo-pr-182]
- Implement session-only locale detection and testing [#183][repo-pr-183]
- Archive bug - message handling for null chatId scenarios [#184][repo-pr-184]
- Auto-focus main chat input on page load [#185][repo-pr-185]
- Fix locale detection if browser provides long language tag [#186][repo-pr-186]
- Add e2e tests for GH actions [#188][repo-pr-188]
- Add azurite to local cluster setup; Add test for file upload [#189][repo-pr-189]
- Add support for normal OpenAI API [#190][repo-pr-190]
- Add test for basic chat submission [#191][repo-pr-191]
- Set up querying of permissions [#194][repo-pr-194]
- Add AGPL-3.0-only license to repository [#195][repo-pr-195]
- Simplify sidebar history items [#196][repo-pr-196]
- Add support for discoverign additional *.auto.erato.toml configs [#200][repo-pr-200]
- Replace custom and Heroicons with Iconoir icons [#201][repo-pr-201]
- Add polnish and spanish [#202][repo-pr-202]
- Improve handling of null chatId scenarios [#203][repo-pr-203]
- Fix scrolling interrupt interaction [#204][repo-pr-204]
- Don't check in compiled lingui files; Don't extract with lineno [#208][repo-pr-208]
- Set up generation of big test PDFs [#209][repo-pr-209]
- Add simple search on titles [#210][repo-pr-210]
- Show error message for too big file upload [#211][repo-pr-211]
- Make page title suffix translatable / customizable [#213][repo-pr-213]
- Add frontend tests to CI tests [#214][repo-pr-214]
- Increase file upload timeout in test [#215][repo-pr-215]
- Enable loading of custom-theme locales [#216][repo-pr-216]
- Adjust CI Rust cache usage [#218][repo-pr-218]
- Update Rust to 1.87.0 [#219][repo-pr-219]
- Refactor frontend configuration and localization [#220][repo-pr-220]
- Add generated translation files in themes to gitignore [#221][repo-pr-221]
- Fix file contents being emitted from history after first message [#222][repo-pr-222]
- Add scripts for release process [#223][repo-pr-223]


[repo-pr-23]: https://github.com/EratoLab/erato/pull/23
[repo-pr-25]: https://github.com/EratoLab/erato/pull/25
[repo-pr-26]: https://github.com/EratoLab/erato/pull/26
[repo-pr-27]: https://github.com/EratoLab/erato/pull/27
[repo-pr-28]: https://github.com/EratoLab/erato/pull/28
[repo-pr-30]: https://github.com/EratoLab/erato/pull/30
[repo-pr-32]: https://github.com/EratoLab/erato/pull/32
[repo-pr-33]: https://github.com/EratoLab/erato/pull/33
[repo-pr-34]: https://github.com/EratoLab/erato/pull/34
[repo-pr-35]: https://github.com/EratoLab/erato/pull/35
[repo-pr-36]: https://github.com/EratoLab/erato/pull/36
[repo-pr-37]: https://github.com/EratoLab/erato/pull/37
[repo-pr-38]: https://github.com/EratoLab/erato/pull/38
[repo-pr-39]: https://github.com/EratoLab/erato/pull/39
[repo-pr-40]: https://github.com/EratoLab/erato/pull/40
[repo-pr-41]: https://github.com/EratoLab/erato/pull/41
[repo-pr-42]: https://github.com/EratoLab/erato/pull/42
[repo-pr-43]: https://github.com/EratoLab/erato/pull/43
[repo-pr-44]: https://github.com/EratoLab/erato/pull/44
[repo-pr-45]: https://github.com/EratoLab/erato/pull/45
[repo-pr-46]: https://github.com/EratoLab/erato/pull/46
[repo-pr-47]: https://github.com/EratoLab/erato/pull/47
[repo-pr-48]: https://github.com/EratoLab/erato/pull/48
[repo-pr-49]: https://github.com/EratoLab/erato/pull/49
[repo-pr-50]: https://github.com/EratoLab/erato/pull/50
[repo-pr-52]: https://github.com/EratoLab/erato/pull/52
[repo-pr-54]: https://github.com/EratoLab/erato/pull/54
[repo-pr-55]: https://github.com/EratoLab/erato/pull/55
[repo-pr-56]: https://github.com/EratoLab/erato/pull/56
[repo-pr-59]: https://github.com/EratoLab/erato/pull/59
[repo-pr-60]: https://github.com/EratoLab/erato/pull/60
[repo-pr-61]: https://github.com/EratoLab/erato/pull/61
[repo-pr-62]: https://github.com/EratoLab/erato/pull/62
[repo-pr-63]: https://github.com/EratoLab/erato/pull/63
[repo-pr-64]: https://github.com/EratoLab/erato/pull/64
[repo-pr-65]: https://github.com/EratoLab/erato/pull/65
[repo-pr-66]: https://github.com/EratoLab/erato/pull/66
[repo-pr-67]: https://github.com/EratoLab/erato/pull/67
[repo-pr-68]: https://github.com/EratoLab/erato/pull/68
[repo-pr-69]: https://github.com/EratoLab/erato/pull/69
[repo-pr-70]: https://github.com/EratoLab/erato/pull/70
[repo-pr-71]: https://github.com/EratoLab/erato/pull/71
[repo-pr-72]: https://github.com/EratoLab/erato/pull/72
[repo-pr-73]: https://github.com/EratoLab/erato/pull/73
[repo-pr-74]: https://github.com/EratoLab/erato/pull/74
[repo-pr-75]: https://github.com/EratoLab/erato/pull/75
[repo-pr-76]: https://github.com/EratoLab/erato/pull/76
[repo-pr-77]: https://github.com/EratoLab/erato/pull/77
[repo-pr-79]: https://github.com/EratoLab/erato/pull/79
[repo-pr-80]: https://github.com/EratoLab/erato/pull/80
[repo-pr-81]: https://github.com/EratoLab/erato/pull/81
[repo-pr-82]: https://github.com/EratoLab/erato/pull/82
[repo-pr-83]: https://github.com/EratoLab/erato/pull/83
[repo-pr-85]: https://github.com/EratoLab/erato/pull/85
[repo-pr-86]: https://github.com/EratoLab/erato/pull/86
[repo-pr-87]: https://github.com/EratoLab/erato/pull/87
[repo-pr-88]: https://github.com/EratoLab/erato/pull/88
[repo-pr-89]: https://github.com/EratoLab/erato/pull/89
[repo-pr-90]: https://github.com/EratoLab/erato/pull/90
[repo-pr-92]: https://github.com/EratoLab/erato/pull/92
[repo-pr-93]: https://github.com/EratoLab/erato/pull/93
[repo-pr-94]: https://github.com/EratoLab/erato/pull/94
[repo-pr-95]: https://github.com/EratoLab/erato/pull/95
[repo-pr-96]: https://github.com/EratoLab/erato/pull/96
[repo-pr-97]: https://github.com/EratoLab/erato/pull/97
[repo-pr-98]: https://github.com/EratoLab/erato/pull/98
[repo-pr-100]: https://github.com/EratoLab/erato/pull/100
[repo-pr-101]: https://github.com/EratoLab/erato/pull/101
[repo-pr-102]: https://github.com/EratoLab/erato/pull/102
[repo-pr-103]: https://github.com/EratoLab/erato/pull/103
[repo-pr-104]: https://github.com/EratoLab/erato/pull/104
[repo-pr-105]: https://github.com/EratoLab/erato/pull/105
[repo-pr-106]: https://github.com/EratoLab/erato/pull/106
[repo-pr-108]: https://github.com/EratoLab/erato/pull/108
[repo-pr-109]: https://github.com/EratoLab/erato/pull/109
[repo-pr-110]: https://github.com/EratoLab/erato/pull/110
[repo-pr-111]: https://github.com/EratoLab/erato/pull/111
[repo-pr-112]: https://github.com/EratoLab/erato/pull/112
[repo-pr-113]: https://github.com/EratoLab/erato/pull/113
[repo-pr-114]: https://github.com/EratoLab/erato/pull/114
[repo-pr-115]: https://github.com/EratoLab/erato/pull/115
[repo-pr-116]: https://github.com/EratoLab/erato/pull/116
[repo-pr-117]: https://github.com/EratoLab/erato/pull/117
[repo-pr-118]: https://github.com/EratoLab/erato/pull/118
[repo-pr-119]: https://github.com/EratoLab/erato/pull/119
[repo-pr-120]: https://github.com/EratoLab/erato/pull/120
[repo-pr-121]: https://github.com/EratoLab/erato/pull/121
[repo-pr-122]: https://github.com/EratoLab/erato/pull/122
[repo-pr-123]: https://github.com/EratoLab/erato/pull/123
[repo-pr-124]: https://github.com/EratoLab/erato/pull/124
[repo-pr-125]: https://github.com/EratoLab/erato/pull/125
[repo-pr-126]: https://github.com/EratoLab/erato/pull/126
[repo-pr-127]: https://github.com/EratoLab/erato/pull/127
[repo-pr-129]: https://github.com/EratoLab/erato/pull/129
[repo-pr-130]: https://github.com/EratoLab/erato/pull/130
[repo-pr-131]: https://github.com/EratoLab/erato/pull/131
[repo-pr-135]: https://github.com/EratoLab/erato/pull/135
[repo-pr-138]: https://github.com/EratoLab/erato/pull/138
[repo-pr-141]: https://github.com/EratoLab/erato/pull/141
[repo-pr-146]: https://github.com/EratoLab/erato/pull/146
[repo-pr-147]: https://github.com/EratoLab/erato/pull/147
[repo-pr-148]: https://github.com/EratoLab/erato/pull/148
[repo-pr-149]: https://github.com/EratoLab/erato/pull/149
[repo-pr-150]: https://github.com/EratoLab/erato/pull/150
[repo-pr-151]: https://github.com/EratoLab/erato/pull/151
[repo-pr-152]: https://github.com/EratoLab/erato/pull/152
[repo-pr-153]: https://github.com/EratoLab/erato/pull/153
[repo-pr-154]: https://github.com/EratoLab/erato/pull/154
[repo-pr-157]: https://github.com/EratoLab/erato/pull/157
[repo-pr-159]: https://github.com/EratoLab/erato/pull/159
[repo-pr-161]: https://github.com/EratoLab/erato/pull/161
[repo-pr-162]: https://github.com/EratoLab/erato/pull/162
[repo-pr-163]: https://github.com/EratoLab/erato/pull/163
[repo-pr-165]: https://github.com/EratoLab/erato/pull/165
[repo-pr-167]: https://github.com/EratoLab/erato/pull/167
[repo-pr-168]: https://github.com/EratoLab/erato/pull/168
[repo-pr-171]: https://github.com/EratoLab/erato/pull/171
[repo-pr-172]: https://github.com/EratoLab/erato/pull/172
[repo-pr-173]: https://github.com/EratoLab/erato/pull/173
[repo-pr-174]: https://github.com/EratoLab/erato/pull/174
[repo-pr-175]: https://github.com/EratoLab/erato/pull/175
[repo-pr-176]: https://github.com/EratoLab/erato/pull/176
[repo-pr-177]: https://github.com/EratoLab/erato/pull/177
[repo-pr-178]: https://github.com/EratoLab/erato/pull/178
[repo-pr-179]: https://github.com/EratoLab/erato/pull/179
[repo-pr-181]: https://github.com/EratoLab/erato/pull/181
[repo-pr-182]: https://github.com/EratoLab/erato/pull/182
[repo-pr-183]: https://github.com/EratoLab/erato/pull/183
[repo-pr-184]: https://github.com/EratoLab/erato/pull/184
[repo-pr-185]: https://github.com/EratoLab/erato/pull/185
[repo-pr-186]: https://github.com/EratoLab/erato/pull/186
[repo-pr-188]: https://github.com/EratoLab/erato/pull/188
[repo-pr-189]: https://github.com/EratoLab/erato/pull/189
[repo-pr-190]: https://github.com/EratoLab/erato/pull/190
[repo-pr-191]: https://github.com/EratoLab/erato/pull/191
[repo-pr-194]: https://github.com/EratoLab/erato/pull/194
[repo-pr-195]: https://github.com/EratoLab/erato/pull/195
[repo-pr-196]: https://github.com/EratoLab/erato/pull/196
[repo-pr-200]: https://github.com/EratoLab/erato/pull/200
[repo-pr-201]: https://github.com/EratoLab/erato/pull/201
[repo-pr-202]: https://github.com/EratoLab/erato/pull/202
[repo-pr-203]: https://github.com/EratoLab/erato/pull/203
[repo-pr-204]: https://github.com/EratoLab/erato/pull/204
[repo-pr-208]: https://github.com/EratoLab/erato/pull/208
[repo-pr-209]: https://github.com/EratoLab/erato/pull/209
[repo-pr-210]: https://github.com/EratoLab/erato/pull/210
[repo-pr-211]: https://github.com/EratoLab/erato/pull/211
[repo-pr-213]: https://github.com/EratoLab/erato/pull/213
[repo-pr-214]: https://github.com/EratoLab/erato/pull/214
[repo-pr-215]: https://github.com/EratoLab/erato/pull/215
[repo-pr-216]: https://github.com/EratoLab/erato/pull/216
[repo-pr-218]: https://github.com/EratoLab/erato/pull/218
[repo-pr-219]: https://github.com/EratoLab/erato/pull/219
[repo-pr-220]: https://github.com/EratoLab/erato/pull/220
[repo-pr-221]: https://github.com/EratoLab/erato/pull/221
[repo-pr-222]: https://github.com/EratoLab/erato/pull/222
[repo-pr-223]: https://github.com/EratoLab/erato/pull/223
[repo-pr-224]: https://github.com/EratoLab/erato/pull/224
[repo-pr-225]: https://github.com/EratoLab/erato/pull/225
[repo-pr-226]: https://github.com/EratoLab/erato/pull/226
[repo-pr-228]: https://github.com/EratoLab/erato/pull/228
[repo-pr-229]: https://github.com/EratoLab/erato/pull/229
[repo-pr-230]: https://github.com/EratoLab/erato/pull/230
[repo-pr-231]: https://github.com/EratoLab/erato/pull/231
[repo-pr-232]: https://github.com/EratoLab/erato/pull/232
[repo-pr-233]: https://github.com/EratoLab/erato/pull/233
[repo-pr-234]: https://github.com/EratoLab/erato/pull/234
[repo-pr-235]: https://github.com/EratoLab/erato/pull/235
[repo-pr-236]: https://github.com/EratoLab/erato/pull/236
[repo-pr-237]: https://github.com/EratoLab/erato/pull/237
[repo-pr-238]: https://github.com/EratoLab/erato/pull/238
[repo-pr-239]: https://github.com/EratoLab/erato/pull/239
[repo-pr-240]: https://github.com/EratoLab/erato/pull/240
[repo-pr-241]: https://github.com/EratoLab/erato/pull/241
[repo-pr-242]: https://github.com/EratoLab/erato/pull/242
[repo-pr-243]: https://github.com/EratoLab/erato/pull/243
[repo-pr-244]: https://github.com/EratoLab/erato/pull/244
[repo-pr-245]: https://github.com/EratoLab/erato/pull/245
[repo-pr-246]: https://github.com/EratoLab/erato/pull/246
[repo-pr-247]: https://github.com/EratoLab/erato/pull/247
[repo-pr-248]: https://github.com/EratoLab/erato/pull/248
[repo-pr-249]: https://github.com/EratoLab/erato/pull/249
[repo-pr-250]: https://github.com/EratoLab/erato/pull/250
[repo-pr-251]: https://github.com/EratoLab/erato/pull/251
[repo-pr-252]: https://github.com/EratoLab/erato/pull/252
[repo-pr-253]: https://github.com/EratoLab/erato/pull/253
[repo-pr-254]: https://github.com/EratoLab/erato/pull/254
[repo-pr-255]: https://github.com/EratoLab/erato/pull/255
[repo-pr-256]: https://github.com/EratoLab/erato/pull/256
[repo-pr-257]: https://github.com/EratoLab/erato/pull/257
[repo-pr-258]: https://github.com/EratoLab/erato/pull/258
[repo-pr-259]: https://github.com/EratoLab/erato/pull/259
[repo-pr-260]: https://github.com/EratoLab/erato/pull/260
[repo-pr-261]: https://github.com/EratoLab/erato/pull/261
[repo-pr-262]: https://github.com/EratoLab/erato/pull/262
[repo-pr-263]: https://github.com/EratoLab/erato/pull/263
[repo-pr-264]: https://github.com/EratoLab/erato/pull/264
[repo-pr-265]: https://github.com/EratoLab/erato/pull/265
[repo-pr-266]: https://github.com/EratoLab/erato/pull/266
[repo-pr-267]: https://github.com/EratoLab/erato/pull/267
[repo-pr-268]: https://github.com/EratoLab/erato/pull/268
[repo-pr-269]: https://github.com/EratoLab/erato/pull/269
[repo-pr-270]: https://github.com/EratoLab/erato/pull/270
[repo-pr-271]: https://github.com/EratoLab/erato/pull/271
[repo-pr-272]: https://github.com/EratoLab/erato/pull/272
[repo-pr-273]: https://github.com/EratoLab/erato/pull/273
[repo-pr-274]: https://github.com/EratoLab/erato/pull/274
[repo-pr-275]: https://github.com/EratoLab/erato/pull/275
[repo-pr-276]: https://github.com/EratoLab/erato/pull/276
[repo-pr-277]: https://github.com/EratoLab/erato/pull/277
[repo-pr-279]: https://github.com/EratoLab/erato/pull/279
[repo-pr-280]: https://github.com/EratoLab/erato/pull/280
[repo-pr-281]: https://github.com/EratoLab/erato/pull/281
[repo-pr-282]: https://github.com/EratoLab/erato/pull/282
[repo-pr-283]: https://github.com/EratoLab/erato/pull/283
[repo-pr-284]: https://github.com/EratoLab/erato/pull/284
[repo-pr-285]: https://github.com/EratoLab/erato/pull/285
[repo-pr-286]: https://github.com/EratoLab/erato/pull/286
[repo-pr-287]: https://github.com/EratoLab/erato/pull/287
[repo-pr-288]: https://github.com/EratoLab/erato/pull/288
[repo-pr-289]: https://github.com/EratoLab/erato/pull/289
[repo-pr-290]: https://github.com/EratoLab/erato/pull/290
[repo-pr-291]: https://github.com/EratoLab/erato/pull/291
[repo-pr-292]: https://github.com/EratoLab/erato/pull/292
[repo-pr-293]: https://github.com/EratoLab/erato/pull/293
[repo-pr-294]: https://github.com/EratoLab/erato/pull/294
[repo-pr-295]: https://github.com/EratoLab/erato/pull/295
[repo-pr-296]: https://github.com/EratoLab/erato/pull/296
[repo-pr-297]: https://github.com/EratoLab/erato/pull/297
[repo-pr-298]: https://github.com/EratoLab/erato/pull/298
[repo-pr-299]: https://github.com/EratoLab/erato/pull/299
[repo-pr-300]: https://github.com/EratoLab/erato/pull/300
[repo-pr-301]: https://github.com/EratoLab/erato/pull/301
[repo-pr-302]: https://github.com/EratoLab/erato/pull/302
[repo-pr-303]: https://github.com/EratoLab/erato/pull/303
[repo-pr-304]: https://github.com/EratoLab/erato/pull/304
[repo-pr-305]: https://github.com/EratoLab/erato/pull/305
[repo-pr-306]: https://github.com/EratoLab/erato/pull/306
[repo-pr-307]: https://github.com/EratoLab/erato/pull/307
[repo-pr-308]: https://github.com/EratoLab/erato/pull/308
[repo-pr-309]: https://github.com/EratoLab/erato/pull/309
[repo-pr-310]: https://github.com/EratoLab/erato/pull/310
[repo-pr-311]: https://github.com/EratoLab/erato/pull/311
[repo-pr-312]: https://github.com/EratoLab/erato/pull/312
[repo-pr-313]: https://github.com/EratoLab/erato/pull/313
[repo-pr-314]: https://github.com/EratoLab/erato/pull/314
[repo-pr-315]: https://github.com/EratoLab/erato/pull/315
[repo-pr-316]: https://github.com/EratoLab/erato/pull/316
[repo-pr-317]: https://github.com/EratoLab/erato/pull/317
[repo-pr-318]: https://github.com/EratoLab/erato/pull/318
[repo-pr-319]: https://github.com/EratoLab/erato/pull/319
[repo-pr-320]: https://github.com/EratoLab/erato/pull/320
[repo-pr-321]: https://github.com/EratoLab/erato/pull/321
[repo-pr-322]: https://github.com/EratoLab/erato/pull/322
[repo-pr-323]: https://github.com/EratoLab/erato/pull/323
[repo-pr-324]: https://github.com/EratoLab/erato/pull/324
[repo-pr-325]: https://github.com/EratoLab/erato/pull/325
[repo-pr-326]: https://github.com/EratoLab/erato/pull/326
[repo-pr-327]: https://github.com/EratoLab/erato/pull/327
[repo-pr-328]: https://github.com/EratoLab/erato/pull/328
[repo-pr-329]: https://github.com/EratoLab/erato/pull/329
[repo-pr-330]: https://github.com/EratoLab/erato/pull/330
[repo-pr-331]: https://github.com/EratoLab/erato/pull/331
[repo-pr-332]: https://github.com/EratoLab/erato/pull/332
[repo-pr-333]: https://github.com/EratoLab/erato/pull/333
[repo-pr-334]: https://github.com/EratoLab/erato/pull/334
[repo-pr-335]: https://github.com/EratoLab/erato/pull/335
[repo-pr-336]: https://github.com/EratoLab/erato/pull/336
[repo-pr-337]: https://github.com/EratoLab/erato/pull/337
[repo-pr-338]: https://github.com/EratoLab/erato/pull/338
[repo-pr-339]: https://github.com/EratoLab/erato/pull/339
[repo-pr-340]: https://github.com/EratoLab/erato/pull/340
[repo-pr-341]: https://github.com/EratoLab/erato/pull/341
[repo-pr-342]: https://github.com/EratoLab/erato/pull/342
[repo-pr-343]: https://github.com/EratoLab/erato/pull/343
[repo-pr-344]: https://github.com/EratoLab/erato/pull/344
[repo-pr-345]: https://github.com/EratoLab/erato/pull/345
[repo-pr-346]: https://github.com/EratoLab/erato/pull/346
[repo-pr-348]: https://github.com/EratoLab/erato/pull/348
[repo-pr-349]: https://github.com/EratoLab/erato/pull/349
[repo-pr-350]: https://github.com/EratoLab/erato/pull/350
[repo-pr-351]: https://github.com/EratoLab/erato/pull/351
[repo-pr-352]: https://github.com/EratoLab/erato/pull/352
[repo-pr-353]: https://github.com/EratoLab/erato/pull/353
[repo-pr-354]: https://github.com/EratoLab/erato/pull/354
[repo-pr-355]: https://github.com/EratoLab/erato/pull/355
[repo-pr-356]: https://github.com/EratoLab/erato/pull/356
[repo-pr-357]: https://github.com/EratoLab/erato/pull/357
[repo-pr-358]: https://github.com/EratoLab/erato/pull/358
[repo-pr-359]: https://github.com/EratoLab/erato/pull/359
[repo-pr-360]: https://github.com/EratoLab/erato/pull/360
[repo-pr-361]: https://github.com/EratoLab/erato/pull/361
[repo-pr-362]: https://github.com/EratoLab/erato/pull/362
[repo-pr-363]: https://github.com/EratoLab/erato/pull/363
[repo-pr-364]: https://github.com/EratoLab/erato/pull/364
[repo-pr-366]: https://github.com/EratoLab/erato/pull/366
[repo-pr-367]: https://github.com/EratoLab/erato/pull/367
[repo-pr-368]: https://github.com/EratoLab/erato/pull/368
[repo-pr-369]: https://github.com/EratoLab/erato/pull/369
[repo-pr-370]: https://github.com/EratoLab/erato/pull/370
[repo-pr-371]: https://github.com/EratoLab/erato/pull/371
[repo-pr-372]: https://github.com/EratoLab/erato/pull/372
[repo-pr-373]: https://github.com/EratoLab/erato/pull/373
[repo-pr-375]: https://github.com/EratoLab/erato/pull/375
[repo-pr-376]: https://github.com/EratoLab/erato/pull/376
[repo-pr-377]: https://github.com/EratoLab/erato/pull/377
[repo-pr-379]: https://github.com/EratoLab/erato/pull/379
[repo-pr-380]: https://github.com/EratoLab/erato/pull/380
[repo-pr-381]: https://github.com/EratoLab/erato/pull/381
[repo-pr-382]: https://github.com/EratoLab/erato/pull/382
[repo-pr-383]: https://github.com/EratoLab/erato/pull/383
[repo-pr-384]: https://github.com/EratoLab/erato/pull/384
[repo-pr-385]: https://github.com/EratoLab/erato/pull/385
[repo-pr-386]: https://github.com/EratoLab/erato/pull/386
[repo-pr-387]: https://github.com/EratoLab/erato/pull/387
[repo-pr-388]: https://github.com/EratoLab/erato/pull/388
[repo-pr-389]: https://github.com/EratoLab/erato/pull/389
[repo-pr-390]: https://github.com/EratoLab/erato/pull/390
[repo-pr-391]: https://github.com/EratoLab/erato/pull/391
[repo-pr-392]: https://github.com/EratoLab/erato/pull/392
[repo-pr-393]: https://github.com/EratoLab/erato/pull/393
[repo-pr-394]: https://github.com/EratoLab/erato/pull/394
[repo-pr-395]: https://github.com/EratoLab/erato/pull/395
[repo-pr-396]: https://github.com/EratoLab/erato/pull/396
[repo-pr-397]: https://github.com/EratoLab/erato/pull/397
[repo-pr-398]: https://github.com/EratoLab/erato/pull/398
[repo-pr-399]: https://github.com/EratoLab/erato/pull/399
[repo-pr-400]: https://github.com/EratoLab/erato/pull/400
[repo-pr-401]: https://github.com/EratoLab/erato/pull/401
[repo-pr-402]: https://github.com/EratoLab/erato/pull/402
[repo-pr-403]: https://github.com/EratoLab/erato/pull/403
[repo-pr-404]: https://github.com/EratoLab/erato/pull/404
[repo-pr-405]: https://github.com/EratoLab/erato/pull/405
[repo-pr-406]: https://github.com/EratoLab/erato/pull/406
[repo-pr-407]: https://github.com/EratoLab/erato/pull/407
[repo-pr-408]: https://github.com/EratoLab/erato/pull/408
[repo-pr-409]: https://github.com/EratoLab/erato/pull/409
[repo-pr-410]: https://github.com/EratoLab/erato/pull/410
[repo-pr-411]: https://github.com/EratoLab/erato/pull/411
[repo-pr-412]: https://github.com/EratoLab/erato/pull/412
[repo-pr-413]: https://github.com/EratoLab/erato/pull/413
[repo-pr-414]: https://github.com/EratoLab/erato/pull/414
[repo-pr-415]: https://github.com/EratoLab/erato/pull/415
[repo-pr-416]: https://github.com/EratoLab/erato/pull/416
[repo-pr-417]: https://github.com/EratoLab/erato/pull/417
[repo-pr-418]: https://github.com/EratoLab/erato/pull/418
[repo-pr-419]: https://github.com/EratoLab/erato/pull/419
[repo-pr-420]: https://github.com/EratoLab/erato/pull/420
[repo-pr-421]: https://github.com/EratoLab/erato/pull/421
[repo-pr-422]: https://github.com/EratoLab/erato/pull/422
[repo-pr-423]: https://github.com/EratoLab/erato/pull/423
[repo-pr-424]: https://github.com/EratoLab/erato/pull/424
[repo-pr-425]: https://github.com/EratoLab/erato/pull/425
[repo-pr-426]: https://github.com/EratoLab/erato/pull/426
[repo-pr-427]: https://github.com/EratoLab/erato/pull/427
[repo-pr-428]: https://github.com/EratoLab/erato/pull/428
[repo-pr-429]: https://github.com/EratoLab/erato/pull/429
[repo-pr-430]: https://github.com/EratoLab/erato/pull/430
[repo-pr-431]: https://github.com/EratoLab/erato/pull/431
[repo-pr-432]: https://github.com/EratoLab/erato/pull/432
[repo-pr-433]: https://github.com/EratoLab/erato/pull/433
[repo-pr-434]: https://github.com/EratoLab/erato/pull/434
[repo-pr-435]: https://github.com/EratoLab/erato/pull/435
[repo-pr-436]: https://github.com/EratoLab/erato/pull/436
[repo-pr-437]: https://github.com/EratoLab/erato/pull/437
[repo-pr-438]: https://github.com/EratoLab/erato/pull/438
[repo-pr-439]: https://github.com/EratoLab/erato/pull/439
[repo-pr-440]: https://github.com/EratoLab/erato/pull/440
[repo-pr-441]: https://github.com/EratoLab/erato/pull/441
[repo-pr-442]: https://github.com/EratoLab/erato/pull/442
[repo-pr-443]: https://github.com/EratoLab/erato/pull/443
[repo-pr-444]: https://github.com/EratoLab/erato/pull/444
[repo-pr-445]: https://github.com/EratoLab/erato/pull/445
[repo-pr-446]: https://github.com/EratoLab/erato/pull/446
[repo-pr-447]: https://github.com/EratoLab/erato/pull/447
[repo-pr-448]: https://github.com/EratoLab/erato/pull/448
[repo-pr-449]: https://github.com/EratoLab/erato/pull/449
[repo-pr-450]: https://github.com/EratoLab/erato/pull/450
[repo-pr-451]: https://github.com/EratoLab/erato/pull/451
[repo-pr-452]: https://github.com/EratoLab/erato/pull/452
[repo-pr-453]: https://github.com/EratoLab/erato/pull/453
[repo-pr-454]: https://github.com/EratoLab/erato/pull/454
[repo-pr-455]: https://github.com/EratoLab/erato/pull/455
[repo-pr-456]: https://github.com/EratoLab/erato/pull/456
[repo-pr-457]: https://github.com/EratoLab/erato/pull/457
[repo-pr-458]: https://github.com/EratoLab/erato/pull/458
[repo-pr-459]: https://github.com/EratoLab/erato/pull/459
[repo-pr-460]: https://github.com/EratoLab/erato/pull/460
[repo-pr-461]: https://github.com/EratoLab/erato/pull/461
[repo-pr-462]: https://github.com/EratoLab/erato/pull/462
[repo-pr-463]: https://github.com/EratoLab/erato/pull/463
[repo-pr-464]: https://github.com/EratoLab/erato/pull/464
[repo-pr-465]: https://github.com/EratoLab/erato/pull/465
[repo-pr-466]: https://github.com/EratoLab/erato/pull/466
[repo-pr-467]: https://github.com/EratoLab/erato/pull/467
[repo-pr-468]: https://github.com/EratoLab/erato/pull/468
[repo-pr-469]: https://github.com/EratoLab/erato/pull/469
[repo-pr-470]: https://github.com/EratoLab/erato/pull/470
[repo-pr-471]: https://github.com/EratoLab/erato/pull/471
[repo-pr-472]: https://github.com/EratoLab/erato/pull/472
[repo-pr-473]: https://github.com/EratoLab/erato/pull/473
[repo-pr-474]: https://github.com/EratoLab/erato/pull/474
[repo-pr-475]: https://github.com/EratoLab/erato/pull/475
[repo-pr-476]: https://github.com/EratoLab/erato/pull/476
[repo-pr-477]: https://github.com/EratoLab/erato/pull/477
[repo-pr-478]: https://github.com/EratoLab/erato/pull/478
[repo-pr-479]: https://github.com/EratoLab/erato/pull/479
[repo-pr-480]: https://github.com/EratoLab/erato/pull/480
[repo-pr-481]: https://github.com/EratoLab/erato/pull/481
[repo-pr-482]: https://github.com/EratoLab/erato/pull/482
[repo-pr-483]: https://github.com/EratoLab/erato/pull/483
[repo-pr-484]: https://github.com/EratoLab/erato/pull/484
[repo-pr-485]: https://github.com/EratoLab/erato/pull/485
[repo-pr-486]: https://github.com/EratoLab/erato/pull/486
[repo-pr-487]: https://github.com/EratoLab/erato/pull/487
[repo-pr-488]: https://github.com/EratoLab/erato/pull/488
[repo-pr-489]: https://github.com/EratoLab/erato/pull/489
[repo-pr-490]: https://github.com/EratoLab/erato/pull/490
[repo-pr-491]: https://github.com/EratoLab/erato/pull/491
[repo-pr-492]: https://github.com/EratoLab/erato/pull/492
[repo-pr-493]: https://github.com/EratoLab/erato/pull/493
[repo-pr-494]: https://github.com/EratoLab/erato/pull/494
[repo-pr-495]: https://github.com/EratoLab/erato/pull/495
[repo-pr-496]: https://github.com/EratoLab/erato/pull/496
[repo-pr-497]: https://github.com/EratoLab/erato/pull/497
[repo-pr-498]: https://github.com/EratoLab/erato/pull/498
[repo-pr-499]: https://github.com/EratoLab/erato/pull/499
[repo-pr-500]: https://github.com/EratoLab/erato/pull/500
[repo-pr-501]: https://github.com/EratoLab/erato/pull/501
[repo-pr-502]: https://github.com/EratoLab/erato/pull/502
[repo-pr-503]: https://github.com/EratoLab/erato/pull/503
[repo-pr-504]: https://github.com/EratoLab/erato/pull/504
[repo-pr-505]: https://github.com/EratoLab/erato/pull/505
[repo-pr-506]: https://github.com/EratoLab/erato/pull/506
[repo-pr-507]: https://github.com/EratoLab/erato/pull/507
[repo-pr-508]: https://github.com/EratoLab/erato/pull/508
[repo-pr-509]: https://github.com/EratoLab/erato/pull/509
[repo-pr-510]: https://github.com/EratoLab/erato/pull/510
[repo-pr-511]: https://github.com/EratoLab/erato/pull/511
[repo-pr-512]: https://github.com/EratoLab/erato/pull/512
[repo-pr-513]: https://github.com/EratoLab/erato/pull/513
[repo-pr-514]: https://github.com/EratoLab/erato/pull/514
[repo-pr-515]: https://github.com/EratoLab/erato/pull/515
[repo-pr-516]: https://github.com/EratoLab/erato/pull/516
[repo-pr-517]: https://github.com/EratoLab/erato/pull/517
[repo-pr-518]: https://github.com/EratoLab/erato/pull/518
[repo-pr-519]: https://github.com/EratoLab/erato/pull/519
[repo-pr-520]: https://github.com/EratoLab/erato/pull/520
[repo-pr-521]: https://github.com/EratoLab/erato/pull/521
[repo-pr-522]: https://github.com/EratoLab/erato/pull/522
[repo-pr-523]: https://github.com/EratoLab/erato/pull/523
[repo-pr-524]: https://github.com/EratoLab/erato/pull/524
[repo-pr-525]: https://github.com/EratoLab/erato/pull/525
[repo-pr-526]: https://github.com/EratoLab/erato/pull/526
[repo-pr-527]: https://github.com/EratoLab/erato/pull/527
[repo-pr-528]: https://github.com/EratoLab/erato/pull/528
[repo-pr-529]: https://github.com/EratoLab/erato/pull/529
[repo-pr-530]: https://github.com/EratoLab/erato/pull/530
[repo-pr-531]: https://github.com/EratoLab/erato/pull/531
[repo-pr-532]: https://github.com/EratoLab/erato/pull/532
[repo-pr-533]: https://github.com/EratoLab/erato/pull/533
[repo-pr-534]: https://github.com/EratoLab/erato/pull/534
[repo-pr-535]: https://github.com/EratoLab/erato/pull/535
[repo-pr-536]: https://github.com/EratoLab/erato/pull/536
[repo-pr-537]: https://github.com/EratoLab/erato/pull/537
[repo-pr-539]: https://github.com/EratoLab/erato/pull/539
[repo-pr-540]: https://github.com/EratoLab/erato/pull/540
[repo-pr-541]: https://github.com/EratoLab/erato/pull/541
[repo-pr-543]: https://github.com/EratoLab/erato/pull/543
[repo-pr-544]: https://github.com/EratoLab/erato/pull/544
[repo-pr-545]: https://github.com/EratoLab/erato/pull/545
[repo-pr-546]: https://github.com/EratoLab/erato/pull/546
[repo-pr-547]: https://github.com/EratoLab/erato/pull/547
[repo-pr-548]: https://github.com/EratoLab/erato/pull/548
[repo-pr-549]: https://github.com/EratoLab/erato/pull/549
[repo-pr-550]: https://github.com/EratoLab/erato/pull/550
[repo-pr-551]: https://github.com/EratoLab/erato/pull/551
[repo-pr-552]: https://github.com/EratoLab/erato/pull/552
[repo-pr-553]: https://github.com/EratoLab/erato/pull/553
[repo-pr-554]: https://github.com/EratoLab/erato/pull/554
[repo-pr-555]: https://github.com/EratoLab/erato/pull/555
[repo-pr-556]: https://github.com/EratoLab/erato/pull/556
[repo-pr-557]: https://github.com/EratoLab/erato/pull/557
[repo-pr-558]: https://github.com/EratoLab/erato/pull/558
[repo-pr-559]: https://github.com/EratoLab/erato/pull/559
[repo-pr-560]: https://github.com/EratoLab/erato/pull/560
[repo-pr-561]: https://github.com/EratoLab/erato/pull/561
[repo-pr-562]: https://github.com/EratoLab/erato/pull/562
[repo-pr-563]: https://github.com/EratoLab/erato/pull/563
[repo-pr-564]: https://github.com/EratoLab/erato/pull/564
[repo-pr-565]: https://github.com/EratoLab/erato/pull/565
[repo-pr-566]: https://github.com/EratoLab/erato/pull/566
[repo-pr-567]: https://github.com/EratoLab/erato/pull/567
[repo-pr-568]: https://github.com/EratoLab/erato/pull/568
[repo-pr-569]: https://github.com/EratoLab/erato/pull/569
[repo-pr-570]: https://github.com/EratoLab/erato/pull/570
[repo-pr-571]: https://github.com/EratoLab/erato/pull/571
[repo-pr-572]: https://github.com/EratoLab/erato/pull/572
[repo-pr-573]: https://github.com/EratoLab/erato/pull/573
[repo-pr-574]: https://github.com/EratoLab/erato/pull/574
[repo-pr-575]: https://github.com/EratoLab/erato/pull/575
[repo-pr-576]: https://github.com/EratoLab/erato/pull/576
[repo-pr-577]: https://github.com/EratoLab/erato/pull/577
[repo-pr-578]: https://github.com/EratoLab/erato/pull/578
[repo-pr-579]: https://github.com/EratoLab/erato/pull/579
[repo-pr-580]: https://github.com/EratoLab/erato/pull/580
[repo-pr-581]: https://github.com/EratoLab/erato/pull/581
[repo-pr-582]: https://github.com/EratoLab/erato/pull/582
[repo-pr-583]: https://github.com/EratoLab/erato/pull/583
[repo-pr-584]: https://github.com/EratoLab/erato/pull/584
[repo-pr-585]: https://github.com/EratoLab/erato/pull/585
[repo-pr-586]: https://github.com/EratoLab/erato/pull/586
[repo-pr-587]: https://github.com/EratoLab/erato/pull/587
[repo-pr-588]: https://github.com/EratoLab/erato/pull/588
[repo-pr-589]: https://github.com/EratoLab/erato/pull/589
[repo-pr-590]: https://github.com/EratoLab/erato/pull/590
[repo-pr-591]: https://github.com/EratoLab/erato/pull/591
[repo-pr-592]: https://github.com/EratoLab/erato/pull/592
[repo-pr-593]: https://github.com/EratoLab/erato/pull/593
[repo-pr-595]: https://github.com/EratoLab/erato/pull/595
[repo-pr-596]: https://github.com/EratoLab/erato/pull/596
[repo-pr-597]: https://github.com/EratoLab/erato/pull/597
[repo-pr-598]: https://github.com/EratoLab/erato/pull/598
[repo-pr-599]: https://github.com/EratoLab/erato/pull/599
[repo-pr-600]: https://github.com/EratoLab/erato/pull/600
[repo-pr-601]: https://github.com/EratoLab/erato/pull/601
[repo-pr-602]: https://github.com/EratoLab/erato/pull/602
[repo-pr-603]: https://github.com/EratoLab/erato/pull/603
[repo-pr-604]: https://github.com/EratoLab/erato/pull/604
[repo-pr-605]: https://github.com/EratoLab/erato/pull/605
[repo-pr-606]: https://github.com/EratoLab/erato/pull/606
[repo-pr-607]: https://github.com/EratoLab/erato/pull/607
[repo-pr-608]: https://github.com/EratoLab/erato/pull/608
[repo-pr-609]: https://github.com/EratoLab/erato/pull/609
[repo-pr-610]: https://github.com/EratoLab/erato/pull/610
[repo-pr-611]: https://github.com/EratoLab/erato/pull/611
[repo-pr-612]: https://github.com/EratoLab/erato/pull/612
[repo-pr-613]: https://github.com/EratoLab/erato/pull/613
[repo-pr-614]: https://github.com/EratoLab/erato/pull/614
[repo-pr-615]: https://github.com/EratoLab/erato/pull/615
[repo-pr-616]: https://github.com/EratoLab/erato/pull/616
[repo-pr-617]: https://github.com/EratoLab/erato/pull/617
[repo-pr-618]: https://github.com/EratoLab/erato/pull/618
[repo-pr-619]: https://github.com/EratoLab/erato/pull/619
[repo-pr-620]: https://github.com/EratoLab/erato/pull/620
[repo-pr-621]: https://github.com/EratoLab/erato/pull/621
[repo-pr-622]: https://github.com/EratoLab/erato/pull/622
[repo-pr-624]: https://github.com/EratoLab/erato/pull/624
[repo-pr-625]: https://github.com/EratoLab/erato/pull/625
[repo-pr-626]: https://github.com/EratoLab/erato/pull/626
[repo-pr-627]: https://github.com/EratoLab/erato/pull/627
[repo-pr-628]: https://github.com/EratoLab/erato/pull/628
[repo-pr-629]: https://github.com/EratoLab/erato/pull/629
[repo-pr-630]: https://github.com/EratoLab/erato/pull/630
[repo-pr-631]: https://github.com/EratoLab/erato/pull/631
[repo-pr-632]: https://github.com/EratoLab/erato/pull/632
[repo-pr-633]: https://github.com/EratoLab/erato/pull/633
[repo-pr-634]: https://github.com/EratoLab/erato/pull/634
[repo-pr-635]: https://github.com/EratoLab/erato/pull/635
[repo-pr-636]: https://github.com/EratoLab/erato/pull/636
[repo-pr-637]: https://github.com/EratoLab/erato/pull/637
[repo-pr-638]: https://github.com/EratoLab/erato/pull/638
[repo-pr-639]: https://github.com/EratoLab/erato/pull/639
[repo-pr-640]: https://github.com/EratoLab/erato/pull/640
[repo-pr-641]: https://github.com/EratoLab/erato/pull/641
[repo-pr-642]: https://github.com/EratoLab/erato/pull/642
[repo-pr-643]: https://github.com/EratoLab/erato/pull/643
[repo-pr-644]: https://github.com/EratoLab/erato/pull/644
[repo-pr-645]: https://github.com/EratoLab/erato/pull/645
[repo-pr-646]: https://github.com/EratoLab/erato/pull/646
[repo-pr-647]: https://github.com/EratoLab/erato/pull/647
[repo-pr-648]: https://github.com/EratoLab/erato/pull/648
[repo-pr-649]: https://github.com/EratoLab/erato/pull/649
[repo-pr-650]: https://github.com/EratoLab/erato/pull/650
[repo-pr-651]: https://github.com/EratoLab/erato/pull/651
[repo-pr-652]: https://github.com/EratoLab/erato/pull/652
[repo-pr-653]: https://github.com/EratoLab/erato/pull/653
[repo-pr-654]: https://github.com/EratoLab/erato/pull/654
[repo-pr-655]: https://github.com/EratoLab/erato/pull/655
[repo-pr-656]: https://github.com/EratoLab/erato/pull/656
[repo-pr-657]: https://github.com/EratoLab/erato/pull/657
[repo-pr-658]: https://github.com/EratoLab/erato/pull/658
[repo-pr-659]: https://github.com/EratoLab/erato/pull/659
[repo-pr-660]: https://github.com/EratoLab/erato/pull/660
[repo-pr-661]: https://github.com/EratoLab/erato/pull/661
[repo-pr-662]: https://github.com/EratoLab/erato/pull/662
[repo-pr-663]: https://github.com/EratoLab/erato/pull/663
[repo-pr-664]: https://github.com/EratoLab/erato/pull/664
[repo-pr-665]: https://github.com/EratoLab/erato/pull/665
[repo-pr-666]: https://github.com/EratoLab/erato/pull/666
[repo-pr-667]: https://github.com/EratoLab/erato/pull/667
[repo-pr-668]: https://github.com/EratoLab/erato/pull/668
[repo-pr-669]: https://github.com/EratoLab/erato/pull/669
[repo-pr-670]: https://github.com/EratoLab/erato/pull/670
[repo-pr-671]: https://github.com/EratoLab/erato/pull/671
[repo-pr-672]: https://github.com/EratoLab/erato/pull/672
[repo-pr-673]: https://github.com/EratoLab/erato/pull/673
[repo-pr-674]: https://github.com/EratoLab/erato/pull/674
[repo-pr-675]: https://github.com/EratoLab/erato/pull/675
[repo-pr-676]: https://github.com/EratoLab/erato/pull/676
[repo-pr-677]: https://github.com/EratoLab/erato/pull/677
[repo-pr-678]: https://github.com/EratoLab/erato/pull/678
[repo-pr-679]: https://github.com/EratoLab/erato/pull/679
[repo-pr-680]: https://github.com/EratoLab/erato/pull/680
[repo-pr-681]: https://github.com/EratoLab/erato/pull/681
[repo-pr-682]: https://github.com/EratoLab/erato/pull/682
[repo-pr-683]: https://github.com/EratoLab/erato/pull/683
[repo-pr-684]: https://github.com/EratoLab/erato/pull/684
[repo-pr-685]: https://github.com/EratoLab/erato/pull/685
[repo-pr-686]: https://github.com/EratoLab/erato/pull/686
[repo-pr-687]: https://github.com/EratoLab/erato/pull/687
[repo-pr-688]: https://github.com/EratoLab/erato/pull/688
[repo-pr-689]: https://github.com/EratoLab/erato/pull/689
[repo-pr-690]: https://github.com/EratoLab/erato/pull/690
[repo-pr-691]: https://github.com/EratoLab/erato/pull/691
[repo-pr-692]: https://github.com/EratoLab/erato/pull/692
[repo-pr-693]: https://github.com/EratoLab/erato/pull/693
[repo-pr-694]: https://github.com/EratoLab/erato/pull/694
[repo-pr-695]: https://github.com/EratoLab/erato/pull/695
[repo-pr-696]: https://github.com/EratoLab/erato/pull/696
[repo-pr-697]: https://github.com/EratoLab/erato/pull/697
[repo-pr-698]: https://github.com/EratoLab/erato/pull/698
[repo-pr-699]: https://github.com/EratoLab/erato/pull/699
[repo-pr-700]: https://github.com/EratoLab/erato/pull/700
[repo-pr-701]: https://github.com/EratoLab/erato/pull/701
[repo-pr-702]: https://github.com/EratoLab/erato/pull/702
[repo-pr-703]: https://github.com/EratoLab/erato/pull/703
[repo-pr-704]: https://github.com/EratoLab/erato/pull/704
[repo-pr-705]: https://github.com/EratoLab/erato/pull/705
[repo-pr-706]: https://github.com/EratoLab/erato/pull/706
[repo-pr-707]: https://github.com/EratoLab/erato/pull/707
[repo-pr-708]: https://github.com/EratoLab/erato/pull/708
[repo-pr-709]: https://github.com/EratoLab/erato/pull/709
[repo-pr-710]: https://github.com/EratoLab/erato/pull/710
[repo-pr-711]: https://github.com/EratoLab/erato/pull/711
[repo-pr-712]: https://github.com/EratoLab/erato/pull/712
[repo-pr-713]: https://github.com/EratoLab/erato/pull/713
[repo-pr-714]: https://github.com/EratoLab/erato/pull/714
[repo-pr-715]: https://github.com/EratoLab/erato/pull/715
[repo-pr-716]: https://github.com/EratoLab/erato/pull/716
[repo-pr-718]: https://github.com/EratoLab/erato/pull/718
[repo-pr-720]: https://github.com/EratoLab/erato/pull/720
[repo-pr-721]: https://github.com/EratoLab/erato/pull/721
[repo-pr-722]: https://github.com/EratoLab/erato/pull/722
[repo-pr-723]: https://github.com/EratoLab/erato/pull/723
[repo-pr-724]: https://github.com/EratoLab/erato/pull/724
[repo-pr-725]: https://github.com/EratoLab/erato/pull/725
[repo-pr-726]: https://github.com/EratoLab/erato/pull/726
[repo-pr-727]: https://github.com/EratoLab/erato/pull/727
[repo-pr-728]: https://github.com/EratoLab/erato/pull/728
[repo-pr-729]: https://github.com/EratoLab/erato/pull/729
[repo-pr-730]: https://github.com/EratoLab/erato/pull/730
[repo-pr-731]: https://github.com/EratoLab/erato/pull/731
[repo-pr-732]: https://github.com/EratoLab/erato/pull/732
[repo-pr-733]: https://github.com/EratoLab/erato/pull/733
[repo-pr-734]: https://github.com/EratoLab/erato/pull/734
[repo-pr-735]: https://github.com/EratoLab/erato/pull/735
[repo-pr-736]: https://github.com/EratoLab/erato/pull/736
[repo-pr-737]: https://github.com/EratoLab/erato/pull/737
[repo-pr-738]: https://github.com/EratoLab/erato/pull/738
[repo-pr-739]: https://github.com/EratoLab/erato/pull/739
[repo-pr-740]: https://github.com/EratoLab/erato/pull/740
[repo-pr-741]: https://github.com/EratoLab/erato/pull/741
[repo-pr-742]: https://github.com/EratoLab/erato/pull/742
[repo-pr-743]: https://github.com/EratoLab/erato/pull/743
[repo-pr-745]: https://github.com/EratoLab/erato/pull/745
[repo-pr-746]: https://github.com/EratoLab/erato/pull/746
[repo-pr-747]: https://github.com/EratoLab/erato/pull/747
[repo-pr-748]: https://github.com/EratoLab/erato/pull/748
[repo-pr-749]: https://github.com/EratoLab/erato/pull/749
[repo-pr-750]: https://github.com/EratoLab/erato/pull/750
[repo-pr-751]: https://github.com/EratoLab/erato/pull/751
[repo-pr-752]: https://github.com/EratoLab/erato/pull/752
[repo-pr-753]: https://github.com/EratoLab/erato/pull/753
[repo-pr-754]: https://github.com/EratoLab/erato/pull/754
[repo-pr-755]: https://github.com/EratoLab/erato/pull/755
[repo-pr-756]: https://github.com/EratoLab/erato/pull/756
[repo-pr-757]: https://github.com/EratoLab/erato/pull/757
[repo-pr-758]: https://github.com/EratoLab/erato/pull/758
[repo-pr-759]: https://github.com/EratoLab/erato/pull/759
[repo-pr-760]: https://github.com/EratoLab/erato/pull/760
[repo-pr-761]: https://github.com/EratoLab/erato/pull/761
[repo-pr-762]: https://github.com/EratoLab/erato/pull/762
[repo-pr-763]: https://github.com/EratoLab/erato/pull/763
[repo-pr-764]: https://github.com/EratoLab/erato/pull/764
[repo-pr-765]: https://github.com/EratoLab/erato/pull/765
[repo-pr-766]: https://github.com/EratoLab/erato/pull/766
[repo-pr-767]: https://github.com/EratoLab/erato/pull/767
[repo-pr-768]: https://github.com/EratoLab/erato/pull/768
[repo-pr-770]: https://github.com/EratoLab/erato/pull/770
[repo-pr-771]: https://github.com/EratoLab/erato/pull/771
[repo-pr-772]: https://github.com/EratoLab/erato/pull/772
[repo-pr-773]: https://github.com/EratoLab/erato/pull/773
[repo-pr-774]: https://github.com/EratoLab/erato/pull/774
[repo-pr-776]: https://github.com/EratoLab/erato/pull/776
[repo-pr-777]: https://github.com/EratoLab/erato/pull/777
[repo-pr-778]: https://github.com/EratoLab/erato/pull/778

---

## Changelog Structure

This changelog follows the [Keep a Changelog](https://keepachangelog.com/en/1.0.0/) format and adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Each release section contains:

- **Release version and date**: The version number and release date in YYYY-MM-DD format
- **Full list of changes**: A comprehensive list of all pull requests merged for that release, with:
  - Brief description of the change
  - Link to the original pull request
    - Pull requests may be dectected from `git log` via either the pattern of `#123` (for ff-merged PRs) or `Merge Pull request` commit messages


The reference links to pull requests are listed alphabetically by number at the bottom of the file, before this structure section.
