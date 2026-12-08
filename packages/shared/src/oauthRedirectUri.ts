/**
 * OAuth redirect URIs a public MCP client may register: https, http on loopback, or an app's
 * own private-use scheme (RFC 8252 §7.1), such as `myapp://oauth/callback`.
 */

const LOOPBACK_HOSTNAMES: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

// Schemes that run code, read local data, or open browser internals rather than hand off to an app.
const REFUSED_SCHEMES: ReadonlySet<string> = new Set([
  "javascript",
  "data",
  "vbscript",
  "blob",
  "file",
  "filesystem",
  "about",
  "view-source",
  "ftp",
  "ws",
  "wss",
  "mailto",
  "tel",
  "sms",
  "intent",
  "jar",
  "content",
  "chrome",
  "chrome-extension",
  "chrome-untrusted",
  "edge",
  "brave",
  "opera",
  "vivaldi",
  "moz-extension",
  "resource",
  "safari-extension",
  "safari-web-extension",
]);

export type OAuthRedirectRejection =
  | "unparseable"
  | "fragment"
  | "credentials"
  | "insecure-http"
  | "refused-scheme";

export type AcceptedOAuthRedirectUri = {
  readonly kind: "https" | "loopback" | "native";
  readonly url: URL;
};

export type OAuthRedirectUri =
  | AcceptedOAuthRedirectUri
  | {
      readonly kind: "rejected";
      readonly reason: OAuthRedirectRejection;
      readonly scheme?: string;
    };

const reject = (reason: OAuthRedirectRejection, scheme?: string): OAuthRedirectUri =>
  scheme === undefined ? { kind: "rejected", reason } : { kind: "rejected", reason, scheme };

export function parseOAuthRedirectUri(value: string): OAuthRedirectUri {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return reject("unparseable");
  }
  const scheme = url.protocol.slice(0, -1);
  // URL.hash misses empty fragments, which RFC 6749 §3.1.2 also forbids.
  if (value.includes("#")) return reject("fragment", scheme);
  if (url.username !== "" || url.password !== "") return reject("credentials", scheme);
  if (scheme === "https") return { kind: "https", url };
  if (scheme === "http") {
    return LOOPBACK_HOSTNAMES.has(url.hostname)
      ? { kind: "loopback", url }
      : reject("insecure-http", scheme);
  }
  // A one-letter scheme is a Windows drive path such as `c:/x`.
  if (scheme.length === 1 || REFUSED_SCHEMES.has(scheme)) return reject("refused-scheme", scheme);
  return { kind: "native", url };
}

/** Loopback redirects ignore port (RFC 8252 §7.3); every other kind matches exactly. */
export function oauthRedirectMatches(registered: string, presented: string): boolean {
  const left = parseOAuthRedirectUri(registered);
  const right = parseOAuthRedirectUri(presented);
  if (left.kind === "rejected" || right.kind === "rejected") return false;
  if (left.kind === "loopback" && right.kind === "loopback") {
    return (
      left.url.hostname === right.url.hostname &&
      left.url.pathname === right.url.pathname &&
      left.url.search === right.url.search
    );
  }
  return left.url.href === right.url.href;
}

/** Where a sign-in goes, for an approval page: a host, or an app's scheme. */
export function oauthRedirectLabel(target: AcceptedOAuthRedirectUri): string {
  if (target.kind !== "native") return target.url.host;
  return target.url.host === ""
    ? target.url.protocol
    : `${target.url.protocol}//${target.url.host}`;
}
