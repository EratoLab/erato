import { describe, expect, it } from "vitest";

import {
  mayOpenInline,
  parseElicitationUrl,
  registrableDomainOf,
} from "./elicitationUrl";

describe("registrableDomainOf", () => {
  it("sets apart the part an attacker would have to register", () => {
    expect(registrableDomainOf("login.microsoftonline.com")).toBe(
      "microsoftonline.com",
    );
    // A look-alike: the trusted name is only a subdomain here.
    expect(registrableDomainOf("login.microsoftonline.com.evil.example")).toBe(
      "evil.example",
    );
    expect(registrableDomainOf("accounts.google.com.attacker.co.uk")).toBe(
      "attacker.co.uk",
    );
    expect(registrableDomainOf("www.bbc.co.uk")).toBe("bbc.co.uk");
    expect(registrableDomainOf("shop.example.com.au")).toBe("example.com.au");
    expect(registrableDomainOf("linkedin.com")).toBe("linkedin.com");
    expect(registrableDomainOf("user.github.io")).toBe("user.github.io");
    expect(registrableDomainOf("a.b.user.github.io")).toBe("user.github.io");
    expect(registrableDomainOf("login.example.net.")).toBe("example.net");
    // Unsure, it highlights more rather than less.
    expect(registrableDomainOf("login.abc.de")).toBe("login.abc.de");
    expect(registrableDomainOf("abc.de")).toBe("abc.de");
  });

  it("keeps addresses and single labels whole", () => {
    expect(registrableDomainOf("127.0.0.1")).toBe("127.0.0.1");
    expect(registrableDomainOf("[::1]")).toBe("[::1]");
    expect(registrableDomainOf("localhost")).toBe("localhost");
  });
});

describe("parseElicitationUrl", () => {
  it("splits the host around its registrable domain, keeping all of it", () => {
    const url = parseElicitationUrl(
      "https://login.microsoftonline.com.evil.example/oauth?next=/x",
    );
    expect(url).toMatchObject({
      href: "https://login.microsoftonline.com.evil.example/oauth?next=/x",
      origin: "https://login.microsoftonline.com.evil.example",
      host: "login.microsoftonline.com.evil.example",
      subdomain: "login.microsoftonline.com.",
      registrableDomain: "evil.example",
      usesPunycode: false,
      unencrypted: false,
    });
  });

  it("reads non-ASCII hosts as punycode and flags them", () => {
    // "аpple.com" with a Cyrillic а.
    const url = parseElicitationUrl("https://аpple.com/login");
    expect(url?.host).toBe("xn--pple-43d.com");
    expect(url?.registrableDomain).toBe("xn--pple-43d.com");
    expect(url?.usesPunycode).toBe(true);
  });

  it("flags plain http, except to this machine", () => {
    expect(parseElicitationUrl("http://login.example.net/")?.unencrypted).toBe(
      true,
    );
    const local = parseElicitationUrl("http://127.0.0.1:8765/view/abc");
    expect(local).toMatchObject({
      unencrypted: false,
      isAddress: true,
      port: "8765",
      origin: "http://127.0.0.1:8765",
      registrableDomain: "127.0.0.1",
      subdomain: "",
    });
  });

  it("refuses what a card must not offer", () => {
    for (const url of [
      "javascript:alert(1)",
      "data:text/html,<b>x</b>",
      "file:///etc/passwd",
      "ftp://example.net/",
      "https://user:pw@example.net/",
      "https://user@example.net/",
      "not a url",
      "/relative/path",
    ]) {
      expect(parseElicitationUrl(url), url).toBeUndefined();
    }
  });
});

describe("mayOpenInline", () => {
  const url = parseElicitationUrl("http://127.0.0.1:8765/view/abc")!;

  it("follows the server's inline origins", () => {
    expect(mayOpenInline(url, true, "http://localhost:4180")).toBe(true);
    expect(mayOpenInline(url, false, "http://localhost:4180")).toBe(false);
  });

  it("never frames the app's own origin", () => {
    expect(mayOpenInline(url, true, "http://127.0.0.1:8765")).toBe(false);
  });
});
