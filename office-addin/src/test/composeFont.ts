import { sanitizeHtmlPreview } from "@erato/frontend/library";

import { plainTextToHtml } from "../outlook/utils/htmlConvert";
import { replaceComposeSelection } from "../outlook/utils/outlookComposeWrite";
import { loadOfficeJs } from "../providers/OfficeProvider";

const samples = [
  "<p>First paragraph.</p>",
  "<p>First paragraph.</p><p>Second paragraph.</p>",
  '<p>First <b>bold</b> phrase.</p><p>Second <a href="https://example.com/">link</a>.</p>',
  "<p>First paragraph.</p><ul><li>Second item</li><li>Third item</li></ul>",
  "First paragraph.\n\nSecond paragraph.",
];
const draft = document.querySelector<HTMLSelectElement>("#draft")!;
const sample = document.querySelector<HTMLSelectElement>("#sample")!;
const editor = document.querySelector<HTMLElement>("#editor")!;
const result = document.querySelector<HTMLElement>("#result")!;
const host = document.querySelector<HTMLElement>("#host")!;
const baseline = document.querySelector<HTMLButtonElement>("#baseline")!;
const current = document.querySelector<HTMLButtonElement>("#current")!;

function reset() {
  const local = draft.selectedIndex === 1;
  editor.innerHTML = local
    ? '<div>Before <span style="font: 18pt Georgia">typed here</span> after</div>'
    : '<div style="font: 16pt Courier New"><br></div>';
  if (draft.selectedIndex === 2) {
    editor.insertAdjacentHTML(
      "beforeend",
      '<div id="Signature" style="font: 10pt Arial">Signature</div><blockquote type="cite">History</blockquote>',
    );
  }
  editor.focus();
  const anchor = local
    ? editor.querySelector("span")!.firstChild!
    : editor.firstChild!;
  window.getSelection()!.collapse(anchor, local ? 6 : 0);
  result.textContent = "";
}

function renderedFonts() {
  const runs: string[] = [];
  const text = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
  while (text.nextNode()) {
    const node = text.currentNode;
    const label = node.textContent?.trim().slice(0, 25);
    if (!label) continue;
    const style = window.getComputedStyle(node.parentElement!);
    const points = Math.round(parseFloat(style.fontSize) * 0.75 * 10) / 10;
    runs.push(`${style.fontFamily} ${points}pt   ${label}`);
  }
  return runs.join("\n");
}

// Use the browser's own editing commands, including its block splitting and
// formatting inheritance. This models an editor, not any specific Outlook client.
function installBrowserEditor() {
  document.querySelector<HTMLElement>("#browser")!.hidden = false;
  host.textContent = "Local browser editor · no mailbox connected";
  draft.onchange = reset;
  document.querySelector("#reset")!.addEventListener("click", reset);
  for (const button of [baseline, current]) {
    button.onmousedown = (event) => event.preventDefault();
  }
  reset();
  type Callback = (response: { status: string; value?: string }) => void;
  const body = {
    getTypeAsync: (done: Callback) =>
      done({ status: "succeeded", value: "html" }),
    getAsync: (_type: string, done: Callback) =>
      done({ status: "succeeded", value: editor.innerHTML }),
    setSelectedDataAsync(
      data: string,
      { coercionType }: Office.CoercionTypeOptions,
      done: Callback,
    ) {
      editor.focus();
      const ok = document.execCommand(
        coercionType === "html" ? "insertHTML" : "insertText",
        false,
        data,
      );
      result.textContent =
        renderedFonts() + "\n\n" + coercionType + "\n" + data;
      done({ status: ok ? "succeeded" : "failed" });
    },
  };
  Object.assign(window, {
    Office: {
      context: { mailbox: { item: { body } } },
      CoercionType: { Html: "html", Text: "text" },
      AsyncResultStatus: { Succeeded: "succeeded" },
    },
  });
}

async function setup() {
  if (new URL(window.location.href).searchParams.has("outlook")) {
    await loadOfficeJs();
    await Office.onReady();
    const item = Office.context.mailbox.item;
    if (
      !item ||
      item.itemType !== Office.MailboxEnums.ItemType.Message ||
      typeof item.subject === "string"
    )
      throw new Error("Open a test message in compose mode.");
    host.textContent =
      "Live Outlook draft · place the caret in your test message. Original requires HTML.";
  } else {
    installBrowserEditor();
  }
  baseline.disabled = current.disabled = false;
}

function report(error: unknown) {
  result.textContent = String(error);
}

baseline.onclick = () => {
  result.textContent = "";
  // Original HTML payloads for these fixed samples only.
  const input = samples[sample.selectedIndex];
  const data =
    sample.selectedIndex === 0
      ? "First paragraph."
      : input.startsWith("<")
        ? sanitizeHtmlPreview(input)
        : plainTextToHtml(input);
  Office.context.mailbox.item!.body.setSelectedDataAsync(
    data,
    { coercionType: Office.CoercionType.Html },
    (response) => {
      if (response.error) report(response.error.message);
    },
  );
};
current.onclick = () => {
  result.textContent = "";
  const input = samples[sample.selectedIndex];
  void replaceComposeSelection(input, input.startsWith("<")).catch(report);
};
void setup().catch(report);
