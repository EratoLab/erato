import { describe, expect, it } from "vitest";

import {
  describeElicitationPage,
  describeOrigin,
  mayOpenInline,
  openableUrl,
  registrableDomainOf,
} from "./elicitationUrl";

describe("registrableDomainOf", () => {
  it("sets apart the part an attacker would have to register", () => {
    for (const [host, domain] of [
      ["login.microsoftonline.com", "microsoftonline.com"],
      // Look-alikes: the trusted name is only a subdomain.
      ["login.microsoftonline.com.evil.example", "evil.example"],
      ["login.microsoftonline.m5.ai", "m5.ai"],
      ["login.microsoftonline.com.x7q.de", "x7q.de"],
      ["accounts.google.com.ab.io", "ab.io"],
      ["accounts.google.com.attacker.co.uk", "attacker.co.uk"],
      ["paypal.com.secure-login.net", "secure-login.net"],
      ["www.bbc.co.uk", "bbc.co.uk"],
      ["shop.example.com.au", "example.com.au"],
      ["linkedin.com", "linkedin.com"],
      // Private suffixes count: each user's page is theirs.
      ["user.github.io", "user.github.io"],
      ["a.b.user.github.io", "user.github.io"],
      ["evil.blogspot.com", "evil.blogspot.com"],
      ["login.example.net.", "example.net"],
    ]) {
      expect(registrableDomainOf(host), host).toBe(domain);
    }
  });

  it("keeps addresses, single labels and bare suffixes whole", () => {
    expect(registrableDomainOf("127.0.0.1")).toBe("127.0.0.1");
    expect(registrableDomainOf("[::1]")).toBe("[::1]");
    expect(registrableDomainOf("localhost")).toBe("localhost");
    expect(registrableDomainOf("co.uk")).toBe("co.uk");
  });
});

const page = (host: string, scheme = "https", port?: number) =>
  describeElicitationPage({
    scheme,
    host,
    port,
    origin: `${scheme}://${host}${port ? `:${port}` : ""}`,
    display_url: `${scheme}://${host}/`,
    masked: false,
  });

describe("describeElicitationPage", () => {
  it("splits the host around its registrable domain, keeping all of it", () => {
    expect(page("login.microsoftonline.m5.ai")).toMatchObject({
      subdomain: "login.microsoftonline.",
      registrableDomain: "m5.ai",
      trailingDot: false,
      encrypted: true,
      unencrypted: false,
    });
    // A final dot stays, and so does the subdomain before the domain.
    expect(page("login.microsoftonline.com.")).toMatchObject({
      subdomain: "login.",
      registrableDomain: "microsoftonline.com",
      trailingDot: true,
    });
  });

  it("flags punycode and plain http, both at once if need be", () => {
    expect(page("xn--pple-43d.com").usesPunycode).toBe(true);
    const both = page("xn--pple-43d.com", "http");
    expect(both.usesPunycode && both.unencrypted).toBe(true);
    expect(both.encrypted).toBe(false);
    // Plain http to this machine is no warning, and no padlock either.
    const local = page("127.0.0.1", "http", 8765);
    expect(local).toMatchObject({
      unencrypted: false,
      encrypted: false,
      isAddress: true,
      registrableDomain: "127.0.0.1",
      subdomain: "",
    });
  });
});

describe("describeOrigin", () => {
  it("reads a kept origin, and nothing else", () => {
    expect(describeOrigin("https://login.example.net")?.registrableDomain).toBe(
      "example.net",
    );
    expect(describeOrigin("javascript:alert(1)")).toBeUndefined();
    expect(describeOrigin("not a url")).toBeUndefined();
  });
});

describe("openableUrl", () => {
  const shown = page("127.0.0.1", "http", 8765);

  it("opens only a plain URL on the origin the card showed", () => {
    expect(openableUrl("http://127.0.0.1:8765/view/t", shown)).toBe(
      "http://127.0.0.1:8765/view/t",
    );
    for (const url of [
      undefined,
      "",
      "http://127.0.0.1:8766/view/t",
      "https://127.0.0.1:8765/view/t",
      "http://user@127.0.0.1:8765/view/t",
      "javascript:alert(1)",
      "not a url",
    ]) {
      expect(openableUrl(url, shown), String(url)).toBeUndefined();
    }
  });
});

describe("mayOpenInline", () => {
  const shown = page("127.0.0.1", "http", 8765);

  it("follows the server's inline origins", () => {
    expect(mayOpenInline(shown, true, "http://localhost:4180")).toBe(true);
    expect(mayOpenInline(shown, false, "http://localhost:4180")).toBe(false);
  });

  it("never frames the app's own origin", () => {
    expect(mayOpenInline(shown, true, "http://127.0.0.1:8765")).toBe(false);
  });
});
