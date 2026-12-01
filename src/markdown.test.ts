import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseInline, parseMarkdown } from "./markdown";
import { wrapNoteText } from "./diagramLabels";

test("parses headings, lists, paragraphs", () => {
  const blocks = parseMarkdown("## Overall assessment\nGood job.\n\n- **Stronger** signal\n- `cache` use\n\n1. one\n2. two");
  assert.deepEqual(blocks.map((b) => b.type), ["heading", "paragraph", "list", "list"]);
  assert.equal((blocks[0] as { level: number }).level, 2);
  const list = blocks[2] as { ordered: boolean; items: unknown[] };
  assert.equal(list.ordered, false);
  assert.equal(list.items.length, 2);
  assert.equal((blocks[3] as { ordered: boolean }).ordered, true);
});

test("inline formatting", () => {
  const nodes = parseInline("a **b** `c` *d*");
  assert.deepEqual(nodes.map((n) => n.type), ["text", "strong", "text", "code", "text", "em"]);
});

test("raw HTML stays literal text and unsafe links are not linked", () => {
  const nodes = parseInline("<script>alert(1)</script> [x](javascript:alert(1))");
  assert.ok(nodes.every((n) => n.type === "text"));
  assert.ok(nodes.map((n) => (n as { text: string }).text).join("").includes("<script>"));
  assert.equal(parseInline("[ok](https://example.com)")[0].type, "link");
});

test("code fences keep content verbatim; unterminated fence does not hang", () => {
  assert.deepEqual(parseMarkdown("```\n# not heading\n```")[0], { type: "code", text: "# not heading" });
  assert.equal(parseMarkdown("```\nabc")[0].type, "code");
});

test("very long unbroken text parses", () => {
  const long = "x".repeat(50000);
  assert.equal((parseMarkdown(long)[0] as { children: { text: string }[] }).children[0].text.length, 50000);
});

test("wrapNoteText wraps, splits long words and ellipsizes", () => {
  assert.deepEqual(wrapNoteText("aaa bbb ccc", 7, 5), ["aaa bbb", "ccc"]);
  assert.deepEqual(wrapNoteText("abcdefghij", 4, 5), ["abcd", "efgh", "ij"]);
  const out = wrapNoteText("one two three four five six", 7, 2);
  assert.equal(out.length, 2);
  assert.ok(out[1].endsWith("..."));
  assert.ok(out.every((l) => l.length <= 7 + 3));
});

test("markdown paragraphs inherit message text color instead of muted global p color", () => {
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  const markdownBlock = css.match(/\.message\s+\.markdown\s*\{[^}]*\}/)?.[0] ?? "";
  const paragraphBlock = css.match(/\.message\s+\.markdown\s+p\s*\{[^}]*\}/)?.[0] ?? "";
  assert.match(markdownBlock, /color:\s*var\(--text-strong\);/);
  assert.match(paragraphBlock, /color:\s*(inherit|var\(--text-strong\));/);
});
