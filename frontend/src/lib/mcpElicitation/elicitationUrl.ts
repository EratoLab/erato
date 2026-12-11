/**
 * The page an MCP server asks the person to open (URL elicitation, MCP
 * 2025-11-25), as the consent card shows it: the whole URL, and its host
 * with the registrable domain set apart so that a look-alike such as
 * `login.microsoftonline.com.evil.example` reads as `evil.example`.
 *
 * The frontend ships no public-suffix list, so the registrable domain is
 * found carefully instead: the last two labels of the host, or three where
 * the last two look like a public suffix that names are registered under: a
 * two-letter country domain under a short or common second level (`co.uk`,
 * `com.au`, `abc.de`), or a hosting suffix listed below. The rule errs
 * towards highlighting more of the host, which still contains the label an
 * attacker would have to register; only a public suffix of three labels or
 * more (rare) can make it highlight less. The whole host is always shown
 * next to it, never truncated.
 */

/** Second-level labels under which a two-letter country domain registers names, such as `co.uk`. */
const COUNTRY_SECOND_LEVELS = new Set([
  "ac",
  "co",
  "com",
  "edu",
  "go",
  "gob",
  "gov",
  "govt",
  "gv",
  "int",
  "ltd",
  "me",
  "mil",
  "ne",
  "net",
  "nhs",
  "nic",
  "nom",
  "or",
  "org",
  "plc",
  "police",
  "sch",
]);

/** Suffixes under which anyone can get a name, so the name is the registrable part. */
/* eslint-disable lingui/no-unlocalized-strings -- host names, not text */
const SHARED_HOSTING_SUFFIXES = new Set([
  "amplifyapp.com",
  "appspot.com",
  "azurestaticapps.net",
  "azurewebsites.net",
  "blogspot.com",
  "cloudapp.net",
  "cloudfront.net",
  "firebaseapp.com",
  "fly.dev",
  "github.io",
  "gitlab.io",
  "glitch.me",
  "herokuapp.com",
  "netlify.app",
  "ngrok-free.app",
  "ngrok.app",
  "ngrok.io",
  "onrender.com",
  "pages.dev",
  "railway.app",
  "replit.dev",
  "surge.sh",
  "trycloudflare.com",
  "vercel.app",
  "web.app",
  "workers.dev",
]);
/* eslint-enable lingui/no-unlocalized-strings */

export interface ElicitationUrl {
  /** The whole URL, as the browser writes it. Shown in full before consent. */
  href: string;
  /** `https://host[:port]`, what the page runs on. */
  origin: string;
  /** The host as the browser reads it: lowercase, punycode (`xn--`) for non-ASCII names. */
  host: string;
  /** The port, when not the scheme's default. */
  port: string;
  /** The part of `host` the card sets apart: who controls the page. */
  registrableDomain: string;
  /** What comes before `registrableDomain` in `host`, with its trailing dot. */
  subdomain: string;
  /** The host is an IP address or a single label such as `localhost`. */
  isAddress: boolean;
  /** The host has a punycode label, which may hide a look-alike name. */
  usesPunycode: boolean;
  /** Plain `http` to a host that is not this machine. */
  unencrypted: boolean;
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

const isLoopback = (host: string) =>
  host === "localhost" ||
  host.endsWith(".localhost") ||
  host === "[::1]" ||
  /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);

/** The registrable domain of `host` (lowercase, as `URL` writes it). */
export function registrableDomainOf(host: string): string {
  const trimmed = host.replace(/\.$/, "");
  if (trimmed.startsWith("[") || IPV4.test(trimmed) || !trimmed.includes(".")) {
    return trimmed;
  }
  const labels = trimmed.split(".");
  const lastTwo = labels.slice(-2).join(".");
  const [secondLevel, topLevel] = labels.slice(-2);
  const suffixLabels =
    SHARED_HOSTING_SUFFIXES.has(lastTwo) ||
    (topLevel.length === 2 &&
      (COUNTRY_SECOND_LEVELS.has(secondLevel) || secondLevel.length <= 3))
      ? 2
      : 1;
  return labels.slice(-(suffixLabels + 1)).join(".");
}

/**
 * The page a server asked to open, or none when it is no `http` or `https`
 * URL a card may offer (another scheme, user info, unparsable).
 */
export function parseElicitationUrl(url: string): ElicitationUrl | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (
    (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.hostname === ""
  ) {
    return undefined;
  }
  const host = parsed.hostname;
  const registrableDomain = registrableDomainOf(host);
  const subdomain = host.endsWith(registrableDomain)
    ? host.slice(0, host.length - registrableDomain.length)
    : "";
  return {
    href: parsed.href,
    origin: parsed.origin,
    host,
    port: parsed.port,
    registrableDomain,
    subdomain,
    isAddress: host.startsWith("[") || IPV4.test(host) || !host.includes("."),
    usesPunycode: host.split(".").some((label) => label.startsWith("xn--")),
    unencrypted: parsed.protocol === "http:" && !isLoopback(host),
  };
}

/**
 * Whether the page may open inside the chat: the server's configuration
 * lists its origin (`inlineAllowed`, decided by the backend), and it is not
 * the app's own origin, which a frame must never show.
 */
export function mayOpenInline(
  url: ElicitationUrl,
  inlineAllowed: boolean,
  appOrigin: string = window.location.origin,
): boolean {
  return inlineAllowed && url.origin !== appOrigin;
}
