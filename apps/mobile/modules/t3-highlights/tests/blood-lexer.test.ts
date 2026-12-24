import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

import { bloodLexerSourceSha256 } from "../../../scripts/generate-blood-lexer.mts";
import { highlightLanguageId, resolveHighlightLanguage } from "../../../src/lib/highlightLanguage";

const moduleRoot = NodePath.resolve(import.meta.dirname, "..");

it("resolves Blood paths and fences to the native lexer", () => {
  for (const input of [
    { path: "src/main.blood" },
    { path: "package.blood" },
    { path: "workspace.blood" },
    { language: "blood" },
  ]) {
    expect(resolveHighlightLanguage(input)).toBe("blood");
  }
  const header = NodeFS.readFileSync(NodePath.join(moduleRoot, "cpp/t3_highlights.h"), "utf8");
  expect(header).toContain(`#define T3_HIGHLIGHTS_BLOOD ${highlightLanguageId("blood")}\n`);
});

// The native lexer is C, so its test compiles and runs on the host.
it("returns line records with UTF-16 offsets", () => {
  const scratch = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-blood-lexer-"));
  try {
    const binary = NodePath.join(scratch, "blood-lexer");
    const source = NodePath.join(import.meta.dirname, "blood-lexer.c");
    const include = NodePath.join(moduleRoot, "cpp");
    const flags = "-std=gnu99 -O1 -Wall -Wextra -Werror".split(" ");
    NodeChildProcess.execFileSync("cc", [...flags, "-I", include, source, "-o", binary]);

    const code = 'pub fn é() {\r\n  let s = "🎉 $x"\r\n\r\n  .None // 🎉\n}';
    const output = NodeChildProcess.execFileSync(binary, { input: code, encoding: "utf8" });
    let start = 0;
    const tokens = output
      .trim()
      .split("\n")
      .map((record) => {
        const [end, token] = record.split(" ").map(Number) as [number, number];
        const content = code.slice(start, end);
        start = end;
        return token === 0xffffffff ? JSON.stringify(content) : `${token}:${content}`;
      });
    expect(tokens.join("|")).toMatchInlineSnapshot(
      `"17:pub |19:fn |0:é|32:() {|"\\r\\n"|0:  |19:let |58:s |25:= |44:"🎉 |60:$x|44:"|"\\r\\n"|"\\r\\n"|0:  |35:.|6:None |4:// 🎉|"\\n"|32:}"`,
    );
  } finally {
    NodeFS.rmSync(scratch, { recursive: true, force: true });
  }
});

it("is the lexer web runs", () => {
  const generated = NodeFS.readFileSync(
    NodePath.join(moduleRoot, "../../../web/src/lib/bloodLexer.generated.ts"),
    "utf8",
  );
  expect(
    generated.slice(0, generated.indexOf("\n")),
    "Stale. Run vp run --filter @t3tools/mobile generate:blood-lexer.",
  ).toContain(bloodLexerSourceSha256());
});
