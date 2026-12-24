import { getFiletypeFromFileName } from "@pierre/diffs";
import { toHtml } from "hast-util-to-html";
import { expect, it } from "vite-plus/test";

import { DIFF_THEME_NAMES } from "./diffRendering";
import { createIncrementalHighlightedDocument } from "./incrementalHighlighting";
import { getSyntaxHighlighterPromise } from "./syntaxHighlighting";

const theme = DIFF_THEME_NAMES.dark;

const SAMPLE = `/// Reads a theme.
namespace app.theme;

@derive(Copy) @overflow(wrap)
pub enum Theme { Light, Dark }

pub fn Theme.load(from: str, mut log: Vec<str>) -> Option<u64> needs { std.os.Libc } fails { NotFound } {
    let size: u64 = 0xff + 10_000 + 5u64 // bytes
    let text = "hi $from \${log.get("\${size}")} $$ \\n" ?? r#"raw "$x""#
    match self.kind { .Dark => fail std.Malformed { at: size }, _ => return .None }
}

priv const HELP: str = """
  usage $size
  """
`;

it.each(["src/main.blood", "package.blood", "apps/web/workspace.blood", "MAIN.BLOOD"])(
  "detects %s as Blood",
  (path) => expect(getFiletypeFromFileName(path)).toBe("blood"),
);

it("tokenizes Blood", async () => {
  const highlighter = await getSyntaxHighlighterPromise("blood");
  const palette = new Map([
    ["#fafafa", "text"],
    ["#737373", "comment"],
    ["#60d199", "attribute"],
    ["#ff678d", "keyword"],
    ["#9d6afb", "function"],
    ["#d568ea", "type"],
    ["#ffd452", "constant"],
    ["#5ecc71", "string"],
    ["#61d5c0", "escape"],
    ["#68cdf2", "number"],
    ["#08c0ef", "operator"],
    ["#ffa359", "name"],
    ["#ffab16", "special"],
    ["#636363", "punctuation"],
  ]);
  const lines = highlighter.codeToTokens(SAMPLE, { lang: "blood", theme }).tokens.map((line) =>
    line
      .filter((token) => token.content.trim() && palette.get(token.color ?? "") !== "punctuation")
      .map((token) => `${palette.get(token.color ?? "") ?? token.color}:${token.content.trim()}`)
      .join(" "),
  );
  expect(lines.join("\n")).toMatchInlineSnapshot(`
    "comment:/// Reads a theme.
    keyword:namespace special:app special:theme

    attribute:@derive type:Copy attribute:@overflow name:wrap
    keyword:pub keyword:enum type:Theme type:Light type:Dark

    keyword:pub keyword:fn type:Theme function:load name:from type:str keyword:mut name:log type:Vec operator:< type:str operator:> operator:-> type:Option operator:< type:u64 operator:> keyword:needs name:std name:os type:Libc keyword:fails type:NotFound
    keyword:let name:size type:u64 operator:= number:0xff operator:+ number:10_000 operator:+ number:5u64 comment:// bytes
    keyword:let name:text operator:= string:"hi special:$from keyword:\${ name:log function:get string:" keyword:\${ name:size keyword:} string:" keyword:} escape:$$ escape:\\n string:" operator:?? string:r#"raw "$x""#
    keyword:match special:self name:kind constant:Dark operator:=> keyword:fail name:std type:Malformed name:at name:size name:_ operator:=> keyword:return constant:None


    keyword:priv keyword:const type:HELP type:str operator:= string:"""
    string:usage special:$size
    string:"""
    "
  `);
});

it("colors Blood fences inside Markdown source", async () => {
  const highlighter = await getSyntaxHighlighterPromise("markdown");
  const [, line] = highlighter.codeToTokens("```blood\npub fn main() {}\n```\n", {
    lang: "markdown",
    theme,
  }).tokens;
  const [expected] = highlighter.codeToTokens("pub fn main() {}", { lang: "blood", theme }).tokens;
  expect(line!.map((token) => token.color)).toEqual(expected!.map((token) => token.color));
});

// The lexer carries nested strings and interpolation across lines, so resuming must match a full run.
it("matches a full run at every streaming prefix", async () => {
  const highlighter = await getSyntaxHighlighterPromise("blood");
  const highlight = createIncrementalHighlightedDocument(highlighter, "blood", theme);
  for (let end = 0; end <= SAMPLE.length; end++) {
    const text = SAMPLE.slice(0, end);
    expect(toHtml(highlight(text)), `prefix ${end}`).toBe(
      highlighter.codeToHtml(text, { lang: "blood", theme }),
    );
  }
  highlight.dispose();
});
