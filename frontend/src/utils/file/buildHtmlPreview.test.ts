import { describe, expect, it } from "vitest";

import { buildHtmlPreview } from "./buildHtmlPreview";

describe("buildHtmlPreview", () => {
  it("keeps report styles but removes request and navigation targets", () => {
    const result = buildHtmlPreview(`
      <meta http-equiv="refresh" content="0;url=/track">
      <style>@import '/track'; td { color: red; background: url(/track) }</style>
      <table><tr><td style="padding: 2px; background: image-set('/track' 1x)">Total</td></tr></table>
      <a href="/track" onclick="track()">Details</a><svg><image href="/track"/></svg>
      <form action="/track"><input></form><iframe srcdoc="track"></iframe>`);
    const doc = result?.srcDoc;
    expect(doc).toContain("default-src 'none'");
    expect(doc).toContain("td{color:red}");
    expect(doc).toContain('<td style="padding:2px">Total</td>');
    expect(doc).toContain("<a>Details</a>");
    expect(doc).not.toMatch(/track|<svg|<form|<input|<iframe/);
  });

  it.each([
    "<script>alert(1)</script>",
    '<span onclick="run()">Click</span>',
    '<a href="/page">Link</a>',
    '<img src="/tracking.png">',
    '<img srcset="/tracking.png 2x">',
    '<meta http-equiv="Refresh" content="0;url=/page">',
    "<form><button>Send</button></form>",
    '<link rel="stylesheet" href="/styles.css">',
    '<style>@import "/styles.css";</style>',
    "<style>p {background:url(/image.png)}</style>",
    '<p style="background:url(/image.png)">Example</p>',
  ])("reports blocked content in %s", (markup) => {
    expect(buildHtmlPreview(markup + "<p>Report</p>")?.blockedContent).toBe(
      true,
    );
  });

  it("ignores routine metadata, comments and literal code", () => {
    const result = buildHtmlPreview(`<!DOCTYPE html>
      <html lang="en"><head><meta charset="utf-8"><title>Report</title>
      <meta name="viewport" content="width=device-width">
      <style>p { color: green }</style></head>
      <body><!-- <script>example</script> -->
      <p data-row="1" style="font-weight:bold">&lt;script&gt;</p></body></html>`);
    expect(result?.blockedContent).toBe(false);
  });

  it.each([
    "text/javascript",
    "module",
    "application/json",
    "application/ld+json",
  ])(
    "removes script elements of type %s, including inert data blocks",
    (type) => {
      const result = buildHtmlPreview(
        `<p>Report</p><script type="${type}">{"example":42}</script>`,
      );
      expect(result?.blockedContent).toBe(true);
      expect(result?.srcDoc).not.toContain("<script");
      expect(result?.srcDoc).not.toContain("example");
    },
  );

  it("rejects active-only input", () => {
    expect(
      buildHtmlPreview("<script>document.write('hello')</script>"),
    ).toBeUndefined();
  });

  it("limits the combined pixel count and checks image signatures", () => {
    const png = globalThis.btoa(
      "\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\x0f\xa0\0\0\x0f\xa0",
    );
    const result = buildHtmlPreview(`<img src="data:image/jpeg;base64,${png}">
      <img src="data:image/png;base64,${png}"><img alt="Too large" src="data:image/png;base64,${png}">
      <img src="data:image/png;base64,invalid!"><img src="data:image/svg+xml;base64,${png}">`);
    expect(result?.blockedContent).toBe(true);
    const doc = result?.srcDoc;
    expect(doc?.match(/src="/g)).toHaveLength(1);
    expect(doc).toContain('<img alt="Too large">');
    expect(doc).not.toMatch(/jpeg|svg|invalid/);
  });
});
