import { describe, expect, it } from "vite-plus/test";

import {
  oauthRedirectLabel,
  oauthRedirectMatches,
  parseOAuthRedirectUri,
} from "./oauthRedirectUri.ts";

const label = (value: string) => {
  const parsed = parseOAuthRedirectUri(value);
  if (parsed.kind === "rejected") throw new Error(`${value} was rejected`);
  return oauthRedirectLabel(parsed);
};

describe("parseOAuthRedirectUri", () => {
  it.each([
    ["myapp://oauth/callback", "native"],
    ["com.vendor.app:/oauth", "native"],
    ["cursor://anysphere.cursor-mcp/oauth/callback", "native"],
    ["raycast://oauth?package_name=t3", "native"],
    ["https://www.cursor.com/cb", "https"],
    ["http://localhost:51234/callback", "loopback"],
    ["http://127.0.0.1/cb", "loopback"],
    ["http://[::1]:8080/cb", "loopback"],
  ])("accepts %s as %s", (value, kind) => {
    expect(parseOAuthRedirectUri(value).kind).toBe(kind);
  });

  it.each([
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "data:text/html,hi",
    "vbscript:msgbox",
    "blob:https://example.com/uuid",
    "file:///etc/passwd",
    "filesystem:https://example.com/temporary/x",
    "about:blank",
    "view-source:https://example.com",
    "ftp://example.com/cb",
    "ws://localhost/cb",
    "wss://example.com/cb",
    "mailto:a@example.com",
    "tel:+15555550100",
    "sms:+15555550100",
    "intent://scan/?package=com.example",
    "jar:https://example.com/a.jar!/",
    "content://com.android.provider/x",
    "chrome://settings",
    "chrome-extension://abcdef/cb",
    "chrome-untrusted://x/",
    "edge://settings",
    "brave://settings",
    "opera://settings",
    "vivaldi://settings",
    "moz-extension://abcdef/cb",
    "resource://gre/modules",
    "safari-extension://abcdef/cb",
    "safari-web-extension://abcdef/cb",
    "c:/x",
  ])("refuses the scheme of %s", (value) => {
    expect(parseOAuthRedirectUri(value)).toMatchObject({
      kind: "rejected",
      reason: "refused-scheme",
    });
  });

  it.each([
    ["https://user:pass@example.com/cb", "credentials"],
    ["myapp://user@oauth/cb", "credentials"],
    ["https://example.com/cb#", "fragment"],
    ["myapp://oauth/cb#x", "fragment"],
    ["http://example.com/cb", "insecure-http"],
    ["http://localhost.evil.example/cb", "insecure-http"],
    ["not a url", "unparseable"],
    ["", "unparseable"],
  ])("rejects %s as %s", (value, reason) => {
    expect(parseOAuthRedirectUri(value)).toMatchObject({ kind: "rejected", reason });
  });
});

describe("oauthRedirectMatches", () => {
  it("matches native redirects exactly", () => {
    expect(oauthRedirectMatches("myapp://oauth/callback", "myapp://oauth/callback")).toBe(true);
    expect(oauthRedirectMatches("com.vendor.app:/oauth", "com.vendor.app:/oauth")).toBe(true);
    expect(oauthRedirectMatches("myapp://oauth/callback", "myapp://oauth/other")).toBe(false);
    expect(oauthRedirectMatches("myapp://oauth/callback", "myapp://oauth/callback?x=1")).toBe(
      false,
    );
    expect(oauthRedirectMatches("myapp://oauth/callback", "otherapp://oauth/callback")).toBe(false);
  });

  it("ignores only the port on loopback redirects", () => {
    expect(oauthRedirectMatches("http://127.0.0.1/cb", "http://127.0.0.1:49152/cb")).toBe(true);
    expect(oauthRedirectMatches("http://127.0.0.1/cb", "http://localhost:49152/cb")).toBe(false);
    expect(oauthRedirectMatches("http://127.0.0.1/cb", "http://127.0.0.1:49152/cb?x=1")).toBe(
      false,
    );
  });

  it("matches https exactly and never across kinds", () => {
    expect(oauthRedirectMatches("https://a.example/cb", "https://a.example/cb")).toBe(true);
    expect(oauthRedirectMatches("https://a.example/cb", "https://a.example:8443/cb")).toBe(false);
    expect(oauthRedirectMatches("https://localhost/cb", "http://localhost/cb")).toBe(false);
    expect(oauthRedirectMatches("javascript:x", "javascript:x")).toBe(false);
  });
});

describe("oauthRedirectLabel", () => {
  it.each([
    ["https://www.cursor.com/cb", "www.cursor.com"],
    ["http://localhost:51234/callback", "localhost:51234"],
    ["myapp://oauth/callback", "myapp://oauth"],
    ["vscode://publisher.ext/cb", "vscode://publisher.ext"],
    ["com.vendor.app:/oauth", "com.vendor.app:"],
  ])("labels %s as %s", (value, expected) => {
    expect(label(value)).toBe(expected);
  });
});
