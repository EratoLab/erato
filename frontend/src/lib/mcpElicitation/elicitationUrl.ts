/**
 * The page an MCP server asks the person to open (URL elicitation, MCP
 * 2025-11-25), as the consent card shows it: its host, with the registrable
 * domain set apart by the Public Suffix List (ICANN and private sections, as
 * pinned in `tldts`), so that a look-alike such as
 * `login.microsoftonline.com.evil.example` reads as `evil.example`. The host
 * is never truncated.
 *
 * The card never sees the URL itself before the person opens the page: its
 * path or query may hold a one-time token. It gets the page's scheme, host
 * and port, and the URL only in the answer to the person's `accept`.
 */
import { getDomain } from "tldts";

import type { ElicitationPage } from "@/lib/generated/v1betaApi/v1betaApiSchemas";

export interface ElicitationPageView {
  /** `https://host[:port]`, what the page runs on. */
  origin: string;
  scheme: string;
  /** The host as the browser reads it: lowercase, punycode (`xn--`) for non-ASCII names. */
  host: string;
  /** The port, when not the scheme's default. */
  port?: number;
  /** The part of `host` the card sets apart: who controls the page. */
  registrableDomain: string;
  /** What comes before `registrableDomain` in `host`, with its trailing dot. */
  subdomain: string;
  /** A final dot of a fully qualified host (`example.com.`), shown as written. */
  trailingDot: boolean;
  /** The URL goes on past its origin; the card shows an ellipsis. */
  more: boolean;
  /** The host is an IP address or a single label such as `localhost`. */
  isAddress: boolean;
  /** The host has a punycode label, which may hide a look-alike name. */
  usesPunycode: boolean;
  /** Plain `http` to a host that is not this machine. */
  unencrypted: boolean;
  /** `https`: the only case where the panel shows a padlock. */
  encrypted: boolean;
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

const isLoopback = (host: string) =>
  host === "localhost" ||
  host.endsWith(".localhost") ||
  host === "[::1]" ||
  /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);

const isAddressHost = (host: string) =>
  host.startsWith("[") || IPV4.test(host) || !host.includes(".");

/**
 * The registrable domain of `host` (lowercase, as `URL` writes it, without a
 * final dot): the label registered under its public suffix. Addresses and
 * single labels are kept whole, as is a host that is itself a public suffix.
 */
export function registrableDomainOf(host: string): string {
  const name = host.replace(/\.$/, "");
  if (isAddressHost(name)) return name;
  return getDomain(name, { allowPrivateDomains: true }) ?? name;
}

/** The card's view of a page, from the parts the event carries. */
export function describeElicitationPage(
  page: ElicitationPage,
): ElicitationPageView {
  const host = page.host.toLowerCase();
  const trailingDot = host.endsWith(".") && host.length > 1;
  const name = trailingDot ? host.slice(0, -1) : host;
  const registrableDomain = registrableDomainOf(name);
  const subdomain = name.endsWith(registrableDomain)
    ? name.slice(0, name.length - registrableDomain.length)
    : "";
  return {
    origin: page.origin,
    scheme: page.scheme,
    host,
    port: page.port,
    registrableDomain,
    subdomain,
    trailingDot,
    more: page.more,
    isAddress: isAddressHost(name),
    usesPunycode: name.split(".").some((label) => label.startsWith("xn--")),
    unencrypted: page.scheme === "http" && !isLoopback(name),
    encrypted: page.scheme === "https",
  };
}

/** The card's view of a page known only by its origin (a kept record). */
export function describeOrigin(
  origin: string,
): ElicitationPageView | undefined {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  return describeElicitationPage({
    scheme: url.protocol.slice(0, -1),
    host: url.hostname,
    port: url.port ? Number(url.port) : undefined,
    origin: url.origin,
    more: false,
  });
}

/**
 * The URL the answer handed over, if it is one to open: `http` or `https`,
 * without user info, on the very origin the card showed the person.
 */
export function openableUrl(
  url: string | undefined,
  page: ElicitationPageView,
): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      parsed.username === "" &&
      parsed.password === "" &&
      parsed.origin === page.origin
      ? parsed.href
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether the page may open inside the chat: the server's configuration
 * lists its origin (`inlineAllowed`, decided by the backend), and it is not
 * the app's own origin, which a frame must never show.
 */
export function mayOpenInline(
  page: ElicitationPageView,
  inlineAllowed: boolean,
  appOrigin: string = window.location.origin,
): boolean {
  return inlineAllowed && page.origin !== appOrigin;
}
